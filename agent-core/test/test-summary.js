/**
 * 阶段十长文总结单元测试：分段、解析、策略、流水线降级与 /summary 路由。
 * 全部使用假 Provider，不调用真实模型。
 */

import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createApp } from "../server.js";
import { SUMMARY } from "../config.js";
import {
  analyzeText,
  chooseStrategy,
  segmentText,
} from "../summary/segmenter.js";
import {
  extractJsonObject,
  normalizeChunkSummary,
  normalizeFinalSummary,
} from "../summary/parser.js";
import { summarizeLongText } from "../summary/pipeline.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const ALLOWED = ["https://www.zhihu.com"];
const FINAL_JSON = {
  overview: "全文说明学习方法。",
  full_summary: "文章说明了主动回忆与间隔练习。",
  sections: [{ title: "第一章", summary: "介绍主动回忆。", key_points: ["合上资料回忆"] }],
  key_points: ["主动回忆", "间隔练习"],
  concepts: ["主动回忆"],
  examples: ["学习实验"],
  conclusion: "持续练习与反馈更重要。",
  questions: ["我的复习方式有效吗？"],
};
const CHUNK_JSON = {
  summary: "本段说明一个方法。",
  key_points: ["要点"],
  concepts: ["概念"],
  examples: ["案例"],
  conclusion: "本段结论",
};

function fakeComplete(payloads, provider = "glm", level = 1) {
  let index = 0;
  return async () => {
    const value = Array.isArray(payloads) ? payloads[Math.min(index, payloads.length - 1)] : payloads;
    index += 1;
    return {
      text: JSON.stringify(value),
      provider,
      fallback_level: level,
      usage: { available: false, reason: "unavailable" },
    };
  };
}

async function withApp(options, fn) {
  const app = createApp({ logger: silentLogger, allowedOrigins: ALLOWED, ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
  }
}

test("analyzeText：统计字符、段落、章节与估算 token", () => {
  const analysis = analyzeText("第一段。\n\n第二段。\n\n第三段。", [
    { title: "一", level: 2 },
    { title: "二", level: 2 },
  ]);
  assert.equal(analysis.chars > 0, true);
  assert.equal(analysis.paragraphs, 3);
  assert.equal(analysis.sections, 2);
  assert.equal(analysis.token_estimate, "estimated");
});

test("chooseStrategy：短中长与空文本", () => {
  assert.equal(chooseStrategy({ chars: 0, estimated_tokens: 0 }).strategy, "failed");
  assert.equal(
    chooseStrategy({ chars: 100, estimated_tokens: 100 }, { ...SUMMARY, directMaxChars: 6000 }).strategy,
    "direct"
  );
  assert.equal(
    chooseStrategy({ chars: 20000, estimated_tokens: 14000 }, { ...SUMMARY, directMaxChars: 6000, chunkChars: 4200 }).strategy,
    "long"
  );
});

test("segmentText：优先章节边界并保留偏移", () => {
  const content = "第一章内容。\n\n第二章内容。\n\n第三章内容。";
  const chunks = segmentText({
    content,
    sections: [
      { title: "第一章", level: 2 },
      { title: "第二章", level: 2 },
      { title: "第三章", level: 2 },
    ],
    config: { ...SUMMARY, chunkChars: 20, maxChunks: 10, chunkOverlapChars: 0 },
  });
  assert.ok(chunks.length >= 2);
  assert.equal(chunks[0].index, 1);
  assert.equal(chunks[chunks.length - 1].is_last, true);
  assert.ok(chunks[0].start_offset >= 0);
  assert.ok(chunks[0].end_offset > chunks[0].start_offset);
});

test("segmentText：超过 maxChunks 时标记截断，不静默丢弃", () => {
  const content = Array.from({ length: 20 }, (_, index) =>
    `第${index + 1}段。${"内容".repeat(120)}`,
  ).join("\n\n");
  const chunks = segmentText({
    content,
    config: { ...SUMMARY, chunkChars: 1000, maxChunks: 2, chunkOverlapChars: 0 },
  });
  assert.equal(chunks.length, 2);
  assert.equal(chunks.truncated, true);
  assert.ok(chunks.dropped_chars > 0);
});

test("parse：JSON 围栏、分块与全文结构校验", () => {
  assert.deepEqual(extractJsonObject('```json\n{"a":1}\n```'), { a: 1 });
  const chunk = normalizeChunkSummary(CHUNK_JSON);
  assert.equal(chunk.summary, "本段说明一个方法。");
  const fin = normalizeFinalSummary(FINAL_JSON);
  assert.equal(fin.overview, "全文说明学习方法。");
  assert.throws(() => normalizeFinalSummary({}), /INVALID|摘要/);
});

test("pipeline：短文本 direct 只调用一次", async () => {
  let calls = 0;
  const result = await summarizeLongText({
    title: "短文",
    content: "这是一段足够短的正文，用来测试直接总结路径。",
    complete: async () => {
      calls += 1;
      return {
        text: JSON.stringify(FINAL_JSON),
        provider: "glm",
        fallback_level: 1,
        usage: { available: false, reason: "unavailable" },
      };
    },
    config: { ...SUMMARY, directMaxChars: 6000 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.processing.strategy, "direct");
  assert.equal(calls, 1);
  assert.equal(result.provider, "glm");
});

test("pipeline：长文分块后二次归纳", async () => {
  const paragraphs = [];
  for (let index = 0; index < 40; index += 1) {
    paragraphs.push(`第 ${index + 1} 段。这是一段用于长文总结测试的正文，包含学习方法与反馈的描述。`);
  }
  const result = await summarizeLongText({
    title: "长文",
    content: paragraphs.join("\n\n"),
    complete: async ({ messages }) => {
      const prompt = messages[messages.length - 1].content;
      return {
        text: JSON.stringify(prompt.includes("二次归纳") ? FINAL_JSON : CHUNK_JSON),
        provider: "glm",
        fallback_level: 1,
        usage: { available: false, reason: "unavailable" },
      };
    },
    config: { ...SUMMARY, directMaxChars: 100, chunkChars: 400, maxChunks: 8, maxCalls: 12 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.processing.strategy, "chunked_long");
  assert.ok(result.summary.processing.total_chunks >= 2);
  assert.equal(result.summary.processing.coverage_status, "complete");
  assert.equal(result.summary.full_summary, FINAL_JSON.full_summary);
});

test("pipeline：中等长度分两段并综合", async () => {
  const paragraphs = [];
  for (let index = 0; index < 140; index += 1) {
    paragraphs.push(
      `第 ${index + 1} 段。这一段用于中等长度测试，说明如何记录学习证据、如何复盘以及如何调整下一步行动。`
    );
  }
  const content = paragraphs.join("\n\n");
  assert.ok(content.length > 6000);
  const result = await summarizeLongText({
    title: "中等长文",
    content,
    complete: fakeComplete([CHUNK_JSON, CHUNK_JSON, FINAL_JSON]),
    config: { ...SUMMARY, directMaxChars: 6000, chunkChars: 4200, maxChunks: 14, maxCalls: 10 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.processing.strategy, "chunked_medium");
  assert.equal(result.summary.processing.total_chunks, 2);
  assert.equal(result.summary.processing.completed_chunks, 2);
  assert.equal(result.summary.processing.calls, 3);
  assert.equal(result.summary.processing.coverage_status, "complete");
});

test("pipeline：单个分块失败后有限重试，成功后不重复总结", async () => {
  let calls = 0;
  let failedOnce = false;
  const paragraphs = [];
  for (let index = 0; index < 20; index += 1) {
    paragraphs.push(`第 ${index + 1} 段。这是一段用于重试测试的长文内容，包含足够多的文字。`);
  }
  const result = await summarizeLongText({
    title: "重试长文",
    content: paragraphs.join("\n\n"),
    complete: async ({ messages }) => {
      calls += 1;
      const prompt = messages[messages.length - 1].content;
      if (prompt.includes("二次归纳")) {
        return { text: JSON.stringify(FINAL_JSON), provider: "glm", fallback_level: 1 };
      }
      if (!failedOnce) {
        failedOnce = true;
        const error = new Error("temporary provider error");
        error.code = "PROVIDER_ERROR";
        throw error;
      }
      return { text: JSON.stringify(CHUNK_JSON), provider: "glm", fallback_level: 1 };
    },
    config: { ...SUMMARY, directMaxChars: 1, chunkChars: 150, maxChunks: 4, maxCalls: 10 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.processing.failed_chunks, 0);
  assert.equal(result.summary.processing.retried_chunks, 1);
  assert.ok(calls >= 3);
});

test("pipeline：分块上限截断时标记 partial，不声称覆盖全文", async () => {
  const paragraphs = [];
  for (let index = 0; index < 20; index += 1) {
    paragraphs.push(`第 ${index + 1} 段。${"内容".repeat(120)}`);
  }
  const result = await summarizeLongText({
    title: "超长文",
    content: paragraphs.join("\n\n"),
    complete: async ({ messages }) => {
      const prompt = messages[messages.length - 1].content;
      const value = prompt.includes("二次归纳") ? FINAL_JSON : CHUNK_JSON;
      return { text: JSON.stringify(value), provider: "glm", fallback_level: 1 };
    },
    config: { ...SUMMARY, directMaxChars: 1, chunkChars: 1000, maxChunks: 2, maxCalls: 10 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.processing.total_chunks, 2);
  assert.equal(result.summary.processing.coverage_status, "partial");
  assert.equal(result.summary.processing.summary_status, "partial");
  assert.ok(result.summary.warnings.some((item) => item.includes("未处理")));
});

test("pipeline：模型全部失败时使用本地抽取并标记", async () => {
  const result = await summarizeLongText({
    title: "失败长文",
    content: "第一段。\n\n第二段。\n\n第三段。",
    complete: async () => {
      throw new Error("provider down");
    },
    config: { ...SUMMARY, directMaxChars: 1, chunkChars: 100, maxChunks: 3 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.provider, "local");
  assert.equal(result.summary.processing.summary_status, "partial");
  assert.equal(result.summary.warnings.some((item) => item.includes("本地抽取")), true);
});

test("POST /summary：校验、注入生成器并返回统一结构", async () => {
  let received = null;
  await withApp(
    {
      generateReply: async () => ({
        reply: "ok",
        pet_state: "idle",
        provider: "glm",
        fallback_level: 1,
      }),
      summaryGenerator: async (input) => {
        received = input;
        return {
          ok: true,
          summary: {
            summary_id: "s1",
            title: input.title,
            content_type: input.content_type,
            overview: FINAL_JSON.overview,
            full_summary: FINAL_JSON.full_summary,
            sections: FINAL_JSON.sections,
            key_points: FINAL_JSON.key_points,
            important_concepts: FINAL_JSON.concepts,
            examples: FINAL_JSON.examples,
            conclusion: FINAL_JSON.conclusion,
            reflection_questions: FINAL_JSON.questions,
            warnings: [],
            processing: {
              strategy: "direct",
              total_chunks: 0,
              completed_chunks: 0,
              failed_chunks: 0,
              coverage_status: "complete",
              summary_status: "success",
              calls: 1,
            },
          },
          provider: "glm",
          fallback_level: 1,
          usage: { available: false, reason: "unavailable" },
        };
      },
    },
    async (base) => {
      const response = await fetch(base + "/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "长文",
          content_type: "article",
          content: "这是一段长文正文。",
          sections: [{ title: "第一章", level: 2 }],
          request_id: "req-1",
        }),
      });
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.summary.overview, FINAL_JSON.overview);
      assert.equal(data.provider, "glm");
      assert.equal(received.content, "这是一段长文正文。");
      assert.equal(received.sections[0].title, "第一章");

      const empty = await fetch(base + "/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "   " }),
      });
      assert.equal(empty.status, 400);

      const tooLong = await fetch(base + "/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "超长文",
          content_type: "article",
          content: "字".repeat(60001),
        }),
      });
      assert.equal(tooLong.status, 413);
    }
  );
});

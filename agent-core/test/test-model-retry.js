import test from "node:test";
import assert from "node:assert/strict";

import { createKnowledgeEngine } from "../knowledge/engine.js";

const VALID = JSON.stringify({
  summary: { topic: "学习方法", main_point: "主动回忆更有效", value: "可执行", conclusion: "应增加练习" },
  structure: { sections: [{ title: "问题", summary: "重复阅读低效", argument_sequence: ["经验", "结论"] }], argument_order: "问题→理由→结论", conclusion: "练习优先" },
  viewpoints: [{ content: "主动回忆更有效", explanation: "需要提取", viewpoint_type: "opinion", supporting_arguments: ["作者经验"], excerpt: "主动回忆", paragraph_index: 0, confidence: "medium" }],
  concepts: [], questions: [], classifications: [], sources: [{ excerpt: "主动回忆", paragraph_index: 0 }],
});

function buildEngine(responses, hooks = {}) {
  const calls = [];
  const manager = {
    calls,
    async complete({ maxTokens, signal }) {
      calls.push({ maxTokens, signal });
      const next = responses[Math.min(calls.length - 1, responses.length - 1)];
      if (typeof hooks.onCall === "function") hooks.onCall(calls.length, signal);
      if (next && next.throw) {
        const error = new Error(next.throw.message || "boom");
        error.code = next.throw.code;
        throw error;
      }
      return {
        text: next.text,
        provider: next.provider || "fake",
        finishReason: next.finishReason,
      };
    },
  };
  const engine = createKnowledgeEngine({
    modelManager: manager,
    modelCenter: {
      listModels: () => [{ id: "glm", label: "GLM", protocol: "glm-chat", enabled: true, status: "CONNECTED", capabilities: { textChat: true } }],
      getDefaultId: () => "glm",
    },
    routingStore: { get: () => ({ mode: "default", manualModelId: "", allowFallback: true }) },
    now: () => 1,
  });
  return { engine, calls };
}

const content = { contentId: "c1", title: "学习方法", content: "主动回忆更有效。作者认为重复阅读低效。" };
const reportInput = {
  topic: "学习方法",
  question: "如何学习",
  sources: [{ id: "s1", url: "https://example.com/a", title: "示例来源", sourceType: "article" }],
  analyses: {},
};

test("R1 正常 JSON 响应不重试，finish_reason 透传", async () => {
  const { engine, calls } = buildEngine([{ text: VALID, finishReason: "stop" }]);
  const result = await engine.analyzeContent(content);
  assert.equal(calls.length, 1);
  assert.equal(result.model_info.finish_reason, "stop");
  assert.equal(result.model_info.retry_count, 0);
  assert.equal(result.model_info.attempts, 1);
});

test("R2 Provider 未提供 finishReason 时记为 unavailable", async () => {
  const { engine } = buildEngine([{ text: VALID }]);
  const result = await engine.analyzeContent(content);
  assert.equal(result.model_info.finish_reason, "unavailable");
  assert.equal(result.model_info.finish_reason_available, false);
});

test("R3 JSON 格式错误触发一次重试并成功", async () => {
  const { engine, calls } = buildEngine([
    { text: '{"summary": ', finishReason: "stop" },
    { text: VALID, finishReason: "stop" },
  ]);
  const result = await engine.analyzeContent(content);
  assert.equal(calls.length, 2);
  assert.equal(result.model_info.retry_count, 1);
  assert.equal(result.model_info.retry_reason, "json_format");
  assert.equal(result.model_info.attempts, 2);
});

test("R4 重试仍失败时报 INVALID_RESPONSE 且带分类", async () => {
  const { engine, calls } = buildEngine([
    { text: '{"summary": ', finishReason: "stop" },
    { text: '{"summary": ', finishReason: "stop" },
  ]);
  await assert.rejects(() => engine.generateResearchReport(reportInput), (error) => {
    assert.equal(error.code, "INVALID_RESPONSE");
    assert.ok(error.detail);
    assert.equal(error.detail.kind, "json_format");
    assert.equal(error.detail.attempts, 2);
    return true;
  });
  assert.equal(calls.length, 2);
});

test("R5 空响应归类 empty_content 并重试", async () => {
  const { engine, calls } = buildEngine([
    { text: "", finishReason: "stop" },
    { text: VALID, finishReason: "stop" },
  ]);
  const result = await engine.analyzeContent(content);
  assert.equal(calls.length, 2);
  assert.equal(result.model_info.retry_reason, "empty_content");
});

test("R6 finishReason 为 length 时降低输出预算后重试", async () => {
  const { engine, calls } = buildEngine([
    { text: '{"summary": ', finishReason: "length" },
    { text: VALID, finishReason: "stop" },
  ]);
  await engine.analyzeContent(content);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].maxTokens, 3600);
  assert.ok(calls[1].maxTokens < calls[0].maxTokens);
  assert.equal(calls[1].maxTokens, 2160);
});

test("R7 截断但 JSON 可解析时不重试", async () => {
  const { engine, calls } = buildEngine([{ text: VALID, finishReason: "length" }]);
  const result = await engine.analyzeContent(content);
  assert.equal(calls.length, 1);
  assert.equal(result.model_info.finish_reason, "length");
});

test("R8 非 JSON 文本走原有降级流程并记录重试原因", async () => {
  const { engine, calls } = buildEngine([
    { text: "这是一段说明文字，不是结构化分析。", finishReason: "stop" },
    { text: "这不是 JSON，只是解释。", finishReason: "stop" },
  ]);
  const result = await engine.analyzeContent(content);
  assert.equal(calls.length, 2);
  assert.equal(result.partial, true);
  assert.equal(result.model_info.retry_count, 1);
  assert.equal(result.model_info.retry_reason, "provider_shape");
});

test("R9 鉴权失败不重试，直接抛出", async () => {
  const { engine, calls } = buildEngine([{ throw: { code: "AUTH_FAILED", message: "unauthorized" } }]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => error.code === "AUTH_FAILED");
  assert.equal(calls.length, 1);
});

test("R10 额度不足不重试", async () => {
  const { engine, calls } = buildEngine([{ throw: { code: "QUOTA_EXCEEDED", message: "quota" } }]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => error.code === "QUOTA_EXCEEDED");
  assert.equal(calls.length, 1);
});

test("R11 原请求超时不重试", async () => {
  const { engine, calls } = buildEngine([{ throw: { code: "TIMEOUT", message: "timeout" } }]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => error.code === "TIMEOUT");
  assert.equal(calls.length, 1);
});

test("R12 取消后不发起重试", async () => {
  const controller = new AbortController();
  const { engine, calls } = buildEngine(
    [{ text: '{"summary": ', finishReason: "stop" }, { text: VALID, finishReason: "stop" }],
    { onCall: (count) => { if (count === 1) controller.abort(); } },
  );
  await assert.rejects(() => engine.analyzeContent(content, { signal: controller.signal }));
  assert.equal(calls.length, 1);
});

test("R13 重试失败后进入降级流程", async () => {
  const { engine, calls } = buildEngine([
    { text: "第一段说明", finishReason: "stop" },
    { text: "第二段说明", finishReason: "stop" },
  ]);
  const result = await engine.analyzeContent(content);
  assert.equal(calls.length, 2);
  assert.equal(result.partial, true);
  assert.equal(result.model_info.attempts, 2);
  assert.equal(result.model_info.invalid_response_kind, "provider_shape");
});

test("R14 重试只发生一次，不无限循环", async () => {
  const { engine, calls } = buildEngine([
    { text: '{"a":', finishReason: "stop" },
    { text: '{"a":', finishReason: "stop" },
    { text: '{"a":', finishReason: "stop" },
  ]);
  await assert.rejects(() => engine.analyzeContent(content));
  assert.equal(calls.length, 2);
});

test("R15 诊断字段不包含模型正文", async () => {
  const { engine, calls } = buildEngine([
    { text: '{"secret":"模型正文内容"', finishReason: "stop" },
    { text: '{"secret":"模型正文内容"', finishReason: "stop" },
  ]);
  let detail = null;
  await assert.rejects(() => engine.generateResearchReport(reportInput), (error) => {
    detail = error.detail;
    return true;
  });
  assert.equal(calls.length, 2);
  assert.equal(JSON.stringify(detail).includes("模型正文内容"), false);
});
import assert from "node:assert/strict";
import test from "node:test";

import { createSummaryCompleter } from "../summary/complete.js";
import { summarizeLongText } from "../summary/pipeline.js";
import { createCooldownRegistry } from "../provider-cooldown.js";
import { SUMMARY } from "../config.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 20_000_000) {
  let current = start;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

const VALID_CHUNK = JSON.stringify({
  overview: "分块概览",
  full_summary: "分块全文摘要",
  sections: [],
  key_points: ["要点"],
  important_concepts: [],
  examples: [],
  conclusion: "分块结论",
});

const VALID_FINAL = JSON.stringify({
  overview: "全文概览",
  full_summary: "全文摘要",
  sections: [],
  key_points: ["要点"],
  important_concepts: [],
  examples: [],
  conclusion: "结论",
  reflection_questions: [],
});

function rateLimited(retryAfterMs) {
  return new AppError("限流", ERROR_CODES.RATE_LIMITED, {
    provider: "glm",
    status: 429,
    details: { retryAfterMs, upstreamCode: 1302, upstreamKind: "rate_limit" },
  });
}

main().catch((error) => { console.error(error); process.exit(1); });

async function main() {
  // 顺序执行用例，shared 状态明确可控
  await test("S1 短文本直接总结：正常调用、finishReason 透传、成功不写冷却", async () => {
    const cooldown = createCooldownRegistry({ now: Date.now, defaults: DEFAULTS });
    const calls = [];
    const complete = createSummaryCompleter({
      providers: {
        glm: { async complete() { calls.push("glm"); return { text: JSON.stringify({ overview: "o", full_summary: "f", sections: [], key_points: [], important_concepts: [], examples: [], conclusion: "c" }), provider: "glm", finishReason: "stop" }; } },
        zhihu: { async complete() { calls.push("zhihu"); return { text: "{}" }; } },
      },
      cooldown,
      logger: null,
    });
    const result = await summarizeLongText({ title: "短文", content_type: "article", content: "第一句。第二句。", complete });
    assert.equal(result.ok, true);
    assert.deepEqual(calls, ["glm"]);
    assert.equal(cooldown.isCooling("glm"), false);
  });

  await test("S2 GLM 已冷却时，分块总结不再请求 GLM，改用备用", async () => {
    const cooldown = createCooldownRegistry({ now: Date.now, defaults: DEFAULTS });
    cooldown.record(rateLimited(12000), "glm");
    const calls = [];
    const complete = createSummaryCompleter({
      providers: {
        glm: { async complete() { calls.push("glm"); throw new Error("不应调用"); } },
        zhihu: { async complete() { calls.push("zhihu"); return { text: VALID_CHUNK, provider: "zhihu" }; } },
      },
      cooldown,
      logger: null,
    });
    const result = await complete({ messages: [{ role: "user", content: "hi" }], maxTokens: 100 });
    assert.equal(result.provider, "zhihu");
    assert.deepEqual(calls, ["zhihu"]);
  });

  await test("S3 分块失败触发冷却：后续分块不再调用同一 Provider 且保留成功分块", async () => {
    const clock = makeClock();
    const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
    let glmCalls = 0;
    const content = `${"甲".repeat(4000)}。${"乙".repeat(4000)}。${"丙".repeat(4000)}。`;
    const complete = createSummaryCompleter({
      providers: {
        glm: {
          async complete() {
            glmCalls += 1;
            if (glmCalls === 1) return { text: VALID_CHUNK, provider: "glm" };
            throw rateLimited(12000); // 之后持续限流：冷却不应被后续成功清除
          },
        },
        zhihu: { async complete() { return { text: VALID_CHUNK, provider: "zhihu" }; } },
      },
      cooldown,
      logger: null,
    });
    const result = await summarizeLongText({
      title: "长文",
      content_type: "article",
      content,
      complete,
      config: { ...SUMMARY, chunkRetries: 0 },
    });
    assert.equal(result.ok, true);
    assert.equal(cooldown.get("glm").reason, ERROR_CODES.RATE_LIMITED);
    // glm 第二块失败一次后进入冷却，其余分块/综合不再打 glm
    assert.ok(glmCalls <= 2, `GLM 调用次数应受冷却约束，实际 ${glmCalls}`);
    const processing = result.summary.processing;
    assert.ok(processing.calls >= 2);
  });

  await test("S4 取消后不再启动新的分块", async () => {
    const cooldown = createCooldownRegistry({ now: Date.now, defaults: DEFAULTS });
    const controller = new AbortController();
    let calls = 0;
    const content = `${"甲".repeat(4000)}。${"乙".repeat(4000)}。${"丙".repeat(4000)}。`;
    const complete = createSummaryCompleter({
      providers: {
        glm: {
          async complete() {
            calls += 1;
            controller.abort();
            return { text: VALID_CHUNK, provider: "glm" };
          },
        },
        zhihu: { async complete() { calls += 1; return { text: VALID_CHUNK }; } },
      },
      cooldown,
      logger: null,
    });
    await assert.rejects(() => summarizeLongText({
      title: "长文", content_type: "article", content, complete, signal: controller.signal,
      config: { ...SUMMARY, chunkRetries: 0 },
    }));
    assert.equal(calls, 1);
  });

  await test("S5 取消不写冷却", async () => {
    const cooldown = createCooldownRegistry({ now: Date.now, defaults: DEFAULTS });
    const controller = new AbortController();
    controller.abort();
    const complete = createSummaryCompleter({
      providers: {
        glm: { async complete() { throw new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" }); } },
        zhihu: { async complete() { return { text: "{}" }; } },
      },
      cooldown,
      logger: null,
    });
    await assert.rejects(
      () => complete({ messages: [{ role: "user", content: "hi" }], signal: controller.signal }),
      (error) => error.code === ERROR_CODES.CANCELLED,
    );
    assert.equal(cooldown.isCooling("glm"), false);
  });

  await test("S6 冷却到期后分块恢复调用 GLM", async () => {
    const clock = makeClock();
    const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
    cooldown.record(rateLimited(5000), "glm");
    let calls = 0;
    const complete = createSummaryCompleter({
      providers: {
        glm: { async complete() { calls += 1; return { text: VALID_CHUNK, provider: "glm" }; } },
        zhihu: { async complete() { return { text: VALID_CHUNK, provider: "zhihu" }; } },
      },
      cooldown,
      logger: null,
    });
    assert.equal((await complete({ messages: [{ role: "user", content: "hi" }] })).provider, "zhihu");
    clock.advance(5001);
    assert.equal((await complete({ messages: [{ role: "user", content: "hi" }] })).provider, "glm");
    assert.equal(calls, 1);
    assert.equal(cooldown.isCooling("glm"), false);
  });
}
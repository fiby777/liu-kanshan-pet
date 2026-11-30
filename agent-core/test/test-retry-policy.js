import test from "node:test";
import assert from "node:assert/strict";

import {
  createModelManager, createModelRegistry, createProviderAdapter,
} from "../model-manager.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";
import { createKnowledgeEngine } from "../knowledge/engine.js";

/**
 * P1.8：有限重试策略与错误分类的一致性。
 * 只使用 Mock Provider，不调用真实模型；重点验证“不该重试的绝不重试”。
 */

const CONTENT = {
  contentId: "c1",
  title: "测试内容",
  url: "https://example.com/a",
  contentType: "article",
  content: "这是一段足够长的测试正文，用来触发知识分析流程。".repeat(4),
};

const OK_JSON = JSON.stringify({ summary: { topic: "测试", main_point: "结论。" }, viewpoints: [], sources: [] });

function buildEngine(script) {
  const calls = [];
  let index = 0;
  const provider = {
    name: "glm",
    isConfigured: () => true,
    complete: async (params) => {
      calls.push({ maxTokens: params.maxTokens, aborted: Boolean(params.signal?.aborted) });
      const step = script[Math.min(index, script.length - 1)];
      index += 1;
      if (step instanceof Error) throw step;
      return step;
    },
  };
  const registry = createModelRegistry({ primary: "glm", fallback: "" });
  registry.register(createProviderAdapter({
    id: "glm",
    label: "Fake GLM",
    kind: "glm",
    protocol: "glm-chat",
    model: "glm-4-flash",
    provider,
    capabilities: { textChat: true, multiTurn: true, streaming: false, cancellation: true },
  }));
  const manager = createModelManager({ registry });
  const engine = createKnowledgeEngine({
    modelManager: manager,
    modelCenter: { listModels: () => registry.list(), getDefaultId: () => "glm" },
    routingStore: { get: () => ({}) },
  });
  return { engine, calls };
}

const ok = (text = OK_JSON) => ({ text, provider: "glm", finishReason: "stop", usage: null });

async function expectFailure(script, expectedCode, verify) {
  const { engine, calls } = buildEngine(script);
  const error = await engine.analyzeContent(CONTENT).then(() => null, (e) => e);
  assert.ok(error, "应当失败");
  assert.equal(error.code, expectedCode);
  // 模型层错误一次失败即结束，不做同 Provider 重试，也不换模型（本场景只有 glm）。
  assert.equal(calls.length, 1);
  if (verify) verify(error);
  return { error, calls };
}

test("AUTH_ERROR：不重试，attempts 归类 AUTH_ERROR", async () => {
  const { error } = await expectFailure(
    [new AppError("auth", ERROR_CODES.INVALID_API_KEY, { provider: "glm" })],
    ERROR_CODES.MODEL_UNAVAILABLE,
    (err) => {
      assert.equal(err.attempts[0].category, "AUTH_ERROR");
      assert.equal(err.details.lastCategory, "AUTH_ERROR");
    },
  );
  assert.equal(error.message, "当前没有可用模型");
});

test("QUOTA_EXCEEDED（欠费，kind=billing）：不重试", async () => {
  await expectFailure(
    [new AppError("quota", ERROR_CODES.QUOTA_EXCEEDED, {
      provider: "glm", status: 429, details: { upstreamKind: "billing" },
    })],
    ERROR_CODES.MODEL_UNAVAILABLE,
    (err) => assert.equal(err.attempts[0].category, "QUOTA_EXCEEDED"),
  );
});

test("RATE_LIMITED：记录 retryAfterMs；等待时间超上限时不重试", async () => {
  // P1.9：知识分析层只对“可信且不超过 8 秒”的 Retry-After 等待一次；
  // 这里用 60s 覆盖“超上限不等待”的分支（预算内的等待见 test-rate-wait.js）。
  await expectFailure(
    [new AppError("rate", ERROR_CODES.RATE_LIMITED, {
      provider: "glm", status: 429, details: { upstreamKind: "rate_limit", retryAfterMs: 60_000 },
    })],
    ERROR_CODES.MODEL_UNAVAILABLE,
    (err) => {
      assert.equal(err.attempts[0].category, "RATE_LIMITED");
      assert.equal(err.attempts[0].retryAfterMs, 60_000);
      assert.equal(err.details.lastRetryAfterMs, 60_000);
    },
  );
});

test("UNKNOWN_RATE_OR_QUOTA：保守处理，不重试", async () => {
  await expectFailure(
    [new AppError("unknown", ERROR_CODES.UNKNOWN_RATE_OR_QUOTA, { provider: "glm", status: 429 })],
    ERROR_CODES.MODEL_UNAVAILABLE,
    (err) => {
      assert.equal(err.attempts[0].category, "UNKNOWN_RATE_OR_QUOTA");
      assert.equal(err.attempts[0].code, "UNKNOWN_RATE_OR_QUOTA");
    },
  );
});

test("NETWORK_ERROR / TIMEOUT：沿用现有策略（不在知识分析层重复请求）", async () => {
  await expectFailure(
    [new AppError("net", ERROR_CODES.NETWORK_ERROR, { provider: "glm" })],
    ERROR_CODES.MODEL_UNAVAILABLE,
  );
  await expectFailure(
    [new AppError("timeout", ERROR_CODES.TIMEOUT, { provider: "glm" })],
    ERROR_CODES.MODEL_UNAVAILABLE,
  );
});

test("CANCELLED：不重试、不被记为普通失败", async () => {
  const { engine, calls } = buildEngine([
    new AppError("已取消", ERROR_CODES.CANCELLED, { provider: "glm" }),
  ]);
  await assert.rejects(() => engine.analyzeContent(CONTENT), (error) => error.code === ERROR_CODES.CANCELLED);
  assert.equal(calls.length, 1);
});

test("可恢复的响应格式错误：仅重试一次（不无限重试）", async () => {
  const { engine, calls } = buildEngine([ok("not-json"), ok("still-not-json"), ok(OK_JSON)]);
  const result = await engine.analyzeContent(CONTENT);
  assert.equal(calls.length, 2, "第一次失败后只允许一次重试");
  assert.equal(result.model_info.retry_count, 1);
});

test("重试成功：结果可用且 retry_count=1", async () => {
  const { engine, calls } = buildEngine([ok("not-json"), ok(OK_JSON)]);
  const result = await engine.analyzeContent(CONTENT);
  assert.equal(calls.length, 2);
  assert.equal(result.model_info.retry_count, 1);
  assert.equal(result.partial, false);
});

test("重试失败：进入原有降级路径，不抛未处理异常", async () => {
  const { engine, calls } = buildEngine([ok("not-json"), ok("not-json")]);
  const result = await engine.analyzeContent(CONTENT);
  assert.equal(calls.length, 2);
  assert.equal(result.partial, true);
  assert.equal(result.model_info.retry_count, 1);
  assert.equal(Array.isArray(result.warnings), true);
});

test("取消后即使脚本还有后续数据，也不会发起第二次请求", async () => {
  const { engine, calls } = buildEngine([ok("not-json"), ok(OK_JSON)]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => engine.analyzeContent(CONTENT, { signal: controller.signal }));
  assert.equal(calls.length, 0, "调用前取消不应发出请求");
});
import test from "node:test";
import assert from "node:assert/strict";

import {
  createModelManager, createModelRegistry, createProviderAdapter,
} from "../model-manager.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";
import { createKnowledgeEngine } from "../knowledge/engine.js";

const OK_JSON = JSON.stringify({
  summary: { topic: "测试", main_point: "这是一段结构化的分析结论。" },
  viewpoints: [],
  sources: [],
});

function ok() {
  return { text: OK_JSON, provider: "fake", finishReason: "stop", usage: null };
}

function rateLimited(retryAfterMs) {
  return new AppError("请求过于频繁", ERROR_CODES.RATE_LIMITED, {
    details: { upstreamCode: 1302, upstreamKind: "rate_limit", retryAfterMs },
  });
}

function buildEngine(script) {
  const calls = [];
  let index = 0;
  const provider = {
    name: "fake",
    isConfigured: () => true,
    complete: async (params) => {
      calls.push({ aborted: Boolean(params.signal?.aborted) });
      const step = script[Math.min(index, script.length - 1)];
      index += 1;
      const value = typeof step === "function" ? step(params) : step;
      if (value instanceof Error) throw value;
      return value;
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

const content = {
  contentId: "c1",
  title: "测试内容",
  url: "https://example.com/a",
  contentType: "article",
  content: "这是一段足够长的测试正文，用来触发知识分析流程。".repeat(4),
};

test("限流 + 短 Retry-After：等待一次后重试成功", async () => {
  const { engine, calls } = buildEngine([rateLimited(30), ok()]);
  const result = await engine.analyzeContent(content);
  assert.equal(result.model_info.retry_reason, "rate_limited_wait");
  assert.equal(result.model_info.retry_wait_ms, 30);
  assert.equal(result.model_info.attempts, 2);
  assert.equal(calls.length, 2);
});

test("限流 + 过长 Retry-After：不等待，直接抛给降级", async () => {
  const { engine, calls } = buildEngine([rateLimited(60_000), ok()]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => {
    assert.equal(error.details.lastCategory, "RATE_LIMITED");
    return true;
  });
  assert.equal(calls.length, 1);
});

test("重试仍失败：抛出限流错误，只尝试两次", async () => {
  const { engine, calls } = buildEngine([rateLimited(20), rateLimited(20)]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => {
    assert.equal(error.details.lastCategory, "RATE_LIMITED");
    return true;
  });
  assert.equal(calls.length, 2);
});

test("鉴权失败：不等待也不重试", async () => {
  const { engine, calls } = buildEngine([
    new AppError("鉴权失败", ERROR_CODES.INVALID_API_KEY, { status: 401 }),
    ok(),
  ]);
  await assert.rejects(() => engine.analyzeContent(content));
  assert.equal(calls.length, 1);
});

test("额度不足：不等待也不重试", async () => {
  const { engine, calls } = buildEngine([
    new AppError("额度不足", ERROR_CODES.QUOTA_EXCEEDED, { details: { retryAfterMs: 1000 } }),
    ok(),
  ]);
  await assert.rejects(() => engine.analyzeContent(content));
  assert.equal(calls.length, 1);
});

test("等待期间取消：立即结束且不再发起请求", async () => {
  const { engine, calls } = buildEngine([rateLimited(3000), ok()]);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  const started = Date.now();
  await assert.rejects(
    () => engine.analyzeContent(content, { signal: controller.signal }),
    (error) => {
      assert.equal(error.code, ERROR_CODES.CANCELLED);
      return true;
    },
  );
  assert.ok(Date.now() - started < 1500, `取消后应立即结束，实际 ${Date.now() - started}ms`);
  assert.equal(calls.length, 1);
});

test("无 Retry-After 的限流：不等待", async () => {
  const { engine, calls } = buildEngine([
    new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { upstreamCode: 1302 } }),
    ok(),
  ]);
  await assert.rejects(() => engine.analyzeContent(content));
  assert.equal(calls.length, 1);
});
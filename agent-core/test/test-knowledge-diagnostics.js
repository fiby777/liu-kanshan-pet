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

/** 造一个按脚本返回结果/抛错的 Provider，并记录每次调用的 maxTokens。 */
function buildEngine(script) {
  const calls = [];
  let index = 0;
  const provider = {
    name: "fake",
    isConfigured: () => true,
    complete: async (params) => {
      calls.push({ maxTokens: params.maxTokens, aborted: Boolean(params.signal?.aborted) });
      const step = script[Math.min(index, script.length - 1)];
      index += 1;
      if (step instanceof Error) throw step;
      if (typeof step === "function") return step(params);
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

const content = {
  contentId: "c1",
  title: "测试内容",
  url: "https://example.com/a",
  contentType: "article",
  content: "这是一段足够长的测试正文，用来触发知识分析流程。".repeat(4),
};

function ok(text = OK_JSON, finishReason = "stop") {
  return { text, provider: "fake", finishReason, usage: null };
}

test("正常完成：读取 stop，不触发重试", async () => {
  const { engine, calls } = buildEngine([ok()]);
  const result = await engine.analyzeContent(content);
  assert.equal(result.model_info.finish_reason, "stop");
  assert.equal(result.model_info.finish_reason_available, true);
  assert.equal(result.model_info.retry_count, 0);
  assert.equal(calls.length, 1);
});

test("finish_reason=length：识别为截断并降低输出预算重试一次", async () => {
  const { engine, calls } = buildEngine([
    { text: "{\"summary\":", provider: "fake", finishReason: "length" },
    ok(),
  ]);
  const result = await engine.analyzeContent(content);
  assert.equal(result.model_info.retry_count, 1);
  assert.equal(result.model_info.retry_reason, "truncated");
  assert.equal(calls.length, 2);
  assert.ok(calls[1].maxTokens < calls[0].maxTokens, "重试应降低输出预算");
  assert.equal(result.model_info.degraded ?? false, false);
});

test("finish_reason 不可用：不得伪造截断，退化为纯文本摘要", async () => {
  const { engine, calls } = buildEngine([
    { text: "这不是 JSON，只是普通文本。", provider: "fake", finishReason: null },
  ]);
  const result = await engine.analyzeContent(content);
  assert.equal(result.model_info.finish_reason, "unavailable");
  assert.equal(result.model_info.finish_reason_available, false);
  assert.equal(result.model_info.invalid_response_kind, "provider_shape");
  // provider_shape 属可恢复类别：只重试一次，绝不因 finish_reason 缺失而判定截断。
  assert.equal(result.model_info.retry_count, 1);
  assert.equal(result.partial, true);
  assert.ok(result.warnings.some((item) => item.includes("非 JSON")), "应记录降级警告");
  assert.equal(calls.length, 2);
});

test("鉴权失败：不重试，保留 AUTH_ERROR 类别", async () => {
  const { engine, calls } = buildEngine([
    new AppError("401", ERROR_CODES.PROVIDER_HTTP_ERROR, { status: 401 }),
  ]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => {
    assert.equal(error.code, "MODEL_UNAVAILABLE");
    assert.equal(error.details.lastCategory, "AUTH_ERROR");
    return true;
  });
  assert.equal(calls.length, 1);
});

test("额度不足：不重试", async () => {
  const { engine, calls } = buildEngine([
    new AppError("quota", ERROR_CODES.QUOTA_EXCEEDED, { provider: "fake" }),
  ]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => {
    assert.equal(error.code, "MODEL_UNAVAILABLE");
    assert.equal(error.details.lastCategory, "QUOTA_EXCEEDED");
    return true;
  });
  assert.equal(calls.length, 1);
});

test("网络错误：保持原有有限策略（本层不额外重试）", async () => {
  const { engine, calls } = buildEngine([
    new AppError("net", ERROR_CODES.NETWORK_ERROR, { provider: "fake" }),
  ]);
  await assert.rejects(() => engine.analyzeContent(content), (error) => {
    assert.equal(error.code, "MODEL_UNAVAILABLE");
    return true;
  });
  assert.equal(calls.length, 1);
});

test("取消：不重试且不误判为普通失败", async () => {
  const controller = new AbortController();
  const { engine, calls } = buildEngine([
    async () => {
      controller.abort();
      throw new AppError("已取消", ERROR_CODES.CANCELLED, { provider: "fake" });
    },
  ]);
  await assert.rejects(
    () => engine.analyzeContent(content, { signal: controller.signal }),
    (error) => {
      assert.equal(error.code, "CANCELLED");
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test("重试成功：retry_count=1 且结果可用", async () => {
  const { engine, calls } = buildEngine([
    { text: '{"summary": {', provider: "fake", finishReason: "stop" },
    ok(),
  ]);
  const result = await engine.analyzeContent(content);
  assert.equal(result.model_info.retry_count, 1);
  assert.equal(result.model_info.retry_reason, "json_format");
  assert.equal(result.model_info.finish_reason, "stop");
  assert.equal(calls.length, 2);
});
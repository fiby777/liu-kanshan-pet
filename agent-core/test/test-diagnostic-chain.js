import test from "node:test";
import assert from "node:assert/strict";

import {
  createModelManager, createModelRegistry, createProviderAdapter,
} from "../model-manager.js";
import { AppError, ERROR_CODES, isAppError } from "../providers/errors.js";
import { normalizeModelError, toModelErrorJSON } from "../model-errors.js";
import { createKnowledgeEngine } from "../knowledge/engine.js";

/**
 * P1.8：诊断链路完整性。
 * 覆盖 Provider → normalizeModelError → Manager(error.attempts) → Knowledge Engine(model_info)，
 * 同时验证公开响应与 sanitizeDetails 的安全边界。
 */

function adapterFor(id, complete) {
  return createProviderAdapter({
    id,
    label: id,
    kind: "custom",
    protocol: "openai-chat",
    model: `${id}-model`,
    provider: { name: id, isConfigured: () => true, complete },
    capabilities: { textChat: true, multiTurn: true, streaming: false, cancellation: true },
  });
}

function managerWith(list) {
  const registry = createModelRegistry({ primary: list[0], fallback: "" });
  for (const id of list) registry.register(adapterFor(id, async () => { throw new Error("unset"); }));
  return { registry };
}

/** 用一组按 id 抛错/成功的 Provider 构建 Manager。 */
function buildManager(behaviors) {
  const registry = createModelRegistry({ primary: Object.keys(behaviors)[0], fallback: "" });
  for (const [id, behavior] of Object.entries(behaviors)) {
    registry.register(adapterFor(id, behavior));
  }
  return createModelManager({ registry });
}

const messages = [{ role: "user", content: "hi" }];

test("单 Provider 单次失败：attempts 含 provider/code/status/category/retryAfterMs", async () => {
  const manager = buildManager({
    glm: async () => {
      throw new AppError("rate", ERROR_CODES.RATE_LIMITED, {
        provider: "glm", status: 429, details: { upstreamKind: "rate_limit", retryAfterMs: 1500 },
      });
    },
  });
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.code, ERROR_CODES.MODEL_UNAVAILABLE);
    assert.equal(Array.isArray(error.attempts), true);
    assert.equal(error.attempts.length, 1);
    const [attempt] = error.attempts;
    assert.equal(attempt.provider, "glm");
    assert.equal(attempt.code, "RATE_LIMITED");
    assert.equal(attempt.status, 429);
    assert.equal(attempt.category, "RATE_LIMITED");
    assert.equal(attempt.retryAfterMs, 1500);
    assert.equal(error.details.lastCategory, "RATE_LIMITED");
    assert.equal(error.details.lastRetryAfterMs, 1500);
    return true;
  });
});

test("多 Provider 依次失败：attempts 顺序与 details.codes 一致", async () => {
  const manager = buildManager({
    a: async () => { throw new AppError("auth", ERROR_CODES.INVALID_API_KEY, { provider: "a" }); },
    b: async () => { throw new AppError("quota", ERROR_CODES.QUOTA_EXCEEDED, { provider: "b", status: 429, details: { upstreamKind: "billing" } }); },
  });
  await assert.rejects(() => manager.complete({ messages, order: ["a", "b"] }), (error) => {
    assert.deepEqual(error.attempts.map((item) => item.provider), ["a", "b"]);
    assert.deepEqual(error.attempts.map((item) => item.category), ["AUTH_ERROR", "QUOTA_EXCEEDED"]);
    assert.equal(error.details.codes, "INVALID_API_KEY,QUOTA_EXCEEDED");
    assert.equal(error.details.categories, "AUTH_ERROR,QUOTA_EXCEEDED");
    return true;
  });
});

test("429 但上游无证据：归类为 UNKNOWN_RATE_OR_QUOTA，而不是额度不足", async () => {
  const manager = buildManager({
    glm: async () => {
      throw new AppError("429", ERROR_CODES.PROVIDER_HTTP_ERROR, { provider: "glm", status: 429 });
    },
  });
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.attempts[0].category, "UNKNOWN_RATE_OR_QUOTA");
    assert.equal(error.details.lastCode, "PROVIDER_HTTP_ERROR");
    return true;
  });
});

test("错误经过 normalizeModelError 后 attempts 仍可读取", async () => {
  const manager = buildManager({
    glm: async () => { throw new AppError("net", ERROR_CODES.NETWORK_ERROR, { provider: "glm" }); },
  });
  const error = await manager.complete({ messages }).then(() => null, (e) => e);
  const normalized = normalizeModelError(error);
  assert.equal(isAppError(normalized), true);
  assert.equal(normalized.attempts.length, 1);
  assert.equal(normalized.attempts[0].category, "NETWORK_ERROR");
});

test("Knowledge Engine 读取 attempts：model_info 含 failure_attempts 与 retry_after", async () => {
  const manager = buildManager({
    glm: async () => {
      throw new AppError("rate", ERROR_CODES.RATE_LIMITED, {
        provider: "glm", status: 429, details: { upstreamKind: "rate_limit", retryAfterMs: 2000 },
      });
    },
  });
  const registry = createModelRegistry({ primary: "glm", fallback: "" });
  void registry;
  const engine = createKnowledgeEngine({
    modelManager: manager,
    modelCenter: { listModels: () => [{ id: "glm", label: "GLM", kind: "glm", enabled: true, capabilities: { textChat: true } }], getDefaultId: () => "glm" },
    routingStore: { get: () => ({}) },
  });
  const error = await engine.analyzeContent({
    contentId: "c1", title: "t", url: "https://example.com/a", contentType: "article",
    content: "正文".repeat(60),
  }).then(() => null, (e) => e);
  assert.equal(error.code, ERROR_CODES.MODEL_UNAVAILABLE);
  assert.equal(Array.isArray(error.attempts), true);
  assert.equal(error.attempts[0].retryAfterMs, 2000);
});

test("公开响应不包含 attempts/details/堆栈", async () => {
  const manager = buildManager({
    glm: async () => { throw new AppError("auth", ERROR_CODES.INVALID_API_KEY, { provider: "glm", details: { upstreamCode: 401 } }); },
  });
  const error = await manager.complete({ messages }).then(() => null, (e) => e);
  const publicJson = toModelErrorJSON(error);
  const serialized = JSON.stringify(publicJson);
  assert.equal(serialized.includes("attempts"), false);
  assert.equal(serialized.includes("upstreamCode"), false);
  assert.equal(serialized.includes("stack"), false);
  assert.equal(typeof publicJson.code, "string");
  assert.equal(publicJson.status ?? null, null);
});

test("sanitizeDetails 仍拒绝数组、剔除密钥字段（安全职责未被削弱）", () => {
  const error = new AppError("x", ERROR_CODES.PROVIDER_HTTP_ERROR, {
    provider: "glm",
    status: 429,
    details: { status: 429, list: [1, 2], authorization: "Bearer abc", token: "t", reason: "empty_content" },
  });
  assert.deepEqual({ ...error.details }, { status: 429, reason: "empty_content" });
  assert.equal(error.toPublicJSON().details, undefined);
});

test("attempts 为冻结副本：外部修改不影响内部记录，且不超过尝试次数", async () => {
  const manager = buildManager({
    glm: async () => { throw new AppError("net", ERROR_CODES.NETWORK_ERROR, { provider: "glm" }); },
  });
  const error = await manager.complete({ messages }).then(() => null, (e) => e);
  assert.equal(Object.isFrozen(error.attempts), true);
  assert.equal(Object.isFrozen(error.attempts[0]), true);
  assert.equal(error.attempts.length, error.details.attemptCount);
});

test("取消不产生失败类别（attempts 为空、错误码为 CANCELLED）", async () => {
  const controller = new AbortController();
  const manager = buildManager({
    glm: async () => { throw new AppError("已取消", ERROR_CODES.CANCELLED, { provider: "glm" }); },
  });
  controller.abort();
  await assert.rejects(
    () => manager.complete({ messages, signal: controller.signal }),
    (error) => error.code === ERROR_CODES.CANCELLED,
  );
});
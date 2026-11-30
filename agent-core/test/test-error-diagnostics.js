import test from "node:test";
import assert from "node:assert/strict";

import {
  createModelManager, createModelRegistry, createProviderAdapter,
} from "../model-manager.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

/**
 * Model Manager 错误诊断测试：只验证“错误码 / HTTP 状态 / 类别”被保留，
 * 且不把请求头、密钥或正文写进错误对象。
 */

function build(providerImpl, { throwAt = "complete" } = {}) {
  const registry = createModelRegistry({ primary: "fake", fallback: "" });
  const adapter = createProviderAdapter({
    id: "fake",
    label: "Fake",
    kind: "custom",
    protocol: "openai-chat",
    model: "fake-model",
    provider: { name: "fake", isConfigured: () => true, ...providerImpl },
    capabilities: { textChat: true, multiTurn: true, streaming: false, cancellation: true },
  });
  registry.register(adapter);
  return createModelManager({ registry });
}

function failing(code, details = {}) {
  return {
    complete: async () => {
      const { status, ...rest } = details;
      throw new AppError(`fake ${code}`, code, { status, details: rest });
    },
  };
}
const HTTP_ERROR = ERROR_CODES.PROVIDER_HTTP_ERROR;
const INVALID_RESPONSE = ERROR_CODES.INVALID_RESPONSE;

const messages = [{ role: "user", content: "hi" }];

test("HTTP 401：保留状态码并归为 AUTH_ERROR", async () => {
  const manager = build(failing(HTTP_ERROR, { status: 401 }));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.code, "MODEL_UNAVAILABLE");
    assert.equal(error.attempts[0].status, 401);
    assert.equal(error.attempts[0].code, "PROVIDER_HTTP_ERROR");
    assert.equal(error.attempts[0].category, "AUTH_ERROR");
    assert.equal(error.details.lastCategory, "AUTH_ERROR");
    return true;
  });
});

test("HTTP 403：同样归为 AUTH_ERROR", async () => {
  const manager = build(failing(HTTP_ERROR, { status: 403 }));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.details.lastCategory, "AUTH_ERROR");
    assert.equal(error.details.lastStatus, 403);
    return true;
  });
});

test("HTTP 429（无上游错误码）：保留 UNKNOWN_RATE_OR_QUOTA，不强行判定额度不足", async () => {
  const manager = build(failing(HTTP_ERROR, { status: 429 }));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.details.lastCategory, "UNKNOWN_RATE_OR_QUOTA");
    assert.equal(error.details.lastStatus, 429);
    return true;
  });
});

test("HTTP 5xx：归为 PROVIDER_ERROR 并保留状态码", async () => {
  const manager = build(failing(HTTP_ERROR, { status: 503 }));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.details.lastCategory, "PROVIDER_ERROR");
    assert.equal(error.details.lastStatus, 503);
    return true;
  });
});

test("网络错误：归为 NETWORK_ERROR，无 HTTP 状态码", async () => {
  const manager = build(failing("NETWORK_ERROR"));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.details.lastCategory, "NETWORK_ERROR");
    assert.equal(error.details.lastStatus, null);
    return true;
  });
});

test("超时：归为 TIMEOUT", async () => {
  const manager = build(failing("TIMEOUT"));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.details.lastCategory, "TIMEOUT");
    return true;
  });
});

test("空响应：INVALID_RESPONSE + reason=empty_content 归为 EMPTY_RESPONSE", async () => {
  const manager = build({ complete: async () => ({ text: "   ", provider: "fake" }) });
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.code, "MODEL_UNAVAILABLE");
    assert.equal(error.attempts[0].code, "INVALID_RESPONSE");
    assert.equal(error.attempts[0].category, "EMPTY_RESPONSE");
    return true;
  });
});

test("响应非对象：归为 INVALID_RESPONSE", async () => {
  const manager = build({ complete: async () => null });
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.attempts[0].category, "INVALID_RESPONSE");
    return true;
  });
});

test("Provider 内部异常：归为 PROVIDER_ERROR", async () => {
  const manager = build(failing("INTERNAL_ERROR"));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.details.lastCategory, "PROVIDER_ERROR");
    return true;
  });
});

test("未配置 Key：AUTH_ERROR，且不调用 Provider", async () => {
  const calls = [];
  const registry = createModelRegistry({ primary: "fake", fallback: "" });
  registry.register(createProviderAdapter({
    id: "fake",
    label: "Fake",
    kind: "custom",
    protocol: "openai-chat",
    model: "fake-model",
    provider: {
      name: "fake",
      isConfigured: () => false,
      complete: async () => { calls.push(1); return { text: "ok" }; },
    },
    capabilities: { textChat: true, complete: true },
  }));
  const manager = createModelManager({ registry });
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    assert.equal(error.attempts?.[0]?.category || error.details.lastCategory, "AUTH_ERROR");
    return true;
  });
  assert.equal(calls.length, 0);
});

test("取消不被归类为失败：保持 CANCELLED", async () => {
  const controller = new AbortController();
  controller.abort();
  const manager = build(failing("PROVIDER_HTTP_ERROR", { status: 500 }));
  await assert.rejects(() => manager.complete({ messages, signal: controller.signal }), (error) => {
    assert.equal(error.code, "CANCELLED");
    return true;
  });
});

test("诊断信息不含请求头、密钥或正文", async () => {
  const manager = build(failing("PROVIDER_HTTP_ERROR", {
    status: 401,
    authorization: "Bearer sk-should-not-leak",
    cookie: "session=secret",
    body: "用户完整正文",
  }));
  await assert.rejects(() => manager.complete({ messages }), (error) => {
    const serialized = JSON.stringify(error.details || {});
    assert.ok(!serialized.includes("sk-should-not-leak"));
    assert.ok(!serialized.includes("session=secret"));
    assert.ok(!serialized.includes("用户完整正文"));
    assert.ok(!serialized.toLowerCase().includes("authorization"));
    return true;
  });
});
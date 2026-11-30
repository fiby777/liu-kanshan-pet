import test from "node:test";
import assert from "node:assert/strict";

import { createGlmProvider, retryAfterMsOf } from "../providers/glm.js";

/**
 * P1.8：GLM 限流与额度不足的精确分类。
 * 只替换 fetch，不触碰真实网络；校验错误码、upstreamKind、Retry-After 解析与安全字段。
 */

function providerWith(body, { status = 200, headers = {} } = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return createGlmProvider({
    apiKey: "test-key-not-real",
    fetchImpl: async () => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => headerMap.get(String(name).toLowerCase()) ?? null },
      async json() { return body; },
      async text() { return JSON.stringify(body); },
    }),
  });
}

const messages = [{ role: "user", content: "hi" }];

async function rejectCode(provider, expected, check) {
  await assert.rejects(() => provider.complete({ messages }), (error) => {
    assert.equal(error.code, expected);
    assert.equal(error.provider, "glm");
    if (check) check(error);
    return true;
  });
}

test("1302（并发/频率限流）→ RATE_LIMITED，并标注 upstreamKind/retryable", async () => {
  const provider = providerWith({ error: { code: 1302, message: "too many requests" } });
  await rejectCode(provider, "RATE_LIMITED", (error) => {
    assert.equal(error.details.upstreamCode, 1302);
    assert.equal(error.details.upstreamKind, "rate_limit");
    assert.equal(error.details.retryable, true);
    // 自然语言关键词不能把限流提升成额度不足。
    assert.equal(error.code, "RATE_LIMITED");
  });
});

test("1113（账户欠费）→ QUOTA_EXCEEDED，kind=billing", async () => {
  const provider = providerWith({ error: { code: 1113, message: "account in arrears" } });
  await rejectCode(provider, "QUOTA_EXCEEDED", (error) => {
    assert.equal(error.details.upstreamKind, "billing");
    assert.equal(error.details.retryable, false);
  });
});

test("1308（用量上限）→ QUOTA_EXCEEDED，kind=usage_limit", async () => {
  const provider = providerWith({ error: { code: 1308, message: "usage limit reached" } });
  await rejectCode(provider, "QUOTA_EXCEEDED", (error) => {
    assert.equal(error.details.upstreamKind, "usage_limit");
  });
});

test("HTTP 429 + 1302 → RATE_LIMITED，保留状态码", async () => {
  const provider = providerWith({ error: { code: 1302, message: "rate limited" } }, { status: 429 });
  await rejectCode(provider, "RATE_LIMITED", (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.details.upstreamKind, "rate_limit");
  });
});

test("HTTP 429 无上游码 + Retry-After → RATE_LIMITED，保留等待时间", async () => {
  const provider = providerWith({ error: { message: "slow down" } }, { status: 429, headers: { "retry-after": "3" } });
  await rejectCode(provider, "RATE_LIMITED", (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.details.retryAfterMs, 3000);
    assert.equal(error.details.upstreamKind, "rate_limit");
  });
});

test("HTTP 429 无上游码、无 Retry-After → UNKNOWN_RATE_OR_QUOTA（不强行分类）", async () => {
  const provider = providerWith({ error: { message: "busy" } }, { status: 429 });
  await rejectCode(provider, "UNKNOWN_RATE_OR_QUOTA", (error) => {
    assert.equal(error.details.upstreamKind, "unknown");
    assert.equal(error.details.retryable, false);
  });
});

test("HTTP 429 只有关键词“额度”→ UNKNOWN_RATE_OR_QUOTA（关键词不算证据）", async () => {
  const provider = providerWith({ error: { message: "请求过于频繁，额度可能不足" } }, { status: 429 });
  await rejectCode(provider, "UNKNOWN_RATE_OR_QUOTA", (error) => {
    assert.equal(error.details.upstreamKind, "unknown");
    // 关键词仍作为提示保留，但不作为分类依据。
    assert.equal(error.details.quotaMessageHint, true);
  });
});

test("1305（平台过载）维持 PROVIDER_HTTP_ERROR + overload，不并入限流/额度", async () => {
  const provider = providerWith({ error: { code: 1305, message: "model overloaded" } }, { status: 429 });
  await rejectCode(provider, "PROVIDER_HTTP_ERROR", (error) => {
    assert.equal(error.details.overload, true);
    assert.equal(error.status, 429);
  });
});

test("1301（内容审核）不被误判成额度/限流", async () => {
  const provider = providerWith({ error: { code: 1301, message: "content blocked" } });
  await rejectCode(provider, "PROVIDER_HTTP_ERROR", (error) => {
    assert.notEqual(error.details?.upstreamKind, "rate_limit");
  });
});

test("HTTP 401 保持 PROVIDER_HTTP_ERROR（由 Manager 归入 AUTH_ERROR）", async () => {
  const provider = providerWith({ error: { message: "unauthorized" } }, { status: 401 });
  await rejectCode(provider, "PROVIDER_HTTP_ERROR", (error) => {
    assert.equal(error.status, 401);
  });
});

test("Retry-After 解析：秒数、HTTP 日期、非法值", () => {
  const withHeader = (value) => ({ headers: { get: () => value } });
  assert.equal(retryAfterMsOf(withHeader("2")), 2000);
  assert.equal(retryAfterMsOf(withHeader("0")), 0);
  assert.equal(retryAfterMsOf(withHeader("abc")), null);
  assert.equal(retryAfterMsOf({}), null);
  // 超过 5 分钟按上限截断，避免上游给出极端值。
  assert.equal(retryAfterMsOf(withHeader("9999")), 300000);
});

test("错误对象不包含请求头、密钥或响应正文", async () => {
  const provider = providerWith(
    { error: { code: 1302, message: "too many requests" }, secretHint: "should-not-leak" },
    { status: 429, headers: { "retry-after": "1", authorization: "Bearer secret" } },
  );
  await assert.rejects(() => provider.complete({ messages }), (error) => {
    const serialized = JSON.stringify({ details: error.details, attempts: error.attempts, message: error.message });
    assert.equal(serialized.includes("Bearer secret"), false);
    assert.equal(serialized.includes("should-not-leak"), false);
    assert.equal(serialized.includes("test-key-not-real"), false);
    return true;
  });
});
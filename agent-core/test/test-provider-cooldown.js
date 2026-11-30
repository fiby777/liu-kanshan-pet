import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry, KNOWN_PROVIDER_IDS, sharedCooldownRegistry } from "../provider-cooldown.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 1_000_000) {
  let current = start;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

function rateLimited(retryAfterMs) {
  return new AppError("限流", ERROR_CODES.RATE_LIMITED, {
    provider: "glm",
    status: 429,
    details: { retryAfterMs, upstreamCode: 1302, upstreamKind: "rate_limit" },
  });
}

test("白名单包含 GLM 与知乎直答，但不含任意名称", () => {
  assert.deepEqual([...KNOWN_PROVIDER_IDS].sort(), ["glm", "zhihu"]);
});

test("A: 记录限流后可以查询到冷却与剩余时间", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const result = registry.record(rateLimited(20000), "glm");
  assert.ok(result.entry);
  assert.equal(registry.isCooling("glm"), true);
  const entry = registry.get("glm");
  assert.equal(entry.reason, ERROR_CODES.RATE_LIMITED);
  assert.ok(entry.untilMs > clock.now());
});

test("B: 不同 Provider 冷却互相隔离", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(20000), "glm");
  assert.equal(registry.isCooling("zhihu"), false);
  registry.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "zhihu" }), "zhihu");
  assert.equal(registry.get("zhihu").reason, ERROR_CODES.QUOTA_EXCEEDED);
  assert.equal(registry.get("glm").reason, ERROR_CODES.RATE_LIMITED);
});

test("C: 短冷却不覆盖仍在生效的长冷却", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED), "glm");
  const longUntil = registry.get("glm").untilMs;
  clock.advance(1000);
  registry.record(rateLimited(5000), "glm");
  assert.equal(registry.get("glm").untilMs, longUntil);
});

test("D: 冷却到期后查询返回 null（惰性恢复）", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(5000), "glm");
  assert.equal(registry.isCooling("glm"), true);
  clock.advance(5001);
  assert.equal(registry.isCooling("glm"), false);
  assert.equal(registry.get("glm"), null);
});

test("E: 未知 Provider 名不会写入冷却表", () => {
  const registry = createCooldownRegistry({ now: makeClock().now, defaults: DEFAULTS });
  const result = registry.record(rateLimited(20000), "evil-provider");
  assert.equal(result.entry, null);
  assert.equal(result.ignored, "unknown_provider");
  assert.equal(registry.snapshot().entries.length, 0);
  assert.equal(registry.isCooling("evil-provider"), false);
  assert.equal(registry.markSuccess("evil-provider"), false);
});

test("F: 不可冷却错误（取消/鉴权/网络/超时）不写冷却", () => {
  const registry = createCooldownRegistry({ now: makeClock().now, defaults: DEFAULTS });
  for (const code of [ERROR_CODES.CANCELLED, ERROR_CODES.AUTH_FAILED, ERROR_CODES.NETWORK_ERROR, ERROR_CODES.TIMEOUT]) {
    const result = registry.record(new AppError("x", code, { provider: "glm" }), "glm");
    assert.equal(result.entry, null, `${code} 不应冷却`);
  }
  assert.equal(registry.snapshot().entries.length, 0);
});

test("G: 成功调用会清除冷却", () => {
  const registry = createCooldownRegistry({ now: makeClock().now, defaults: DEFAULTS });
  registry.record(rateLimited(20000), "glm");
  assert.equal(registry.isCooling("glm"), true);
  assert.equal(registry.markSuccess("glm"), true);
  assert.equal(registry.isCooling("glm"), false);
});

test("H: 超长 Retry-After 被上限钳制", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(9_999_999), "glm");
  const entry = registry.get("glm");
  assert.ok(entry.durationMs <= DEFAULTS.maxCooldownMs);
});

test("I: 限流与额度是两个独立原因，未知类保留未知", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(20000), "glm");
  assert.equal(registry.get("glm").reason, ERROR_CODES.RATE_LIMITED);
  registry.clear("glm");
  registry.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED), "glm");
  assert.equal(registry.get("glm").reason, ERROR_CODES.QUOTA_EXCEEDED);
  registry.clear("glm");
  registry.record(new AppError("未知", ERROR_CODES.UNKNOWN_RATE_OR_QUOTA), "glm");
  assert.equal(registry.get("glm").reason, ERROR_CODES.UNKNOWN_RATE_OR_QUOTA);
});

test("J: snapshot 只含冷却元信息，不含请求内容", () => {
  const registry = createCooldownRegistry({ now: makeClock().now, defaults: DEFAULTS });
  registry.record(rateLimited(20000), "glm");
  const snapshot = registry.snapshot();
  assert.equal(snapshot.entries.length, 1);
  assert.deepEqual(Object.keys(snapshot.entries[0]).sort(), ["durationMs", "provider", "reason", "remainingMs", "source"]);
});

test("K: 共享注册表是单例且与独立注册表互不影响", () => {
  const isolated = createCooldownRegistry({ now: makeClock().now, defaults: DEFAULTS });
  isolated.record(rateLimited(20000), "glm");
  assert.equal(isolated.isCooling("glm"), true);
  assert.equal(sharedCooldownRegistry.isCooling("glm"), false);
});
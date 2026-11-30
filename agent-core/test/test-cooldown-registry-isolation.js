import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry, KNOWN_PROVIDER_IDS, COOLDOWN_CATEGORIES } from "../provider-cooldown.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 18_000_000) {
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

test("I-1 白名单：只接受已注册 Provider，未知字符串不建立冷却状态", () => {
  const registry = createCooldownRegistry({ defaults: DEFAULTS });
  assert.deepEqual([...KNOWN_PROVIDER_IDS], ["glm", "zhihu"]);
  const ignored = registry.record(rateLimited(5000), "spark");
  assert.equal(ignored.ignored, "unknown_provider");
  assert.equal(registry.isCooling("spark"), false);
  assert.equal(registry.snapshot().entries.some((item) => item.provider === "spark"), false);
  const gate = registry.beginCall("spark");
  assert.equal(gate.ok, true);
  assert.equal(gate.known, false);
  assert.equal(registry.endCall(gate, { success: true }), false, "未知 Provider 不参与许可管理");
});

test("I-2 Provider 隔离：GLM 冷却不影响知乎", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(5000), "glm");
  assert.equal(registry.isCooling("glm"), true);
  assert.equal(registry.isCooling("zhihu"), false);
  assert.equal(registry.beginCall("zhihu").ok, true);
});

test("I-3 冷却时长钳制：超过上限按上限计算", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const result = registry.record(rateLimited(999_999_999), "glm");
  assert.equal(result.entry.durationMs, 300_000);
  assert.equal(result.entry.source, "provider_header");
});

test("I-4 到期清理：冷却到期后 get() 返回 null，不残留旧条目", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(3000), "glm");
  clock.advance(3000);
  assert.equal(registry.get("glm"), null);
  assert.equal(registry.snapshot().entries.length, 0);
});

test("I-5 get() 返回副本：外部修改不影响内部状态", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(5000), "glm");
  const entry = registry.get("glm");
  entry.untilMs = 0;
  entry.durationMs = 1;
  entry.reason = "tampered";
  assert.equal(registry.isCooling("glm"), true);
  assert.equal(registry.get("glm").durationMs, 5000, "Retry-After 优先于类别默认值");
  assert.equal(registry.get("glm").reason, ERROR_CODES.RATE_LIMITED);
});

test("I-6 冷却条目冻结：调用者不能改写 record() 返回的对象", () => {
  const registry = createCooldownRegistry({ defaults: DEFAULTS });
  const { entry } = registry.record(rateLimited(5000), "glm");
  assert.equal(Object.isFrozen(entry), true);
  assert.throws(() => {
    "use strict";
    entry.untilMs = 0;
  }, TypeError);
  assert.equal(registry.isCooling("glm"), true);
});

test("I-7 snapshot 只含冷却元信息，且修改快照不影响内部", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(5000), "glm");
  const snapshot = registry.snapshot();
  assert.equal(snapshot.entries.length, 1);
  assert.equal(snapshot.entries[0].provider, "glm");
  const keys = Object.keys(snapshot.entries[0]).sort();
  assert.deepEqual(keys, ["durationMs", "provider", "reason", "remainingMs", "source"]);
  const serialized = JSON.stringify(snapshot);
  for (const forbidden of ["key", "authorization", "cookie", "content", "prompt", "messages"]) {
    assert.equal(serialized.toLowerCase().includes(forbidden), false, `快照泄漏 ${forbidden}`);
  }
  snapshot.entries[0].durationMs = 0;
  assert.equal(registry.isCooling("glm"), true);
  assert.equal(registry.get("glm").durationMs, 5000);
});

test("I-8 类别与持续时间来自统一策略（复用 cooldownForError）", () => {
  const registry = createCooldownRegistry({ defaults: DEFAULTS });
  const quota = registry.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm" }), "glm");
  assert.equal(quota.entry.source, "default_quota");
  assert.equal(quota.entry.durationMs, 60000);
  assert.equal(quota.entry.reason, ERROR_CODES.QUOTA_EXCEEDED);
  const unknown = registry.record(
    new AppError("未知 429", ERROR_CODES.UNKNOWN_RATE_OR_QUOTA, { provider: "zhihu", details: { upstreamKind: "unknown" } }),
    "zhihu",
  );
  assert.equal(unknown.entry.source, "default_unknown");
  assert.equal(unknown.entry.durationMs, 10000);
  assert.ok(Object.values(COOLDOWN_CATEGORIES).length >= 3);
});

test("I-9 clear() 显式清除：只按 Provider 清理", () => {
  const clock = makeClock();
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(5000), "glm");
  registry.record(rateLimited(5000), "zhihu");
  assert.equal(registry.clear("glm"), true);
  assert.equal(registry.isCooling("glm"), false);
  assert.equal(registry.isCooling("zhihu"), true);
  // 无参数 clear() 不是“清空全部”接口：显式返回 false，避免误以为可整体重置。
  assert.equal(registry.clear(), false);
  assert.equal(registry.isCooling("zhihu"), true);
  assert.equal(registry.clear("unknown"), false);
});

test("I-10 非冷却错误不建立冷却状态", () => {
  const registry = createCooldownRegistry({ defaults: DEFAULTS });
  const cancelled = registry.record(new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" }), "glm");
  assert.equal(cancelled.entry, null);
  const timeout = registry.record(new AppError("超时", ERROR_CODES.TIMEOUT, { provider: "zhihu" }), "zhihu");
  assert.equal(timeout.entry, null);
  assert.equal(registry.isCooling("glm"), false);
  assert.equal(registry.isCooling("zhihu"), false);
});
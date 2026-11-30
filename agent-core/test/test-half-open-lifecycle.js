import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry } from "../provider-cooldown.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 13_000_000) {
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

function openHalfOpen(clock, cooldown, provider = "glm") {
  cooldown.record(rateLimited(5000), provider);
  clock.advance(5001);
}

test("L1 探测成功：CLOSED，许可释放，后续正常放行", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  assert.equal(probe.ok, true);
  assert.equal(probe.probe, true);
  assert.equal(cooldown.endCall(probe, { success: true }), true);
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.halfOpenState("glm"), null);
  const next = cooldown.beginCall("glm");
  assert.equal(next.ok, true);
  assert.equal(next.probe, false, "恢复后不应再是探测请求");
});

test("L2 探测失败（可冷却错误）：重新 OPEN，许可释放", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  const recorded = cooldown.record(rateLimited(20000), "glm");
  cooldown.endCall(probe, { success: false });
  assert.equal(recorded.entry.reason, ERROR_CODES.RATE_LIMITED);
  assert.equal(cooldown.isCooling("glm"), true);
  const next = cooldown.beginCall("glm");
  assert.equal(next.ok, false);
  assert.equal(next.reason, "cooling");
  assert.equal(cooldown.halfOpenState("glm").probeActive, false);
});

test("L3 探测超时：不写冷却，许可释放，可重新竞争探测", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  const recorded = cooldown.record(new AppError("超时", ERROR_CODES.TIMEOUT), "glm");
  cooldown.endCall(probe, { success: false });
  assert.equal(recorded.ignored, "not_coolable");
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.halfOpenState("glm").probeActive, false);
  const again = cooldown.beginCall("glm");
  assert.equal(again.ok, true);
  assert.equal(again.probe, true, "超时后仍处于半开，需要重新探测");
});

test("L4 探测取消：许可释放、不写冷却、无虚假恢复", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  cooldown.record(new AppError("取消", ERROR_CODES.CANCELLED), "glm");
  cooldown.endCall(probe, { success: false });
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.halfOpenState("glm").probeActive, false, "不能把取消当成已恢复");
  const next = cooldown.beginCall("glm");
  assert.equal(next.probe, true, "取消后由下一个请求重新探测");
});

test("L5 探测期间 Provider 抛未分类异常：许可释放", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  try {
    throw new Error("boom");
  } catch {
    cooldown.endCall(probe, { success: false });
  }
  assert.equal(cooldown.halfOpenState("glm").probeActive, false);
});

test("L6 获得许可后任务提前退出：显式 endCall 释放", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  assert.equal(cooldown.beginCall("glm").reason, "half_open_busy");
  cooldown.endCall(probe, { success: false });
  assert.equal(cooldown.beginCall("glm").probe, true);
});

test("L7 重复 endCall 安全：第二次无副作用", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  assert.equal(cooldown.endCall(probe, { success: true }), true);
  assert.equal(cooldown.endCall(probe, { success: true }), false);
  assert.equal(cooldown.isCooling("glm"), false);
});

test("L8 未获得许可的 endCall 不会释放他人的探测许可", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  openHalfOpen(clock, cooldown);
  const probe = cooldown.beginCall("glm");
  const noPermit = { provider: "glm", known: true, probe: false, permitId: 999, ended: false };
  cooldown.endCall(noPermit, { success: true });
  assert.equal(cooldown.beginCall("glm").reason, "half_open_busy", "探测许可仍被真正持有");
  cooldown.endCall(probe, { success: false });
});

test("L9 普通请求成功不能结束他人探测许可", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const normal = cooldown.beginCall("glm"); // 正常状态取得
  assert.equal(normal.probe, false);
  cooldown.record(rateLimited(5000), "glm");
  clock.advance(5001);
  const probe = cooldown.beginCall("glm");
  assert.equal(probe.probe, true);
  cooldown.endCall(normal, { success: true }); // 迟到的普通请求结束
  assert.equal(cooldown.beginCall("glm").reason, "half_open_busy");
  cooldown.endCall(probe, { success: true });
});

test("L10 迟到的重复成功释放不会清除新冷却", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const probe = cooldown.beginCall("glm"); // 正常状态 token
  cooldown.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED), "glm");
  cooldown.endCall(probe, { success: true });
  assert.equal(cooldown.isCooling("glm"), true, "非探测 token 不清理冷却");
});
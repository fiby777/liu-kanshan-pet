import test from "node:test";
import assert from "node:assert/strict";

import {
  COOLDOWN_SOURCES, DEFAULT_COOLDOWNS, RETRY_AFTER_MAX_MS,
  cooldownForError, mergeCooldown, parseRetryAfterHeader, planRateLimitedWait, sleepWithSignal,
} from "../rate-limit-recovery.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const NOW = 1_700_000_000_000;

// A. Retry-After 解析

test("秒数格式：120 → 120000ms", () => {
  assert.equal(parseRetryAfterHeader("120", NOW), 120_000);
});

test("秒数 0：合法但为 0", () => {
  assert.equal(parseRetryAfterHeader("0", NOW), 0);
});

test("HTTP 日期格式：按相对时间换算", () => {
  const date = new Date(NOW + 30_000).toUTCString();
  const ms = parseRetryAfterHeader(date, NOW);
  assert.ok(Math.abs(ms - 30_000) <= 1000, `实际 ${ms}`);
});

test("缺失字段 → null（不伪造等待）", () => {
  assert.equal(parseRetryAfterHeader(null, NOW), null);
  assert.equal(parseRetryAfterHeader(undefined, NOW), null);
  assert.equal(parseRetryAfterHeader("   ", NOW), null);
});

test("非法字符串 → null", () => {
  assert.equal(parseRetryAfterHeader("soon", NOW), null);
  assert.equal(parseRetryAfterHeader("-5", NOW), null);
  assert.equal(parseRetryAfterHeader("1.5", NOW), null);
});

test("超大值被压到上限", () => {
  assert.equal(parseRetryAfterHeader("99999", NOW), RETRY_AFTER_MAX_MS);
});

test("过期日期 → 0（而不是负数）", () => {
  const date = new Date(NOW - 60_000).toUTCString();
  assert.equal(parseRetryAfterHeader(date, NOW), 0);
});

// B. 错误 → 冷却决策

test("额度不足：使用额度类默认冷却", () => {
  const decision = cooldownForError(
    new AppError("额度不足", ERROR_CODES.QUOTA_EXCEEDED),
    { now: NOW },
  );
  assert.equal(decision.cool, true);
  assert.equal(decision.durationMs, DEFAULT_COOLDOWNS.quotaCooldownMs);
  assert.equal(decision.source, COOLDOWN_SOURCES.DEFAULT_QUOTA);
  assert.equal(decision.untilMs, NOW + DEFAULT_COOLDOWNS.quotaCooldownMs);
});

test("限流 + 可信 Retry-After：优先使用头部时间", () => {
  const decision = cooldownForError(
    new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { retryAfterMs: 30_000 } }),
    { now: NOW },
  );
  assert.equal(decision.durationMs, 30_000);
  assert.equal(decision.source, COOLDOWN_SOURCES.PROVIDER_HEADER);
});

test("限流但无 Retry-After：使用限流默认冷却", () => {
  const decision = cooldownForError(
    new AppError("限流", ERROR_CODES.RATE_LIMITED),
    { now: NOW },
  );
  assert.equal(decision.durationMs, DEFAULT_COOLDOWNS.rateLimitCooldownMs);
  assert.equal(decision.source, COOLDOWN_SOURCES.DEFAULT_RATE_LIMIT);
});

test("未知限流/额度：保守短冷却", () => {
  const decision = cooldownForError(
    new AppError("未知", ERROR_CODES.UNKNOWN_RATE_OR_QUOTA),
    { now: NOW },
  );
  assert.equal(decision.durationMs, DEFAULT_COOLDOWNS.unknownRateCooldownMs);
  assert.equal(decision.source, COOLDOWN_SOURCES.DEFAULT_UNKNOWN);
});

test("取消不冷却", () => {
  assert.equal(cooldownForError(new AppError("取消", ERROR_CODES.CANCELLED), { now: NOW }).cool, false);
});

test("超时/网络/鉴权不进入冷却（保持原语义）", () => {
  for (const code of [ERROR_CODES.TIMEOUT, ERROR_CODES.NETWORK_ERROR, ERROR_CODES.INVALID_API_KEY]) {
    assert.equal(cooldownForError(new AppError("x", code), { now: NOW }).cool, false, code);
  }
});

test("异常大的 Retry-After 被硬上限截断", () => {
  const decision = cooldownForError(
    new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { retryAfterMs: 10 * 60 * 1000 } }),
    { now: NOW, defaults: { maxCooldownMs: 60_000 } },
  );
  assert.equal(decision.durationMs, 60_000);
});

// C. 合并：短冷却不得覆盖长冷却

test("合并保留更晚到期", () => {
  const longer = { untilMs: NOW + 60_000, durationMs: 60_000, source: "provider_header", reason: "RATE_LIMITED" };
  const shorter = { untilMs: NOW + 5_000, durationMs: 5_000, source: "provider_header", reason: "RATE_LIMITED" };
  assert.equal(mergeCooldown(longer, shorter), longer);
  assert.equal(mergeCooldown(shorter, longer), longer);
  assert.equal(mergeCooldown(null, longer), longer);
  assert.equal(mergeCooldown(longer, null), longer);
});

// D. 等待决策

test("等待时间在预算内才等待", () => {
  assert.deepEqual(planRateLimitedWait({ retryAfterMs: 300, remainingMs: 5000 }), {
    wait: true, waitMs: 300, reason: "within_budget",
  });
});

test("无 Retry-After 不等待", () => {
  assert.equal(planRateLimitedWait({ remainingMs: 5000 }).reason, "missing_retry_after");
});

test("等待超过单次上限不等待", () => {
  assert.equal(planRateLimitedWait({ retryAfterMs: 60_000, remainingMs: 90_000 }).reason, "wait_too_long");
});

test("等待超过剩余预算不等待", () => {
  assert.equal(planRateLimitedWait({ retryAfterMs: 4000, remainingMs: 1000 }).reason, "budget_exceeded");
});

test("已取消则不等待", () => {
  const controller = new AbortController();
  controller.abort();
  assert.equal(planRateLimitedWait({ retryAfterMs: 300, remainingMs: 5000, signal: controller.signal }).reason, "cancelled");
});

// E. 可取消等待

test("等待按时结束", async () => {
  const started = Date.now();
  await sleepWithSignal(20);
  assert.ok(Date.now() - started >= 15);
});

test("等待期间取消：立即以 CANCELLED 结束", async () => {
  const controller = new AbortController();
  const promise = sleepWithSignal(5000, { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, ERROR_CODES.CANCELLED);
    return true;
  });
});

test("已取消时立即拒绝，不启动定时器", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(sleepWithSignal(1000, { signal: controller.signal }), (error) => {
    assert.equal(error.code, ERROR_CODES.CANCELLED);
    return true;
  });
});
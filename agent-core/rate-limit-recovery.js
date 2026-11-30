/**
 * 阶段 40 P1.9：动态限流恢复与冷却决策（纯函数，便于测试）。
 *
 * 设计约束：
 * 1. 只做“决策计算”，不直接调用模型、不改 Provider 契约。
 * 2. Retry-After 只在“可信且合法”时使用；解析失败不得伪造等待时间。
 * 3. 所有时长都有硬上限，禁止异常值造成无限冷却。
 * 4. 取消（AbortSignal）优先于任何等待。
 */

import { AppError, ERROR_CODES } from "./providers/errors.js";

/** Retry-After 可接受的最大值（5 分钟），超过按上限处理。 */
export const RETRY_AFTER_MAX_MS = 5 * 60 * 1000;

/** 冷却状态来源，便于日志与测试断言。 */
export const COOLDOWN_SOURCES = Object.freeze({
  PROVIDER_HEADER: "provider_header",
  DEFAULT_QUOTA: "default_quota",
  DEFAULT_RATE_LIMIT: "default_rate_limit",
  DEFAULT_UNKNOWN: "default_unknown",
});

/** 各种冷却的默认值（可被 config 覆盖）。 */
export const DEFAULT_COOLDOWNS = Object.freeze({
  quotaCooldownMs: 60 * 1000,
  rateLimitCooldownMs: 15 * 1000,
  unknownRateCooldownMs: 10 * 1000,
  maxCooldownMs: RETRY_AFTER_MAX_MS,
});

function clampMs(value, min, max) {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * 解析 HTTP Retry-After 头。
 * 支持“秒数”与“HTTP 日期”两种合法形式；其余一律视为不可用（null）。
 * @param {unknown} value 头部原始值
 * @param {number} now 当前时间（用于日期形式的相对换算）
 * @returns {number|null} 毫秒；不可用返回 null
 */
export function parseRetryAfterHeader(value, now = Date.now()) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;

  if (/^\d+$/.test(text)) {
    const seconds = Number(text);
    if (!Number.isFinite(seconds)) return null;
    return clampMs(seconds * 1000, 0, RETRY_AFTER_MAX_MS);
  }

  // 只接受 RFC 7231 的三种 HTTP-date 形式；否则 Date.parse 会把 "-5"、"1.5"
  // 这类字符串当成 2001 年的日期，导致“非法值 → 0ms”的静默误判。
  const HTTP_DATE = /^(?:[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT|[A-Z][a-z]+, \d{2}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2}:\d{2} GMT|[A-Z][a-z]{2} [A-Z][a-z]{2} {1,2}\d{1,2} \d{2}:\d{2}:\d{2} \d{4})$/;
  if (!HTTP_DATE.test(text)) return null;
  const at = Date.parse(text);
  if (!Number.isFinite(at)) return null;
  return clampMs(at - now, 0, RETRY_AFTER_MAX_MS);
}

/**
 * 根据错误类别给出冷却决策。
 * @param {{code?: string, details?: object}} error
 * @param {{now?: number, defaults?: object}} options
 * @returns {{cool:boolean, durationMs?:number, untilMs?:number, source?:string, reason?:string}}
 */
export function cooldownForError(error, { now = Date.now(), defaults = {} } = {}) {
  const settings = { ...DEFAULT_COOLDOWNS, ...defaults };
  const code = error?.code;
  const details = error && typeof error.details === "object" && error.details ? error.details : {};

  // 取消不是 Provider 故障：绝不冷却（否则一次取消会误伤后续请求）。
  if (!code || code === ERROR_CODES.CANCELLED || code === ERROR_CODES.TIMEOUT) {
    return { cool: false, reason: code || "unknown" };
  }

  const headerMs = Number(details.retryAfterMs);
  const hasHeader = Number.isFinite(headerMs) && headerMs > 0;

  let durationMs;
  let source;
  if (code === ERROR_CODES.QUOTA_EXCEEDED) {
    durationMs = clampMs(settings.quotaCooldownMs, 0, settings.maxCooldownMs);
    source = COOLDOWN_SOURCES.DEFAULT_QUOTA;
  } else if (code === ERROR_CODES.RATE_LIMITED) {
    if (hasHeader) {
      durationMs = clampMs(headerMs, 0, settings.maxCooldownMs);
      source = COOLDOWN_SOURCES.PROVIDER_HEADER;
    } else {
      durationMs = clampMs(settings.rateLimitCooldownMs, 0, settings.maxCooldownMs);
      source = COOLDOWN_SOURCES.DEFAULT_RATE_LIMIT;
    }
  } else if (code === ERROR_CODES.UNKNOWN_RATE_OR_QUOTA) {
    if (hasHeader) {
      durationMs = clampMs(headerMs, 0, settings.maxCooldownMs);
      source = COOLDOWN_SOURCES.PROVIDER_HEADER;
    } else {
      durationMs = clampMs(settings.unknownRateCooldownMs, 0, settings.maxCooldownMs);
      source = COOLDOWN_SOURCES.DEFAULT_UNKNOWN;
    }
  } else {
    return { cool: false, reason: code };
  }

  if (durationMs <= 0) return { cool: false, reason: code };
  return { cool: true, durationMs, untilMs: now + durationMs, source, reason: code };
}

/**
 * 合并冷却：并发/连续错误时保留更晚的到期时间，短冷却不得覆盖长冷却。
 * @param {object|null} current
 * @param {object|null} next
 */
export function mergeCooldown(current, next) {
  if (!current) return next || null;
  if (!next) return current;
  if (next.untilMs > current.untilMs) return next;
  return current;
}

/**
 * 决定是否值得为一次限流等待。
 * 仅当等待时间“可信、有限、在任务剩余预算内”才等待。
 * @param {{retryAfterMs?:number, remainingMs?:number, maxWaitMs?:number, signal?:AbortSignal}} options
 */
export function planRateLimitedWait({
  retryAfterMs, remainingMs, maxWaitMs = 8000, signal,
} = {}) {
  if (signal?.aborted) return { wait: false, waitMs: 0, reason: "cancelled" };
  const waitMs = Number(retryAfterMs);
  if (!Number.isFinite(waitMs) || waitMs <= 0) {
    return { wait: false, waitMs: 0, reason: "missing_retry_after" };
  }
  if (waitMs > maxWaitMs) return { wait: false, waitMs: 0, reason: "wait_too_long" };
  const budget = Number(remainingMs);
  if (Number.isFinite(budget) && waitMs > budget) {
    return { wait: false, waitMs: 0, reason: "budget_exceeded" };
  }
  return { wait: true, waitMs: Math.round(waitMs), reason: "within_budget" };
}

/**
 * 可取消等待：abort 时立即以 CANCELLED 结束，并清掉定时器。
 * @param {number} ms
 * @param {{signal?:AbortSignal, setTimeoutImpl?:Function, clearTimeoutImpl?:Function}} options
 */
export function sleepWithSignal(ms, {
  signal, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout,
} = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AppError("请求已取消", ERROR_CODES.CANCELLED));
      return;
    }
    let timer = null;
    const onAbort = () => {
      if (timer) clearTimeoutImpl(timer);
      reject(new AppError("请求已取消", ERROR_CODES.CANCELLED));
    };
    timer = setTimeoutImpl(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}
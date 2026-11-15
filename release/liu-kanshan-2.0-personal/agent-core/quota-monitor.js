/**
 * 知乎额度监控。
 *
 * 规则（本阶段约定）：
 * 1. 成功查询后缓存 5 分钟，缓存期内不重复查询。
 * 2. 剩余次数 > 阈值（默认 50）→ 允许使用知乎。
 * 3. 剩余次数 <= 阈值 → 跳过知乎。
 * 4. 查询失败 → 允许尝试知乎（fail-open），但内部状态必须保持"未知"，
 *    绝不把失败伪装成"额度充足"。
 * 5. 失败也做短缓存（30 秒），避免短时间内反复打额度接口。
 * 6. 并发调用共享同一个进行中的查询 Promise。
 *
 * 时钟可通过 now 注入，测试不需要真的等 5 分钟。
 */

import { ZHIHU } from "./config.js";
import { AppError, ERROR_CODES, isAppError } from "./providers/errors.js";
import { getQuota as defaultGetQuota } from "./providers/zhihu.js";

/**
 * 创建额度监控实例。
 *
 * @param {{
 *   getQuota?: () => Promise<{ remaining: number }>,
 *   threshold?: number,
 *   cacheMs?: number,
 *   failureCacheMs?: number,
 *   now?: () => number,
 *   logger?: { warn?: (message: string, meta?: object) => void } | null,
 * }} [options]
 */
export function createQuotaMonitor(options = {}) {
  const {
    getQuota = defaultGetQuota,
    threshold = ZHIHU.quotaThreshold,
    cacheMs = ZHIHU.quotaCacheMs,
    failureCacheMs = ZHIHU.quotaFailureCacheMs,
    now = Date.now,
    logger = null,
  } = options;

  if (typeof getQuota !== "function") {
    throw new AppError("额度监控需要 getQuota 函数", ERROR_CODES.INTERNAL_ERROR);
  }

  /**
   * 缓存结构：
   * - status "ok"      查询成功，remaining 是真实数字
   * - status "unknown" 查询失败，remaining 必须为 null（未知，不猜测）
   */
  let cache = null;
  let inFlight = null;

  function isFresh(at) {
    return cache !== null && at < cache.expiresAt;
  }

  function decide(entry) {
    // 未知状态按 fail-open 放行，但调用方可通过 getStatus() 看到 status=unknown。
    return entry.status === "ok" ? entry.remaining > threshold : true;
  }

  async function query() {
    try {
      const quota = await getQuota();
      const rawRemaining = quota?.remaining;
      // 只接受数字或非空数字字符串；null / 缺失 / 布尔值都算"未知"，不能当成 0。
      const remaining =
        typeof rawRemaining === "number"
          ? rawRemaining
          : typeof rawRemaining === "string" && rawRemaining.trim() !== ""
            ? Number(rawRemaining)
            : Number.NaN;
      if (!Number.isFinite(remaining)) {
        throw new AppError("额度查询结果缺少数字类型的 remaining", ERROR_CODES.INVALID_RESPONSE, {
          provider: "zhihu",
        });
      }
      const checkedAt = now();
      cache = {
        status: "ok",
        remaining,
        checkedAt,
        expiresAt: checkedAt + cacheMs,
        errorCode: null,
      };
      return remaining > threshold;
    } catch (error) {
      const appError = isAppError(error)
        ? error
        : new AppError("额度查询失败", ERROR_CODES.INTERNAL_ERROR, {
            provider: "zhihu",
            cause: error,
          });
      const checkedAt = now();
      cache = {
        status: "unknown",
        remaining: null,
        checkedAt,
        expiresAt: checkedAt + failureCacheMs,
        errorCode: appError.code,
      };
      // 只记录 code 与 provider，不记录任何响应体或密钥。
      logger?.warn?.("知乎额度查询失败，按未知状态放行", {
        code: appError.code,
        provider: appError.provider,
      });
      return true;
    }
  }

  /**
   * 是否允许本次请求使用知乎。
   * @returns {Promise<boolean>}
   */
  async function shouldUseZhihu() {
    const current = now();
    if (isFresh(current)) return decide(cache);
    if (inFlight) return inFlight;

    const pending = query();
    inFlight = pending;
    try {
      return await pending;
    } finally {
      // 只有仍然是自己的 Promise 时才清空，避免并发场景误清。
      if (inFlight === pending) inFlight = null;
    }
  }

  /**
   * 只读状态，供日志、调试与测试使用。
   * 失败时 remaining 一定是 null，status 一定是 unknown。
   */
  function getStatus() {
    return {
      status: cache?.status ?? "unknown",
      remaining: cache?.status === "ok" ? cache.remaining : null,
      checkedAt: cache?.checkedAt ?? null,
      expiresAt: cache?.expiresAt ?? null,
      errorCode: cache?.errorCode ?? null,
      threshold,
      querying: inFlight !== null,
    };
  }

  return { shouldUseZhihu, getStatus };
}

/** 默认实例延迟创建，保证 dotenv 先加载。 */
let defaultMonitor = null;

function getDefaultMonitor() {
  if (!defaultMonitor) defaultMonitor = createQuotaMonitor();
  return defaultMonitor;
}

/** 生产环境统一出口。 */
export function shouldUseZhihu() {
  return getDefaultMonitor().shouldUseZhihu();
}

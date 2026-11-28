/**
 * 阶段四十 P1.6-B4：统一的来源获取统计。
 *
 * 目的：把“检索了几次、成功几次、被相关性丢掉几条、被配额拦下几条、查询不可用几次、
 * 最终有多少条来源进入/降级/拒绝”放在同一份可解释的计数里，覆盖初始检索与全部自适应轮次。
 *
 * 约定：
 *   - 只记计数，不记正文、不记 query 全文（query 由 searchAttempts 负责）。
 *   - sourceStats 是“任务级”累计值，每轮每次都往同一份里加，不覆盖。
 *   - 旧任务只有 searchTotal/webSearches 等历史字段时，按已知映射补齐可推导项，
 *     无法推导的项保持 null（显示“未记录”），不推测、不伪造成 0。
 */

export const SOURCE_STATS_VERSION = "source-stats-1.0";

export const SOURCE_STAT_KEYS = [
  "initialSearchCount",
  "adaptiveSearchCount",
  "totalSearchCount",
  "zhihuSearchCount",
  "webSearchCount",
  "successfulSearchCount",
  "failedSearchCount",
  "rejectedByRelevance",
  "rejectedByQuota",
  "queryUnavailableCount",
  "acceptedSourceCount",
  "degradedSourceCount",
  "rejectedSourceCount",
  "rawResults",
  "addedSources",
  // P1.6-C P0：首页深链发现的计数。候选数 ≠ 成功抓取数 ≠ 有效来源数。
  "linkDiscoveryAttemptCount",
  "linkCandidateCount",
  "linkFetchedCount",
  "linkAcceptedCount",
  "linkRejectedCount",
  "linkFailedCount",
];

/**
 * P1.6-C P0：记录一次首页深链发现。
 * - candidates：本次从首页 HTML 解析出的同域候选数（不是成功抓取数）
 * - fetched：实际发起抓取的候选数（消耗了网络配额）
 * - accepted：通过现有资格检查、替换进来源记录的数量
 * - rejected：抓到了但没通过内容形态/相关性/完整性检查
 * - failed：抓取失败（网络/安全/超时）
 * 失败与候选都不计入 addedSources，避免把“发现了链接”冒充“获得来源”。
 */
export function recordLinkDiscovery(stats, payload = {}) {
  const base = stats && typeof stats === "object" ? { ...stats } : zero();
  if (!Number.isFinite(Number(base.linkDiscoveryAttemptCount))) base.linkDiscoveryAttemptCount = 0;
  for (const key of ["linkCandidateCount", "linkFetchedCount", "linkAcceptedCount", "linkRejectedCount", "linkFailedCount"]) {
    if (!Number.isFinite(Number(base[key]))) base[key] = 0;
  }
  base.linkDiscoveryAttemptCount += Number(payload.attempted) || 0;
  base.linkCandidateCount += Number(payload.candidates) || 0;
  base.linkFetchedCount += Number(payload.fetched) || 0;
  base.linkAcceptedCount += Number(payload.accepted) || 0;
  base.linkRejectedCount += Number(payload.rejected) || 0;
  base.linkFailedCount += Number(payload.failed) || 0;
  return base;
}

/** 历史字段 → 新字段（只在旧任务里做等价映射）。 */
const LEGACY_MAP = {
  searchTotal: "totalSearchCount",
  webSearches: "webSearchCount",
  zhihuSearches: "zhihuSearchCount",
  webFailed: "failedSearchCount",
  rejectedByQuota: "rejectedByQuota",
  rawResults: "rawResults",
  addedSources: "addedSources",
};

function zero() {
  const out = { version: SOURCE_STATS_VERSION };
  for (const key of SOURCE_STAT_KEYS) out[key] = 0;
  return out;
}

/**
 * 归一化一份统计：新字段原样保留，历史字段按映射补齐，缺失一律 null。
 * @param {object|null} raw
 * @returns {object|null} 没有可识别内容时返回 null，表示“未记录”
 */
export function normalizeSourceStats(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = { version: String(raw.version || (raw.initialSearchCount !== undefined ? SOURCE_STATS_VERSION : "legacy")) };
  let seen = false;
  for (const key of SOURCE_STAT_KEYS) {
    const value = raw[key];
    if (Number.isFinite(Number(value)) && value !== null && value !== undefined) {
      out[key] = Number(value);
      seen = true;
    } else {
      out[key] = null;
    }
  }
  for (const [legacy, target] of Object.entries(LEGACY_MAP)) {
    if (out[target] !== null) continue;
    const value = raw[legacy];
    if (Number.isFinite(Number(value)) && value !== null && value !== undefined) {
      out[target] = Number(value);
      seen = true;
    }
  }
  if (!seen) return null;
  // 可推导量：只在两个分量都已知时才计算，避免拿 0 冒充历史数据。
  if (out.totalSearchCount === null && out.zhihuSearchCount !== null && out.webSearchCount !== null) {
    out.totalSearchCount = out.zhihuSearchCount + out.webSearchCount;
  }
  if (out.successfulSearchCount === null && out.totalSearchCount !== null && out.failedSearchCount !== null) {
    out.successfulSearchCount = Math.max(0, out.totalSearchCount - out.failedSearchCount);
  }
  if (out.initialSearchCount === null && out.adaptiveSearchCount !== null && out.totalSearchCount !== null) {
    out.initialSearchCount = Math.max(0, out.totalSearchCount - out.adaptiveSearchCount);
  }
  if (out.adaptiveSearchCount === null && out.initialSearchCount !== null && out.totalSearchCount !== null) {
    out.adaptiveSearchCount = Math.max(0, out.totalSearchCount - out.initialSearchCount);
  }
  return out;
}

/** 新建一份全零统计（任务开始/第一次检索时调用）。 */
export function emptySourceStats() {
  return zero();
}

function pickStats(raw) {
  return normalizeSourceStats(raw) || zero();
}

/**
 * 记一次检索。
 * @param {object} stats 现有统计（可为 null）
 * @param {object} event {phase:"initial"|"adaptive", provider:"web"|"zhihu", returned, added,
 *   relevanceRejected, quotaRejected, failed, queryUnavailable}
 */
export function recordSearch(stats, event = {}) {
  const next = { ...pickStats(stats) };
  const phase = event.phase === "adaptive" ? "adaptive" : "initial";
  if (event.queryUnavailable) {
    next.queryUnavailableCount = Number(next.queryUnavailableCount || 0) + 1;
    return next;
  }
  next.totalSearchCount = Number(next.totalSearchCount || 0) + 1;
  if (phase === "adaptive") next.adaptiveSearchCount = Number(next.adaptiveSearchCount || 0) + 1;
  else next.initialSearchCount = Number(next.initialSearchCount || 0) + 1;
  if (event.provider === "web") next.webSearchCount = Number(next.webSearchCount || 0) + 1;
  else if (event.provider === "zhihu") next.zhihuSearchCount = Number(next.zhihuSearchCount || 0) + 1;
  if (event.failed) next.failedSearchCount = Number(next.failedSearchCount || 0) + 1;
  next.successfulSearchCount = Math.max(0, Number(next.totalSearchCount || 0) - Number(next.failedSearchCount || 0));
  next.rawResults = Number(next.rawResults || 0) + (Number(event.returned) || 0);
  next.addedSources = Number(next.addedSources || 0) + (Number(event.added) || 0);
  next.rejectedByRelevance = Number(next.rejectedByRelevance || 0) + (Number(event.relevanceRejected) || 0);
  next.rejectedByQuota = Number(next.rejectedByQuota || 0) + (Number(event.quotaRejected) || 0);
  return next;
}

/** 记一条来源的最终去向：进入分析 / 降级 / 拒绝。 */
export function recordSourceOutcome(stats, outcome, count = 1) {
  const next = { ...pickStats(stats) };
  const key = outcome === "accepted"
    ? "acceptedSourceCount"
    : outcome === "degraded"
      ? "degradedSourceCount"
      : outcome === "rejected"
        ? "rejectedSourceCount"
        : null;
  if (!key) return next;
  next[key] = Number(next[key] || 0) + Math.max(0, Number(count) || 0);
  return next;
}

/** 哪些不合格原因算“降级保留”，哪些算“拒绝使用”。 */
export const DEGRADED_REASONS = new Set(["low_relevance", "relevance_uncertain", "summary_only"]);
export const REJECTED_REASONS = new Set([
  "irrelevant",
  "content_kind_dictionary",
  "content_kind_encyclopedia",
  "content_kind_navigation",
  "content_kind_homepage",
  "too_short",
  "content_failed",
]);

export function outcomeOfReason(reason) {
  if (DEGRADED_REASONS.has(reason)) return "degraded";
  if (REJECTED_REASONS.has(reason)) return "rejected";
  return null;
}
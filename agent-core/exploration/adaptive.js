/**
 * 自适应补充搜索的纯计划器（P1-4）。
 *
 * 真正的搜索仍由 Research executor 调用现有工具；这里只决定：
 * 是否继续、补什么、用什么来源、为什么停，以及这一轮的收益账本。
 * 预算沿用 ADAPTIVE_LIMITS 与 executor 的 toolCalls/maxToolCalls，不放宽。
 */
import { normalizeGap } from "./schema.js";
import { isUsableQuery } from "./gaps.js";
import { planSourceRound } from "./sources.js";

export const ADAPTIVE_LIMITS = Object.freeze({
  maxRounds: 3,
  maxSearchesPerRound: 3,
  maxTotalSearches: 6,
  maxNewQueriesPerRound: 3,
});

/** 停止原因：必须区分“预算耗尽/超时”与“研究已充分”。 */
export const STOP_REASONS = Object.freeze([
  "question_covered",
  "key_evidence_sufficient",
  "no_new_value",
  "source_quota_exhausted",
  "marginal_benefit_low",
  "budget_exhausted",
  "max_rounds",
  "timeout",
  "cancelled",
  "tool_unavailable",
  "no_new_queries",
  "only_blocked_gaps",
  "query_unavailable",
]);

function normalizeQuery(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 200);
}

function grams(value) {
  const text = normalizeQuery(value).toLowerCase().replace(/[\s，。；、,.!?：:；;（）()\-—]/g, "");
  const set = new Set();
  for (let i = 0; i < text.length - 1; i += 1) set.add(text.slice(i, i + 2));
  return set;
}

export function querySimilarity(left, right) {
  const a = grams(left);
  const b = grams(right);
  if (!a.size || !b.size) return normalizeQuery(left).toLowerCase() === normalizeQuery(right).toLowerCase() ? 1 : 0;
  let hit = 0;
  for (const gram of a) if (b.has(gram)) hit += 1;
  return hit / Math.min(a.size, b.size);
}

/** 轻微换词不算新查询：相似度 ≥0.75 视为近重复。 */
export function isNearDuplicateQuery(query, usedQueries = [], threshold = 0.75) {
  const normalized = normalizeQuery(query).toLowerCase();
  for (const used of usedQueries) {
    const other = normalizeQuery(used).toLowerCase();
    if (!other) continue;
    if (other === normalized) return true;
    if (querySimilarity(normalized, other) >= threshold) return true;
  }
  return false;
}

/**
 * 规划下一轮。返回 reason 使用 STOP_REASONS 中的取值。
 * budget.toolCalls / budget.maxToolCalls 来自 executor 的实际调用计数。
 */
export function planAdaptiveRound({
  round = 0,
  gaps = [],
  history = [],
  initialQueries = [],
  researchType = {},
  limits = {},
  budget = {},
  elapsedMs = 0,
  maxElapsedMs = 0,
  cancelled = false,
  toolUnavailable = false,
} = {}) {
  const config = { ...ADAPTIVE_LIMITS, ...limits };
  if (cancelled) return { action: "stop", reason: "cancelled", queries: [], queryPlan: [], gaps: [], budget };
  if (toolUnavailable) return { action: "stop", reason: "tool_unavailable", queries: [], queryPlan: [], gaps: [], budget };
  if (maxElapsedMs > 0 && elapsedMs >= maxElapsedMs) {
    return { action: "stop", reason: "timeout", queries: [], queryPlan: [], gaps: [], budget };
  }
  if (Number.isFinite(Number(budget.maxToolCalls)) && Number(budget.toolCalls || 0) >= Number(budget.maxToolCalls)) {
    return { action: "stop", reason: "budget_exhausted", queries: [], queryPlan: [], gaps: [], budget };
  }
  if (round >= config.maxRounds) {
    return { action: "stop", reason: "max_rounds", queries: [], queryPlan: [], gaps: [], budget };
  }

  const usedQueriesForDiagnostics = [
    ...(history || []).flatMap((entry) => entry.queries || []),
    ...(initialQueries || []),
  ];
  const plan = planSourceRound({ round, gaps, history, initialQueries, researchType, limits: config });
  if (plan.action !== "search") {
    // P1.6-B1：planSourceRound 自己会在“没有可用查询”时返回 no_new_queries。
    // 这里区分三种真实原因：缺口受限（blocked）、有缺口但没有可执行查询（query_unavailable）、
    // 以及所有查询都与历史近义（no_new_queries）。
    const openGaps = (gaps || []).filter((gap) => gap && gap.status !== "resolved");
    const usableGaps = openGaps.filter((gap) => (gap.queryCandidates || []).some((query) => isUsableQuery(query)));
    const reason = plan.reason === "no_new_queries" && openGaps.length > 0 && !usableGaps.length
      ? "query_unavailable"
      : plan.reason;
    // P1.7-C P0-1：规划阶段就被去重集合拦下时，也要给出可诊断的重复原因。
    const duplicates = [];
    for (const item of openGaps) {
      for (const candidate of item.queryCandidates || []) {
        if (!isUsableQuery(candidate) || duplicates.length >= 10) continue;
        if (!isNearDuplicateQuery(candidate, usedQueriesForDiagnostics)) continue;
        const best = usedQueriesForDiagnostics
          .map((query) => ({ query, similarity: querySimilarity(candidate, query) }))
          .filter((row) => row.similarity >= 0.75)
          .sort((left, right) => right.similarity - left.similarity)[0];
        duplicates.push({
          query: candidate,
          normalized: String(candidate || "").replace(/\s+/g, " ").trim(),
          reason: "near_duplicate_query",
          duplicateOf: best ? best.query : "",
        });
      }
    }
    return { ...plan, reason, duplicates, budget, gaps: plan.gaps || [] };
  }

  // P1.7-C P0-1：去重集合 = 已完成轮次 + 初始检索真实执行过的查询。
  const usedQueries = [
    ...(history || []).flatMap((entry) => entry.queries || []),
    ...(initialQueries || []),
  ];
  const planned = plan.queryPlan || [];
  // P1.6-B1：只由泛词/占位词组成的查询不得进入搜索；这类缺口是“查询不可用”，不是搜索失败。
  const usable = planned.filter((item) => isUsableQuery(item.query));
  const unusable = planned.length - usable.length;
  const filtered = [];
  const duplicates = [];
  for (const item of usable) {
    if (filtered.length >= config.maxSearchesPerRound) break;
    const pool = [...usedQueries, ...filtered.map((row) => row.query)];
    if (isNearDuplicateQuery(item.query, pool)) {
      // P1.7-C P0-1：保留诊断信息（不含正文、不含敏感数据）。
      duplicates.push({
        query: item.query,
        normalized: String(item.query || "").replace(/\s+/g, " ").trim(),
        reason: "near_duplicate_query",
        duplicateOf: pool
          .map((candidate) => ({ query: candidate, similarity: querySimilarity(item.query, candidate) }))
          .filter((row) => row.similarity >= 0.75)
          .sort((left, right) => right.similarity - left.similarity)
          .slice(0, 1)
          .map((row) => row.query)[0] || "",
      });
      continue;
    }
    filtered.push(item);
  }
  if (!filtered.length) {
    // 全部可执行查询都与历史近义 → 没有新的检索问题；无可用查询 → 查询不可用；无候选才算缺口受限。
    const hadCandidates = usable.length > 0;
    const reason = hadCandidates ? "no_new_queries" : (unusable > 0 ? "query_unavailable" : "only_blocked_gaps");
    return {
      action: "stop",
      reason,
      queries: [],
      queryPlan: [],
      duplicates,
      gaps: plan.gaps || [],
      budget,
    };
  }
  return {
    action: "search",
    reason: "knowledge_gaps",
    round: round + 1,
    queries: filtered.map((item) => item.query),
    queryPlan: filtered,
    duplicates,
    gaps: plan.gaps || [],
    budget,
  };
}

/** 一轮结束后的账本：新增独立来源、新证据、缺口消解、质量变化。 */
export function evaluateRound({
  round = 1,
  before = {},
  after = {},
  gapIdsBefore = [],
  gapIdsAfter = [],
  elapsedMs = 0,
  failureReasons = [],
} = {}) {
  const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const sourcesBefore = num(before.sources);
  const sourcesAfter = num(after.sources);
  const evidenceBefore = num(before.evidence);
  const evidenceAfter = num(after.evidence);
  const independentBefore = num(before.independent);
  const independentAfter = num(after.independent);
  const qualityBefore = before.quality == null ? null : num(before.quality);
  const qualityAfter = after.quality == null ? null : num(after.quality);
  const resolvedGapIds = gapIdsBefore.filter((id) => !gapIdsAfter.includes(id));
  const unresolvedGapIds = gapIdsAfter;
  const qualityDelta = qualityBefore == null || qualityAfter == null ? null : Math.round(qualityAfter - qualityBefore);
  const newIndependentSources = Math.max(0, independentAfter - independentBefore);
  const newEvidence = Math.max(0, evidenceAfter - evidenceBefore);
  const marginalBenefit = (() => {
    if (!newIndependentSources && !newEvidence) return 0;
    if (qualityDelta == null) return newEvidence ? 0.5 : 0.4;
    if (qualityDelta <= 0) return newEvidence ? 0.35 : 0.2;
    return Math.min(1, 0.4 + qualityDelta / 100 + (newEvidence ? 0.2 : 0));
  })();
  return {
    round,
    newSources: Math.max(0, sourcesAfter - sourcesBefore),
    newIndependentSources,
    newEvidence,
    qualityBefore,
    qualityAfter,
    qualityDelta,
    resolvedGapIds,
    unresolvedGapIds,
    independentSources: independentAfter,
    elapsedMs,
    failureReasons: (failureReasons || []).slice(0, 6),
    marginalBenefit: Math.round(marginalBenefit * 100) / 100,
  };
}

/**
 * 一轮之后是否继续。只有“研究确实已充分”才允许用 question_covered /
 * key_evidence_sufficient；预算与超时单独记录，不能描述成“研究已充分”。
 */
export function decideAfterRound({
  round = 1,
  maxRounds = ADAPTIVE_LIMITS.maxRounds,
  newIndependentSources = 0,
  newEvidence = 0,
  qualityDelta = null,
  qualityAfter = null,
  unresolvedHighPriority = 0,
  budgetExhausted = false,
  elapsedMs = 0,
  maxElapsedMs = 0,
  cancelled = false,
  toolUnavailable = false,
  quotaBlocked = false,
} = {}) {
  if (cancelled) return { stop: true, reason: "cancelled", marginalBenefit: 0 };
  if (toolUnavailable) return { stop: true, reason: "tool_unavailable", marginalBenefit: 0 };
  if (maxElapsedMs > 0 && elapsedMs >= maxElapsedMs) return { stop: true, reason: "timeout", marginalBenefit: 0 };
  if (budgetExhausted) return { stop: true, reason: "budget_exhausted", marginalBenefit: 0 };
  if (round >= maxRounds) return { stop: true, reason: "max_rounds", marginalBenefit: 0 };
  if (!newIndependentSources && !newEvidence && quotaBlocked) {
    // 有相关结果但被来源配额拦下：这是“没位置”，不是“搜不到”，必须区分。
    return { stop: true, reason: "source_quota_exhausted", marginalBenefit: 0 };
  }
  if (!newIndependentSources && !newEvidence) return { stop: true, reason: "no_new_value", marginalBenefit: 0 };
  if (Number.isFinite(qualityDelta) && qualityDelta <= 0 && !newEvidence) {
    return { stop: true, reason: "marginal_benefit_low", marginalBenefit: 0.2 };
  }
  if (!unresolvedHighPriority && Number.isFinite(qualityAfter) && qualityAfter >= 70) {
    return { stop: true, reason: "key_evidence_sufficient", marginalBenefit: 0.6 };
  }
  if (!unresolvedHighPriority && Number.isFinite(qualityAfter) && qualityAfter >= 60 && newEvidence > 0) {
    return { stop: true, reason: "question_covered", marginalBenefit: 0.6 };
  }
  return { stop: false, reason: "", marginalBenefit: null };
}

/**
 * P1.5-C：自适应正向收益判定（六条同时满足才算 positive）。
 * 未满足的条件写进 unmet，不做推断式加分。
 */
export function judgePositiveEffect(round = {}) {
  const unmet = [];
  if (!(Number(round.searchCount || round.searches || 0) > 0)) unmet.push("no_search");
  if (!(Number(round.newSources || 0) >= 1 || Number(round.newEvidence || 0) >= 1)) unmet.push("no_new_source_or_evidence");
  if (!(Number(round.newIndependentSources || 0) >= 1 || Number(round.newEvidence || 0) >= 1)) unmet.push("no_clear_increment");
  const resolved = Array.isArray(round.resolvedGapIds) ? round.resolvedGapIds.length : 0;
  if (resolved < 1) unmet.push("no_gap_resolved");
  if (round.sourceQualityDropped === true) unmet.push("source_quality_dropped");
  if (round.duplicateOnly === true) unmet.push("duplicate_only");
  return { positive: unmet.length === 0, unmet };
}

/* ---------- 兼容旧接口（P0-3 之前的调用方与测试） ---------- */

export function planNextRound({ round = 0, gaps = [], history = [], limits = ADAPTIVE_LIMITS } = {}) {
  const config = { ...ADAPTIVE_LIMITS, ...limits };
  if (round >= config.maxRounds) return { action: "stop", reason: "max_rounds", queries: [], gaps: [] };
  const used = new Set((history || []).flatMap((entry) => (entry.queries || []).map((query) => normalizeQuery(query).toLowerCase())));
  const totalSearches = (history || []).reduce((sum, entry) => sum + (entry.searchCount || 0), 0);
  if (totalSearches >= config.maxTotalSearches) return { action: "stop", reason: "search_budget", queries: [], gaps: [] };
  const candidates = [];
  const selectedGaps = [];
  const blocked = [];
  for (const raw of gaps) {
    const gap = normalizeGap(raw);
    if (gap.blockedReason) {
      blocked.push(gap);
      continue;
    }
    for (const query of gap.queryCandidates || []) {
      const normalized = normalizeQuery(query);
      if (!normalized || used.has(normalized.toLowerCase())) continue;
      if (isNearDuplicateQuery(normalized, [...used, ...candidates])) continue;
      candidates.push(normalized);
      selectedGaps.push(gap);
      break;
    }
    if (candidates.length >= config.maxNewQueriesPerRound) break;
  }
  const queries = candidates.slice(0, Math.min(config.maxSearchesPerRound, config.maxNewQueriesPerRound));
  if (!queries.length) {
    return { action: "stop", reason: blocked.length ? "only_blocked_gaps" : "no_new_queries", queries: [], gaps: blocked };
  }
  return { action: "search", reason: "knowledge_gaps", queries, gaps: selectedGaps.slice(0, queries.length), round: round + 1 };
}

export function shouldStopAfterRound({ round, maxRounds = 3, newViewpoints = 0, newEvidence = 0, unresolvedConflicts = 0 } = {}) {
  if (round >= maxRounds) return { stop: true, reason: "max_rounds" };
  if (newViewpoints === 0 && newEvidence === 0) return { stop: true, reason: "low_return" };
  if (unresolvedConflicts === 0 && newViewpoints > 0) return { stop: true, reason: "conflicts_resolved_or_absent" };
  return { stop: false, reason: "" };
}
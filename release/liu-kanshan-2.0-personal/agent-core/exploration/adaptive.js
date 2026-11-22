/**
 * 自适应补充搜索的纯计划器。
 * 真正的搜索仍由 Research executor 调用现有工具；这里只决定“是否补充、补什么、为什么停”。
 */
import { normalizeGap } from "./schema.js";

export const ADAPTIVE_LIMITS = Object.freeze({
  maxRounds: 3,
  maxSearchesPerRound: 3,
  maxTotalSearches: 6,
  maxNewQueriesPerRound: 3,
});

function normalizeQuery(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function planNextRound({
  round = 0,
  gaps = [],
  history = [],
  limits = ADAPTIVE_LIMITS,
} = {}) {
  const config = { ...ADAPTIVE_LIMITS, ...limits };
  if (round >= config.maxRounds) {
    return { action: "stop", reason: "max_rounds", queries: [], gaps: [] };
  }
  const used = new Set(
    (history || []).flatMap((entry) => (entry.queries || []).map((query) => normalizeQuery(query).toLowerCase()))
  );
  const totalSearches = (history || []).reduce((sum, entry) => sum + (entry.searchCount || 0), 0);
  if (totalSearches >= config.maxTotalSearches) {
    return { action: "stop", reason: "search_budget", queries: [], gaps: [] };
  }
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
      if (candidates.some((item) => item.toLowerCase() === normalized.toLowerCase())) continue;
      candidates.push(normalized);
      selectedGaps.push(gap);
      break;
    }
    if (candidates.length >= config.maxNewQueriesPerRound) break;
  }
  const queries = candidates.slice(0, Math.min(config.maxSearchesPerRound, config.maxNewQueriesPerRound));
  if (!queries.length) {
    return {
      action: "stop",
      reason: blocked.length ? "only_blocked_gaps" : "no_new_queries",
      queries: [],
      gaps: blocked,
    };
  }
  return {
    action: "search",
    reason: "knowledge_gaps",
    queries,
    gaps: selectedGaps.slice(0, queries.length),
    round: round + 1,
  };
}

export function shouldStopAfterRound({ round, maxRounds = 3, newViewpoints = 0, newEvidence = 0, unresolvedConflicts = 0 } = {}) {
  if (round >= maxRounds) return { stop: true, reason: "max_rounds" };
  if (newViewpoints === 0 && newEvidence === 0) return { stop: true, reason: "low_return" };
  if (unresolvedConflicts === 0 && newViewpoints > 0) return { stop: true, reason: "conflicts_resolved_or_absent" };
  return { stop: false, reason: "" };
}

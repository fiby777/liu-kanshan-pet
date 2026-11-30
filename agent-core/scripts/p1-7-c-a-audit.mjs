/**
 * P1.7-C-A 只读审计脚本：验证“自适应查询与初始查询重复”假设。
 * 不写任务、不调用模型、不访问网络；只调用纯函数。
 */
import { planAdaptiveRound, judgePositiveEffect, isNearDuplicateQuery, querySimilarity } from "../exploration/adaptive.js";
import { planSourceRound } from "../exploration/sources.js";

function similarity(a, b) {
  const grams = (value) => {
    const text = String(value || "").toLowerCase().replace(/\s+/g, "");
    const out = new Set();
    for (let index = 0; index < text.length - 1; index += 1) out.add(text.slice(index, index + 2));
    return out;
  };
  const left = grams(a);
  const right = grams(b);
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const gram of left) if (right.has(gram)) overlap += 1;
  return Number((overlap / Math.min(left.size, right.size)).toFixed(3));
}

const initialQueries = [
  "Node js 的模块解析机制 官方 文档",
  "Node.js 的模块解析机制（CommonJS 与 ESM）官方说明 当前主流技术路线和架构由哪些部分组成",
  "Node.js 的模块解析机制（CommonJS 与 ESM）官方说明 工具调用、记忆、规划或执行机制分别如何工作",
];

const gaps = [
  {
    id: "gap_1kj1hza",
    type: "single_source",
    description: "观点只有单一来源支持",
    preferredSource: "web",
    queryCandidates: ["Node js 的模块解析机制 不同观点"],
    priority: "medium",
    confidence: 0.8,
  },
];

// 1) 只有自适应历史时的规划结果（真实运行即此路径：round 1 历史为空）
const noHistory = planSourceRound({ round: 0, gaps, history: [], researchType: { type: "technology" }, limits: {} });

// 2) 若把初始查询放进 history，规划器是否还会发同样的问题
const withInitial = planSourceRound({
  round: 0,
  gaps,
  history: [{ queries: initialQueries, searchCount: initialQueries.length }],
  researchType: { type: "technology" },
  limits: {},
});

// 3) 完整规划器（planAdaptiveRound）在 round 1 的行为
const planned = planAdaptiveRound({
  round: 0,
  gaps,
  history: [],
  researchType: { type: "technology" },
  limits: {},
  budget: { toolCalls: 5, maxToolCalls: 32 },
  elapsedMs: 0,
  maxElapsedMs: 600000,
});

const roundQuery = (planned.queryPlan || [])[0]?.query || "";
const comparisons = initialQueries.map((query) => ({ initial: query, similarity: similarity(roundQuery, query) }));

console.log(JSON.stringify({
  roundQuery,
  similarityVsInitial: comparisons,
  maxSimilarity: Math.max(...comparisons.map((row) => row.similarity)),
  planWithoutHistory: noHistory.queryPlan.map((row) => row.query),
  planWithInitialHistory: withInitial.queryPlan.map((row) => row.query),
  planQueryPlan: planned.queryPlan,
  planAction: planned.action,
  planReason: planned.reason,
  effectSample: judgePositiveEffect({
    newSources: 0,
    newIndependentSources: 0,
    newEvidence: 0,
    qualityDelta: 0,
    resolvedGapIds: [],
    duplicateSourceRatio: 1,
    duplicateViewpointRatio: 0,
    searches: 3,
  }),
  similarityByHelper: querySimilarity(roundQuery, initialQueries[0]),
  nearDuplicateOfInitial: isNearDuplicateQuery(roundQuery, initialQueries),
  wouldBeBlockedIfInitialIncluded: isNearDuplicateQuery(roundQuery, initialQueries) ? "no_new_queries" : "search",
}, null, 2));
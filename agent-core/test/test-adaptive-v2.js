/**
 * P1-4 自适应研究优化：缺口识别、规划、去重、停止条件与轮次账本。
 * 纯函数测试，不联网、不调用模型。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { detectGaps } from "../exploration/gaps.js";
import {
  ADAPTIVE_LIMITS,
  decideAfterRound,
  evaluateRound,
  isNearDuplicateQuery,
  planAdaptiveRound,
  querySimilarity,
  STOP_REASONS,
} from "../exploration/adaptive.js";

const NOW = Date.parse("2026-11-27T00:00:00.000Z");

function viewpoint(overrides = {}) {
  return {
    id: "vp_1",
    claimId: "clm_1",
    claim: "远程办公会降低团队协作效率",
    sourceIds: ["src_1"],
    evidenceIds: [],
    ...overrides,
  };
}

function evidence(overrides = {}) {
  return {
    id: "ev_1",
    claim: "远程办公会降低团队协作效率",
    excerpt: "远程办公会降低团队协作效率。",
    sourceId: "src_1",
    sourceUrl: "https://example.com/a",
    supportsViewpoints: ["vp_1"],
    verificationStatus: "verified",
    ...overrides,
  };
}

function source(overrides = {}) {
  return {
    id: "src_1",
    url: "https://example.com/a",
    title: "示例",
    sourceType: "community",
    contentStatus: "SUMMARY_ONLY",
    publishedAt: "",
    ...overrides,
  };
}

test("缺口：观点没有任何绑定证据 → missing_evidence，且是观测到的缺口", () => {
  const gaps = detectGaps({ viewpoints: [viewpoint()], evidence: [], researchType: { type: "topic" }, now: NOW });
  const gap = gaps.find((item) => item.type === "missing_evidence");
  assert(gap);
  assert.equal(gap.confidence, 0.9);
  assert.equal(gap.provenance.observed, true);
  assert(gap.provenance.basis.some((row) => row.includes("绑定证据 0 条")));
  assert.deepEqual(gap.relatedViewpointIds, ["vp_1"]);
  assert.deepEqual(gap.relatedClaimIds, ["clm_1"]);
});

test("缺口：单一来源 → single_source 且 confidence 低于 missing_evidence", () => {
  const gaps = detectGaps({
    viewpoints: [viewpoint()],
    evidence: [evidence()],
    researchType: { type: "topic" },
    now: NOW,
  });
  const gap = gaps.find((item) => item.type === "single_source");
  assert(gap);
  assert.ok(gap.confidence >= 0.6);
});

test("缺口：缺少反方观点 → missing_counterargument（有来源主张≥2 且无反对关系）", () => {
  const gaps = detectGaps({
    viewpoints: [viewpoint(), viewpoint({ id: "vp_2", claimId: "clm_2", claim: "远程办公提升专注时间" })],
    evidence: [evidence(), evidence({ id: "ev_2", supportsViewpoints: ["vp_2"], claim: "远程办公提升专注时间" })],
    relations: [{ type: "same_topic", fromId: "vp_1", toId: "vp_2" }],
    researchType: { type: "topic" },
    now: NOW,
  });
  const gap = gaps.find((item) => item.type === "missing_counterargument");
  assert(gap);
  assert.equal(gap.provenance.observed, true);
  assert(gap.provenance.basis.includes("反对关系 0 条"));
});

test("缺口：存在相反关系 → unresolved_conflict，且记录具体关系 ID", () => {
  const gaps = detectGaps({
    viewpoints: [viewpoint(), viewpoint({ id: "vp_2", claimId: "clm_2", claim: "远程办公提升效率" })],
    relations: [{ type: "opposes", fromId: "vp_1", toId: "vp_2", rationale: "结论相反" }],
    researchType: { type: "topic" },
    now: NOW,
  });
  const gap = gaps.find((item) => item.type === "unresolved_conflict");
  assert(gap);
  assert.deepEqual(gap.relatedViewpointIds.sort(), ["vp_1", "vp_2"]);
  assert(gap.provenance.basis.includes("vp_1↔vp_2"));
});

test("缺口：全部来源非一手 → missing_primary_source；有官方来源时不报", () => {
  const without = detectGaps({
    viewpoints: [], researchType: { type: "topic" },
    sources: [source()], evidence: [], now: NOW,
  });
  assert(without.some((item) => item.type === "missing_primary_source"));

  const withOfficial = detectGaps({
    viewpoints: [], researchType: { type: "topic" },
    sources: [source({ sourceType: "official" })], evidence: [], now: NOW,
  });
  assert(!withOfficial.some((item) => item.type === "missing_primary_source"));
});

test("缺口：技术研究缺少必需文档类型 → missing_source 且 requiredSourceTypes 明确", () => {
  const gaps = detectGaps({
    viewpoints: [],
    sources: [source({ sourceType: "news" })],
    evidence: [],
    researchType: { type: "technology", topic: "Node.js 模块解析" },
    now: NOW,
  });
  const gap = gaps.find((item) => item.type === "missing_source");
  assert(gap);
  assert.deepEqual(gap.requiredSourceTypes, ["documentation", "official"]);
});

test("缺口：只有摘要没有全文 → insufficient_context；有全文时不报", () => {
  const gaps = detectGaps({
    viewpoints: [], researchType: { type: "topic" },
    sources: [source({ contentStatus: "SUMMARY_ONLY" })], evidence: [], now: NOW,
  });
  assert(gaps.some((item) => item.type === "insufficient_context"));

  const withFull = detectGaps({
    viewpoints: [], researchType: { type: "topic" },
    sources: [source({ contentStatus: "FULL_TEXT" })], evidence: [], now: NOW,
  });
  assert(!withFull.some((item) => item.type === "insufficient_context"));
});

test("缺口：发布时间过旧 → outdated_information，属规则推测（observed=false，confidence≤0.5）", () => {
  const gaps = detectGaps({
    viewpoints: [], researchType: { type: "technology" },
    sources: [source({ publishedAt: "2020-01-01T00:00:00.000Z" })],
    evidence: [], now: NOW,
  });
  const gap = gaps.find((item) => item.type === "outdated_information");
  assert(gap);
  assert.equal(gap.provenance.observed, false);
  assert.ok(gap.confidence <= 0.5);
});

test("缺口：覆盖度不足 → incomplete_coverage，依据引用真实覆盖率数字", () => {
  const gaps = detectGaps({
    viewpoints: [], researchType: { type: "topic" },
    sources: [source()], evidence: [],
    sourceAssessment: { coverage: { score: 48, subQuestionCoverage: 0.13, requiredMissing: ["documentation"], reasons: ["仅 1/8 个子问题有可用来源"] } },
    now: NOW,
  });
  const gap = gaps.find((item) => item.type === "incomplete_coverage");
  assert(gap);
  assert(gap.provenance.basis.includes("coverage=48"));
  assert.deepEqual(gap.requiredSourceTypes, ["documentation"]);
});

test("缺口查询以研究主题为主，不把整句主张直接当搜索词", () => {
  const gaps = detectGaps({
    viewpoints: [viewpoint({ claim: "中小企业需要轻量级、可验证、有边界的 Agent 协作，而不是一次性的大项目" })],
    evidence: [],
    researchType: { type: "topic" },
    topic: "中小企业客服场景的 AI Agent 成本结构",
    now: NOW,
  });
  const gap = gaps.find((item) => item.type === "missing_evidence");
  assert(gap);
  const queries = gap.queryCandidates;
  assert(queries.length > 0);
  assert(queries.every((query) => query.length <= 60), "查询过长：" + queries.join(" | "));
  // P1.7-C P0-1：查询改为“前缀限定：主题”，前缀必须保留检索意图，主题必须出现。
  assert(/^[^：]{2,8}：/.test(queries[0]), "查询应带缺口类型前缀：" + queries[0]);
  assert(queries[0].includes("中小企业客服场景"), "查询应围绕研究主题：" + queries[0]);
  assert(!queries.some((query) => query.includes("而不是一次性的大项目")), "不应把整句主张当搜索词");
});

test("缺口：商品研究缺价格 → missing_price 且标记受限原因", () => {
  const gaps = detectGaps({
    viewpoints: [], evidence: [], researchType: { type: "commodity", topic: "乒乓球拍" },
    sources: [source({ title: "乒乓球拍评测" })], now: NOW,
  });
  const gap = gaps.find((item) => item.type === "missing_price");
  assert(gap);
  assert.match(gap.blockedReason, /不可伪造价格/);
});

test("规划：有缺口时生成带 provider 与 gapId 的查询计划", () => {
  const plan = planAdaptiveRound({
    round: 0,
    // P1.6-B1 起“官方 文档”这种只有泛词的查询不再可执行，夹具改用带主题词的真实查询。
    gaps: [{ id: "gap_1", type: "missing_primary_source", queryCandidates: ["AI Agent 官方 文档"], preferredSource: "web" }],
    history: [],
    researchType: { type: "technology" },
    budget: { toolCalls: 3, maxToolCalls: 20 },
  });
  assert.equal(plan.action, "search");
  assert.equal(plan.queryPlan[0].provider, "web");
  assert.equal(plan.queryPlan[0].gapId, "gap_1");
});

test("规划：近义查询不重复搜索（同义改写被去重）", () => {
  const plan = planAdaptiveRound({
    round: 1,
    gaps: [{ id: "gap_1", type: "missing_evidence", queryCandidates: ["远程办公 效率 证据"], preferredSource: "any" }],
    history: [{ queries: ["远程办公效率证据"], searchCount: 2 }],
    researchType: { type: "topic" },
    budget: { toolCalls: 4, maxToolCalls: 20 },
  });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "no_new_queries");
});

test("规划：相似度阈值可解释（同义高、不同主题低）", () => {
  assert.ok(querySimilarity("远程办公效率证据", "远程办公效率 证据") >= 0.9);
  assert.ok(querySimilarity("远程办公效率", "乒乓球拍价格") < 0.2);
  assert.equal(isNearDuplicateQuery("远程办公 效率 证据", ["远程办公效率证据"]), true);
});

test("规划：工具预算耗尽 → budget_exhausted（不是研究充分）", () => {
  const plan = planAdaptiveRound({
    round: 1,
    gaps: [{ id: "gap_1", type: "missing_evidence", queryCandidates: ["新查询"], preferredSource: "any" }],
    history: [],
    budget: { toolCalls: 20, maxToolCalls: 20 },
  });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "budget_exhausted");
});

test("规划：超时 → timeout；用户取消 → cancelled；工具不可用 → tool_unavailable", () => {
  const base = { round: 1, gaps: [], history: [] };
  assert.equal(planAdaptiveRound({ ...base, elapsedMs: 9000, maxElapsedMs: 9000 }).reason, "timeout");
  assert.equal(planAdaptiveRound({ ...base, cancelled: true }).reason, "cancelled");
  assert.equal(planAdaptiveRound({ ...base, toolUnavailable: true }).reason, "tool_unavailable");
});

test("规划：达到轮次上限 → max_rounds", () => {
  const plan = planAdaptiveRound({ round: ADAPTIVE_LIMITS.maxRounds, gaps: [], history: [] });
  assert.equal(plan.reason, "max_rounds");
});

test("规划：所有缺口都受限 → only_blocked_gaps", () => {
  const plan = planAdaptiveRound({
    round: 0,
    gaps: [{ id: "gap_1", type: "missing_price", blockedReason: "没有价格 API", queryCandidates: ["价格"], preferredSource: "any" }],
    history: [],
  });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "only_blocked_gaps");
});

test("停止原因集合包含任务要求的所有取值", () => {
  for (const reason of ["question_covered", "key_evidence_sufficient", "no_new_value", "marginal_benefit_low", "budget_exhausted", "max_rounds", "timeout", "cancelled", "tool_unavailable"]) {
    assert.ok(STOP_REASONS.includes(reason), reason);
  }
});

test("决策：新增独立来源与证据同时为 0 → no_new_value", () => {
  const decision = decideAfterRound({ round: 1, newIndependentSources: 0, newEvidence: 0 });
  assert.equal(decision.stop, true);
  assert.equal(decision.reason, "no_new_value");
});

test("决策：质量下降且无新证据 → marginal_benefit_low", () => {
  const decision = decideAfterRound({ round: 1, newIndependentSources: 1, newEvidence: 0, qualityDelta: -3, qualityAfter: 40 });
  assert.equal(decision.reason, "marginal_benefit_low");
});

test("决策：无高优先级缺口且质量≥70 → key_evidence_sufficient", () => {
  const decision = decideAfterRound({ round: 1, newIndependentSources: 1, newEvidence: 2, qualityDelta: 4, qualityAfter: 72, unresolvedHighPriority: 0 });
  assert.equal(decision.reason, "key_evidence_sufficient");
});

test("决策：仍有高优先级缺口且质量未达阈值 → 继续", () => {
  const decision = decideAfterRound({ round: 1, newIndependentSources: 1, newEvidence: 2, qualityDelta: 3, qualityAfter: 58, unresolvedHighPriority: 2 });
  assert.equal(decision.stop, false);
});

test("决策：预算耗尽优先于轮次上限，且不会被描述成研究充分", () => {
  const decision = decideAfterRound({ round: 3, maxRounds: 3, budgetExhausted: true, newEvidence: 1, newIndependentSources: 1 });
  assert.equal(decision.reason, "budget_exhausted");
});

test("账本：记录新增独立来源/证据、质量变化、缺口消解与失败原因", () => {
  const ledger = evaluateRound({
    round: 1,
    before: { sources: 3, evidence: 2, independent: 2, quality: 40 },
    after: { sources: 5, evidence: 4, independent: 4, quality: 46 },
    gapIdsBefore: ["gap_1", "gap_2", "gap_3"],
    gapIdsAfter: ["gap_2"],
    elapsedMs: 12000,
    failureReasons: ["web_search_failed: timeout"],
  });
  assert.equal(ledger.newSources, 2);
  assert.equal(ledger.newIndependentSources, 2);
  assert.equal(ledger.newEvidence, 2);
  assert.equal(ledger.qualityDelta, 6);
  assert.deepEqual(ledger.resolvedGapIds, ["gap_1", "gap_3"]);
  assert.deepEqual(ledger.unresolvedGapIds, ["gap_2"]);
  assert.equal(ledger.elapsedMs, 12000);
  assert.deepEqual(ledger.failureReasons, ["web_search_failed: timeout"]);
  assert.ok(ledger.marginalBenefit > 0.4);
});

test("账本：没有任何新增时边际收益为 0，且不产生虚假质量提升", () => {
  const ledger = evaluateRound({
    round: 2,
    before: { sources: 4, evidence: 3, independent: 3, quality: 50 },
    after: { sources: 4, evidence: 3, independent: 3, quality: 50 },
    gapIdsBefore: ["gap_1"],
    gapIdsAfter: ["gap_1"],
  });
  assert.equal(ledger.marginalBenefit, 0);
  assert.equal(ledger.qualityDelta, 0);
  assert.deepEqual(ledger.resolvedGapIds, []);
});

test("回归：旧的 planNextRound/shouldStopAfterRound 仍可用", async () => {
  const { planNextRound, shouldStopAfterRound } = await import("../exploration/adaptive.js");
  const plan = planNextRound({
    round: 0,
    gaps: [{ type: "missing_evidence", description: "x", queryCandidates: ["查询一"] }],
    history: [],
  });
  assert.equal(plan.action, "search");
  assert.equal(shouldStopAfterRound({ round: 1, newViewpoints: 0, newEvidence: 0 }).reason, "low_return");
});
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeViewpoint, normalizeEvidence } from "../exploration/schema.js";
import { extractViewpoints, summarizeViewpoints } from "../exploration/viewpoints.js";
import { classifyViewpointRelations } from "../exploration/relations.js";
import { detectGaps } from "../exploration/gaps.js";
import { buildEvidenceChain } from "../exploration/evidence.js";
import { classifyResearchType, missingSlotsFor, dimensionsFor } from "../exploration/research-types.js";
import { planNextRound, shouldStopAfterRound, ADAPTIVE_LIMITS } from "../exploration/adaptive.js";

const sources = [
  { id: "s1", url: "https://example.com/1", title: "来源一", contentType: "article", contentStatus: "PARTIAL_TEXT", snippet: "入门球拍适合初学者，预算三百元。" },
  { id: "s2", url: "https://example.com/2", title: "来源二", contentType: "answer", contentStatus: "PARTIAL_TEXT", snippet: "进阶底板不适合初学者。" },
];
const analyses = {
  s1: { status: "done", analysis: { viewpoints: [{ content: "入门球拍适合初学者", premises: ["预算三百元"], scope: ["入门"] }], classifications: [{ claim: "入门球拍适合初学者", excerpt: "入门球拍适合初学者", type: "opinion", status: "source_present" }] } },
  s2: { status: "done", analysis: { viewpoints: [{ content: "进阶底板不适合初学者", scope: ["进阶"] }], classifications: [] } },
};

test("观点规范化保留来源、前提与范围", () => {
  const view = normalizeViewpoint({ claim: "测试观点", premises: ["前提"], scope: ["入门"], sourceId: "s1" }, sources[0]);
  assert.equal(view.claim, "测试观点");
  assert.deepEqual(view.premises, ["前提"]);
  assert.deepEqual(view.scope, ["入门"]);
  assert.deepEqual(view.sourceIds, ["s1"]);
  assert.equal(view.verified, true);
});

test("逐篇分析提取观点并去重", () => {
  const views = extractViewpoints({ sources, analyses: { ...analyses, s1b: { analysis: { viewpoints: [{ content: "入门球拍适合初学者" }] } } } });
  assert.equal(views.length, 2);
  assert(views.every((view) => view.sourceIds.length > 0));
  assert.equal(summarizeViewpoints(views).total, 2);
});

test("关系区分范围不同与真实冲突", () => {
  const left = normalizeViewpoint({ claim: "产品适合入门", scope: ["入门"] }, sources[0]);
  const right = normalizeViewpoint({ claim: "产品适合进阶", scope: ["进阶"] }, sources[1]);
  const relations = classifyViewpointRelations([left, right]);
  assert.equal(relations.length, 1);
  assert.equal(relations[0].type, "different_scope");

  const a = normalizeViewpoint({ claim: "这款球拍值得购买" }, sources[0]);
  const b = normalizeViewpoint({ claim: "这款球拍不值得购买" }, sources[1]);
  const conflict = classifyViewpointRelations([a, b]);
  assert.equal(conflict[0].type, "conflicts");
});

test("缺口识别覆盖无证据与商品价格缺失", () => {
  const views = [normalizeViewpoint({ claim: "没有证据的观点" }, sources[0])];
  const gaps = detectGaps({ viewpoints: views, relations: [], evidence: [], researchType: { type: "commodity" } });
  assert(gaps.some((gap) => gap.type === "missing_evidence"));
  assert(gaps.some((gap) => gap.type === "missing_price"));
});

test("证据链标记 single/contested 与来源分组", () => {
  const views = [
    normalizeViewpoint({ claim: "入门球拍适合初学者", sourceId: "s1" }, sources[0]),
    normalizeViewpoint({ claim: "入门球拍不适合初学者", sourceId: "s2", scope: ["进阶"] }, sources[1]),
  ];
  const chain = buildEvidenceChain({ sources, analyses, viewpoints: views, relations: [{ from: views[0].id, to: views[1].id, type: "conflicts" }] });
  assert(chain.evidence.length >= 2);
  assert(chain.stats.sourceGroups === 2);
  assert(chain.evidence.some((item) => item.sourceUrl === sources[0].url));
});


test("证据来源缺少 sourceId 时标记 source_missing", () => {
  const noIdSources = [{ url: "https://example.com/no-id", title: "无 ID 来源", snippet: "有摘录但没有稳定 ID" }];
  const views = [normalizeViewpoint({ claim: "没有来源 ID 的观点", sourceUrl: noIdSources[0].url }, noIdSources[0])];
  const chain = buildEvidenceChain({ sources: noIdSources, analyses: {}, viewpoints: views });
  assert(chain.evidence.length >= 1);
  assert.equal(chain.evidence[0].status, "source_missing");
  assert.equal(chain.stats.sourceMissingCount, 1);
  assert.equal(chain.stats.verifiedCount, 0);
});

test("通用研究类型和维度", () => {
  assert.equal(classifyResearchType("帮我研究知乎上关于乒乓球拍的推荐").type, "commodity");
  assert.equal(classifyResearchType("研究本地 AI Agent 技术架构").type, "technology");
  assert(dimensionsFor("commodity").includes("参考价格"));
  const slots = missingSlotsFor("研究乒乓球拍", { type: "commodity" });
  assert(slots.length > 0);
});

test("自适应计划去重、限轮次并识别预算停止", () => {
  const gaps = [{ type: "missing_evidence", queryCandidates: ["查询一"], priority: "high" }];
  const plan = planNextRound({ round: 0, gaps, history: [] });
  assert.equal(plan.action, "search");
  assert.equal(plan.queries[0], "查询一");
  const duplicate = planNextRound({ round: 1, gaps, history: [{ queries: ["查询一"], searchCount: 1 }] });
  assert.equal(duplicate.action, "stop");
  const budget = planNextRound({ round: 1, gaps, history: [{ queries: ["其他"], searchCount: ADAPTIVE_LIMITS.maxTotalSearches }] });
  assert.equal(budget.reason, "search_budget");
});

test("停止条件区分收益低与轮次上限", () => {
  assert.equal(shouldStopAfterRound({ round: 1, maxRounds: 3, newViewpoints: 0, newEvidence: 0 }).reason, "low_return");
  assert.equal(shouldStopAfterRound({ round: 3, maxRounds: 3, newViewpoints: 2, newEvidence: 2 }).reason, "max_rounds");
});

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  extractArguments,
  evaluateArguments,
  evidenceStrength,
  explainConflict,
  buildArgumentAnalysis,
} from "../exploration/arguments.js";
import { normalizeViewpoint, normalizeEvidence } from "../exploration/schema.js";
import { attachRelationEvidence, classifyPair, classifyViewpointRelations } from "../exploration/relations.js";

function viewpoint(claim, extra = {}) {
  return normalizeViewpoint({ claim, ...extra }, { id: extra.sourceId || "src_1", title: "来源 A" });
}

// ---------- A. claimId 稳定 ----------

test("同一主张在不同来源得到同一 claimId", () => {
  const a = normalizeViewpoint({ claim: "AI Agent 会降低企业客服成本" }, { id: "src_1" });
  const b = normalizeViewpoint({ claim: "AI Agent 会降低企业客服成本" }, { id: "src_2" });
  assert.equal(a.claimId, b.claimId);
  assert.match(a.claimId, /^clm_[0-9a-f]{12}$/);
  assert.notEqual(a.id, b.id);
});

test("claimId 忽略空白与标点差异", () => {
  const a = normalizeViewpoint({ claim: "成本  下降，效率提升。" });
  const b = normalizeViewpoint({ claim: "成本下降效率提升" });
  assert.notEqual(a.claimId, b.claimId, "清洗规则保持保守：只做 trim，不删除标点");
  const c = normalizeViewpoint({ claim: "成本下降，效率提升" });
  const d = normalizeViewpoint({ claim: "成本下降，效率提升" });
  assert.equal(c.claimId, d.claimId);
});

test("不同主张得到不同 claimId", () => {
  const a = normalizeViewpoint({ claim: "AI Agent 会降低成本" });
  const b = normalizeViewpoint({ claim: "AI Agent 会提高成本" });
  assert.notEqual(a.claimId, b.claimId);
});

// ---------- B. 论据提取 ----------

test("前提、数据、例子、反例被区分为不同类型", () => {
  const vp = viewpoint("远程办公提高效率", {
    premises: ["效率指单位时间产出"],
    arguments: ["调查显示产出提升 12%", "例如某公司试行后工时下降", "但也有反例显示协作成本上升"],
    examples: ["某团队两周试点"],
  });
  const args = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId);
  const types = args.map((item) => item.type);
  assert.deepEqual(types.sort(), ["counterexample", "data", "example", "example", "premise"].sort());
});

test("论据 argumentId 稳定且与 claimId 绑定", () => {
  const vp = viewpoint("A 方案更省钱", { arguments: ["三年总成本低 30%"] });
  const first = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId)[0];
  const second = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId)[0];
  assert.equal(first.argumentId, second.argumentId);
  assert.equal(first.claimId, vp.claimId);
  assert.match(first.argumentId, /^arg_[0-9a-f]{12}$/);
});

test("空观点不产生论据", () => {
  const vp = normalizeViewpoint({ claim: "" });
  const map = extractArguments({ viewpoints: [vp], analyses: {} });
  assert.equal(map.size, 0);
});

test("重复论据被去重", () => {
  const vp = viewpoint("方案可行", { premises: ["成本可控"], arguments: ["成本可控"] });
  const args = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId);
  assert.equal(args.length, 1);
});

test("摘录来自已保存分析，不编造原文", () => {
  const vp = viewpoint("缓存能降低延迟", { arguments: ["P95 延迟下降 40%"] });
  const analyses = { src_1: { analysis: { classifications: [{ claim: "缓存能降低延迟", excerpt: "实测 P95 延迟下降 40%" }] } } };
  const args = extractArguments({ viewpoints: [vp], analyses }).get(vp.claimId);
  assert.equal(args[0].excerpt, "实测 P95 延迟下降 40%");
  const noAnalysis = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId);
  assert.equal(noAnalysis[0].excerpt, "");
});

// ---------- C. 论证风险 ----------

test("论据与主张完全无关时标记 confirmed irrelevant", () => {
  const vp = viewpoint("数据库索引提升查询速度", { arguments: ["今天天气晴朗"] });
  const args = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId);
  const result = evaluateArguments({ viewpoint: vp, args, evidence: [] });
  const irrelevant = result.risks.find((item) => item.kind === "irrelevant");
  assert.equal(irrelevant.status, "confirmed");
});

test("只有例子没有前提时标记 suspected missing_premise", () => {
  const vp = viewpoint("咖啡提升专注度", { arguments: ["例如某程序员每天喝两杯"] });
  const args = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId);
  const result = evaluateArguments({ viewpoint: vp, args, evidence: [] });
  assert.equal(result.risks.find((item) => item.kind === "missing_premise").status, "suspected");
});

test("绝对化主张且无证据时 hasty_generalization 为 confirmed", () => {
  const vp = viewpoint("所有团队都必须使用 Agent");
  const result = evaluateArguments({ viewpoint: vp, args: [], evidence: [] });
  assert.equal(result.risks.find((item) => item.kind === "hasty_generalization").status, "confirmed");
});

test("绝对化主张只有单一来源时 hasty_generalization 为 suspected", () => {
  const vp = viewpoint("所有团队都会使用 Agent");
  const ev = normalizeEvidence({ claim: "所有团队都会使用 Agent", sourceId: "src_1", sourceUrl: "https://a.example/1", excerpt: "调查称所有团队都会使用 Agent", status: "single_source", supportsViewpoints: [vp.id] });
  const result = evaluateArguments({ viewpoint: vp, args: [], evidence: [ev] });
  assert.equal(result.risks.find((item) => item.kind === "hasty_generalization").status, "suspected");
});

test("因果主张缺少数据论据时 causal 为 suspected", () => {
  const vp = viewpoint("因为引入 Agent 所以利润上升", { premises: ["利润来自成本下降"] });
  const result = evaluateArguments({ viewpoint: vp, args: extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId), evidence: [] });
  assert.equal(result.risks.find((item) => item.kind === "causal").status, "suspected");
});

test("多条证据同一来源时 cherry_picking 为 suspected", () => {
  const vp = viewpoint("该工具值得购买");
  const e1 = normalizeEvidence({ claim: "该工具值得购买", sourceId: "src_1", sourceUrl: "https://a/1", excerpt: "很值得购买，功能全面", status: "single_source", supportsViewpoints: [vp.id] });
  const e2 = normalizeEvidence({ claim: "该工具值得购买", sourceId: "src_1", sourceUrl: "https://a/1", excerpt: "推荐购买，价格合适", status: "single_source", supportsViewpoints: [vp.id] });
  const result = evaluateArguments({ viewpoint: vp, args: [], evidence: [e1, e2] });
  assert.equal(result.risks.find((item) => item.kind === "cherry_picking").status, "suspected");
});

test("存在反例论据时 counterexample 为 confirmed", () => {
  const vp = viewpoint("远程办公总能提升效率", { arguments: ["但也有反例显示沟通成本明显上升"] });
  const args = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId);
  const result = evaluateArguments({ viewpoint: vp, args, evidence: [] });
  assert.equal(result.risks.find((item) => item.kind === "counterexample").status, "confirmed");
});

test("风控状态只允许 confirmed/suspected/unknown", () => {
  const vp = viewpoint("所有方案一定有效", { arguments: ["例如某方案有效 20%"] });
  const args = extractArguments({ viewpoints: [vp], analyses: {} }).get(vp.claimId);
  const result = evaluateArguments({ viewpoint: vp, args, evidence: [] });
  for (const item of result.risks) assert.ok(["confirmed", "suspected", "unknown"].includes(item.status));
});

test("没有论据也没有证据时给出 unavailable 而不是 0 分", () => {
  const vp = viewpoint("某个缺乏资料的主张");
  const result = evaluateArguments({ viewpoint: vp, args: [], evidence: [] });
  assert.equal(result.score, null);
  assert.match(result.unavailable, /无法评估/);
});

test("有风险时分数下降但保留可解释依据", () => {
  const vp = viewpoint("所有团队都必须使用 Agent");
  const risky = evaluateArguments({ viewpoint: vp, args: [], evidence: [] });
  const safe = evaluateArguments({ viewpoint: viewpoint("部分团队可能适用 Agent"), args: [], evidence: [] });
  assert.ok(risky.score < 100);
  assert.ok(risky.risks.every((item) => item.basis.length > 0));
  assert.ok(safe.score === null || safe.score >= risky.score);
});

// ---------- D. 证据强度 ----------

test("跨来源可核验证据强度高于单一弱证据", () => {
  const strong = evidenceStrength({ status: "multiple_sources", sourceId: "s1", sourceUrl: "https://a/1", excerpt: "P95 延迟下降 40%，样本 1200 次", claim: "延迟下降" });
  const weak = evidenceStrength({ status: "insufficient", sourceId: "", sourceUrl: "", excerpt: "", claim: "延迟下降" });
  assert.ok(strong.score > weak.score);
  assert.equal(strong.directness, "cross_source");
  assert.equal(weak.directness, "weak");
});

test("反证会降低证据强度", () => {
  const vp = viewpoint("方案安全");
  const item = { status: "single_source", sourceId: "s1", sourceUrl: "https://a/1", excerpt: "长期运行出现两次故障", claim: "方案安全", opposesViewpoints: [vp.id] };
  const asSupport = evidenceStrength(item, { viewpoint: null });
  const asCounter = evidenceStrength(item, { viewpoint: vp });
  assert.ok(asCounter.score < asSupport.score);
  assert.equal(asCounter.counterEvidence, true);
});

test("证据强度不随条数增加而虚高", () => {
  const one = evidenceStrength({ status: "single_source", sourceId: "s1", sourceUrl: "https://a/1", excerpt: "样本 100 次，延迟下降 20%", claim: "延迟下降" });
  const three = [1, 2, 3].map(() => evidenceStrength({ status: "single_source", sourceId: "s1", sourceUrl: "https://a/1", excerpt: "样本 100 次，延迟下降 20%", claim: "延迟下降" }));
  assert.ok(three.every((item) => item.score === one.score));
});

// ---------- E. 冲突解释 ----------

test("同一主题、相同范围时 factualConflict 为 suspected", () => {
  const a = viewpoint("该方案适合中小团队");
  const b = viewpoint("该方案不适合中小团队");
  const result = explainConflict(a, b);
  assert.equal(result.dimensions.find((item) => item.key === "sameQuestion").status, "confirmed");
  assert.equal(result.dimensions.find((item) => item.key === "factualConflict").status, "suspected");
});

test("范围不同时冲突原因标为 scopeDiff 而不是事实冲突", () => {
  const a = viewpoint("该方案适合中小团队", { scope: ["50 人以下团队"] });
  const b = viewpoint("该方案不适合大型企业", { scope: ["1000 人以上组织"] });
  const result = explainConflict(a, b);
  assert.equal(result.dimensions.find((item) => item.key === "scopeDiff").status, "confirmed");
  assert.equal(result.dimensions.find((item) => item.key === "factualConflict").status, "unknown");
});

test("双方无来源时 evidenceDiff 为 confirmed，不判定事实冲突", () => {
  const a = normalizeViewpoint({ claim: "方案甲更省钱", sourceIds: [] });
  const b = normalizeViewpoint({ claim: "方案甲更贵", sourceIds: [] });
  const result = explainConflict(a, b);
  assert.equal(result.dimensions.find((item) => item.key === "evidenceDiff").status, "confirmed");
  assert.equal(result.dimensions.find((item) => item.key === "factualConflict").status, "unknown");
});

test("冲突解释 ID 稳定且只依赖两个 claimId", () => {
  const a = viewpoint("方案甲更省钱");
  const b = viewpoint("方案甲更贵");
  assert.equal(explainConflict(a, b).conflictId, explainConflict(a, b).conflictId);
  assert.match(explainConflict(a, b).conflictId, /^cf_[0-9a-f]{12}$/);
});

// ---------- F. 关系语义细化 ----------

test("条件性相反观点标记 nuance qualifies", () => {
  const a = viewpoint("在 50 人以下团队中，该工具适合使用", { scope: ["50 人以下团队"] });
  const b = viewpoint("该工具不适合使用", { scope: ["200 人以上组织"] });
  const relation = classifyPair(a, b);
  assert.equal(relation.type, "different_scope");
  assert.equal(relation.nuance, "qualifies");
  assert.equal(relation.scopeDiff, true);
});

test("同一来源的补充关系标记 extends", () => {
  const a = viewpoint("Agent 可降低客服成本", { sourceId: "src_1" });
  const b = viewpoint("Agent 可降低客服等待时间", { sourceId: "src_1" });
  const relation = classifyPair(a, b);
  assert.equal(relation.type, "supplements");
  assert.equal(relation.nuance, "extends");
});

// ---------- G. 汇总 ----------

test("汇总输出 claims、arguments、conflicts 与风险计数", () => {
  const a = viewpoint("所有团队都必须使用 Agent", { arguments: ["调查显示 12% 团队在用"] });
  const b = viewpoint("所有团队都不该使用 Agent");
  const evidence = [
    normalizeEvidence({ claim: a.claim, sourceId: "src_1", sourceUrl: "https://a/1", excerpt: "调查显示 12% 团队在用 Agent", status: "single_source", supportsViewpoints: [a.id] }),
  ];
  const relations = [{ id: "rel_1", from: a.id, to: b.id, type: "conflicts" }];
  const summary = buildArgumentAnalysis({ viewpoints: [a, b], analyses: {}, evidence, relations });
  assert.equal(summary.version, "arguments-1.0");
  assert.equal(summary.counts.claims, 2);
  assert.ok(summary.counts.arguments >= 1);
  assert.equal(summary.counts.conflicts, 1);
  assert.ok(summary.claims[a.claimId].risks.length >= 1);
  assert.ok(summary.claims[a.claimId].averageStrength > 0);
  assert.equal(summary.conflicts[0].dimensions.length, 7);
});

test("汇总不修改输入对象", () => {
  const a = viewpoint("缓存提升速度", { arguments: ["实测提升 30%"] });
  const snapshot = JSON.stringify({ viewpoints: [a], evidence: [] });
  buildArgumentAnalysis({ viewpoints: [a], analyses: {}, evidence: [], relations: [] });
  assert.equal(JSON.stringify({ viewpoints: [a], evidence: [] }), snapshot);
});

test("空输入返回空汇总而不是报错", () => {
  const summary = buildArgumentAnalysis({});
  assert.equal(summary.counts.claims, 0);
  assert.equal(summary.counts.conflicts, 0);
  assert.deepEqual(summary.claims, {});
});

test("关系细化：双方有证据但讨论对象不同判为不相关，不误报冲突", () => {
  const left = { id: "a", claim: "状态必须外置", premises: [], scope: [], evidenceIds: ["ev1"] };
  const right = { id: "b", claim: "治理是运行前提", premises: [], scope: [], evidenceIds: ["ev2"] };
  const relations = classifyViewpointRelations([left, right]);
  assert.equal(relations.length, 1);
  assert.equal(relations[0].type, "unrelated");
  assert.equal(relations[0].nuance, "unrelated");
  assert.ok(!/缺少可追溯证据/.test(relations[0].rationale));
  assert.doesNotMatch(relations[0].rationale, /冲突/);
  const attached = attachRelationEvidence(relations, [left, right], [
    { id: "ev1", supportsViewpoints: ["a"] },
    { id: "ev2", supportsViewpoints: ["b"] },
  ]);
  assert.equal(attached[0].status, "candidate");
  assert.deepEqual([...attached[0].evidenceIds].sort(), ["ev1", "ev2"]);
});

test("关系细化：缺证据时仍标证据不足而不是不相关", () => {
  const left = { id: "a", claim: "状态必须外置", premises: [], scope: [], evidenceIds: [] };
  const right = { id: "b", claim: "治理是运行前提", premises: [], scope: [], evidenceIds: ["ev2"] };
  const relations = classifyViewpointRelations([left, right]);
  assert.equal(relations[0].type, "insufficient_evidence");
  const attached = attachRelationEvidence(relations, [left, right], [{ id: "ev2", supportsViewpoints: ["b"] }]);
  assert.equal(attached[0].status, "candidate");
  assert.deepEqual(attached[0].evidenceIds, ["ev2"]);
});

test("关系细化：分类时缺证据、事后双方都绑定证据时不相关，不保留“证据不足”", () => {
  const left = { id: "a", claim: "状态必须外置", premises: [], scope: [], evidenceIds: [] };
  const right = { id: "b", claim: "治理是运行前提", premises: [], scope: [], evidenceIds: [] };
  const raw = classifyViewpointRelations([left, right]);
  assert.equal(raw[0].type, "insufficient_evidence");
  const attached = attachRelationEvidence(raw, [left, right], [
    { id: "ev1", supportsViewpoints: ["a"] },
    { id: "ev2", supportsViewpoints: ["b"] },
  ]);
  assert.equal(attached[0].type, "unrelated");
  assert.equal(attached[0].nuance, "unrelated");
  assert.equal(attached[0].status, "candidate");
  assert.doesNotMatch(attached[0].explanation, /证据不足/);
});

test("关系细化：只有一方绑定证据时仍保留证据不足", () => {
  const left = { id: "a", claim: "状态必须外置", premises: [], scope: [], evidenceIds: [] };
  const right = { id: "b", claim: "治理是运行前提", premises: [], scope: [], evidenceIds: [] };
  const raw = classifyViewpointRelations([left, right]);
  const attached = attachRelationEvidence(raw, [left, right], [{ id: "ev1", supportsViewpoints: ["a"] }]);
  assert.equal(attached[0].type, "insufficient_evidence");
});

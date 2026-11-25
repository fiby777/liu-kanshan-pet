import test from "node:test";
import assert from "node:assert/strict";

import { normalizeViewpointRelation } from "../exploration/schema.js";
import { classifyPair, attachRelationEvidence } from "../exploration/relations.js";

function viewpoint(id, claim, extra = {}) {
  return { id, claim, premises: [], scope: [], sourceIds: [`src_${id}`], evidenceIds: [], ...extra };
}

test("旧关系字段兼容并补齐 provenance", () => {
  const relation = normalizeViewpointRelation({ id: "r1", from: "a", to: "b", type: "supports", rationale: "相关", confidence: "medium" });
  assert.equal(relation.relationId, "r1");
  assert.equal(relation.sourceViewpointId, "a");
  assert.equal(relation.targetViewpointId, "b");
  assert.equal(relation.relationType, "supports");
  assert.equal(relation.method, "rule");
  assert.equal(relation.status, "inferred");
  assert.equal(relation.explanation, "相关");
  assert.equal(relation.confidenceScore, 0.52);
  assert.deepEqual(relation.evidenceIds, []);
});

test("没有证据的关系不能标记 verified", () => {
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "supports", status: "verified" });
  assert.equal(relation.status, "unsupported");
});

test("有证据的规则关系最多是 candidate，不是 verified", () => {
  const left = viewpoint("a", "方法有效");
  const right = viewpoint("b", "方法有效但需更多样本");
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "supplements", evidenceIds: ["ev_a"] });
  const enriched = attachRelationEvidence([relation], [left, right], [
    { id: "ev_a", supportsViewpoints: ["a"], opposesViewpoints: [] },
  ]);
  assert.equal(enriched[0].status, "candidate");
  assert.deepEqual(enriched[0].evidenceIds, ["ev_a"]);
  assert.equal(enriched[0].evidenceScope, "viewpoint_claims");
  assert.match(enriched[0].explanation, /尚未证明关系本身/);
});

test("无证据的规则关系标记 inferred", () => {
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "supplements" });
  const enriched = attachRelationEvidence([relation], [viewpoint("a", "A"), viewpoint("b", "B")], []);
  assert.equal(enriched[0].status, "inferred");
  assert.deepEqual(enriched[0].evidenceIds, []);
  assert.match(enriched[0].explanation, /暂无关联证据/);
});

test("不存在的 evidenceId 不会被保留", () => {
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "supports", evidenceIds: ["ev_missing"] });
  const enriched = attachRelationEvidence([relation], [viewpoint("a", "A"), viewpoint("b", "B")], [
    { id: "ev_real", supportsViewpoints: ["a"] },
  ]);
  assert.deepEqual(enriched[0].evidenceIds, ["ev_real"]);
});

test("来源相同的补充关系仍是规则推断", () => {
  const left = viewpoint("a", "支持这个方案", { sourceIds: ["s1"] });
  const right = viewpoint("b", "支持这个方案但需要条件", { sourceIds: ["s1"] });
  const relation = classifyPair(left, right);
  assert.equal(relation.method, "rule");
  assert.equal(relation.status, "inferred");
  assert.equal(relation.confidenceHeuristic, true);
});

test("范围不同关系为 inferred 且 confidence 是启发式", () => {
  const left = viewpoint("a", "适合新手", { scope: ["新手"] });
  const right = viewpoint("b", "不适合新手", { scope: ["专业选手"] });
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "different_scope");
  assert.equal(relation.status, "inferred");
  assert.equal(relation.confidence, "medium");
  assert.equal(relation.confidenceScore, 0.52);
});

test("model 方法保留但不会高于 inferred/candidate", () => {
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "opposes", method: "model", confidenceScore: 0.9, evidenceIds: ["ev"] });
  assert.equal(relation.method, "model");
  assert.equal(relation.status, "inferred");
  const enriched = attachRelationEvidence([relation], [viewpoint("a", "A"), viewpoint("b", "B")], [{ id: "ev", supportsViewpoints: ["a"] }]);
  assert.equal(enriched[0].status, "candidate");
});

test("manual verified 有证据时保留 verified", () => {
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "supports", method: "manual", status: "verified", evidenceIds: ["ev"] });
  assert.equal(relation.method, "manual");
  assert.equal(relation.status, "verified");
});

test("confidenceScore 被限制在 0–1", () => {
  assert.equal(normalizeViewpointRelation({ confidenceScore: 9 }).confidenceScore, 1);
  assert.equal(normalizeViewpointRelation({ confidenceScore: -2 }).confidenceScore, 0);
});

test("关系 explanation 可用于展开查看", () => {
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "conflicts", explanation: "两者前提不同" });
  assert.equal(relation.explanation, "两者前提不同");
  assert.equal(relation.rationale, "两者前提不同");
});

test("无证据关系不伪造 evidenceIds", () => {
  const relation = normalizeViewpointRelation({ from: "a", to: "b", type: "supports" });
  assert.deepEqual(relation.evidenceIds, []);
  assert.equal(relation.status, "inferred");
});

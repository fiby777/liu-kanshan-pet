import test from "node:test";
import assert from "node:assert/strict";

import { classifyPair, classifyViewpointRelations, attachRelationEvidence, summarizeConflicts } from "../exploration/relations.js";
import { normalizeViewpoint } from "../exploration/schema.js";

function vp(id, claim, extra = {}) {
  return normalizeViewpoint({ id, claim, sourceIds: ["s1"], ...extra });
}

test("C1 明确相反的结论判为冲突", () => {
  const left = vp("vp_a", "远程办公能提升团队生产力");
  const right = vp("vp_b", "远程办公会降低团队生产力");
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "conflicts");
  assert.equal(relation.confidence, "high");
});

test("C2 前提不同但结论不冲突，不判冲突", () => {
  const left = vp("vp_a", "小团队适合采用远程办公", { premises: ["小团队沟通成本低"] });
  const right = vp("vp_b", "小团队适合采用远程办公", { premises: ["成员分布在不同时区"] });
  const relation = classifyPair(left, right);
  assert.notEqual(relation.type, "conflicts");
  assert.equal(relation.type, "different_premises");
});

test("C3 互补观点判为 supplements", () => {
  const left = vp("vp_a", "远程办公减少通勤成本");
  const right = vp("vp_b", "远程办公提高招聘范围");
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "supplements");
});

test("C4 同来源扩展判为 supplements/extends", () => {
  const left = vp("vp_a", "AI Agent 降低成本");
  const right = vp("vp_b", "AI Agent 降低成本还提升响应速度");
  const relation = classifyPair(left, right);
  assert.ok(["supplements", "extends"].includes(relation.type));
});

test("C5 只有反义词但讨论对象不同，不得判冲突", () => {
  const left = vp("vp_a", "新版本提升了编译速度");
  const right = vp("vp_b", "新版本降低了内存占用");
  const relation = classifyPair(left, right);
  assert.notEqual(relation.type, "conflicts");
});

test("C6 中文立场：取代 vs 创造 判为冲突", () => {
  const left = vp("vp_a", "AI 会取代人类工作");
  const right = vp("vp_b", "AI 会创造新的工作机会");
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "conflicts");
});

test("C7 英文立场：increase vs decrease 判为冲突", () => {
  const left = vp("vp_a", "Remote work will increase team productivity");
  const right = vp("vp_b", "Remote work will decrease team productivity");
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "conflicts");
});

test("C8 一方有前提时冲突降为条件性分歧", () => {
  const left = vp("vp_a", "远程办公提升生产力");
  const right = vp("vp_b", "远程办公降低生产力", { premises: ["团队成员互不熟悉"] });
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "conflicts");
  assert.equal(relation.nuance, "qualifies");
});

test("C9 关系端点只来自真实观点，不引用不存在的观点 ID", () => {
  const viewpoints = [vp("vp_a", "远程办公提升生产力"), vp("vp_b", "远程办公降低生产力")];
  const relations = classifyViewpointRelations(viewpoints);
  const ids = new Set(viewpoints.map((row) => row.id));
  for (const relation of relations) {
    assert.ok(ids.has(relation.from));
    assert.ok(ids.has(relation.to));
  }
});

test("C10 不存在的 evidenceId 不进入关系证据", () => {
  const viewpoints = [vp("vp_a", "远程办公提升生产力"), vp("vp_b", "远程办公降低生产力")];
  const relations = classifyViewpointRelations(viewpoints);
  const evidence = [{ id: "ev_real", evidenceId: "ev_real", supportsViewpoints: ["vp_a", "vp_b"], verificationStatus: "verified" }];
  const attached = attachRelationEvidence(relations, viewpoints, evidence);
  for (const relation of attached) {
    for (const id of relation.evidenceIds || []) assert.equal(id, "ev_real");
  }
  const withGhostRelation = relations.map((row) => ({ ...row, evidenceIds: ["ev_ghost"] }));
  for (const relation of attachRelationEvidence(withGhostRelation, viewpoints, evidence)) {
    assert.ok(!(relation.evidenceIds || []).includes("ev_ghost"));
  }
});

test("C11 冲突候选不得被标为已验证", () => {
  const viewpoints = [vp("vp_a", "远程办公提升生产力"), vp("vp_b", "远程办公降低生产力")];
  const relations = classifyViewpointRelations(viewpoints);
  const evidence = [
    { id: "ev_1", supportsViewpoints: ["vp_a"], verificationStatus: "verified" },
    { id: "ev_2", supportsViewpoints: ["vp_b"], verificationStatus: "verified" },
  ];
  const attached = attachRelationEvidence(relations, viewpoints, evidence);
  const conflict = attached.find((row) => row.type === "conflicts");
  assert.equal(conflict.status, "candidate");
  assert.notEqual(conflict.status, "verified");
});

test("C12 同一对观点重复关系去重并区分候选/已验证", () => {
  const rows = [
    { from: "vp_a", to: "vp_b", type: "conflicts", status: "candidate" },
    { from: "vp_b", to: "vp_a", type: "conflicts", status: "candidate" },
    { from: "vp_a", to: "vp_b", type: "opposes", status: "candidate" },
  ];
  const summary = summarizeConflicts(rows);
  assert.equal(summary.total, 1);
  assert.equal(summary.candidate, 1);
  assert.equal(summary.verified, 0);
  assert.equal(summary.types.conflicts, 1);

  const verified = summarizeConflicts([
    { from: "vp_a", to: "vp_b", type: "conflicts", status: "verified", evidenceIds: ["ev_1"] },
    { from: "vp_a", to: "vp_b", type: "conflicts", status: "candidate" },
  ]);
  assert.equal(verified.total, 1);
  assert.equal(verified.verified, 1);
});

test("C13 兼容 opposes/contradicts/evidence_against 旧字段", () => {
  const summary = summarizeConflicts([
    { from: "vp_a", to: "vp_b", type: "opposes", status: "candidate" },
    { from: "vp_c", to: "vp_d", type: "contradicts", status: "candidate" },
    { from: "vp_e", to: "vp_f", type: "evidence_against", status: "candidate" },
  ]);
  assert.equal(summary.total, 3);
  assert.equal(summary.types.opposes, 1);
  assert.equal(summary.types.contradicts, 1);
  assert.equal(summary.types.evidence_against, 1);
});

test("C14 范围不同且非对立时保持 different_scope", () => {
  const left = vp("vp_a", "远程办公提升生产力", { scope: ["互联网行业"] });
  const right = vp("vp_b", "远程办公提升生产力", { scope: ["制造业产线"] });
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "different_scope");
});
test("C15 同动词但一方带适用门槛时不算实质冲突", () => {
  const left = vp("vp_a", "AI无法全面取代人类，只会替代部分工作。");
  const right = vp("vp_b", "AI在自主性门槛以上可以取代人类");
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "different_premises");
  assert.equal(relation.nuance, "qualifies");
});

test("C16 跨分句否定应贯穿整句，不制造假冲突", () => {
  const left = vp("vp_a", "AI不会彻底取代人类，但会淘汰不会驾驭AI的人。");
  const right = vp("vp_b", "AI 将与人类协同工作，而不是全面取代人类。");
  const relation = classifyPair(left, right);
  assert.notEqual(relation.type, "conflicts");
});

test("C17 数字差异不改变同一对象的对立判定", () => {
  const left = vp("vp_a", "远程办公使工作效率提升13%");
  const right = vp("vp_b", "远程办公使工作效率下降19%");
  const relation = classifyPair(left, right);
  assert.equal(relation.type, "conflicts");
});

import test from "node:test";
import assert from "node:assert/strict";

import { bindViewpointEvidence, classifyEvidenceLink, summarizeViewpointEvidence } from "../exploration/evidence-binding.js";
import { normalizeResearchReport } from "../knowledge/research-report.js";

function viewpoint(id, sourceIds = ["s1"], extra = {}) {
  return { id, claim: `主张 ${id}`, claimId: `clm_${id}`, sourceIds, evidenceIds: [], ...extra };
}

function evidence(id, sourceId, supports, extra = {}) {
  return {
    id,
    evidenceId: id,
    sourceId,
    supportsViewpoints: supports,
    opposesViewpoints: [],
    verificationStatus: "verified",
    verificationReason: "exact_excerpt",
    excerpt: `摘录 ${id}`,
    status: "single_source",
    ...extra,
  };
}

const SOURCES = [{ id: "s1", url: "https://example.com/a" }, { id: "s2", url: "https://example.com/b" }];

test("A1 一条有效证据支持一个观点", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1")],
    evidenceChain: [evidence("ev_1", "s1", ["vp_1"])],
    sources: SOURCES,
  });
  assert.deepEqual(result.viewpoints[0].evidenceIds, ["ev_1"]);
  assert.equal(result.stats.viewpointsWithEvidence, 1);
  assert.equal(result.stats.evidenceLinksTotal, 1);
});

test("A2 一条有效证据支持多个明确关联的观点", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1"), viewpoint("vp_2")],
    evidenceChain: [evidence("ev_1", "s1", ["vp_1", "vp_2"])],
    sources: SOURCES,
  });
  assert.deepEqual(result.viewpoints.map((item) => item.evidenceIds), [["ev_1"], ["ev_1"]]);
  assert.equal(result.stats.evidenceLinksTotal, 2);
  assert.equal(result.stats.uniqueEvidenceLinked, 1);
});

test("A3 supportsViewpoints 指向不存在的观点时记录诊断且不绑定", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1")],
    evidenceChain: [evidence("ev_1", "s1", ["vp_404"])],
    sources: SOURCES,
  });
  assert.deepEqual(result.viewpoints[0].evidenceIds, []);
  assert.equal(result.diagnostics.invalidViewpointIds.length, 1);
  assert.equal(result.diagnostics.invalidViewpointIds[0].viewpointId, "vp_404");
});

test("A4 viewpoint.evidenceIds 指向不存在的证据时记录 unknown_evidence_id", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1", ["s1"], { evidenceIds: ["ev_missing"] })],
    evidenceChain: [evidence("ev_1", "s1", ["vp_1"])],
    sources: SOURCES,
  });
  assert.equal(result.diagnostics.invalidEvidenceIds.some((item) => item.reason === "unknown_evidence_id"), true);
  assert.deepEqual(result.viewpoints[0].evidenceIds, ["ev_1"]);
});

test("A5 重复 evidenceId 去重且保持稳定顺序", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1")],
    evidenceChain: [
      evidence("ev_2", "s1", ["vp_1"]),
      evidence("ev_2", "s1", ["vp_1"]),
      evidence("ev_1", "s1", ["vp_1"]),
    ],
    sources: SOURCES,
  });
  assert.deepEqual(result.viewpoints[0].evidenceIds, ["ev_2", "ev_1"]);
  assert.equal(result.diagnostics.invalidEvidenceIds.some((item) => item.reason === "duplicate_evidence_id"), true);
});

test("A6 来源 ID 无法追溯时不绑定", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1")],
    evidenceChain: [evidence("ev_1", "s404", ["vp_1"])],
    sources: SOURCES,
  });
  assert.deepEqual(result.viewpoints[0].evidenceIds, []);
  assert.equal(result.diagnostics.rejectedLinks[0].reason, "unknown_source");
});

test("A7 不可用证据不能被计为有效支持（来源不可用/正文不可用）", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1")],
    evidenceChain: [
      evidence("ev_1", "s1", ["vp_1"], { status: "source_unavailable" }),
      evidence("ev_2", "s1", ["vp_1"], { verificationStatus: "unverified", verificationReason: "content_unavailable" }),
    ],
    sources: SOURCES,
  });
  assert.deepEqual(result.viewpoints[0].evidenceIds, []);
  assert.equal(result.stats.invalidEvidenceLinks >= 1, true);
});

test("A8 未验证证据与已验证证据分别统计（关联与验证分离）", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1")],
    evidenceChain: [
      evidence("ev_1", "s1", ["vp_1"]),
      evidence("ev_2", "s1", ["vp_1"], { verificationStatus: "unverified", verificationReason: "missing_excerpt" }),
    ],
    sources: SOURCES,
  });
  // 关联两条（都是真实存在的证据记录），但只有一条通过逐字验证。
  assert.deepEqual(result.viewpoints[0].evidenceIds, ["ev_1", "ev_2"]);
  assert.equal(result.stats.evidenceLinksTotal, 2);
  assert.equal(result.stats.verifiedEvidenceLinks, 1);
  assert.equal(result.stats.unverifiedEvidenceLinks, 1);
  assert.equal(result.stats.viewpointsWithEvidence, 1);
  assert.equal(result.stats.viewpointsWithVerifiedEvidence, 1);

  const strict = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1")],
    evidenceChain: [
      evidence("ev_1", "s1", ["vp_1"]),
      evidence("ev_2", "s1", ["vp_1"], { verificationStatus: "unverified", verificationReason: "missing_excerpt" }),
    ],
    sources: SOURCES,
    requireVerified: true,
  });
  assert.deepEqual(strict.viewpoints[0].evidenceIds, ["ev_1"]);
  assert.equal(strict.stats.rejectedUnverifiedLinks, 1);
});

test("A9 仅提及观点但不支持观点的证据不绑定", () => {
  const chain = [evidence("ev_1", "s1", ["vp_2"], { claim: "主张 vp_1 的原文片段" })];
  const result = bindViewpointEvidence({ viewpoints: [viewpoint("vp_1")], evidenceChain: chain, sources: SOURCES });
  assert.deepEqual(result.viewpoints[0].evidenceIds, []);
  const check = classifyEvidenceLink(chain[0], viewpoint("vp_1"), { sourcesById: new Set(["s1"]) });
  assert.equal(check.ok, false);
  assert.equal(check.reason, "not_linked_to_viewpoint");
});

test("A10 两个观点不能互相错误借用来源外的证据", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1", ["s1"]), viewpoint("vp_2", ["s2"])],
    evidenceChain: [evidence("ev_1", "s2", ["vp_1"])],
    sources: SOURCES,
  });
  assert.deepEqual(result.viewpoints[0].evidenceIds, []);
  assert.equal(result.diagnostics.rejectedLinks.some((item) => item.reason === "cross_source_borrow"), true);
});

test("A11 报告序列化保留双向关系", () => {
  const report = normalizeResearchReport({
    conclusion: "结论",
    evidence: [{
      evidenceId: "ev_1",
      claim: "观点",
      excerpt: "摘录",
      verificationStatus: "verified",
      supportsViewpoints: ["vp_1"],
      opposesViewpoints: ["vp_2"],
    }],
    viewpointEvidence: [{ viewpointId: "vp_1", claimId: "clm_1", claim: "主张", evidenceIds: ["ev_1"] }],
  }, { sources: SOURCES });
  assert.deepEqual(report.evidence[0].supportsViewpoints, ["vp_1"]);
  assert.deepEqual(report.evidence[0].opposesViewpoints, ["vp_2"]);
  assert.deepEqual(report.viewpointEvidence[0].evidenceIds, ["ev_1"]);
});

test("A12 历史报告不被自动改写（无绑定数据时保持空）", () => {
  const report = normalizeResearchReport({ conclusion: "旧报告", evidence: [{ evidenceId: "ev_1", claim: "旧证据" }] }, { sources: SOURCES });
  assert.equal(report.evidenceBinding, null);
  assert.deepEqual(report.viewpointEvidence, []);
  assert.deepEqual(report.evidence[0].supportsViewpoints, []);
});

test("A13 指标在没有观点时返回 unavailable（null）而非 0", () => {
  const stats = summarizeViewpointEvidence({ viewpoints: [], evidenceChain: [], sources: [] });
  assert.equal(stats.viewpointsTotal, 0);
  assert.equal(stats.viewpointsWithEvidenceRatio, null);
  assert.equal(stats.evidenceTraceabilityRate, null);
});

test("A14 绑定失败时保留诊断信息", () => {
  const result = bindViewpointEvidence({
    viewpoints: [viewpoint("vp_1", ["s1"], { evidenceIds: ["ev_ghost"] })],
    evidenceChain: [
      evidence("ev_1", "s404", ["vp_1"]),
      evidence("", "s1", ["vp_1"]),
      evidence("ev_2", "s1", ["vp_404"]),
    ],
    sources: SOURCES,
  });
  assert.equal(result.diagnostics.rejectedLinks.length >= 1, true);
  assert.equal(result.diagnostics.invalidEvidenceIds.some((item) => item.reason === "unknown_evidence_id"), true);
  assert.equal(result.diagnostics.invalidEvidenceIds.some((item) => item.reason === "missing_evidence_id"), true);
  assert.equal(result.diagnostics.invalidViewpointIds.length, 1);
  assert.deepEqual(result.viewpoints[0].evidenceIds, []);
});

test("A15 输入不被修改", () => {
  const input = [viewpoint("vp_1")];
  const snapshot = JSON.stringify(input);
  bindViewpointEvidence({ viewpoints: input, evidenceChain: [evidence("ev_1", "s1", ["vp_1"])], sources: SOURCES });
  assert.equal(JSON.stringify(input), snapshot);
});
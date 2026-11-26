import test from "node:test";
import assert from "node:assert/strict";

import { buildQuality } from "../exploration/quality.js";

function source(id, status = "FULL_TEXT", extra = {}) {
  return { id, url: `https://example.com/${id}`, title: `来源 ${id}`, contentStatus: status, ...extra };
}
function question(id) {
  return { id, question: `子问题 ${id}` };
}
function reference(id, status = "verified", reason = "exact_excerpt") {
  return { sourceId: id, verificationStatus: status, verificationReason: reason, excerpt: status === "verified" ? "原文摘录" : "" };
}
function evidence(id, status = "verified") {
  return { evidenceId: `ev_${id}`, sourceId: id, verificationStatus: status, status: status === "verified" ? "single_source" : "unverified" };
}
function task(overrides = {}) {
  return {
    sources: [source("s1", "FULL_TEXT", { subQuestionIds: ["q1"] })],
    sourceAnalyses: { s1: { status: "done", analysis: { summary: { main_point: "结论" } } } },
    subQuestions: [question("q1")],
    report: { references: [reference("s1")], evidence: [evidence("s1")] },
    ...overrides,
  };
}

test("全文来源 + 已验证引用/证据 + 完整子问题：三维度良好", () => {
  const q = buildQuality(task());
  assert.equal(q.completeness.status, "good");
  assert.equal(q.evidenceReliability.status, "good");
  assert.equal(q.topicCoverage.status, "good");
  assert.equal(q.overall.status, "good");
  assert.equal(q.scoreHeuristic, true);
});

test("只有部分正文时完整度不能良好，0 全文受限", () => {
  const q = buildQuality(task({ sources: [source("s1", "PARTIAL_TEXT", { subQuestionIds: ["q1"] })] }));
  assert.notEqual(q.completeness.status, "good");
  assert(q.completeness.score <= 64);
  assert.equal(q.completeness.fullSources, 0);
});

test("只有摘要时完整度为低", () => {
  const q = buildQuality(task({ sources: [source("s1", "SUMMARY_ONLY", { subQuestionIds: ["q1"] })] }));
  assert.equal(q.completeness.status, "low");
  assert(q.completeness.summarySources, 1);
});

test("没有来源：完整度无法评估", () => {
  const q = buildQuality(task({ sources: [], sourceAnalyses: {}, report: { references: [], evidence: [] } }));
  assert.equal(q.completeness.status, "unavailable");
  assert.equal(q.completeness.score, null);
});

test("截断和失败分析会降低完整度", () => {
  const clean = buildQuality(task());
  const damaged = buildQuality(task({
    sources: [source("s1", "PARTIAL_TEXT", { subQuestionIds: ["q1"], isTruncated: true })],
    sourceAnalyses: { s1: { status: "failed" } },
  }));
  assert(damaged.completeness.score < clean.completeness.score);
  assert(damaged.completeness.truncatedSources, 1);
  assert(damaged.completeness.failedAnalyses, 1);
});

test("没有引用和证据：证据可信度 unavailable，综合分不伪造", () => {
  const q = buildQuality(task({ report: { references: [], evidence: [] } }));
  assert.equal(q.evidenceReliability.status, "unavailable");
  assert.equal(q.evidenceReliability.score, null);
  assert.equal(q.overall.score, null);
  assert.equal(q.overall.status, "insufficient_evidence");
});

test("全部空摘录：证据可信度为低，不因引用数量变高", () => {
  const q = buildQuality(task({
    report: {
      references: [reference("s1", "unverified", "missing_excerpt"), reference("s2", "unverified", "missing_excerpt")],
      evidence: [evidence("s1", "unverified")],
    },
  }));
  assert.equal(q.evidenceReliability.verifiedReferences, 0);
  assert.notEqual(q.evidenceReliability.status, "good");
  assert(q.evidenceReliability.score <= 25);
});

test("verified 与 unverified 混合：分别统计", () => {
  const q = buildQuality(task({
    report: {
      references: [reference("s1", "verified"), reference("s2", "unverified", "missing_excerpt")],
      evidence: [evidence("s1", "verified"), evidence("s2", "unverified")],
    },
  }));
  assert.equal(q.evidenceReliability.totalReferences, 2);
  assert.equal(q.evidenceReliability.verifiedReferences, 1);
  assert.equal(q.evidenceReliability.missingExcerpt, 1);
  assert.equal(q.evidenceReliability.status, "partial");
});

test("缺少来源的引用单独计数，不提高可信度", () => {
  const q = buildQuality(task({
    report: {
      references: [{ verificationStatus: "missing_source", verificationReason: "source_id_missing" }],
      evidence: [],
    },
  }));
  assert.equal(q.evidenceReliability.missingSource, 1);
  assert.equal(q.evidenceReliability.status, "low");
});

test("只有来源但没有内容/分析/证据：覆盖度不能良好", () => {
  const q = buildQuality(task({
    sources: [source("s1", "FAILED", { subQuestionIds: ["q1"] })],
    sourceAnalyses: {},
    report: { references: [reference("s1", "unverified", "content_unavailable")], evidence: [] },
  }));
  assert.notEqual(q.topicCoverage.status, "good");
  assert(q.topicCoverage.score < 50);
});

test("部分子问题覆盖：覆盖度部分完成", () => {
  const q = buildQuality(task({
    sources: [
      source("s1", "FULL_TEXT", { subQuestionIds: ["q1"] }),
      source("s2", "SUMMARY_ONLY", { subQuestionIds: ["q2"] }),
    ],
    sourceAnalyses: { s1: { status: "done", analysis: {} }, s2: { status: "failed" } },
    subQuestions: [question("q1"), question("q2")],
    report: { references: [reference("s1"), reference("s2", "unverified", "content_unavailable")], evidence: [evidence("s1")] },
  }));
  assert.equal(q.topicCoverage.status, "partial");
  assert.equal(q.topicCoverage.questionCount, 2);
  assert.equal(q.topicCoverage.coveredCount, 1);
});

test("没有子问题时覆盖度 unavailable", () => {
  const q = buildQuality(task({ subQuestions: [] }));
  assert.equal(q.topicCoverage.status, "unavailable");
});

test("证据极低时综合分不会显示为高可信", () => {
  const q = buildQuality(task({
    sources: [source("s1", "FULL_TEXT", { subQuestionIds: ["q1"] })],
    report: { references: [reference("s1", "unverified", "missing_excerpt")], evidence: [evidence("s1", "unverified")] },
  }));
  assert(q.overall.score <= 60);
  assert.notEqual(q.overall.status, "good");
});

test("历史扁平 quality 字段仍保留，新维度兼容旧报告", () => {
  const legacy = buildQuality(task());
  assert.equal(typeof legacy.legacyScore, "number");
  assert.equal(legacy.fullSources, 1);
  assert.equal(legacy.citationRate, 100);
  assert.equal(legacy.scoreVersion, "2.0");
});

test("历史 single_source/multiple_sources 标签不再被当作已验证", () => {
  const legacyEvidence = [
    { evidenceId: "ev_12z8o80", sourceId: "s1", status: "single_source", excerpt: "原文摘录" },
    { evidenceId: "ev_596y2p", sourceId: "s1", status: "multiple_sources", excerpt: "另一段摘录" },
  ];
  const q = buildQuality(task({ report: { references: [], evidence: legacyEvidence } }));
  assert.equal(q.evidenceReliability.verifiedEvidence, 0);
  assert.equal(q.evidenceReliability.legacyEvidence, 2);
  assert.equal(q.evidenceReliability.status, "low");
  assert.ok(q.evidenceReliability.reasons.some((line) => line.includes("历史证据缺少统一验证记录")));
});

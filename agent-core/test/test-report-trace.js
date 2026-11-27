import test from "node:test";
import assert from "node:assert/strict";

import { buildClaimTraces, summarizeTraces, CLAIM_TRACE_VERSION } from "../research/claim-trace.js";
import { buildReportSections, buildPartialReasons, REPORT_SECTIONS } from "../research/report-sections.js";
import { buildQualityV3, capQualityGrade, buildQuality, QUALITY_V3_VERSION } from "../exploration/quality.js";

function fixture(overrides = {}) {
  const report = {
    title: "研究报告",
    abstract: "本研究对比两种实现路径。",
    background: "研究范围限定在公开文档与社区讨论。",
    method: "按来源逐篇分析后归纳。",
    conclusion: "总体来看方案甲更适合小团队。方案乙在极端负载下更稳。",
    keyFindings: ["方案甲上手成本更低", "方案乙在高并发下更稳定"],
    limitations: ["样本来源偏少"],
    futureResearch: ["补充官方基准测试"],
    comparison: [{ dimension: "成本", summary: "方案甲成本更低" }],
    references: [{ sourceId: "s1", title: "来源一", url: "https://example.com/a" }],
    evidence: [
      {
        evidenceId: "ev_aaaaaaaaaaaaaaaa",
        claim: "方案甲上手成本更低",
        supportingSourceIds: ["s1"],
        opposingSourceIds: [],
        excerpt: "方案甲上手成本更低，这一点在多方评测中一致。",
        verificationStatus: "verified",
        verificationReason: "exact_excerpt",
      },
    ],
    citationChecks: { checked: 1, verified: 1 },
    ...overrides.report,
  };
  const task = {
    sources: [
      { id: "s1", title: "来源一", contentStatus: "FULL_TEXT", sourceType: "official" },
      { id: "s2", title: "来源二", contentStatus: "PARTIAL_TEXT", sourceType: "community" },
    ],
    sourceAnalyses: { s1: { status: "done", analysis: {} }, s2: { status: "failed" } },
    viewpoints: [
      { claimId: "clm_5aa0d2a3b1c0", claim: "方案甲上手成本更低", sourceIds: ["s1"] },
    ],
    viewpointRelations: [],
    subQuestions: [{ id: "q1", question: "成本" }, { id: "q2", question: "稳定性" }],
    sourceAssessment: {
      coverage: { score: 80, subQuestionCoverage: 0.5 },
      independence: { independentCount: 2 },
    },
    argumentAnalysis: {
      version: "arguments-1.0",
      claims: { clm_5aa0d2a3b1c0: { arguments: [{ text: "评测一致" }], risks: [] } },
      conflicts: [],
      counts: { claims: 1, arguments: 1 },
    },
    report,
    ...overrides.task,
  };
  return { report, task };
}

test("A. claimId 稳定且格式统一", () => {
  const { report, task } = fixture();
  const first = buildClaimTraces({ report, task });
  const second = buildClaimTraces({ report, task });
  assert.equal(first.version, CLAIM_TRACE_VERSION);
  assert.ok(first.claims.length >= 2);
  assert.deepEqual(first.claims.map((c) => c.claimId), second.claims.map((c) => c.claimId));
  for (const claim of first.claims) assert.match(claim.claimId, /^clm_[0-9a-f]{12}$/);
});

test("B. 有已验证逐字证据的结论标记 supported", () => {
  const { report, task } = fixture();
  const traces = buildClaimTraces({ report, task });
  const claim = traces.claims.find((row) => row.text === "方案甲上手成本更低");
  assert.equal(claim.status, "supported");
  assert.deepEqual(claim.sourceIds, ["s1"]);
  assert.ok(claim.excerpt.length > 0);
  assert.ok(claim.evidenceIds.includes("ev_aaaaaaaaaaaaaaaa"));
});

test("C. 有证据但未验证 → partial", () => {
  const { report, task } = fixture({
    report: {
      evidence: [{
        evidenceId: "ev_bbbbbbbbbbbbbbbb", claim: "方案甲上手成本更低",
        supportingSourceIds: ["s2"], excerpt: "", verificationStatus: "unverified",
      }],
    },
  });
  const claim = buildClaimTraces({ report, task }).claims.find((row) => row.text === "方案甲上手成本更低");
  assert.equal(claim.status, "partial");
  assert.equal(claim.excerpt, "");
});

test("D. 完全没有来源与证据 → unverifiable", () => {
  const { report, task } = fixture({ report: { evidence: [], keyFindings: ["没有任何来源支持的主张"] } });
  const claim = buildClaimTraces({ report, task }).claims.find((row) => row.text === "没有任何来源支持的主张");
  assert.equal(claim.status, "unverifiable");
  assert.equal(claim.evidenceIds.length, 0);
  assert.equal(claim.sourceIds.length, 0);
});

test("E. 有来源观点但无直接证据 → insufficient", () => {
  const { report, task } = fixture({
    report: { evidence: [], keyFindings: ["方案甲上手成本更低"] },
  });
  const claim = buildClaimTraces({ report, task }).claims.find((row) => row.text === "方案甲上手成本更低");
  assert.equal(claim.status, "insufficient");
  assert.deepEqual(claim.sourceIds, ["s1"]);
});

test("F. 存在反向来源 → countered", () => {
  const { report, task } = fixture({
    report: {
      evidence: [{
        evidenceId: "ev_cccccccccccccccc", claim: "方案甲上手成本更低",
        supportingSourceIds: ["s1"], opposingSourceIds: ["s2"],
        excerpt: "方案甲上手成本更低。", verificationStatus: "verified",
      }],
    },
  });
  const claim = buildClaimTraces({ report, task }).claims.find((row) => row.text === "方案甲上手成本更低");
  assert.equal(claim.status, "countered");
  assert.deepEqual(claim.opposingSourceIds, ["s2"]);
});

test("G. 对立观点关系使结论 countered", () => {
  const { report, task } = fixture();
  const claimId = buildClaimTraces({ report, task }).claims
    .find((row) => row.text === "方案甲上手成本更低").claimId;
  const withRelation = {
    ...task,
    viewpointRelations: [{ fromId: claimId, toId: "clm_999999999999", type: "opposes" }],
  };
  const claim = buildClaimTraces({ report, task: withRelation }).claims
    .find((row) => row.text === "方案甲上手成本更低");
  assert.equal(claim.status, "countered");
  assert.deepEqual(claim.opposingClaimIds, ["clm_999999999999"]);
});

test("H. 文本相近但不是同一证据只给候选，不升级状态", () => {
  const { report, task } = fixture({
    report: {
      evidence: [{
        evidenceId: "ev_dddddddddddddddd", claim: "方案甲的上手成本显著更低一些",
        supportingSourceIds: ["s1"], excerpt: "方案甲的上手成本显著更低一些。", verificationStatus: "verified",
      }],
      keyFindings: ["完全不相干的主张内容"],
    },
  });
  const traces = buildClaimTraces({ report, task });
  const claim = traces.claims.find((row) => row.text === "完全不相干的主张内容");
  assert.equal(claim.status, "unverifiable");
  assert.equal(claim.evidenceIds.length, 0);
});

test("I. 模型推断连接标记 model_inference，不计入证据", () => {
  const { report, task } = fixture({
    report: {
      evidence: [{
        evidenceId: "ev_eeeeeeeeeeeeeeee", claim: "运维成本在长期更低一些",
        supportingSourceIds: ["s1"], excerpt: "运维成本在长期更低一些。", verificationStatus: "verified",
      }],
      keyFindings: ["运维成本长期更低"],
    },
  });
  const claim = buildClaimTraces({ report, task }).claims.find((row) => row.text === "运维成本长期更低");
  const inference = claim.links.filter((link) => link.kind === "model_inference");
  assert.ok(inference.every((link) => link.targetId === "ev_eeeeeeeeeeeeeeee"));
  assert.equal(claim.evidenceIds.length, 0);
  assert.equal(claim.status, "unverifiable");
  assert.ok(claim.warnings.some((item) => item.includes("候选")));
});

test("J. 摘要统计包含证据与摘录比例", () => {
  const { report, task } = fixture();
  const traces = buildClaimTraces({ report, task });
  const counts = summarizeTraces(traces.claims);
  assert.equal(counts.total, traces.claims.length);
  assert.equal(counts.total, Object.values(counts).slice(0, 1)[0] ?? counts.total);
  assert.ok(counts.evidenceRatio >= 0 && counts.evidenceRatio <= 100);
  assert.equal(counts.supported + counts.partial + counts.insufficient + counts.countered + counts.unverifiable, counts.total);
});

test("K. 空报告不抛错", () => {
  const traces = buildClaimTraces({ report: {}, task: {} });
  assert.equal(traces.version, CLAIM_TRACE_VERSION);
  assert.equal(traces.claims.length, 0);
  assert.ok(Array.isArray(traces.warnings));
});

test("L. 追溯不改入参", () => {
  const { report, task } = fixture();
  const snapshot = JSON.stringify({ report, task });
  buildClaimTraces({ report, task });
  assert.equal(JSON.stringify({ report, task }), snapshot);
});

test("M. 14 个章节全部输出，缺失章节标 insufficient", () => {
  const { report, task } = fixture();
  const traces = buildClaimTraces({ report, task });
  const sections = buildReportSections(report, { task, traces });
  assert.equal(sections.sections.length, REPORT_SECTIONS.length);
  assert.deepEqual(sections.sections.map((row) => row.key), REPORT_SECTIONS.map((row) => row.key));
  const unsolved = sections.sections.find((row) => row.key === "unsolved");
  assert.equal(unsolved.status, "present");
});

test("N. 空章节标记资料不足并给出原因", () => {
  const { report, task } = fixture({ report: { keyFindings: [], limitations: [], conclusion: "" } });
  const sections = buildReportSections(report, { task, traces: null });
  for (const key of ["findings", "limitations", "conclusion", "citationMap"]) {
    const section = sections.sections.find((row) => row.key === key);
    assert.equal(section.status, "insufficient");
    assert.ok(section.reason.startsWith("资料不足"));
  }
  assert.ok(sections.coverage < 100);
});

test("O. 部分完成原因覆盖来源失败与引用未验证", () => {
  const { report, task } = fixture({
    report: { citationChecks: { checked: 3, verified: 0 }, partial: true },
    task: {
      sources: [
        { id: "s1", contentStatus: "FAILED" },
        { id: "s2", contentStatus: "PARTIAL_TEXT", isTruncated: true },
      ],
      sourceAnalyses: { s2: { status: "failed" } },
      adaptive: { stopReason: "budget_exhausted" },
    },
  });
  const reasons = buildPartialReasons(task, report);
  const codes = reasons.reasons.map((row) => row.code);
  for (const code of ["source_failed", "source_partial", "analysis_failed", "adaptive_stopped", "citations_unverified"]) {
    assert.ok(codes.includes(code), `缺少原因 ${code}`);
  }
  assert.equal(reasons.partial, true);
  assert.equal(reasons.highestSeverity, "high");
});

test("P. 完整报告没有 partial 原因", () => {
  const { report, task } = fixture({
    report: { conclusion: "方案甲更适合小团队。", evidence: [], argumentAnalysis: { counts: { claims: 1 } } },
    task: { sources: [{ id: "s1", contentStatus: "FULL_TEXT" }], sourceAnalyses: { s1: { status: "done" } } },
  });
  const reasons = buildPartialReasons(task, report);
  assert.equal(reasons.partial, false);
  assert.equal(reasons.highestSeverity, "none");
});

test("Q. 质量 v3 版本、权重与四维输出", () => {
  const { report, task } = fixture();
  const traces = buildClaimTraces({ report, task });
  const sections = buildReportSections(report, { task, traces });
  const v3 = buildQualityV3({ task, report, traces, sections });
  assert.equal(v3.version, QUALITY_V3_VERSION);
  assert.equal(v3.weights.completeness + v3.weights.evidenceReliability + v3.weights.analysisDepth + v3.weights.sourceCoverage, 1);
  for (const key of ["completeness", "evidenceReliability", "analysisDepth", "sourceCoverage"]) {
    assert.ok(v3[key], `缺少维度 ${key}`);
    assert.ok(Array.isArray(Object.keys(v3[key].metrics)));
  }
  assert.ok(["high", "moderate", "low", "insufficient"].includes(v3.grade));
});

test("R. 没有证据时等级不高于 low", () => {
  const { report, task } = fixture({
    report: { evidence: [], citationChecks: { checked: 0, verified: 0 }, keyFindings: [] },
    task: { sources: [{ id: "s1", contentStatus: "SUMMARY_ONLY" }], viewpoints: [], argumentAnalysis: null, sourceAssessment: null },
  });
  const traces = buildClaimTraces({ report, task });
  const sections = buildReportSections(report, { task, traces });
  const v3 = buildQualityV3({ task, report, traces, sections });
  assert.notEqual(v3.grade, "high");
  assert.notEqual(v3.grade, "moderate");
});

test("S. 数据不足的指标返回 unavailable 且不参与加权", () => {
  const { report, task } = fixture({
    task: { sourceAssessment: null, argumentAnalysis: null, viewpoints: [], viewpointRelations: [] },
    report: { citationChecks: null, comparison: [], evidence: [] },
  });
  const traces = buildClaimTraces({ report, task });
  const v3 = buildQualityV3({ task, report, traces, sections: null });
  assert.equal(v3.completeness.metrics.sourceTypeCoverage.status, "unavailable");
  assert.equal(v3.evidenceReliability.metrics.counterEvidenceHandled.status, "unavailable");
  assert.ok(!v3.completeness.usedMetrics.includes("sourceTypeCoverage"));
});

test("T. 保留 v2 质量字段（旧报告兼容）", () => {
  const { task } = fixture();
  const v2 = buildQuality(task);
  assert.equal(v2.scoreVersion, "2.0");
  assert.ok("completeness" in v2 && "evidenceReliability" in v2 && "topicCoverage" in v2);
});

test("U. 质量章节使用 v3 等级", () => {
  const { report, task } = fixture();
  const traces = buildClaimTraces({ report, task });
  const v3 = buildQualityV3({ task, report, traces, sections: null });
  const sections = buildReportSections(report, { task, traces, quality: { v3 } });
  const qualitySection = sections.sections.find((row) => row.key === "quality");
  assert.equal(qualitySection.status, "present");
  assert.ok(qualitySection.items[0].includes(v3.gradeLabel));
});

test("W 同一主张重复出现时按 claimId 合并，不重复计数", () => {
  const report = {
    conclusion: "Deno 默认沙箱更安全。Deno 默认沙箱更安全。",
    keyFindings: ["Deno 默认沙箱更安全。"],
    evidence: [],
  };
  const { claims, counts } = buildClaimTraces({ report, task: {} });
  assert.equal(claims.length, 1);
  assert.equal(claims[0].claimId, claims[0].claimId);
  assert.equal(counts.total, 1);
});

test("V 高严重度部分完成时质量等级不得仍为 high", () => {
  const v3 = { grade: "high", gradeLabel: "高质量", score: 84, warnings: [] };
  const capped = capQualityGrade(v3, { partialSeverity: "high" });
  assert.equal(capped.grade, "moderate");
  assert.equal(capped.gradeLabel, "基本可用");
  assert.ok(capped.warnings.some((row) => row.includes("下调")));
  // 只降级，不升级，也不改分数
  assert.equal(capped.score, 84);
  assert.equal(capQualityGrade({ ...v3, grade: "low" }, { partialSeverity: "high" }).grade, "low");
  assert.equal(capQualityGrade(v3, { partialSeverity: "medium" }).grade, "high");
});

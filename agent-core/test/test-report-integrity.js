import test from "node:test";
import assert from "node:assert/strict";

import { buildDeterministicReferences, summarizeReferences } from "../research/report-references.js";
import { buildReportSections, buildPartialReasons, REPORT_SECTIONS } from "../research/report-sections.js";

function src(id, url, extra = {}) {
  return { id, url, title: `标题 ${id}`, sourceProvider: "web", contentStatus: "FULL_TEXT", ...extra };
}

function evidence(sourceId, excerpt, extra = {}) {
  return {
    evidenceId: `ev_${sourceId}_1`,
    sourceId,
    excerpt,
    verificationStatus: "verified",
    verificationReason: "exact_excerpt",
    claim: `claim ${sourceId}`,
    ...extra,
  };
}

function baseReport(overrides = {}) {
  return {
    title: "研究报告",
    abstract: "本研究对比两种实现路径。",
    background: "研究范围限定在公开文档与社区讨论。",
    method: "按来源逐篇分析后归纳。",
    conclusion: "总体来看方案甲更适合小团队。",
    keyFindings: ["方案甲上手成本更低"],
    limitations: ["样本来源偏少"],
    futureResearch: ["补充官方基准测试"],
    comparison: [{ dimension: "成本", summary: "方案甲成本更低" }],
    evidence: [],
    references: [],
    ...overrides,
  };
}

// ---------------- References ----------------

test("R1 多个真实来源生成 references，字段来自来源数据", () => {
  const sources = [src("s1", "https://example.com/a"), src("s2", "https://example.org/b")];
  const out = buildDeterministicReferences({ sources });
  assert.equal(out.references.length, 2);
  assert.equal(out.references[0].sourceId, "s1");
  assert.equal(out.references[0].title, "标题 s1");
  assert.equal(out.references[0].publisher, "example.com");
  assert.equal(out.references[0].verificationStatus, "unverified");
});

test("R2 重复来源（同 URL）去重并记录", () => {
  const sources = [src("s1", "https://example.com/a"), src("s2", "https://www.example.com/a/")];
  const out = buildDeterministicReferences({ sources });
  assert.equal(out.references.length, 1);
  assert.equal(out.diagnostics.duplicates.length, 1);
  assert.equal(out.diagnostics.duplicates[0].duplicateOf, "s1");
});

test("R3 无效 URL 不进入有效 references", () => {
  const sources = [src("s1", "javascript:alert(1)"), src("s2", ""), src("s3", "https://ok.example/x")];
  const out = buildDeterministicReferences({ sources });
  assert.equal(out.references.length, 1);
  assert.equal(out.references[0].sourceId, "s3");
  assert.equal(out.diagnostics.dropped.length, 2);
  assert.ok(out.diagnostics.dropped.every((row) => row.reason === "missing_url"));
});

test("R4 模型给出的不存在 sourceId 被丢弃", () => {
  const sources = [src("s1", "https://example.com/a")];
  const out = buildDeterministicReferences({
    sources,
    modelReferences: [{ sourceId: "s9", url: "https://example.com/a", excerpt: "x" }],
  });
  assert.equal(out.references.length, 1);
  assert.equal(out.diagnostics.modelRefs.dropped[0].reason, "unknown_source");
  assert.equal(out.references[0].excerpt, "");
});

test("R5 模型引用的 URL 与真实来源不一致时丢弃（防编造）", () => {
  const sources = [src("s1", "https://example.com/a")];
  const out = buildDeterministicReferences({
    sources,
    modelReferences: [{ sourceId: "s1", url: "https://fake.example.com/a", excerpt: "编造" }],
  });
  assert.equal(out.diagnostics.modelRefs.dropped[0].reason, "url_mismatch");
  assert.equal(out.references[0].excerpt, "");
});

test("R6 模型引用没有 URL 时仍可保留，但摘录只是候选待验证", () => {
  const sources = [src("s1", "https://example.com/a")];
  const out = buildDeterministicReferences({ sources, modelReferences: [{ sourceId: "s1", excerpt: "候选摘录" }] });
  assert.equal(out.references[0].excerpt, "候选摘录");
  assert.equal(out.references[0].excerptOrigin, "model");
  assert.equal(out.references[0].verificationStatus, "unverified");
  assert.equal(out.references[0].verificationReason, "pending_verification");
});

test("R7 没有已验证摘录时只列来源，不伪造摘录", () => {
  const sources = [src("s1", "https://example.com/a")];
  const out = buildDeterministicReferences({ sources, evidenceChain: [evidence("s1", "", { verificationStatus: "unverified" })] });
  assert.equal(out.references[0].excerpt, "");
  assert.equal(out.references[0].verificationReason, "missing_excerpt");
});

test("R8 已验证摘录与来源保持一致", () => {
  const sources = [src("s1", "https://example.com/a")];
  const out = buildDeterministicReferences({ sources, evidenceChain: [evidence("s1", "逐字原文片段")] });
  assert.equal(out.references[0].excerpt, "逐字原文片段");
  assert.equal(out.references[0].excerptOrigin, "verified_evidence");
  assert.equal(out.references[0].excerptEvidenceId, "ev_s1_1");
  assert.equal(out.references[0].verificationStatus, "verified");
});

test("R9 不跨来源借用摘录", () => {
  const sources = [src("s1", "https://example.com/a"), src("s2", "https://example.com/b")];
  const out = buildDeterministicReferences({ sources, evidenceChain: [evidence("s1", "只属于 s1 的原文")] });
  const s1 = out.references.find((row) => row.sourceId === "s1");
  const s2 = out.references.find((row) => row.sourceId === "s2");
  assert.equal(s1.excerpt, "只属于 s1 的原文");
  assert.equal(s2.excerpt, "");
});

test("R10 references 与观点级证据关联相互独立", () => {
  const sources = [src("s1", "https://example.com/a")];
  const out = buildDeterministicReferences({ sources, evidenceChain: [evidence("s1", "原文")] });
  assert.equal(out.references.length, 1);
  assert.equal(out.references[0].supportsViewpoints, undefined);
  assert.equal(out.references[0].excerptOrigin, "verified_evidence");
});

// ---------------- Sections ----------------

test("S11 正常章节通过内容校验", () => {
  const report = baseReport({ references: [{ sourceId: "s1", title: "来源一", url: "https://example.com/a" }] });
  const sections = buildReportSections(report, { task: {} });
  assert.equal(sections.sections.length, REPORT_SECTIONS.length);
  assert.equal(sections.sections.find((row) => row.key === "findings").status, "present");
  assert.equal(sections.sections.find((row) => row.key === "method").status, "present");
});

test("S12 空章节被识别为 insufficient", () => {
  const report = baseReport({ limitations: [] });
  const sections = buildReportSections(report, { task: {} });
  const row = sections.sections.find((section) => section.key === "limitations");
  assert.equal(row.status, "insufficient");
  assert.equal(row.reasonCode, "empty_section_summary");
});

test("S13 占位文字不被当作有效内容", () => {
  const report = baseReport({ limitations: ["暂无"] });
  const sections = buildReportSections(report, { task: {} });
  const row = sections.sections.find((section) => section.key === "limitations");
  assert.equal(row.status, "insufficient");
  assert.equal(row.reasonCode, "empty_section_summary");
});

test("S14 短但有意义的章节不被误杀", () => {
  const report = baseReport({ futureResearch: ["补充官方基准测试"] });
  const sections = buildReportSections(report, { task: {} });
  assert.equal(sections.sections.find((section) => section.key === "unsolved").status, "present");
});

test("S15 过短且无信息的章节被识别为内容不足", () => {
  const report = baseReport({ limitations: ["偏少"] });
  const sections = buildReportSections(report, { task: {} });
  const row = sections.sections.find((section) => section.key === "limitations");
  assert.equal(row.status, "insufficient");
  assert.equal(row.reasonCode, "insufficient_section_content");
});

test("S16 原文没有章节结构时报告不伪造章节", () => {
  const report = baseReport();
  const sections = buildReportSections(report, { task: {}, sourceSections: [] });
  assert.equal(sections.sourceSectionsNotCovered, false);
  assert.equal(sections.sections.length, REPORT_SECTIONS.length);
});

test("S17 原文有章节而报告遗漏时产生 source_sections_not_covered", () => {
  const report = baseReport({ limitations: [] });
  const sections = buildReportSections(report, { task: {}, sourceSections: ["原文 3.1", "原文 3.2"] });
  assert.equal(sections.sourceSectionsNotCovered, true);
  const reasons = buildPartialReasons({ sources: [] }, { ...report, sections });
  assert.ok(reasons.reasons.some((row) => row.code === "source_sections_not_covered"));
});

test("S18 章节顺序稳定且无重复", () => {
  const sections = buildReportSections(baseReport(), { task: {} });
  assert.equal(sections.orderOk, true);
  assert.deepEqual(sections.sections.map((row) => row.key), REPORT_SECTIONS.map((row) => row.key));
  assert.deepEqual(sections.duplicateKeys, []);
});

// ---------------- Integrity ----------------

test("I19 缺少 references 时进入 partialReasons", () => {
  const reasons = buildPartialReasons({ sources: [src("s1", "https://example.com/a")] }, baseReport({ references: [] }));
  const row = reasons.reasons.find((item) => item.code === "references_missing");
  assert.ok(row);
  assert.equal(row.severity, "high");
  assert.equal(reasons.partial, true);
});

test("I20 references 指向不存在来源时进入 partialReasons", () => {
  const reasons = buildPartialReasons(
    { sources: [src("s1", "https://example.com/a")] },
    baseReport({ references: [{ sourceId: "ghost", url: "https://example.com/a" }] }),
  );
  assert.ok(reasons.reasons.some((item) => item.code === "references_invalid"));
});

test("I21 JSON 可解析但章节缺失时仍标记 partial", () => {
  const report = baseReport({ keyFindings: [], limitations: [], conclusion: "" });
  const sections = buildReportSections(report, { task: {} });
  const reasons = buildPartialReasons({ sources: [src("s1", "https://example.com/a")] }, { ...report, sections });
  assert.equal(reasons.partial, true);
  assert.ok(reasons.reasons.some((item) => item.code === "sections_missing"));
});

test("I22 完整报告不会被误判为 partial", () => {
  const sources = [src("s1", "https://example.com/a")];
  const report = baseReport({
    references: [{ sourceId: "s1", title: "来源一", url: "https://example.com/a" }],
    evidence: [{ claim: "方案甲上手成本更低", supportingSourceIds: ["s1"], excerpt: "原文", verificationStatus: "verified" }],
    citationChecks: { checked: 1, verified: 1 },
  });
  const sections = buildReportSections(report, { task: { sources } });
  const reasons = buildPartialReasons({ sources, citationChecks: report.citationChecks }, { ...report, sections });
  assert.equal(reasons.partial, false, JSON.stringify(reasons.reasons));
});

test("I23 校验函数不改写入参（历史报告只读）", () => {
  const report = baseReport({ limitations: [] });
  const task = { sources: [src("s1", "https://example.com/a")] };
  const snapshot = JSON.stringify({ report, task });
  buildReportSections(report, { task });
  buildPartialReasons(task, report);
  buildDeterministicReferences({ sources: task.sources });
  assert.equal(JSON.stringify({ report, task }), snapshot);
});

test("I24 P0-1/P0-2 数据关系保持（viewpointEvidence 与 evidenceBinding 不受影响）", () => {
  const sources = [src("s1", "https://example.com/a")];
  const report = baseReport({
    references: [{ sourceId: "s1", url: "https://example.com/a" }],
    evidenceBinding: { version: "evidence-binding-1.0", viewpointsWithEvidence: 1 },
    viewpointEvidence: [{ viewpointId: "vp_a", evidenceIds: ["ev_s1_1"] }],
  });
  const out = buildDeterministicReferences({ sources, evidenceChain: [evidence("s1", "原文")] });
  assert.equal(out.references.length, 1);
  assert.equal(report.viewpointEvidence[0].evidenceIds[0], "ev_s1_1");
  assert.equal(report.evidenceBinding.viewpointsWithEvidence, 1);
  const summary = summarizeReferences({ references: out.references }, sources);
  assert.equal(summary.available, true);
  assert.equal(summary.total, 1);
  assert.deepEqual(summary.invalidSourceIds, []);
});
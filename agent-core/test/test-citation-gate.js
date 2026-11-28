import assert from "node:assert/strict";
import test from "node:test";

import {
  EXTRACTION_STATUSES,
  normalizeForCompare,
  unifyReportEvidence,
  verifyEvidence,
} from "../research/evidence-verify.js";
import { sanitizeEvidenceSourceIds } from "../knowledge/research-report.js";
import { locateSnippetInBody } from "../research/executor.js";

const SRC_A = "https://example.com/a";
const SRC_B = "https://example.com/b";
const BODY_A = "AI Agent 的架构分为模型层与执行层。模型负责推理，执行层负责工具调用与状态维护。";
const BODY_B = "成本下降主要来自推理优化、缓存与更小的模型组合，而不是单一技术突破。";

function sources() {
  return [
    { id: SRC_A, url: SRC_A, contentRef: "ref_a", contentStatus: "FULL_TEXT", evidenceEligible: true },
    { id: SRC_B, url: SRC_B, contentRef: "ref_b", contentStatus: "FULL_TEXT", evidenceEligible: true },
  ];
}

function store(bodies = { ref_a: BODY_A, ref_b: BODY_B }) {
  return {
    async get(ref) {
      const value = bodies[ref];
      return value ? { content: value } : null;
    },
  };
}

function report(overrides = {}) {
  return {
    references: [{ sourceId: SRC_A, url: SRC_A, excerpt: "模型负责推理，执行层负责工具调用与状态维护" }],
    evidence: [{ claim: "Agent 分为模型层与执行层", supportingSourceIds: [SRC_A], opposingSourceIds: [], excerpt: "模型负责推理，执行层负责工具调用与状态维护" }],
    ...overrides,
  };
}

// ---------- A. 最终报告逐字闸门 ----------

test("A1 原文逐字摘录保留并 verified", async () => {
  const r = report();
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "verified");
  assert.equal(r.references[0].excerpt, "模型负责推理，执行层负责工具调用与状态维护");
  assert.equal(r.references[0].extractionStatus, "verbatim");
  assert.equal(r.references[0].matchMode, "exact");
});

test("A2 模型概述被隐藏到 excerptRaw，正式摘录置空", async () => {
  const r = report();
  r.references[0].excerpt = "介绍了 AI Agent 的主流架构。";
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  const ref = r.references[0];
  assert.equal(ref.verificationStatus, "unverified");
  assert.equal(ref.verificationReason, "excerpt_mismatch");
  assert.equal(ref.excerpt, "");
  assert.equal(ref.excerptRaw, "介绍了 AI Agent 的主流架构。");
  assert.equal(ref.extractionStatus, "paraphrased");
  assert.equal(r.citationChecks.excerpt_hidden, 1);
});

test("A3 搜索摘要带日期前缀不能冒充原文", async () => {
  const r = report();
  r.references[0].excerpt = "2026年5月7日 · AI Agent 的架构分为模型层与执行层。";
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].excerpt, "");
  assert.equal(r.references[0].extractionStatus, "paraphrased");
});

test("A4 跨来源错绑：B 的摘录绑到 A 不能通过", async () => {
  const r = report();
  r.references[0] = { sourceId: SRC_A, url: SRC_A, excerpt: "成本下降主要来自推理优化、缓存与更小的模型组合" };
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "excerpt_mismatch");
  assert.equal(r.references[0].excerpt, "");
});

test("A5 不存在的来源 ID 标注 invalidSourceIds 且不猜测映射", async () => {
  const r = report();
  r.evidence[0].supportingSourceIds = ["single_source"];
  r.references[0].sourceId = "single_source";
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.evidence[0].verificationStatus, "missing_source");
  assert.deepEqual(r.evidence[0].invalidSourceIds, ["single_source"]);
  assert.equal(r.evidence[0].invalidSourceId, true);
  assert.equal(r.references[0].verificationStatus, "missing_source");
  assert.ok(r.citationChecks.invalid_source_id >= 1);
});

test("A6 空摘录为 missing_excerpt，不借用其他来源", async () => {
  const r = report();
  r.evidence[0].excerpt = "";
  r.references[0].excerpt = "";
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "missing_excerpt");
  assert.equal(r.references[0].excerpt, "");
});

test("A7 正文不可用：content_unavailable 且不展示摘录", async () => {
  const r = report();
  const missingStore = { async get() { return null; } };
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: missingStore });
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "content_unavailable");
  assert.equal(r.references[0].excerpt, "");
  assert.equal(r.references[0].excerptRaw, "模型负责推理，执行层负责工具调用与状态维护");
});

test("A8 历史空摘录 verified 会被降级，不保留假 verified", async () => {
  const r = report();
  r.references[0] = { sourceId: SRC_A, url: SRC_A, excerpt: "", verificationStatus: "verified" };
  // 同来源也没有已验证证据可复用：不得凭空变成 verified。
  r.evidence[0].excerpt = "";
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "missing_excerpt");
  assert.equal(r.references[0].legacyVerificationStatus, "verified");
});

test("A9 仅摘要来源且无正文：summary_only_source", async () => {
  const r = report();
  const summarySources = [{ id: SRC_A, url: SRC_A, contentRef: "", contentStatus: "SUMMARY_ONLY", evidenceEligible: true }];
  await unifyReportEvidence({ report: r, sources: summarySources, contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "summary_only_source");
  assert.equal(r.citationChecks.summary_only_source, 1);
});

test("A10 来源形态不合格：unsupported_content_type", async () => {
  const r = report();
  const blocked = [{ id: SRC_A, url: SRC_A, contentRef: "ref_a", contentStatus: "FULL_TEXT", evidenceEligible: false }];
  await unifyReportEvidence({ report: r, sources: blocked, contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "unsupported_content_type");
  assert.equal(r.references[0].excerpt, "");
});

test("A11 多条引用部分成功部分失败，逐一判定", async () => {
  const r = report();
  r.references.push({ sourceId: SRC_B, url: SRC_B, excerpt: "介绍了成本下降。" });
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.references[0].verificationStatus, "verified");
  assert.equal(r.references[1].verificationStatus, "unverified");
  assert.equal(r.references[1].excerpt, "");
  assert.equal(r.citationChecks.verified, 1);
  assert.equal(r.citationChecks.excerpt_mismatch, 1);
});

test("A12 同一输入重复校验幂等", async () => {
  const r = report();
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  const first = { id: r.references[0].evidenceId, status: r.references[0].verificationStatus };
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.references[0].evidenceId, first.id);
  assert.equal(r.references[0].verificationStatus, first.status);
});

test("A13 证据来自不合格来源时同样不得 verified", async () => {
  const r = report();
  const blocked = [{ id: SRC_A, url: SRC_A, contentRef: "ref_a", contentStatus: "FULL_TEXT", evidenceEligible: false }];
  await unifyReportEvidence({ report: r, sources: blocked, contentStore: store() });
  assert.equal(r.evidence[0].verificationStatus, "unverified");
  assert.equal(r.evidence[0].verificationReason, "unsupported_content_type");
  assert.equal(r.evidence[0].excerpt, "");
  assert.equal(r.evidence[0].excerptRaw, "模型负责推理，执行层负责工具调用与状态维护");
  assert.equal(r.citationChecks.evidence_hidden, 1);
  assert.equal(r.citationChecks.evidence_verified, 0);
});

test("A14 仅摘要来源的证据改判 summary_only_source", async () => {
  const r = report();
  const summarySources = [{ id: SRC_A, url: SRC_A, contentRef: "ref_a", contentStatus: "SUMMARY_ONLY", evidenceEligible: false }];
  await unifyReportEvidence({ report: r, sources: summarySources, contentStore: store() });
  assert.equal(r.evidence[0].verificationReason, "summary_only_source");
  assert.equal(r.evidence[0].extractionStatus, "summary_only");
  assert.equal(r.evidence[0].excerpt, "");
});

// ---------- B. localReport 定位 ----------

test("B1 摘要可在正文中定位时返回正文片段", () => {
  const located = locateSnippetInBody(BODY_A, "模型负责推理，执行层负责工具调用");
  assert.equal(located, "模型负责推理，执行层负责工具调用与状态维护。");
});

test("B2 摘要不在正文中返回空（不得用摘要冒充原文）", () => {
  assert.equal(locateSnippetInBody(BODY_A, "2026年5月7日 · 完全不同的摘要"), "");
});

test("B3 正文为空时返回空", () => {
  assert.equal(locateSnippetInBody("", "任意摘要"), "");
});

test("B4 仅空白/换行差异仍可定位", () => {
  const body = "第一行内容\n第二行 内容包含 关键 句子。\n第三行";
  const located = locateSnippetInBody(body, "第二行内容包含关键句子");
  assert.ok(located.startsWith("第二行"));
});

test("B5 全半角与零宽差异可定位但返回原文", () => {
  const body = "ＡＩ Agent 使用\u200b零宽字符的正文片段。";
  const located = locateSnippetInBody(body, "AI Agent 使用零宽字符的正文片段");
  assert.equal(located, body.trim());
});

test("B6 摘录长度上限 300 字", () => {
  const long = "很长的正文".repeat(200);
  const located = locateSnippetInBody(long, "很长的正文", 300);
  assert.ok(located.length <= 300);
});

// ---------- C. 来源 ID 白名单 ----------

test("C1 只保留真实存在的来源 ID", () => {
  const { kept, dropped } = sanitizeEvidenceSourceIds([SRC_A, "single_source", "source_id_1", SRC_B], new Set([SRC_A, SRC_B]));
  assert.deepEqual(kept, [SRC_A, SRC_B]);
  assert.deepEqual(dropped, ["single_source", "source_id_1"]);
});

test("C2 不按位置猜测：source_id_1 不会映射到第一个来源", async () => {
  const r = report();
  r.evidence[0].supportingSourceIds = ["source_id_1"];
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.evidence[0].verificationStatus, "missing_source");
  assert.deepEqual(r.evidence[0].invalidSourceIds, ["source_id_1"]);
  assert.equal(r.evidence[0].excerpt, "");
});

test("C3 空 ID 与重复 ID 安全处理", () => {
  const { kept, dropped } = sanitizeEvidenceSourceIds(["", SRC_A, SRC_A, null], new Set([SRC_A]));
  assert.deepEqual(kept, [SRC_A]);
  assert.deepEqual(dropped, []);
});

test("C4 混合合法与非法 ID 时保留合法关系", async () => {
  const r = report();
  r.evidence[0].supportingSourceIds = [SRC_A, "single_source"];
  await unifyReportEvidence({ report: r, sources: sources(), contentStore: store() });
  assert.equal(r.evidence[0].verificationStatus, "verified");
  assert.deepEqual(r.evidence[0].invalidSourceIds, ["single_source"]);
});

// ---------- D. 双轨规范化 ----------

test("D1 换行与连续空白折叠后可匹配", () => {
  assert.equal(normalizeForCompare("a\r\nb   c"), normalizeForCompare("a b c"));
});

test("D2 全角/半角、零宽字符可匹配", () => {
  assert.equal(normalizeForCompare("ＡＢＣ\u200b１２３"), normalizeForCompare("ABC123"));
});

test("D3 HTML 实体可匹配", () => {
  assert.equal(normalizeForCompare("Tom &amp; Jerry &lt;3"), normalizeForCompare("Tom & Jerry <3"));
});

test("D4 Unicode 组合字符经 NFKC 统一", () => {
  assert.equal(normalizeForCompare("e\u0301"), normalizeForCompare("é"));
});

test("D5 标点差异不被忽略", () => {
  assert.notEqual(normalizeForCompare("结论是：可以"), normalizeForCompare("结论是可以"));
});

test("D6 数字差异不被忽略", () => {
  assert.notEqual(normalizeForCompare("成本下降 30%"), normalizeForCompare("成本下降 50%"));
});

test("D7 中英文改写不被视为相同", () => {
  assert.notEqual(normalizeForCompare("模型负责推理"), normalizeForCompare("the model handles reasoning"));
});

test("D8 规范化不写入展示摘录：verified 仍返回原始文本", async () => {
  const r = report();
  const body = "ＡＩ Agent 使用\u200b零宽字符的正文片段。";
  r.references[0].excerpt = "AI Agent 使用零宽字符的正文片段";
  await unifyReportEvidence({
    report: r,
    sources: [{ id: SRC_A, url: SRC_A, contentRef: "ref_a", contentStatus: "FULL_TEXT", evidenceEligible: true }],
    contentStore: { async get() { return { content: body }; } },
  });
  assert.equal(r.references[0].verificationStatus, "verified");
  assert.equal(r.references[0].matchMode, "normalized");
  assert.equal(r.references[0].excerpt, "AI Agent 使用零宽字符的正文片段");
  assert.equal(r.references[0].normalizationVersion, "norm-2.0");
});

test("D9 extract 状态取值受控", () => {
  assert.deepEqual([...EXTRACTION_STATUSES].sort(), ["legacy", "paraphrased", "snippet_unlocated", "summary_only", "verbatim"].sort());
});

test("D10 verifyEvidence 对缺失来源不虚构摘录", async () => {
  const record = await verifyEvidence({
    sourceIds: ["nope"],
    excerpt: "任意摘录",
    sourcesById: new Map(),
    contentStore: store(),
  });
  assert.equal(record.verificationStatus, "missing_source");
  assert.equal(record.excerpt, "");
  assert.equal(record.excerptRaw, "任意摘录");
});
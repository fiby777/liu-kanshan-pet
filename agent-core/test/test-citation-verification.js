import test from "node:test";
import assert from "node:assert/strict";

import { createResearchExecutor } from "../research/executor.js";

function makeExecutor() {
  const content = new Map([
    ["c1", { content: "原文包含关键结论，以及完整的证据摘录。", length: 20 }],
    ["c3", { content: "另一个来源的正文。", length: 9 }],
  ]);
  return createResearchExecutor({
    store: {},
    tools: { execute: async () => ({ ok: true, data: {} }) },
    contentStore: {
      get: async (ref) => content.get(ref) || null,
    },
  });
}

function sources() {
  return [
    { id: "s1", url: "https://example.com/a", contentRef: "c1", contentStatus: "FULL_TEXT" },
    { id: "s2", url: "https://example.com/b", contentRef: "c2", contentStatus: "PARTIAL_TEXT" },
    { id: "s3", url: "https://example.com/c" },
  ];
}

function report(references, evidence = []) {
  return { references, evidence };
}

test("空摘录不能 verified", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s1", url: "https://example.com/a", excerpt: "" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "missing_excerpt");
  assert.equal(r.references[0].excerptLength, 0);
  assert.equal(r.citationChecks.verified, 0);
  assert.equal(r.citationChecks.missing_excerpt, 1);
});

test("只有空格的摘录按缺失处理", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s1", url: "https://example.com/a", excerpt: "   \n\t " }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationReason, "missing_excerpt");
  assert.equal(r.references[0].verificationStatus, "unverified");
});

test("匹配的摘录且有正文才能 verified", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s1", url: "https://example.com/a", excerpt: "关键结论" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "verified");
  assert.equal(r.references[0].verificationReason, "exact_excerpt");
  assert.equal(r.references[0].verifiedAgainst, "FULL_TEXT");
  assert.equal(r.citationChecks.verified, 1);
});

test("不匹配的摘录为 unverified", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s1", url: "https://example.com/a", excerpt: "不存在的句子" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "excerpt_mismatch");
});

test("缺少 sourceId 为 missing_source", async () => {
  const e = makeExecutor();
  const r = report([{ url: "https://example.com/a", excerpt: "关键结论" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "missing_source");
  assert.equal(r.references[0].verificationReason, "source_id_missing");
});

test("URL 不匹配不能 verified", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s1", url: "https://evil.example/a", excerpt: "关键结论" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "url_mismatch");
});

test("没有正文的引用不能假装 verified", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s2", url: "https://example.com/b", excerpt: "另一段摘录" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].verificationReason, "content_unavailable");
});

test("没有 sourceRef 的引用不能 verified", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s3", url: "https://example.com/c", excerpt: "正文" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationReason, "content_unavailable");
});

test("证据没有 sourceIds 为 missing_evidence", async () => {
  const e = makeExecutor();
  const r = report([], [{ claim: "无来源结论", excerpt: "关键结论", supportingSourceIds: [], opposingSourceIds: [] }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.evidence[0].verificationStatus, "unverified");
  assert.equal(r.evidence[0].verificationReason, "missing_evidence");
  assert.equal(r.citationChecks.evidence_missing_evidence, 1);
});

test("证据 sourceId 无效为 missing_source", async () => {
  const e = makeExecutor();
  const r = report([], [{ claim: "来源无效", excerpt: "关键结论", supportingSourceIds: ["s_missing"] }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.evidence[0].verificationStatus, "missing_source");
  assert.equal(r.evidence[0].verificationReason, "source_missing");
});

test("历史报告空摘录可读取但必须降级显示", async () => {
  const e = makeExecutor();
  const r = report([{ sourceId: "s1", url: "https://example.com/a", excerpt: "", verificationStatus: "verified" }]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "unverified");
  assert.equal(r.references[0].excerptLength, 0);
});

test("多条引用逐条验证，不能一条有效全绿", async () => {
  const e = makeExecutor();
  const r = report([
    { sourceId: "s1", url: "https://example.com/a", excerpt: "关键结论" },
    { sourceId: "s1", url: "https://example.com/a", excerpt: "" },
    { sourceId: "s2", url: "https://example.com/b", excerpt: "另一段摘录" },
  ]);
  await e.validateReportCitations(r, sources());
  assert.equal(r.references[0].verificationStatus, "verified");
  assert.equal(r.references[1].verificationStatus, "unverified");
  assert.equal(r.references[2].verificationStatus, "unverified");
  assert.equal(r.citationChecks.checked, 3);
  assert.equal(r.citationChecks.verified, 1);
  assert.equal(r.citationChecks.unverified, 2);
});

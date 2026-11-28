import assert from "node:assert/strict";
import test from "node:test";

import {
  EVIDENCE_ALGORITHM_VERSION,
  buildEvidenceIndex,
  canonicalEvidenceId,
  mapRelationEvidenceIds,
  normalizeExcerpt,
  summarizeVerification,
  syncEvidenceChain,
  unifyReportEvidence,
} from "../research/evidence-verify.js";

const SOURCE_A = "src_a";
const SOURCE_B = "src_b";
const BODY_A = "AI Agent 的架构可以分为模型层与执行层。模型负责推理，执行层负责工具调用与状态维护。";
const BODY_B = "成本下降主要来自推理优化、缓存与更小的模型组合，而不是单一技术突破。";

function makeStore(bodies) {
  return {
    async get(ref) {
      const value = bodies[ref];
      return value ? { content: value } : null;
    },
  };
}

function makeSources() {
  return [
    { id: SOURCE_A, url: "https://example.com/a", contentRef: "ref_a", contentStatus: "PARTIAL_TEXT" },
    { id: SOURCE_B, url: "https://example.com/b", contentRef: "ref_b", contentStatus: "PARTIAL_TEXT" },
  ];
}

function sourcesById(sources) {
  return new Map(sources.map((source) => [source.id, source]));
}

function makeReport(overrides = {}) {
  return {
    references: [
      { sourceId: SOURCE_A, excerpt: "模型负责推理，执行层负责工具调用与状态维护", url: "https://example.com/a" },
      { sourceId: SOURCE_B, excerpt: "成本下降主要来自推理优化", url: "https://example.com/b" },
    ],
    evidence: [
      {
        claim: "Agent 分为模型层与执行层",
        supportingSourceIds: [SOURCE_A],
        opposingSourceIds: [],
        excerpt: "模型负责推理，执行层负责工具调用与状态维护",
      },
      {
        claim: "成本下降来自推理优化",
        supportingSourceIds: [SOURCE_B],
        opposingSourceIds: [],
        excerpt: "成本下降主要来自推理优化",
      },
    ],
    ...overrides,
  };
}

test("同一证据在引用层与证据层获得同一 evidenceId 与 verified", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: BODY_B });
  const report = makeReport();
  const result = await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  assert.equal(report.evidence[0].verificationStatus, "verified");
  assert.equal(report.references[0].verificationStatus, "verified");
  assert.equal(report.evidence[0].evidenceId, report.references[0].evidenceId);
  assert.equal(report.references[0].evidenceId, result.index[report.evidence[0].evidenceId].evidenceId);
  assert.equal(report.evidence[0].algorithmVersion, EVIDENCE_ALGORITHM_VERSION);
  assert.ok(report.evidence[0].verifiedAt);
});

test("未命中正文的证据在两层都是 unverified/excerpt_mismatch", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: BODY_B });
  const report = makeReport();
  report.evidence[0].excerpt = "这段文字不在任何一个来源正文中";
  report.references[0].excerpt = "这段文字不在任何一个来源正文中";

  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  assert.equal(report.evidence[0].verificationStatus, "unverified");
  assert.equal(report.evidence[0].verificationReason, "excerpt_mismatch");
  assert.equal(report.references[0].verificationStatus, "unverified");
  assert.equal(report.references[0].verificationReason, "excerpt_mismatch");
  assert.equal(report.references[0].evidenceId, report.evidence[0].evidenceId);
});

test("引用没有摘录时复用同来源已验证摘录，并仍按原算法校验", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: BODY_B });
  const report = makeReport();
  report.references[0].excerpt = "";

  const { checks } = await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  assert.equal(report.evidence[0].verificationStatus, "verified");
  assert.equal(report.references[0].verificationStatus, "verified");
  assert.equal(report.references[0].excerptOrigin, "verified_evidence");
  assert.equal(report.references[0].excerptEvidenceId, report.evidence[0].evidenceId);
  assert.equal(report.references[0].evidenceId, report.evidence[0].evidenceId);
  assert.equal(checks.excerpt_borrowed, 1);
});

test("没有同来源已验证摘录时，空摘录引用仍为 missing_excerpt", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: BODY_B });
  const report = makeReport();
  report.evidence[0].excerpt = "";
  report.references[0].excerpt = "";

  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  assert.notEqual(report.evidence[0].verificationStatus, "verified");
  assert.equal(report.references[0].verificationStatus, "unverified");
  assert.equal(report.references[0].verificationReason, "missing_excerpt");
  assert.equal(report.references[0].excerptOrigin, undefined);
});

test("证据缺摘录时两层都给出 missing_excerpt", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: BODY_B });
  const report = makeReport();
  report.evidence[0].excerpt = "";
  report.references[0].excerpt = "";

  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  assert.equal(report.evidence[0].verificationStatus, "unverified");
  assert.equal(report.evidence[0].verificationReason, "missing_excerpt");
  assert.equal(report.references[0].verificationReason, "missing_excerpt");
});

test("来源不存在时标记 missing_source，不伪造匹配", async () => {
  const store = makeStore({ ref_a: BODY_A });
  const report = makeReport();
  report.evidence[0].supportingSourceIds = ["src_missing"];
  report.references[0].sourceId = "src_missing";

  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  assert.equal(report.evidence[0].verificationStatus, "missing_source");
  assert.equal(report.evidence[0].verificationReason, "source_missing");
  assert.equal(report.references[0].verificationStatus, "missing_source");
});

test("不同 sourceId 的相同摘录不会共享验证结果", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: "另一段完全不同的正文" });
  const report = makeReport();
  report.evidence[1].excerpt = report.evidence[0].excerpt;

  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  const a = report.evidence[0];
  const b = report.evidence[1];
  assert.notEqual(a.evidenceId, b.evidenceId);
  assert.equal(a.verificationStatus, "verified");
  assert.equal(b.verificationStatus, "unverified");
  assert.equal(b.verificationReason, "excerpt_mismatch");
});

test("重复构建得到稳定 evidenceId（可重复沉淀）", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: BODY_B });
  const first = makeReport();
  const second = makeReport();
  await unifyReportEvidence({ report: first, sources: makeSources(), contentStore: store });
  await unifyReportEvidence({ report: second, sources: makeSources(), contentStore: store });
  assert.deepEqual(
    first.evidence.map((row) => row.evidenceId),
    second.evidence.map((row) => row.evidenceId),
  );
});

test("摘录相似但不同不会被合并", async () => {
  const store = makeStore({ ref_a: BODY_A });
  const report = {
    references: [],
    evidence: [
      { claim: "a", supportingSourceIds: [SOURCE_A], excerpt: "模型负责推理" },
      { claim: "b", supportingSourceIds: [SOURCE_A], excerpt: "模型负责推理与工具" },
    ],
  };
  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });
  assert.notEqual(report.evidence[0].evidenceId, report.evidence[1].evidenceId);
  assert.equal(report.evidence[0].verificationStatus, "verified");
  assert.equal(report.evidence[1].verificationStatus, "unverified");
});

test("规范化只处理换行与首尾空白，不做模糊匹配", async () => {
  assert.equal(normalizeExcerpt("a\r\nb  "), "a\nb");
  const store = makeStore({ ref_a: `前文\n${BODY_A}\n后文` });
  const report = {
    references: [],
    evidence: [{ claim: "换行", supportingSourceIds: [SOURCE_A], excerpt: `  ${BODY_A}\r\n` }],
  };
  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });
  assert.equal(report.evidence[0].verificationStatus, "verified");

  const quoteReport = {
    references: [],
    evidence: [{ claim: "引号", supportingSourceIds: [SOURCE_A], excerpt: "“模型负责推理”" }],
  };
  await unifyReportEvidence({ report: quoteReport, sources: makeSources(), contentStore: store });
  assert.equal(quoteReport.evidence[0].verificationStatus, "unverified");
  assert.equal(quoteReport.evidence[0].verificationReason, "excerpt_mismatch");
});

test("历史报告：位置序号 id 被替换为稳定 id，状态保留", async () => {
  const store = makeStore({ ref_a: BODY_A });
  const report = {
    references: [{ sourceId: SOURCE_A, excerpt: "模型负责推理" }],
    evidence: [{ evidenceId: "ev_1", claim: "历史", supportingSourceIds: [SOURCE_A], excerpt: "模型负责推理", verificationStatus: "verified" }],
  };
  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });
  assert.match(report.evidence[0].evidenceId, /^ev_[0-9a-f]{16}$/);
  assert.equal(report.evidence[0].legacyEvidenceId, "ev_1");
  assert.equal(report.evidence[0].verificationStatus, "verified");
});

test("历史证据标 verified 但没有摘录：降级，不保留虚假 verified", async () => {
  const store = makeStore({ ref_a: BODY_A });
  const report = {
    references: [],
    evidence: [{ evidenceId: "ev_2", claim: "空摘录", supportingSourceIds: [SOURCE_A], excerpt: "", verificationStatus: "verified" }],
  };
  await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });
  assert.equal(report.evidence[0].verificationStatus, "unverified");
  assert.equal(report.evidence[0].verificationReason, "missing_excerpt");
  assert.equal(report.evidence[0].legacyVerificationStatus, "verified");
});

test("探索证据链使用同一 evidenceId 与状态", async () => {
  const store = makeStore({ ref_a: BODY_A });
  const sources = makeSources();
  const report = {
    references: [],
    evidence: [{ claim: "层", supportingSourceIds: [SOURCE_A], excerpt: "模型负责推理" }],
  };
  const { index } = await unifyReportEvidence({ report, sources, contentStore: store });
  const chain = [
    { id: "ev_12z8o80", claim: "层", sourceId: SOURCE_A, excerpt: "模型负责推理", status: "single_source" },
    { id: "ev_stale", claim: "空", sourceId: SOURCE_A, excerpt: "", status: "insufficient" },
  ];
  const relations = [{ relationId: "rel_1", evidenceIds: ["ev_12z8o80", "ev_stale"] }];

  syncEvidenceChain({ chain, index, sourcesById: sourcesById(sources) });
  const mapped = mapRelationEvidenceIds({ relations, chain });

  assert.equal(chain[0].evidenceId, report.evidence[0].evidenceId);
  assert.equal(chain[0].verificationStatus, "verified");
  assert.equal(chain[0].status, "single_source");
  assert.equal(chain[1].verificationStatus, "unverified");
  assert.equal(chain[1].legacyStatus, "insufficient");
  assert.equal(mapped[0].evidenceIds[0], report.evidence[0].evidenceId);
  assert.deepEqual(mapped[0].legacyEvidenceIds, ["ev_12z8o80", "ev_stale"]);
});

test("旧链路关系中的随机 ID 不会解析成 verified", async () => {
  const store = makeStore({ ref_a: BODY_A });
  const sources = makeSources();
  const report = { references: [], evidence: [] };
  const { index } = await unifyReportEvidence({ report, sources, contentStore: store });
  const chain = [{ id: "ev_unknown", claim: "未知", sourceId: SOURCE_A, excerpt: "", status: "single_source" }];
  syncEvidenceChain({ chain, index, sourcesById: sourcesById(sources) });
  const mapped = mapRelationEvidenceIds({ relations: [{ relationId: "rel_x", evidenceIds: ["ev_unknown"] }], chain });
  assert.equal(chain[0].verificationStatus, "unverified");
  assert.equal(chain[0].verificationReason, "missing_excerpt");
  assert.deepEqual(mapped[0].evidenceIds, [chain[0].evidenceId]);
  assert.deepEqual(mapped[0].legacyEvidenceIds, ["ev_unknown"]);
});

test("统计摘要与 citationChecks 语义一致", async () => {
  const store = makeStore({ ref_a: BODY_A, ref_b: BODY_B });
  const report = makeReport();
  report.references[1].excerpt = "";
  const { checks } = await unifyReportEvidence({ report, sources: makeSources(), contentStore: store });

  assert.equal(checks.evidence_checked, 2);
  assert.equal(checks.evidence_verified, 2);
  assert.equal(checks.checked, 2);
  assert.equal(checks.verified, 2);
  assert.equal(checks.missing_excerpt, 0);
  assert.equal(checks.excerpt_borrowed, 1);
  assert.equal(checks.missing_source, 0);

  const summary = summarizeVerification({ index: { a: { verificationStatus: "verified" }, b: { verificationStatus: "unverified" }, c: { verificationStatus: "missing_source" } } });
  assert.equal(summary.total, 3);
  assert.equal(summary.verified, 1);
  assert.equal(summary.unverified, 1);
  assert.equal(summary.missing_source, 1);
});

test("canonicalEvidenceId 对空摘录使用 claim 兜底且稳定", () => {
  const a = canonicalEvidenceId({ sourceIds: [SOURCE_A], excerpt: "", claim: "同一说法" });
  const b = canonicalEvidenceId({ sourceIds: [SOURCE_A], excerpt: "", claim: "同一说法" });
  const c = canonicalEvidenceId({ sourceIds: [SOURCE_A], excerpt: "", claim: "不同说法" });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^ev_[0-9a-f]{16}$/);
});

test("buildEvidenceIndex 不修改输入对象", async () => {
  const store = makeStore({ ref_a: BODY_A });
  const evidence = [{ claim: "只读", supportingSourceIds: [SOURCE_A], excerpt: "模型负责推理" }];
  const snapshot = JSON.parse(JSON.stringify(evidence));
  await buildEvidenceIndex({ evidence, sources: makeSources(), contentStore: store });
  assert.deepEqual(evidence, snapshot);
});
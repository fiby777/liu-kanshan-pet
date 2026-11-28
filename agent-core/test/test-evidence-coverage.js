import test from "node:test";
import assert from "node:assert/strict";

import { summarizeEvidenceCoverage, compareEvidenceCoverage } from "../research/evidence-coverage.js";

// P1.5-B：证据覆盖统计（纯函数，全部为构造数据，不访问网络、不调用模型）。

function baseTask(overrides = {}) {
  return {
    sources: [
      { id: "s1", contentStatus: "PARTIAL_TEXT" },
      { id: "s2", contentStatus: "PARTIAL_TEXT" },
      { id: "s3", contentStatus: "FULL_TEXT" },
    ],
    viewpoints: [{ claim: "a" }, { claim: "b" }],
    argumentAnalysis: {
      claims: {
        clm_1: { arguments: [{ text: "x" }, { text: "y" }] },
        clm_2: { arguments: [{ text: "z" }] },
      },
    },
    ...overrides,
  };
}

function baseReport(overrides = {}) {
  return {
    evidence: [
      { evidenceId: "ev_1", verificationStatus: "verified", excerpt: "原文一" },
      { evidenceId: "ev_2", verificationStatus: "unverified", excerpt: "" },
    ],
    citationChecks: { checked: 3, verified: 1, missing_excerpt: 1, excerpt_mismatch: 1 },
    traceability: {
      counts: { total: 3, supported: 1, partial: 1, insufficient: 0, countered: 1, unverifiable: 1 },
      claims: [
        { claimId: "clm_1", status: "supported", excerptLength: 10 },
        { claimId: "clm_2", status: "partial", excerptLength: 0 },
        { claimId: "clm_3", status: "unverifiable", excerptLength: 0 },
      ],
    },
    ...overrides,
  };
}

test("十个指标齐备且类型正确", () => {
  const result = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  const keys = [
    "viewpointCount", "argumentCount", "evidenceCount", "verifiedCount", "mismatchCount",
    "missingExcerptCount", "unsupportedConclusionCount", "partialTextSourceCount",
    "fullTextSourceCount", "conclusionTraceabilityStatus",
  ];
  for (const key of keys) assert.equal(key in result, true, key);
  assert.equal(typeof result.conclusionTraceabilityStatus, "string");
});

test("观点数与论据数来自任务结构，不估算", () => {
  const result = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  assert.equal(result.viewpointCount, 2);
  assert.equal(result.argumentCount, 3);
});

test("证据数与 verified 数取自报告字段", () => {
  const result = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  assert.equal(result.evidenceCount, 2);
  assert.equal(result.verifiedCount, 1);
});

test("报告无 evidence 校验状态时回退 citationChecks", () => {
  const report = baseReport({
    evidence: [{ evidenceId: "ev_1" }, { evidenceId: "ev_2" }],
    traceability: null,
    citationChecks: { checked: 3, verified: 1, missing_excerpt: 1, excerpt_mismatch: 1, evidence_verified: 1 },
  });
  const result = summarizeEvidenceCoverage({ task: baseTask(), report });
  assert.equal(result.verifiedCount, 1);
  assert.equal(result.missingExcerptCount, 1);
});

test("mismatch 数在有 traceability 时按 countered 统计", () => {
  const result = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  assert.equal(result.mismatchCount, 1);
});

test("无 traceability 时 mismatch 回退 excerpt_mismatch", () => {
  const result = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport({ traceability: null }) });
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.unsupportedConclusionCount, null);
});

test("无证据支撑的结论数只统计 unverifiable", () => {
  const result = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  assert.equal(result.unsupportedConclusionCount, 1);
});

test("全文与部分正文来源分别计数", () => {
  const result = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  assert.equal(result.partialTextSourceCount, 2);
  assert.equal(result.fullTextSourceCount, 1);
});

test("结论可追溯状态取 supported/partial/insufficient", () => {
  const supported = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  assert.equal(supported.conclusionTraceabilityStatus, "supported");
  const partial = summarizeEvidenceCoverage({
    task: baseTask(),
    report: baseReport({ traceability: { counts: { supported: 0, partial: 2 }, claims: [] } }),
  });
  assert.equal(partial.conclusionTraceabilityStatus, "partial");
  const insufficient = summarizeEvidenceCoverage({
    task: baseTask(),
    report: baseReport({ traceability: { counts: { supported: 0, partial: 0 }, claims: [] } }),
  });
  assert.equal(insufficient.conclusionTraceabilityStatus, "insufficient");
});

test("缺任务或报告时不抛错，指标为零或 null", () => {
  const empty = summarizeEvidenceCoverage({});
  assert.equal(empty.viewpointCount, 0);
  assert.equal(empty.argumentCount, 0);
  assert.equal(empty.evidenceCount, 0);
  assert.equal(empty.conclusionTraceabilityStatus, "unavailable");
});

test("不修改传入的任务与报告", () => {
  const task = baseTask();
  const report = baseReport();
  const snapshot = JSON.stringify({ task, report });
  summarizeEvidenceCoverage({ task, report });
  assert.equal(JSON.stringify({ task, report }), snapshot);
});

test("compareEvidenceCoverage 只给出数值差，缺值返回 null", () => {
  const before = summarizeEvidenceCoverage({ task: baseTask(), report: baseReport() });
  const after = summarizeEvidenceCoverage({
    task: baseTask({ viewpoints: [{ claim: "a" }, { claim: "b" }, { claim: "c" }] }),
    report: baseReport({
      evidence: [
        { evidenceId: "ev_1", verificationStatus: "verified", excerpt: "原文一" },
        { evidenceId: "ev_2", verificationStatus: "verified", excerpt: "原文二" },
      ],
      citationChecks: { checked: 3, verified: 2, missing_excerpt: 0, excerpt_mismatch: 1 },
    }),
  });
  const delta = compareEvidenceCoverage(before, after);
  assert.equal(delta.viewpointCount, 1);
  assert.equal(delta.verifiedCount, 1);
  assert.equal(delta.missingExcerptCount, -1);
  assert.equal(delta.conclusionTraceabilityStatus, null);
});
/**
 * P1.6-E-C 第四批：报告与证据层的身份旁挂兼容测试。
 * 关键断言：canonicalSourceId 不进入任何哈希；旧 evidenceId 不变；同一页面不同摘录仍是两条证据。
 */
import test from "node:test";
import assert from "node:assert/strict";

import { unifyReportEvidence, canonicalEvidenceId } from "../research/evidence-verify.js";
import { canonicalSourceIdOf } from "../research/source-identity.js";

function makeSources() {
  return [
    {
      id: "https://nodejs.org/docs/latest/api/",
      url: "https://nodejs.org/docs/latest/api/",
      finalUrl: "https://nodejs.org/docs/latest/api/",
      title: "Node.js API",
      contentStatus: "FULL_TEXT",
      contentRef: "ref-nodejs-api",
      textScope: "page",
      evidenceEligible: true,
      canonicalSourceId: canonicalSourceIdOf("https://nodejs.org/docs/latest/api/").canonicalSourceId,
      canonicalSourceIdStatus: "resolved",
      identityVersion: 1,
    },
  ];
}

function makeContentStore(body) {
  return {
    async get(ref) {
      return ref ? { content: body, origin: "web_fetch" } : null;
    },
  };
}

const BODY = "Node.js 使用事件循环处理并发请求，并通过 libuv 提供异步 I/O 能力。".repeat(3);
const EXCERPT = "Node.js 使用事件循环处理并发请求，并通过 libuv 提供异步 I/O 能力。";

function makeReport(overrides = {}) {
  return {
    evidence: [{
      evidenceId: "ev_legacy0001",
      claim: "Node.js 使用事件循环",
      supportingSourceIds: ["https://nodejs.org/docs/latest/api/"],
      excerpt: EXCERPT,
      ...overrides,
    }],
    references: [],
  };
}

test("D1 证据通过校验，且 evidenceId 只由 sourceIds + 摘录决定", async () => {
  const sources = makeSources();
  const report = makeReport();
  const expected = canonicalEvidenceId({ sourceIds: ["https://nodejs.org/docs/latest/api/"], excerpt: EXCERPT });
  await unifyReportEvidence({ report, sources, contentStore: makeContentStore(BODY) });
  assert.equal(report.evidence[0].verificationStatus, "verified");
  assert.equal(report.evidence[0].evidenceId, expected);
});

test("D2 来源上新增 canonicalSourceId 不改变 evidenceId", async () => {
  const withIdentity = makeSources();
  const withoutIdentity = makeSources().map(({ canonicalSourceId, canonicalSourceIdStatus, identityVersion, ...rest }) => rest);

  const reportA = makeReport();
  const reportB = makeReport();
  const store = makeContentStore(BODY);
  await unifyReportEvidence({ report: reportA, sources: withIdentity, contentStore: store });
  await unifyReportEvidence({ report: reportB, sources: withoutIdentity, contentStore: store });

  assert.equal(reportA.evidence[0].evidenceId, reportB.evidence[0].evidenceId);
  assert.equal(reportA.evidence[0].verificationStatus, reportB.evidence[0].verificationStatus);
});

test("D3 证据条目写入 canonicalSourceIds 与 identityVersion（旁挂）", async () => {
  const sources = makeSources();
  const report = makeReport();
  await unifyReportEvidence({ report, sources, contentStore: makeContentStore(BODY) });
  const item = report.evidence[0];
  assert.deepEqual(item.canonicalSourceIds, [sources[0].canonicalSourceId]);
  assert.equal(item.sourceIdentityVersion, 1);
  assert.equal(item.verificationStatus, "verified");
});

test("D4 同一来源的不同摘录仍然是两条独立证据", async () => {
  const sources = makeSources();
  const second = "并通过 libuv 提供异步 I/O 能力。";
  const report = {
    evidence: [
      { evidenceId: "ev_a", claim: "A", supportingSourceIds: [sources[0].id], excerpt: EXCERPT },
      { evidenceId: "ev_b", claim: "B", supportingSourceIds: [sources[0].id], excerpt: second },
    ],
    references: [],
  };
  await unifyReportEvidence({ report, sources, contentStore: makeContentStore(BODY) });
  const ids = report.evidence.map((item) => item.evidenceId);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(report.evidence[0].canonicalSourceIds, report.evidence[1].canonicalSourceIds);
});

test("D5 无可解析 URL 的来源不产生 canonicalSourceIds，也不影响校验", async () => {
  const sources = [{
    id: "legacy-hash-id",
    url: "",
    title: "无地址来源",
    contentStatus: "FULL_TEXT",
    contentRef: "ref-legacy",
    evidenceEligible: true,
  }];
  const report = makeReport({ supportingSourceIds: ["legacy-hash-id"] });
  await unifyReportEvidence({ report, sources, contentStore: makeContentStore(BODY) });
  assert.deepEqual(report.evidence[0].canonicalSourceIds, []);
  assert.equal(report.evidence[0].sourceIdentityVersion, 0);
  assert.equal(report.evidence[0].verificationStatus, "verified");
});

test("D6 摘录为改写时仍按原标准降级，不因身份字段提升", async () => {
  const sources = makeSources();
  const report = makeReport({ excerpt: "Node.js 用事件循环处理并发。" });
  await unifyReportEvidence({ report, sources, contentStore: makeContentStore(BODY) });
  const item = report.evidence[0];
  assert.equal(item.verificationStatus, "unverified");
  assert.equal(item.verificationReason, "excerpt_mismatch");
  assert.equal(item.excerpt, "");
  assert.ok(item.excerptRaw);
  assert.deepEqual(item.canonicalSourceIds, [sources[0].canonicalSourceId]);
});
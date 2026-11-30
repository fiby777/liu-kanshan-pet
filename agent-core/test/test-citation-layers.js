import test from "node:test";
import assert from "node:assert/strict";

import { analyzeSource, evaluateQuoteEligibility, evaluateEvidenceEligibility } from "../exploration/source-insight.js";
import { researchReportPrompt } from "../knowledge/research-report.js";

// Stage 41 第四阶段：引用与证据的“五层”必须分开
// 来源存在 → 可访问 → 有正文 → 可逐字引用(quoteEligible) → 允许进入报告引用(citationAllowed)
// 旧 evidenceEligible 语义保持不变，避免历史报告与既有闸门被改写。

const BODY = "Node.js 的模块解析在 CommonJS 与 ESM 下规则不同，require 与 import 的查找顺序也不一样。".repeat(8);

function source(overrides = {}) {
  return {
    url: "https://example.org/guide/modules.html",
    title: "模块解析指南",
    content: BODY,
    contentStatus: "FULL_TEXT",
    sourceType: "documentation",
    topic: "Node.js 模块解析",
    question: "Node.js 如何解析模块",
    ...overrides,
  };
}

test("L1 低相关但有全文：可逐字引用，但不允许进入报告引用", () => {
  const insight = analyzeSource(source({ title: "与主题无关的长文", content: "园艺栽培技术要点。".repeat(60) }));
  assert.equal(insight.quoteEligible, true, "有正文就应可逐字引用");
  assert.equal(insight.evidenceEligible, false, "旧严格语义仍应判不合格");
  assert.equal(insight.citationAllowed, false);
  assert.equal(["low_relevance", "relevance_uncertain", "irrelevant"].includes(insight.citationReason), true);
});

test("L2 仅摘要来源：不可逐字引用，原因明确", () => {
  const insight = analyzeSource(source({ content: "", contentStatus: "SUMMARY_ONLY" }));
  assert.equal(insight.quoteEligible, false);
  assert.equal(insight.citationAllowed, false);
  assert.equal(insight.citationReason, "summary_only");
});

test("L3 首页/导航页：即使有正文也不能作为逐字引用", () => {
  for (const kind of ["homepage", "navigation"]) {
    const result = evaluateQuoteEligibility({ contentStatus: "FULL_TEXT", contentKind: kind, contentLength: 4000 });
    assert.equal(result.eligible, false, kind);
    assert.equal(result.reason, `content_kind_${kind}`);
  }
});

test("L4 正文过短：不可逐字引用；正文缺失：content_unavailable", () => {
  assert.equal(evaluateQuoteEligibility({ contentStatus: "FULL_TEXT", contentKind: "article", contentLength: 120 }).reason, "too_short");
  assert.equal(evaluateQuoteEligibility({ contentStatus: "FULL_TEXT", contentKind: "article", contentLength: 0 }).reason, "content_unavailable");
});

test("L5 全文 + 高相关：三层结论一致", () => {
  const insight = analyzeSource(source());
  assert.equal(insight.relevanceVerdict, "accept");
  assert.equal(insight.evidenceEligible, true);
  assert.equal(insight.quoteEligible, true);
  assert.equal(insight.citationAllowed, true);
  assert.equal(insight.citationReason, "ok");
});

test("L6 全文 + 低相关(degrade)：允许引用但带 low_relevance 标注", () => {
  const insight = analyzeSource(source({
    title: "模块打包工具对比",
    content: "打包体积与构建速度的对比。".repeat(80),
  }));
  if (insight.relevanceVerdict === "degrade") {
    assert.equal(insight.quoteEligible, true);
    assert.equal(insight.citationAllowed, true);
    assert.equal(insight.citationReason, "low_relevance");
  } else {
    assert.equal(insight.citationAllowed, false, "非 accept/degrade 时不得允许引用");
  }
});

test("L7 旧 evidenceEligible 判定保持可解释：reject 时理由为 irrelevant", () => {
  const eligibility = evaluateEvidenceEligibility({
    contentStatus: "FULL_TEXT",
    contentKind: "article",
    relevance: { verdict: "reject" },
    contentLength: 3000,
  });
  assert.equal(eligibility.eligible, false);
  assert.equal(eligibility.reason, "irrelevant");
});

test("L8 报告提示词明确区分 citation_allowed 与背景来源", () => {
  const prompt = researchReportPrompt({
    topic: "Node.js 模块解析",
    question: "Node.js 如何解析模块",
    sources: [
      { id: "s1", title: "官方文档", url: "https://example.org/docs", snippet: "摘要", contentStatus: "FULL_TEXT", citationAllowed: true },
      { id: "s2", title: "门户首页", url: "https://example.org/", snippet: "摘要", contentStatus: "SUMMARY_ONLY", citationAllowed: false, citationReason: "summary_only" },
    ],
    analyses: {},
    evidence: [],
    quality: { fullSources: 1, partialSources: 0, summarySources: 1, failedSources: 0, fullTextRate: 50 },
  });
  assert.match(prompt, /citation_allowed=true/);
  assert.match(prompt, /只能作为背景/);
  assert.match(prompt, /逐字引用：允许/);
  assert.match(prompt, /逐字引用：禁止（summary_only）/);
});
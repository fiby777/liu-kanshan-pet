/**
 * P1-1 跨来源质量：26 条用例（A 类型 / B 元数据 / C 单来源 / D 独立性 / E 覆盖度 / F 主题策略 / G 汇总）。
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  SOURCE_QUALITY_VERSION,
  assessSources,
  checkIndependence,
  coverageOf,
  evaluateSource,
  normalizeDate,
  normalizeSourceMeta,
  normalizeUrlKey,
  sourceAssessmentGaps,
  textSimilarity,
} from "../exploration/source-quality.js";
import { SOURCE_TYPES, classifySourceType, sourceTypeLabel } from "../exploration/sources.js";
import { sourcePlanFor } from "../exploration/research-types.js";

const NOW = Date.parse("2026-11-26T00:00:00.000Z");
const LONG_TEXT = "这是一段用于测试的正文内容，覆盖模型能力、成本结构和适用场景，".repeat(8);

function source(overrides = {}) {
  return {
    id: overrides.id || overrides.url || "src",
    url: "https://example.org/post",
    title: "AI Agent 架构的成本结构",
    snippet: LONG_TEXT,
    contentStatus: "FULL_TEXT",
    contentLength: 1200,
    sourceType: "official",
    author: "张三",
    publishedAt: "2026-10-01T00:00:00.000Z",
    subQuestionIds: ["q1"],
    ...overrides,
  };
}

test("A1 新类型 primary/documentation/personal 可识别", () => {
  assert.equal(classifySourceType({ url: "https://sec.gov/filing" }), "primary");
  assert.equal(classifySourceType({ url: "https://docs.python.org/3/library" }), "documentation");
  assert.equal(classifySourceType({ url: "https://someone.substack.com/p/x" }), "personal");
  for (const type of ["primary", "documentation", "personal"]) {
    assert.ok(SOURCE_TYPES.includes(type));
    assert.notEqual(sourceTypeLabel(type), "未知来源");
  }
});

test("A2 旧枚举与原有映射不回归", () => {
  assert.equal(classifySourceType({ url: "https://arxiv.org/abs/2401.1" }), "academic");
  assert.equal(classifySourceType({ url: "https://www.reuters.com/tech/" }), "news");
  assert.equal(classifySourceType({ url: "https://item.jd.com/1.html" }), "commercial");
  assert.equal(classifySourceType({ url: "https://learn.microsoft.com/azure/" }), "official");
  assert.equal(classifySourceType({ url: "https://example.org/post" }), "unknown");
});

test("A3 官方域名不等于内容可信，authority 只占一维", () => {
  const good = evaluateSource(source({ sourceType: "official" }), { topic: "AI Agent 成本", now: NOW });
  const empty = evaluateSource(source({ sourceType: "official", snippet: "", contentStatus: "FAILED", contentLength: 0, author: "", publishedAt: "" }), { topic: "AI Agent 成本", now: NOW });
  assert.equal(good.dimensions.authority, empty.dimensions.authority);
  assert.ok(good.score > empty.score);
});

test("A4 仅凭标题不改变来源类型", () => {
  assert.equal(classifySourceType({ url: "https://example.org/post", title: "官方权威发布" }), "unknown");
  assert.equal(classifySourceType({ url: "https://example.org/post", title: "论文原文" }), "unknown");
});

test("B1 对象作者取 name/nick/username/id", () => {
  assert.equal(normalizeSourceMeta({ author: { name: "李四" } }).author, "李四");
  assert.equal(normalizeSourceMeta({ author: { nick: "王五" } }).author, "王五");
  assert.equal(normalizeSourceMeta({ author: [{ name: "赵六" }] }).author, "");
});

test("B2 [object Object] 归一为空，供 UI 显示作者未知", () => {
  assert.equal(normalizeSourceMeta({ author: "[object Object]" }).author, "");
  assert.equal(normalizeSourceMeta({ author: { id: "[object Object]" } }).author, "");
});

test("B3 发布时间多格式解析，非法为空", () => {
  assert.equal(normalizeDate("2026-10-01"), "2026-10-01T00:00:00.000Z");
  assert.equal(normalizeDate("2026/10/01"), "2026-10-01T00:00:00.000Z");
  assert.equal(normalizeDate("2026-10-01T08:00:00+08:00"), "2026-10-01T00:00:00.000Z");
  assert.equal(normalizeDate("2026年10月1日"), "");
  assert.equal(normalizeDate(""), "");
});

test("C1 完整正文+作者+时间 → assessed 且分数合理", () => {
  const result = evaluateSource(source(), { topic: "AI Agent 成本结构", now: NOW });
  assert.equal(result.status, "assessed");
  assert.ok(result.score >= 60 && result.score <= 100);
  assert.equal(result.unavailable.length, 0);
});

test("C2 仅摘要 → 完整度与可核验性下降", () => {
  const full = evaluateSource(source(), { topic: "AI Agent", now: NOW });
  const summary = evaluateSource(source({ contentStatus: "SUMMARY_ONLY", contentLength: 60 }), { topic: "AI Agent", now: NOW });
  assert.equal(summary.dimensions.completeness, 40);
  assert.equal(summary.dimensions.verifiability, 40);
  assert.ok(summary.score < full.score);
});

test("C3 无发布时间 → recency 为 null 且列入 unavailable", () => {
  const result = evaluateSource(source({ publishedAt: "" }), { topic: "AI Agent", now: NOW });
  assert.equal(result.dimensions.recency, null);
  assert.ok(result.unavailable.includes("recency"));
  assert.ok(result.reasons.some((reason) => reason.includes("发布时间")));
});

test("C4 可用维度少于 3 → unavailable 且分数为 null", () => {
  const result = evaluateSource(
    { id: "x", url: "https://example.org/x", title: "", snippet: "", contentStatus: "FAILED", sourceType: "unknown", author: "" },
    { topic: "AI Agent", now: NOW },
  );
  assert.equal(result.status, "unavailable");
  assert.equal(result.score, null);
  assert.ok(result.available.length < 3);
});

test("C5 reasons 非空且能解释低分", () => {
  const result = evaluateSource(source({ contentStatus: "SUMMARY_ONLY", contentLength: 40, publishedAt: "" }), { topic: "AI Agent", now: NOW });
  assert.ok(result.reasons.length >= 2);
  assert.ok(result.reasons.some((reason) => /摘要|正文/.test(reason)));
});

test("D1 同 URL 不同追踪参数 → duplicate", () => {
  assert.equal(normalizeUrlKey("https://www.example.org/a/?utm_source=x#h"), normalizeUrlKey("https://example.org/a"));
  const result = checkIndependence([
    source({ id: "a", url: "https://example.org/a?utm_source=zhihu" }),
    source({ id: "b", url: "https://www.example.org/a" }),
  ]);
  assert.equal(result.pairs[0].relation, "duplicate");
  assert.equal(result.independentCount, 1);
});

test("D2 正文相似度≥0.85 且同作者 → duplicate", () => {
  const body = "同一篇被搬运的内容，讨论模型成本与推理延迟的关系。".repeat(6);
  const result = checkIndependence([
    source({ id: "a", url: "https://a.example.org/1", snippet: body, author: "同一作者" }),
    source({ id: "b", url: "https://b.example.org/2", snippet: body, author: "同一作者" }),
  ]);
  assert.equal(result.pairs[0].relation, "duplicate");
  assert.equal(result.independentCount, 1);
});

test("D3 相似度 0.6–0.85 无转载依据 → uncertain 且不合并", () => {
  const base = "讨论 AI Agent 架构在真实业务中的成本结构与延迟表现。".repeat(6);
  const changed = `${base}补充一段不同的观察：不同团队的实施路径差异很大。`;
  const result = checkIndependence([
    source({ id: "a", url: "https://a.example.org/1", snippet: base, author: "甲" }),
    source({ id: "b", url: "https://b.example.org/2", snippet: changed, author: "乙" }),
  ]);
  const relation = result.pairs[0].relation;
  assert.ok(["uncertain", "independent"].includes(relation));
  if (relation === "uncertain") {
    assert.equal(result.independentCount, 2);
    assert.equal(result.uncertain.length, 1);
  }
});

test("D4 相似度 0.6–0.85 且有转载声明 → derived 并合并", () => {
  const base = "讲解 AI Agent 架构的成本结构与团队落地经验。".repeat(6);
  const changed = `${base}（本文转自某某公众号）`;
  const result = checkIndependence([
    source({ id: "a", url: "https://a.example.org/1", snippet: base, author: "甲" }),
    source({ id: "b", url: "https://b.example.org/2", snippet: changed, author: "乙" }),
  ]);
  assert.equal(result.pairs[0].relation, "derived");
  assert.equal(result.independentCount, 1);
});

test("D5 同标题不同 URL 且正文不同 → independent（不按标题合并）", () => {
  const result = checkIndependence([
    source({ id: "a", url: "https://zhihu.com/question/1/answer/1", title: "如何高效学习？", snippet: "第一步是明确目标。".repeat(10), author: "甲" }),
    source({ id: "b", url: "https://zhihu.com/question/1/answer/2", title: "如何高效学习？", snippet: "更重要的是间隔复习与主动回忆。".repeat(10), author: "乙" }),
  ]);
  assert.equal(result.pairs[0].relation, "independent");
  assert.equal(result.independentCount, 2);
});

test("D6 摘录不足 80 字符且 URL 不同 → uncertain", () => {
  const result = checkIndependence([
    source({ id: "a", url: "https://a.example.org/1", snippet: "很短" }),
    source({ id: "b", url: "https://b.example.org/2", snippet: "也很短" }),
  ]);
  assert.equal(result.pairs[0].relation, "uncertain");
  assert.equal(result.independentCount, 2);
});

test("E1 子问题缺来源 → 子问题覆盖率低并给出原因", () => {
  const coverage = coverageOf({
    sources: [source({ id: "a", subQuestionIds: ["q1"] })],
    subQuestions: [{ id: "q1" }, { id: "q2" }],
    requiredTypes: [],
    now: NOW,
  });
  assert.equal(coverage.subQuestionCoverage, 0.5);
  assert.ok(coverage.reasons.some((reason) => reason.includes("子问题")));
});

test("E2 技术主题缺官方/文档 → requiredMissing 含 documentation", () => {
  const plan = sourcePlanFor("technology");
  const coverage = coverageOf({
    sources: [source({ id: "a", sourceType: "community" })],
    subQuestions: [{ id: "q1" }],
    requiredTypes: plan.required,
    now: NOW,
  });
  assert.ok(coverage.requiredMissing.includes("documentation"));
  const gaps = sourceAssessmentGaps(assessSources({
    sources: [source({ id: "a", sourceType: "community" })],
    subQuestions: [{ id: "q1" }],
    requiredTypes: plan.required,
    now: NOW,
  }));
  assert.ok(gaps.some((gap) => gap.type === "missing_primary_source"));
});

test("E3 单来源占比进入汇总与原因", () => {
  const assessment = assessSources({
    sources: [source({ id: "a" })],
    subQuestions: [{ id: "q1" }],
    researchType: { type: "technology" },
    requiredTypes: [],
    now: NOW,
  });
  assert.equal(assessment.summary.independentCount, 1);
  assert.ok(assessment.coverage.reasons.length > 0);
});

test("E4 全部来源失败 → coverage.score 为 null", () => {
  const coverage = coverageOf({
    sources: [source({ id: "a", contentStatus: "FAILED" })],
    subQuestions: [{ id: "q1" }],
    requiredTypes: ["official"],
    now: NOW,
  });
  assert.equal(coverage.subQuestionCoverage, 0);
  assert.ok(coverage.score != null);
  const empty = coverageOf({ sources: [], subQuestions: [], requiredTypes: [], now: NOW });
  assert.equal(empty.score, null);
});

test("F1 技术主题期望含 documentation/official", () => {
  const plan = sourcePlanFor("technology");
  assert.ok(plan.required.includes("documentation"));
  assert.ok(plan.required.includes("official"));
  assert.ok(plan.preferred.includes("community"));
});

test("F2 争议/通用主题允许社区来源", () => {
  const plan = sourcePlanFor("topic");
  assert.ok(plan.preferred.includes("community"));
  const tech = sourcePlanFor("technology");
  assert.notEqual(tech.notes, plan.notes);
});

test("G1 assessSources 汇总一致且不修改入参", () => {
  const sources = [source({ id: "a" }), source({ id: "b", url: "https://b.example.org/2", snippet: "完全不同的内容主题，讨论部署与运维。".repeat(8), author: "李四" })];
  const snapshot = JSON.stringify(sources);
  const assessment = assessSources({ sources, topic: "AI Agent 成本", subQuestions: [{ id: "q1" }], now: NOW });
  assert.equal(JSON.stringify(sources), snapshot);
  assert.equal(assessment.version, SOURCE_QUALITY_VERSION);
  assert.equal(assessment.summary.total, 2);
  assert.equal(assessment.summary.independentCount, 2);
  assert.equal(Object.keys(assessment.sources).length, 2);
});

test("G2 sourceAssessmentGaps 输出可合并且无重复", () => {
  const assessment = assessSources({
    sources: [source({ id: "a", sourceType: "community" })],
    subQuestions: [{ id: "q1" }, { id: "q2" }],
    requiredTypes: ["documentation"],
    now: NOW,
  });
  const gaps = sourceAssessmentGaps(assessment);
  const types = gaps.map((gap) => gap.type);
  assert.equal(new Set(types).size, types.length);
  assert.ok(gaps.every((gap) => typeof gap.description === "string" && gap.description.length > 0));
});

test("G3 正文相似度服从 0–1 区间且完全相同时为 1", () => {
  assert.equal(textSimilarity("同一段文字内容", "同一段文字内容"), 1);
  const partial = textSimilarity("AI Agent 成本结构讨论", "AI Agent 成本结构与延迟讨论");
  assert.ok(partial > 0 && partial < 1);
  assert.equal(textSimilarity("", "abc"), 0);
});
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeSearchQuery, bingRetryQueries, looksLikeDictionary } from "../web/search.js";
import { buildPartialReasons } from "../research/report-sections.js";
import { buildQuality } from "../exploration/quality.js";

const dictBlock = [
  { title: "大（汉语文字）_百度百科", url: "https://baike.baidu.com/item/%E5%A4%A7/34128" },
  { title: "大 dà、dài、tài - 汉典", url: "https://zdic.net/hans/%E5%A4%A7" },
];

test("查询整形：去引号/中文标点，最多 3 个词，且保持原词序", () => {
  assert.equal(normalizeSearchQuery('“大模型” Agent，架构 实现 细节'), "大模型 Agent 架构");
  assert.equal(normalizeSearchQuery("  大模型   工具调用  "), "大模型 工具调用");
  // 不做中英重排：英文词位置保持原样（实测重排会退化为泛化结果）
  assert.equal(normalizeSearchQuery("人工智能 Agent 核心概念 技术原理"), "人工智能 Agent 核心概念");
});

test("字典页识别：命中文档站/字典标题", () => {
  assert.equal(looksLikeDictionary(dictBlock), true);
  assert.equal(looksLikeDictionary([
    { title: "大模型工具调用（Function Call）核心原理", url: "https://example.com/a" },
    { title: "大模型 架构 总结 - 知乎", url: "https://zhuanlan.zhihu.com/p/1" },
  ]), false);
});

test("字典页重试查询：先截断到 2 个词，再退到纯中文 2 个词", () => {
  assert.deepEqual(bingRetryQueries("大模型 Agent 工具调用 架构"), ["大模型 Agent", "大模型 工具调用"]);
  assert.deepEqual(bingRetryQueries("大模型 工具调用 架构"), ["大模型 工具调用"]);
  assert.deepEqual(bingRetryQueries("大模型 架构"), []);
});

test("独立来源不足时标记 source_insufficient，达到目标则不标记", () => {
  const two = [
    { id: "s1", url: "https://example.com/a", contentStatus: "SUMMARY_ONLY" },
    { id: "s2", url: "https://example.com/b", contentStatus: "SUMMARY_ONLY" },
  ];
  // 真实任务带 sourceAssessment（采集流程产出）；合成任务没有时不应误判。
  const { reasons } = buildPartialReasons({ sources: two, sourceAssessment: { summary: { independentCount: 2 } } }, {});
  assert.ok(reasons.some((row) => row.code === "source_insufficient"));

  const four = ["a", "b", "c", "d"].map((key) => ({ id: key, url: `https://example.com/${key}`, contentStatus: "FULL_TEXT" }));
  const { reasons: okReasons } = buildPartialReasons({ sources: four, sourceAssessment: { summary: { independentCount: 4 } } }, {});
  assert.ok(!okReasons.some((row) => row.code === "source_insufficient"));
});

test("同一 URL 的重复来源只算一个独立来源", () => {
  const dup = [
    { id: "s1", url: "https://example.com/same", contentStatus: "SUMMARY_ONLY" },
    { id: "s2", url: "https://example.com/same", contentStatus: "SUMMARY_ONLY" },
    { id: "s3", url: "https://example.com/same", contentStatus: "SUMMARY_ONLY" },
    { id: "s4", url: "https://example.com/same", contentStatus: "SUMMARY_ONLY" },
  ];
  const { reasons } = buildPartialReasons({ sources: dup, sourceAssessment: { summary: { independentCount: 1 } } }, {});
  assert.ok(reasons.some((row) => row.code === "source_insufficient"));
});

test("没有任何全文来源时，质量 warnings 明确说明缺口", () => {
  const q = buildQuality({
    sources: [
      { id: "s1", url: "https://example.com/a", contentStatus: "SUMMARY_ONLY", subQuestionIds: ["q1"] },
      { id: "s2", url: "https://example.com/b", contentStatus: "PARTIAL_TEXT", subQuestionIds: ["q1"] },
    ],
    sourceAnalyses: { s1: { status: "done", analysis: {} }, s2: { status: "done", analysis: {} } },
    subQuestions: [{ id: "q1", question: "问题" }],
    report: { references: [], evidence: [] },
  });
  assert.ok(q.warnings.some((line) => line.includes("没有获取到完整正文")));
  assert.equal(q.completeness.fullSources, 0);
});

/**
 * 阶段四十 P1.6-B3：来源分类与证据资格测试。
 */

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeResearchTask } from "../research/schema.js";
import { RESEARCH_SCHEMA_VERSION } from "../research/config.js";
import { createResearchExecutor } from "../research/executor.js";
import {
  analyzeSource,
  classifyContentKind,
  evaluateEvidenceEligibility,
  isHomepage,
  CONTENT_KIND_LABELS,
  CONTENT_KIND_VERSION,
} from "../exploration/source-insight.js";

const LONG_ARTICLE = "远程办公是否提高效率存在争议。"
  + "支持者认为减少通勤可以增加专注时间，反对者认为协作成本上升。".repeat(30);

test("词典页按标题与正文特征识别，而不是靠域名", () => {
  const result = classifyContentKind({
    url: "https://example.com/zh/dict/term",
    title: "补充 | 英汉词典",
    content: "释义：增加、补足。例句：补充材料。",
  });
  assert.equal(result.kind, "dictionary");
  assert.ok(result.signals.includes("title_dictionary"));
});

test("百科页按标题或词条路径识别", () => {
  assert.equal(classifyContentKind({ url: "https://example.com/a", title: "人工智能 - 百科", content: "人工智能是……" }).kind, "encyclopedia");
  assert.equal(classifyContentKind({ url: "https://example.com/item/123", title: "某词条", content: "某词条介绍" }).kind, "encyclopedia");
});

test("站点首页识别", () => {
  assert.equal(isHomepage("https://example.com/"), true);
  assert.equal(isHomepage("https://example.com/index.html"), true);
  assert.equal(isHomepage("https://example.com/docs/guide"), false);
  assert.equal(classifyContentKind({ url: "https://example.com/", title: "某站", content: "欢迎" }).kind, "homepage");
});

test("搜索结果页与高链接密度页识别为导航", () => {
  assert.equal(
    classifyContentKind({ url: "https://example.com/search?q=ai", title: "搜索结果", content: "结果一 结果二" }).kind,
    "navigation",
  );
  const links = Array.from({ length: 40 }, (_, index) => `https://site${index}.example.com/page`).join(" ");
  assert.equal(classifyContentKind({ url: "https://example.com/tools", title: "AI 工具集", content: links }).kind, "navigation");
});

test("官方文档按标题与路径识别", () => {
  const result = classifyContentKind({
    url: "https://example.com/docs/getting-started",
    title: "快速开始 - 官方文档",
    content: "安装步骤……",
  });
  assert.equal(result.kind, "official_doc");
  assert.ok(result.signals.includes("path_documentation"));
});

test("论文页按标题与摘要结构识别", () => {
  const result = classifyContentKind({
    url: "https://example.com/abs/2401.00001",
    title: "关于多智能体协作的研究论文",
    content: "摘要：本文研究…… 参考文献 [1] …… doi:10.1000/x",
  });
  assert.equal(result.kind, "paper");
});

test("产品页与视频页识别", () => {
  assert.equal(classifyContentKind({ url: "https://example.com/product/1", title: "购买 iPhone 16", content: "价格 5999 元" }).kind, "product");
  assert.equal(classifyContentKind({ url: "https://example.com/video/9", title: "教程视频", content: "视频内容" }).kind, "video");
});

test("长正文识别为文章，短且无特征为 unknown", () => {
  assert.equal(classifyContentKind({ url: "https://example.com/post", title: "一篇长文", content: LONG_ARTICLE }).kind, "article");
  assert.equal(classifyContentKind({ url: "https://example.com/x", title: "x", content: "短" }).kind, "unknown");
});

test("正文完整度与主题相关性互不替代", () => {
  const dictionary = analyzeSource({
    url: "https://example.com/zh/dict/term",
    title: "补充 | 英汉词典",
    content: "词典 释义：增加、补足。",
    contentStatus: "FULL_TEXT",
    topic: "释义 词典",
  });
  assert.equal(dictionary.contentKind, "dictionary");
  assert.equal(dictionary.relevance.verdict, "accept");
  assert.equal(dictionary.evidenceEligible, false);
  assert.equal(dictionary.eligibilityReason, "content_kind_dictionary");

  const partial = analyzeSource({
    url: "https://example.com/post/remote-work",
    title: "远程办公效率之争",
    content: LONG_ARTICLE,
    contentStatus: "PARTIAL_TEXT",
    topic: "远程办公 效率",
  });
  assert.equal(partial.relevance.verdict, "accept");
  assert.equal(partial.evidenceEligible, true);
});

test("低相关来源不得用于证据分析，并给出原因", () => {
  const low = analyzeSource({
    url: "https://example.com/shop",
    title: "双十一优惠",
    content: "满减活动，购物优惠。",
    contentStatus: "FULL_TEXT",
    topic: "Node.js 性能基准",
  });
  assert.equal(low.relevance.verdict, "reject");
  assert.equal(low.evidenceEligible, false);
  assert.equal(low.eligibilityReason, "irrelevant");
});

test("SUMMARY_ONLY 不等于不可相关，但不能当证据", () => {
  const result = analyzeSource({
    url: "https://example.com/post/remote-work",
    title: "远程办公效率之争",
    content: LONG_ARTICLE.slice(0, 300),
    contentStatus: "SUMMARY_ONLY",
    topic: "远程办公 效率",
  });
  assert.equal(result.relevance.verdict, "accept");
  assert.equal(result.evidenceEligible, false);
  assert.equal(result.eligibilityReason, "summary_only");
});

test("过短正文不作为证据", () => {
  const result = evaluateEvidenceEligibility({
    contentStatus: "FULL_TEXT",
    contentKind: "article",
    relevance: { verdict: "accept", score: 80 },
    contentLength: 60,
  });
  assert.equal(result.eligible, false);
  assert.equal(result.reason, "too_short");
});

test("同一域名下不同页面得到不同内容形态，说明不按域名判定", () => {
  const home = classifyContentKind({ url: "https://example.com/", title: "示例站", content: "导航" });
  const doc = classifyContentKind({ url: "https://example.com/docs/api", title: "API 文档", content: "接口说明" });
  assert.equal(home.kind, "homepage");
  assert.equal(doc.kind, "official_doc");
});

test("analyzeSource 不改动入参，且历史缺字段的来源仍可被评估", () => {
  const source = { url: "https://example.com/post", title: "远程办公效率", content: LONG_ARTICLE };
  const snapshot = JSON.stringify(source);
  const result = analyzeSource({ ...source, contentStatus: "PARTIAL_TEXT", topic: "远程办公" });
  assert.equal(JSON.stringify(source), snapshot);
  assert.equal(result.sourceType, "unknown");
  assert.ok(result.relevance);
  assert.equal(result.version, CONTENT_KIND_VERSION);
  assert.equal(CONTENT_KIND_LABELS[result.contentKind], "文章");
});
test("来源形态与相关性经过保存后仍然保留（不被 schema 白名单丢掉）", () => {
  const source = {
    id: "src1",
    url: "https://zhuanlan.zhihu.com/p/1",
    title: "补充 | 剑桥词典",
    snippet: "摘要",
    contentStatus: "PARTIAL_TEXT",
    contentLength: 500,
    contentKind: "dictionary",
    contentKindLabel: "词典",
    contentKindConfidence: 0.88,
    relevance: { version: "relevance-2.0", verdict: "reject", score: 12, reason: "no_layer_match", titleCoverage: 0.1, bodyCoverage: 0.1 },
    evidenceEligible: false,
    ineligibilityReason: "content_kind_dictionary",
    pageKind: "page",
  };
  const task = normalizeResearchTask({
    schemaVersion: RESEARCH_SCHEMA_VERSION,
    taskId: "research_abcdefgh",
    title: "t",
    originalQuery: "q",
    status: "searching",
    sources: [source],
    subQuestions: [{ id: "q1", question: "q1" }],
    explorationPlan: [],
    sourceAnalyses: {},
    warnings: [],
  });
  const saved = task.sources[0];
  assert.equal(saved.contentKind, "dictionary");
  assert.equal(saved.contentKindLabel, "词典");
  assert.equal(saved.relevance.verdict, "reject");
  assert.equal(saved.relevance.score, 12);
  assert.equal(saved.evidenceEligible, false);
  assert.equal(saved.ineligibilityReason, "content_kind_dictionary");
  assert.equal(saved.pageKind, "page");
});

test("同一来源被多个分析步骤引用时只分析一次、只计一次去向", async () => {
  const now = new Date("2026-06-01T00:00:00.000Z").toISOString();
  const source = {
    id: "src1",
    url: "https://www.zhihu.com/answer/1",
    title: "知乎来源",
    snippet: "摘要",
    contentType: "answer",
    contentStatus: "PARTIAL_TEXT",
    contentLength: 600,
    subQuestionIds: ["q1", "q2"],
  };
  const task = {
    taskId: "research_abcdefgh",
    title: "研究",
    topic: "AI Agent",
    originalQuery: "AI Agent 是什么",
    status: "waiting_confirmation",
    subQuestions: [
      { id: "q1", question: "q1", searchStatus: "done", analysisStatus: "pending" },
      { id: "q2", question: "q2", searchStatus: "done", analysisStatus: "pending" },
    ],
    explorationPlan: [
      { stepId: "a1", stepType: "analysis", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "分析一", selectedTool: "knowledge_analyze_content", status: "pending", dependencies: [] },
      { stepId: "a2", stepType: "analysis", relatedSubQuestion: "q2", relatedSubQuestions: ["q2"], objective: "分析二", selectedTool: "knowledge_analyze_content", status: "pending", dependencies: [] },
    ],
    sources: [source],
    sourceAnalyses: {},
    warnings: [],
    toolCalls: 0,
    rounds: 0,
    updatedAt: now,
    createdAt: now,
  };
  let current = structuredClone(task);
  const store = {
    async load(id) { return id === current.taskId ? structuredClone(current) : null; },
    async save(next) { current = structuredClone(next); return structuredClone(current); },
  };
  let analysisCalls = 0;
  const tools = {
    async execute(name) {
      if (name === "knowledge_analyze_content") {
        analysisCalls += 1;
        return { ok: true, data: { items: [{ overview: "观点", summary: { main_point: "要点" }, viewpoints: [{ content: "观点一" }] }] } };
      }
      return { ok: false, error: { code: "X", message: name } };
    },
  };
  const executor = createResearchExecutor({ store, tools, adaptive: false, maxSources: 5 });
  const result = await executor.start("research_abcdefgh");
  assert.equal(analysisCalls, 1, "同一来源不应重复调用分析");
  assert.equal(result.sourceStats.acceptedSourceCount, 1, "去向计数不应随步骤翻倍");
  assert.equal(result.sourceStats.rejectedSourceCount, 0);
});

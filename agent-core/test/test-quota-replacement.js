import test from "node:test";
import assert from "node:assert/strict";

import { createResearchExecutor } from "../research/executor.js";

// Stage 41 第五阶段：配额满时允许 Web 全文替换“仅摘要且无正文”的低价值来源，
// 但不允许抢走有正文/可作证据的来源；替换必须让总来源数不变。

function makeTask(overrides = {}) {
  const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
  return {
    taskId: "research_quota01",
    title: "研究 AI Agent",
    topic: "AI Agent",
    originalQuery: "AI Agent 官方 文档",
    status: "waiting_confirmation",
    currentStage: "waiting_confirmation",
    subQuestions: [{ id: "q1", question: "什么是 AI Agent", priority: 1, importance: "high", searchStatus: "pending", analysisStatus: "pending", informationGap: "" }],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索 AI Agent 的主要观点", searchQuery: "AI Agent 主要观点", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
      { stepId: "s2", stepType: "report", relatedSubQuestion: "", relatedSubQuestions: [], objective: "生成报告", selectedTool: "research_generate_report", status: "pending", dependencies: ["s1"] },
    ],
    sources: [],
    analyses: {},
    warnings: [],
    toolCalls: 0,
    rounds: 0,
    evaluations: [],
    progress: null,
    report: null,
    updatedAt: now,
    createdAt: now,
    ...overrides,
  };
}

function store(task) {
  let current = structuredClone(task);
  return {
    async load(id) { return id === task.taskId ? structuredClone(current) : null; },
    async save(next) { current = structuredClone(next); return structuredClone(current); },
    get() { return current; },
  };
}

function summaryOnlyZhihu(count = 3) {
  return Array.from({ length: count }, (_, index) => ({
    url: `https://www.zhihu.com/question/${index + 1}`,
    title: `问题首页 ${index + 1}`,
    snippet: "页面摘要",
    contentType: "question",
    contentStatus: "SUMMARY_ONLY",
  }));
}

function fullTextZhihu(count = 3) {
  return Array.from({ length: count }, (_, index) => ({
    url: `https://www.zhihu.com/question/1/answer/${index + 1}`,
    title: `回答 ${index + 1}`,
    snippet: "摘要",
    content: "回答正文".repeat(200),
    contentType: "answer",
    contentStatus: "FULL_TEXT",
  }));
}

function webDoc() {
  return {
    url: "https://nodejs.org/docs/latest/api/modules.html",
    title: "Node.js modules",
    snippet: "官方文档摘要",
    content: "Node.js 官方文档正文".repeat(80),
    contentStatus: "FULL_TEXT",
    contentType: "article",
    contentKind: "official_doc",
  };
}

function toolsWith({ zhihuItems, webItems }) {
  const calls = [];
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "zhihu_search") return { ok: true, data: { items: zhihuItems } };
      if (name === "web_search") {
        const items = typeof webItems === "function" ? webItems(args) : webItems;
        return { ok: true, data: { items, dropped: 0 } };
      }
      if (name === "web_fetch") return { ok: true, data: { items: [{ content: "正文".repeat(300), title: "深链" }] } };
      if (name === "knowledge_analyze_content" || name === "knowledge_compare_answers") {
        return { ok: true, data: { items: [{ overview: "观点", summary: { main_point: "要点" }, viewpoints: [] }] } };
      }
      if (name === "research_generate_report" || name === "knowledge_generate_report") {
        return { ok: true, data: { items: [{ title: "报告", abstract: "摘要", conclusion: "结论", key_findings: [], evidence: [], references: [] }] } };
      }
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
}

test("Q1 配额满时，Web 全文替换仅摘要来源，总数不变", async () => {
  const task = makeTask();
  const tools = toolsWith({ zhihuItems: summaryOnlyZhihu(3), webItems: [webDoc()] });
  const executor = createResearchExecutor({ store: store(task), tools, initialWebSearch: true, maxSources: 3 });
  const result = await executor.start(task.taskId);
  assert.equal(result.sources.length, 3, "替换不应改变总来源数");
  assert.equal(result.sources.some((source) => source.sourceProvider === "web"), true, "Web 全文应被采纳");
  assert.equal(result.sources.filter((source) => source.contentStatus === "SUMMARY_ONLY").length, 2);
});

test("Q2 有正文的来源不会被替换；Web 被配额拒绝", async () => {
  const task = makeTask();
  const tools = toolsWith({ zhihuItems: fullTextZhihu(3), webItems: [webDoc()] });
  const executor = createResearchExecutor({ store: store(task), tools, initialWebSearch: true, maxSources: 3 });
  const result = await executor.start(task.taskId);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "zhihu").length, 3);
  assert.equal(result.sources.some((source) => source.sourceProvider === "web"), false);
  assert.equal(result.sourceStats.rejectedByQuota >= 1, true);
});

test("Q3 只有 Web 有替换权：知乎不能挤掉 Web 全文", async () => {
  const task = makeTask();
  task.explorationPlan[0].objective = "检索 AI Agent 官方 文档";
  task.researchType = { type: "technology" };
  // maxSources 3：Web 先占满 3 条全文；随后知乎尝试入来源，总配额已满，
  // 知乎没有替换权 → 必须被配额拒绝，Web 全文全部保留。
  const tools = toolsWith({
    zhihuItems: summaryOnlyZhihu(2),
    webItems: [webDoc(), { ...webDoc(), url: "https://nodejs.org/docs/latest/api/esm.html" }, { ...webDoc(), url: "https://nodejs.org/docs/latest/api/cjs.html" }],
  });
  const executor = createResearchExecutor({ store: store(task), tools, initialWebSearch: true, maxSources: 3 });
  const result = await executor.start(task.taskId);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "web").length, 3);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "zhihu").length, 0);
  assert.equal(result.sourceStats.rejectedByQuota >= 1, true);
});

test("Q4 非 Web provider 没有替换权：仅摘要来源满了就拒绝", async () => {
  const task = makeTask();
  const tools = toolsWith({ zhihuItems: [...summaryOnlyZhihu(3), { ...summaryOnlyZhihu(1)[0], url: "https://www.zhihu.com/question/9" }], webItems: [] });
  const executor = createResearchExecutor({ store: store(task), tools, initialWebSearch: false, maxSources: 3 });
  const result = await executor.start(task.taskId);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "zhihu").length, 3);
  assert.equal(result.sourceStats.rejectedByQuota >= 1, true);
});
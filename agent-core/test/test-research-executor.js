import test from "node:test";
import assert from "node:assert/strict";

import { createResearchExecutor } from "../research/executor.js";

function makeTask(overrides = {}) {
  const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
  return {
    taskId: "research_abcdefgh",
    title: "研究 AI Agent",
    topic: "AI Agent",
    status: "waiting_confirmation",
    currentStage: "waiting_confirmation",
    subQuestions: [
      { id: "q1", question: "什么是 AI Agent", priority: 1, importance: "high", searchStatus: "pending", analysisStatus: "pending", informationGap: "" },
    ],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索概念", searchQuery: "AI Agent", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
      { stepId: "s2", stepType: "analysis", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "分析概念", selectedTool: "knowledge_compare_answers", status: "pending", dependencies: ["s1"] },
      { stepId: "s3", stepType: "report", relatedSubQuestion: "", relatedSubQuestions: [], objective: "生成报告", selectedTool: "knowledge_generate_report", status: "pending", dependencies: ["s2"] },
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
  };
}

function makeStore(task) {
  let current = structuredClone(task);
  return {
    async load(id) { return id === current.taskId ? structuredClone(current) : null; },
    async save(next) { current = structuredClone(next); return structuredClone(current); },
    get() { return current; },
  };
}

function makeTools({ items = 2, cacheErrors = false, summaryErrors = false, reportErrors = false, contentStatus = "SUMMARY_ONLY", content = "" } = {}) {
  const calls = [];
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "zhihu_search") {
        return { ok: true, data: { items: Array.from({ length: items }, (_, index) => ({
          url: `https://www.zhihu.com/answer/${index + 1}`,
          title: "来源 " + (index + 1),
          snippet: "摘要",
          content,
          contentStatus,
          contentOrigin: content ? "page_dom" : "official_api",
          contentType: "answer",
        })) } };
      }
      if (name === "knowledge_analyze_content") {
        if (summaryErrors) return { ok: false, error: { code: "SUMMARY_FAILED", message: "分析失败" } };
        return { ok: true, data: { items: [{
          overview: "观点",
          summary: { main_point: "核心观点", conclusion: "结论" },
          key_points: ["要点"],
          viewpoints: [{ content: "观点一" }],
          classifications: [{ claim: "证据一", type: "fact", status: "verified" }],
        }] } };
      }
      if (name === "research_generate_report") {
        if (reportErrors) return { ok: false, error: { code: "REPORT_FAILED", message: "报告模型失败" } };
        if (summaryErrors) return { ok: false, error: { code: "REPORT_FAILED", message: "报告失败" } };
        return { ok: true, data: { items: [{
          title: "正式报告",
          abstract: "摘要",
          background: "背景",
          method: "方法",
          source_overview: "来源说明",
          source_analyses: [],
          key_findings: ["发现"],
          comparison: [],
          evidence: [{ evidence_id: "ev_1", claim: "证据", supporting_source_ids: [args.sources[0]?.id || "1"], excerpt: "", type: "fact", verification_status: "verified" }],
          discussion: "讨论",
          conclusion: "结论",
          limitations: [],
          future_research: [],
          references: [{ source_id: args.sources[0]?.id || "1", title: "来源 1", url: args.sources[0]?.url || "", excerpt: "" }],
          summaryOnly: args.summaryOnly,
          partial: args.partial,
        }] } };
      }
      if (name === "knowledge_generate_report") {
        if (args.sources) {
          if (summaryErrors) return { ok: false, error: { code: "SUMMARY_FAILED", message: "摘要报告失败" } };
          return { ok: true, data: { items: [{ overview: "基于摘要的综合", summaryOnly: true }] } };
        }
        if (cacheErrors) return { ok: false, error: { code: "TOOL_CONTENT_NOT_CACHED", message: "需要先在浏览器打开并读取该知乎页面，不能仅凭链接获取全文" } };
        return { ok: true, data: { items: [{ overview: "综合", conclusion: "结论", sources: args.urls }] } };
      }
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
}

test("执行搜索、逐篇分析、正式报告并完成", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools();
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.equal(result.sources.length, 2);
  assert.equal(Object.keys(result.sourceAnalyses).length, 2);
  assert.equal(result.sourceAnalyses[result.sources[0].id].status, "done");
  assert.ok(result.report);
  assert.ok(result.report.references.length >= 1);
  assert.equal(result.evaluation.sourceCount, 2);
  assert.equal(tools.calls[0].name, "zhihu_search");
  assert.equal(result.progress.percent, 100);
});

test("没有来源时不生成确定性报告", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 0 });
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.equal(result.sources.length, 0);
  assert.equal(result.report, null);
  assert.equal(result.completion, "partial");
  assert.ok(result.evaluation.gaps.some((item) => item.includes("没有获得")));
});

test("工具调用预算耗尽后停止继续调用", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools();
  const executor = createResearchExecutor({ store, tools, maxToolCalls: 1 });
  const result = await executor.start(task.taskId);
  assert.equal(tools.calls.length, 1);
  assert.ok(result.warnings.some((item) => item.includes("预算") || item.includes("失败")));
});

test("暂停状态在步骤边界停止", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools();
  tools.execute = async (name, args) => {
    const result = await makeTools().execute(name, args);
    if (name === "zhihu_search") {
      const current = store.get();
      await store.save({ ...current, status: "paused" });
    }
    return result;
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "paused");
});

test("无全文时自动回退官方摘要并标记部分完成", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ cacheErrors: true });
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.equal(result.completion, "partial");
  assert.equal(Object.values(result.sourceAnalyses).every((item) => item.summaryOnly), true);
  assert.equal(result.report.summaryOnly, true);
  assert.ok(result.evaluation.summaryOnly);
  assert.equal(result.evaluation.fullSources, 0);
  assert.ok(result.evaluation.summarySources >= 2);
  assert.ok(tools.calls.some((call) => call.name === "knowledge_analyze_content" && call.args.content));
  assert.ok(!result.explorationPlan.some((step) => step.status === "pending"));
});

test("摘要回退也失败时步骤必须标记 failed，不能残留 pending", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ cacheErrors: true, summaryErrors: true });
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.equal(result.completion, "partial");
  assert.ok(!result.explorationPlan.some((step) => step.status === "pending"));
  assert.equal(result.explorationPlan.find((step) => step.stepId === "s2").status, "failed");
  assert.equal(result.evaluation.partial, true);
});

function memoryContentStore() {
  const map = new Map();
  let seq = 0;
  return {
    async put({ content }) {
      const hash = String(++seq).padStart(64, "a");
      map.set(hash, { content, origin: "page_dom" });
      return { hash, length: content.length };
    },
    async get(hash) { return map.get(hash) || null; },
    async has(hash) { return map.has(hash); },
  };
}

test("六条完整正文可逐篇分析并生成非摘要报告", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 6, contentStatus: "FULL_TEXT", content: "这是一段足够长的知乎正文内容，用于验证原文进入逐篇分析和正式报告。" });
  const contentStore = memoryContentStore();
  const executor = createResearchExecutor({ store, tools, contentStore });
  const result = await executor.start(task.taskId);
  assert.equal(result.sources.length, 6);
  assert.equal(Object.keys(result.sourceAnalyses).length, 6);
  assert.equal(result.evaluation.fullSources, 6);
  assert.equal(result.evaluation.summaryOnly, false);
  assert.equal(result.report.summaryOnly, false);
  assert.ok(result.report.evidence.length >= 1);
});

test("六条仅摘要时分数不得为 100", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 6 });
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.evaluation.sourceCount, 6);
  assert.equal(result.evaluation.summarySources, 6);
  assert.equal(result.evaluation.fullSources, 0);
  assert.ok(result.evaluation.score <= 79, `score=${result.evaluation.score}`);
  assert.equal(result.report.summaryOnly, true);
});

test("报告模型失败时生成基于逐篇分析的本地综合报告", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ reportErrors: true, contentStatus: "PARTIAL_TEXT", content: "正文".repeat(100) });
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.ok(result.report);
  assert.equal(result.report.generationMethod, "local_analysis_fallback");
  assert.equal(result.report.references.length, 2);
  assert.equal(result.report.evidence.length, 2);
  assert.equal(result.report.summaryOnly, false);
  assert.equal(result.quality.citationRate, 0);
  assert.ok(result.report.references.every((ref) => ref.verificationStatus === "unverified"));
  // 引用与证据共用同一段真实摘录：同一个 evidenceId 必须得到同一个结论。
  const evidenceById = new Map(result.report.evidence.map((row) => [row.evidenceId, row]));
  for (const ref of result.report.references) {
    assert.ok(ref.evidenceId, "引用应关联统一 evidenceId");
    const row = evidenceById.get(ref.evidenceId);
    assert.ok(row, "引用指向的证据必须存在");
    assert.equal(ref.verificationStatus, row.verificationStatus);
    assert.equal(ref.verificationReason, row.verificationReason);
  }
});

test("全文与摘要混合时分别标记", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const base = makeTools();
  const tools = {
    calls: base.calls,
    async execute(name, args) {
      if (name !== "zhihu_search") return base.execute(name, args);
      base.calls.push({ name, args });
      return { ok: true, data: { items: Array.from({ length: 6 }, (_, index) => ({
        url: `https://www.zhihu.com/answer/${index + 1}`,
        title: "来源 " + (index + 1),
        snippet: "官方摘要",
        content: index < 3 ? "完整正文内容足够长，可以作为全文分析的依据。" : "",
        contentStatus: index < 3 ? "FULL_TEXT" : "SUMMARY_ONLY",
        contentType: "answer",
      })) } };
    },
  };
  const executor = createResearchExecutor({ store, tools, contentStore: memoryContentStore() });
  const result = await executor.start(task.taskId);
  assert.equal(result.evaluation.fullSources, 3);
  assert.equal(result.evaluation.summarySources, 3);
  assert.equal(result.evaluation.partial, true);
  assert.equal(result.report.summaryOnly, false);
});

test("全部来源失败时不生成确定性报告", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 6 });
  const execute = tools.execute;
  tools.execute = async (name, args) => {
    if (name !== "zhihu_search") return execute(name, args);
    return { ok: true, data: { items: Array.from({ length: 6 }, (_, index) => ({
      url: `https://www.zhihu.com/answer/${index + 1}`,
      title: "失败来源 " + (index + 1),
      snippet: "",
      contentType: "answer",
    })) } };
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.report, null);
  assert.equal(result.completion, "partial");
  assert.ok(result.evaluation.failedSources >= 6);
  assert.ok(result.warnings.some((item) => item.includes("所有来源") || item.includes("未生成")));
});

test("自适应探索会基于知识缺口补充搜索并保留轮次记录", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const base = makeTools({ items: 1 });
  let searchCalls = 0;
  const tools = {
    calls: [],
    async execute(name, args) {
      if (name === "zhihu_search") {
        searchCalls += 1;
        if (searchCalls === 1) return base.execute(name, args);
        return { ok: true, data: { items: [{
          url: "https://www.zhihu.com/answer/99",
          title: "补充来源",
          snippet: "补充摘要",
          content: "",
          contentStatus: "SUMMARY_ONLY",
          contentType: "answer",
        }] } };
      }
      return base.execute(name, args);
    },
  };
  const originalExecute = tools.execute.bind(tools);
  tools.execute = async (name, args) => {
    const result = await originalExecute(name, args);
    tools.calls.push({ name, args });
    return result;
  };
  const executor = createResearchExecutor({ store, tools, adaptive: true });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.ok(result.adaptiveRound >= 1);
  assert.ok(result.adaptiveRounds.length >= 1);
  assert.ok(result.adaptiveRounds[0].queries.length >= 1);
  assert.ok(result.adaptiveRounds[0].gapIds.length >= 1);
  assert.ok(result.viewpoints.length >= 1);
  assert.ok(result.evidenceChain.length >= 1);
  assert.ok(result.report.viewpoints);
});

test("跨来源自适应按 queryPlan 调用 web_search 与 web_fetch", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const base = makeTools({ items: 1 });
  const calls = [];
  const webItem = {
    title: "官方规格",
    url: "https://example.com/spec",
    snippet: "网页摘要",
  };
  const tools = {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "knowledge_analyze_content") {
        return { ok: true, data: { items: [{
          overview: "官方规格参数",
          summary: { main_point: "官方规格参数需要核实", conclusion: "结论" },
          key_points: ["参数"],
          viewpoints: [{ content: "官方规格参数" }],
          classifications: [{ claim: "规格", type: "fact", status: "verified" }],
        }] } };
      }
      if (name === "web_search") {
        return { ok: true, data: { items: [webItem] } };
      }
      if (name === "web_fetch") {
        return {
          ok: true,
          data: {
            bytes: 120,
            items: [{
              title: "官方规格",
              url: webItem.url,
              content: "这是公开网页的正文，用于验证跨来源正文抓取。",
              summary: "网页正文",
              contentType: "text/html",
            }],
          },
        };
      }
      return base.execute(name, args);
    },
  };
  const executor = createResearchExecutor({ store, tools, adaptive: true });
  const result = await executor.start(task.taskId);
  assert.ok(calls.some((item) => item.name === "web_search"), "未调用 web_search");
  assert.ok(calls.some((item) => item.name === "web_fetch"), "未调用 web_fetch");
  const webSource = (result.sources || []).find((source) => source.url === webItem.url);
  assert.ok(webSource, "Web 来源未进入统一来源列表");
  assert.equal(webSource.sourceProvider, "web");
  assert.ok(webSource.sourceType);
  assert.ok(result.sources.some((source) => source.sourceProvider === "web" && source.contentStatus === "PARTIAL_TEXT"), "初始 Web 来源未进入主分析");
});

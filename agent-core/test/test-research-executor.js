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

function makeTools({ items = 2, cacheErrors = false, summaryErrors = false } = {}) {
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
          contentType: "answer",
        })) } };
      }
      if (name === "knowledge_compare_answers" || name === "knowledge_analyze_content") {
        if (args.sources || args.content) {
          if (summaryErrors) return { ok: false, error: { code: "SUMMARY_FAILED", message: "摘要分析失败" } };
          return { ok: true, data: { items: [{ overview: "基于摘要的观点", summaryOnly: true }] } };
        }
        if (cacheErrors) return { ok: false, error: { code: "TOOL_CONTENT_NOT_CACHED", message: "需要先在浏览器打开并读取该知乎页面，不能仅凭链接获取全文" } };
        return { ok: true, data: { items: [{ overview: "观点", key_points: ["要点"], conclusion: "结论" }] } };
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

test("执行搜索、分析、报告并完成", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools();
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.equal(result.sources.length, 2);
  assert.ok(result.analyses.s2);
  assert.ok(result.report);
  assert.equal(result.evaluation.sourceCount, 2);
  assert.equal(tools.calls[0].name, "zhihu_search");
  assert.equal(result.progress.percent, 100);
});

test("没有来源也能生成明确的本土报告，不伪造结论", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 0 });
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  assert.equal(result.sources.length, 0);
  assert.equal(result.report.partial, true);
  assert.match(result.report.overview, /未检索到/);
  assert.ok(result.evaluation.gaps.length > 0);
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
  assert.equal(result.analyses.s2.summaryOnly, true);
  assert.equal(result.report.summaryOnly, true);
  assert.ok(result.evaluation.summaryOnly);
  assert.equal(result.evaluation.fullSources, 0);
  assert.ok(result.evaluation.summarySources >= 2);
  assert.ok(tools.calls.some((call) => call.name === "knowledge_compare_answers" && call.args.sources));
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

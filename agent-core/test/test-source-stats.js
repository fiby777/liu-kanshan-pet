import test from "node:test";
import assert from "node:assert/strict";

import { createResearchExecutor } from "../research/executor.js";
import {
  DEGRADED_REASONS,
  REJECTED_REASONS,
  SOURCE_STATS_VERSION,
  emptySourceStats,
  normalizeSourceStats,
  outcomeOfReason,
  recordSearch,
  recordSourceOutcome,
} from "../research/source-stats.js";

function makeTask(overrides = {}) {
  const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
  return {
    taskId: "research_stats01",
    title: "研究 Node.js 模块解析",
    topic: "Node.js 模块解析",
    researchType: { type: "technology", topic: "Node.js 模块解析", requiredSourceTypes: [] },
    status: "waiting_confirmation",
    currentStage: "waiting_confirmation",
    subQuestions: [
      { id: "q1", question: "Node.js 如何解析模块", priority: 1, importance: "high", searchStatus: "pending", analysisStatus: "pending", informationGap: "" },
    ],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索模块解析", searchQuery: "Node.js 模块解析", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
      { stepId: "s2", stepType: "analysis", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "分析模块解析", selectedTool: "knowledge_analyze_content", status: "pending", dependencies: ["s1"] },
      { stepId: "s3", stepType: "report", relatedSubQuestion: "", relatedSubQuestions: [], objective: "生成报告", selectedTool: "research_generate_report", status: "pending", dependencies: ["s2"] },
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

function makeStore(task) {
  let current = structuredClone(task);
  return {
    async load(id) { return id === current.taskId ? structuredClone(current) : null; },
    async save(next) { current = structuredClone(next); return structuredClone(current); },
    get() { return current; },
  };
}

function makeTools({ items = 2, contentStatus = "PARTIAL_TEXT" } = {}) {
  const calls = [];
  return {
    calls,
    async execute(name) {
      calls.push({ name });
      if (name === "zhihu_search") {
        return { ok: true, data: { items: Array.from({ length: items }, (_, index) => ({
          url: `https://zhuanlan.zhihu.com/p/9${index + 1}`,
          title: "Node.js 模块解析 " + (index + 1),
          snippet: "模块解析说明",
          content: "Node.js 模块解析说明正文，包含 CommonJS 与 ESM 的差异。",
          contentStatus,
          contentOrigin: "official_api",
          contentType: "article",
        })) } };
      }
      if (name === "zhihu_get_article") {
        return { ok: true, data: { items: [{
          url: "https://zhuanlan.zhihu.com/p/91",
          title: "Node.js 模块解析",
          content: "Node.js 使用 CommonJS 与 ESM 两套模块解析规则，解析顺序与扩展名处理不同。",
          sourceMethod: "official_api",
        }] } };
      }
      if (name === "knowledge_analyze_content") {
        return { ok: true, data: { items: [{
          overview: "观点",
          summary: { main_point: "核心观点", conclusion: "结论" },
          key_points: ["要点"],
          viewpoints: [{ content: "Node.js 模块解析有明确规则" }],
          classifications: [],
        }] } };
      }
      if (name === "research_generate_report") {
        return { ok: true, data: { items: [{
          title: "报告",
          abstract: "摘要",
          key_findings: ["发现"],
          evidence: [],
          conclusion: "结论",
          references: [],
        }] } };
      }
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
}

test("A 空统计的初始值全部为 0 且带版本号", () => {
  const stats = emptySourceStats();
  assert.equal(stats.version, SOURCE_STATS_VERSION);
  assert.equal(stats.totalSearchCount, 0);
  assert.equal(stats.acceptedSourceCount, 0);
});

test("B 初始检索与自适应检索分别计数，总数等于两者之和", () => {
  let stats = emptySourceStats();
  stats = recordSearch(stats, { phase: "initial", provider: "zhihu", returned: 3, added: 3 });
  stats = recordSearch(stats, { phase: "initial", provider: "web", returned: 4, added: 2, relevanceRejected: 2 });
  stats = recordSearch(stats, { phase: "adaptive", provider: "web", returned: 2, added: 1, quotaRejected: 1 });
  assert.equal(stats.initialSearchCount, 2);
  assert.equal(stats.adaptiveSearchCount, 1);
  assert.equal(stats.totalSearchCount, 3);
  assert.equal(stats.zhihuSearchCount, 1);
  assert.equal(stats.webSearchCount, 2);
  assert.equal(stats.rawResults, 9);
  assert.equal(stats.addedSources, 6);
  assert.equal(stats.rejectedByRelevance, 2);
  assert.equal(stats.rejectedByQuota, 1);
});

test("C 失败计入 failedSearchCount，成功数按总数减失败推导", () => {
  let stats = emptySourceStats();
  stats = recordSearch(stats, { phase: "initial", provider: "web", failed: true });
  stats = recordSearch(stats, { phase: "initial", provider: "zhihu", returned: 1, added: 1 });
  assert.equal(stats.failedSearchCount, 1);
  assert.equal(stats.successfulSearchCount, 1);
  assert.equal(stats.totalSearchCount, 2);
});

test("D 查询不可用只计 queryUnavailableCount，不算检索也不算失败", () => {
  let stats = emptySourceStats();
  stats = recordSearch(stats, { phase: "initial", queryUnavailable: true });
  assert.equal(stats.queryUnavailableCount, 1);
  assert.equal(stats.totalSearchCount, 0);
  assert.equal(stats.failedSearchCount, 0);
});

test("E 来源去向分三类累计：进入分析/降级/拒绝", () => {
  let stats = emptySourceStats();
  stats = recordSourceOutcome(stats, "accepted", 3);
  stats = recordSourceOutcome(stats, "degraded", 2);
  stats = recordSourceOutcome(stats, "rejected", 1);
  assert.equal(stats.acceptedSourceCount, 3);
  assert.equal(stats.degradedSourceCount, 2);
  assert.equal(stats.rejectedSourceCount, 1);
});

test("F 不合格原因到去向的映射：低相关降级、词典导航拒绝、正文不可用不计", () => {
  assert.equal(outcomeOfReason("low_relevance"), "degraded");
  assert.equal(outcomeOfReason("summary_only"), "degraded");
  assert.equal(outcomeOfReason("relevance_uncertain"), "degraded");
  assert.equal(outcomeOfReason("content_kind_dictionary"), "rejected");
  assert.equal(outcomeOfReason("content_kind_navigation"), "rejected");
  assert.equal(outcomeOfReason("too_short"), "rejected");
  assert.equal(outcomeOfReason("content_unavailable"), null);
  assert.ok(DEGRADED_REASONS.has("low_relevance"));
  assert.ok(REJECTED_REASONS.has("irrelevant"));
});

test("G 旧任务只有历史字段时可推导部分补齐，缺失项为 null 而不是 0", () => {
  const legacy = normalizeSourceStats({ searchTotal: 5, webSearches: 2, zhihuSearches: 3, webFailed: 1 });
  assert.equal(legacy.totalSearchCount, 5);
  assert.equal(legacy.webSearchCount, 2);
  assert.equal(legacy.zhihuSearchCount, 3);
  assert.equal(legacy.failedSearchCount, 1);
  assert.equal(legacy.successfulSearchCount, 4);
  assert.equal(legacy.rejectedByRelevance, null, "旧任务没有相关性拒绝记录，必须是 null");
  assert.equal(legacy.acceptedSourceCount, null, "旧任务没有来源去向记录，必须是 null");
  assert.equal(normalizeSourceStats(null), null);
});

test("H 真实执行：初始检索写入统一统计，成功后计数一致", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 2 });
  const executor = createResearchExecutor({ store, tools });
  await executor.start(task.taskId);
  const saved = store.get();
  assert.equal(saved.sourceStats.version, SOURCE_STATS_VERSION);
  assert.equal(saved.sourceStats.initialSearchCount, 1);
  assert.equal(saved.sourceStats.adaptiveSearchCount, 0);
  assert.equal(saved.sourceStats.totalSearchCount, 1);
  assert.equal(saved.sourceStats.zhihuSearchCount, 1);
  assert.equal(saved.sourceStats.webSearchCount, 0);
  assert.equal(saved.sourceStats.failedSearchCount, 0);
  assert.equal(saved.sourceStats.successfulSearchCount, 1);
  assert.equal(saved.sourceStats.rawResults, 2);
});

test("I 真实执行：进入分析的来源计 accepted，三类去向互斥且覆盖全部来源", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 2, contentStatus: "SUMMARY_ONLY" });
  const executor = createResearchExecutor({ store, tools });
  await executor.start(task.taskId);
  const saved = store.get();
  // 去向三类互斥且覆盖全部来源：accepted（进入分析）+ degraded（降级保留）+ rejected（拒绝使用）。
  assert.equal(saved.sourceStats.acceptedSourceCount, 2);
  assert.equal(saved.sourceStats.degradedSourceCount, 0);
  assert.equal(saved.sourceStats.rejectedSourceCount, 0);
  assert.equal(
    saved.sourceStats.acceptedSourceCount + saved.sourceStats.degradedSourceCount + saved.sourceStats.rejectedSourceCount,
    saved.sources.length,
  );
});

test("J 真实执行：全部检索失败时 failedSearchCount 增加且成功数不为负", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = {
    calls: [],
    async execute(name) {
      tools.calls.push({ name });
      if (name === "zhihu_search") throw new Error("工具不可用");
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
  const executor = createResearchExecutor({ store, tools });
  await executor.start(task.taskId);
  const saved = store.get();
  assert.ok(saved.sourceStats.failedSearchCount >= 1, "失败必须计入 failedSearchCount");
  assert.ok(saved.sourceStats.successfulSearchCount >= 0, "成功数不能为负");
  assert.equal(saved.sourceStats.totalSearchCount, saved.sourceStats.zhihuSearchCount + saved.sourceStats.webSearchCount);
});
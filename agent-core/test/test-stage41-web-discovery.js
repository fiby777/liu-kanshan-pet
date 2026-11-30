import test from "node:test";
import assert from "node:assert/strict";

import { createResearchExecutor } from "../research/executor.js";

// Stage 41 来源发现：首条模板查询无新增来源时，执行器再用一条“下一优先”候选；
// 全程确定性 Mock，不访问网络、不调用模型。

function makeTask(overrides = {}) {
  const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
  return {
    taskId: "research_stage41query",
    title: "研究 Node.js 模块解析",
    topic: "Node.js 模块解析",
    originalQuery: "Node.js 模块解析机制是怎样的",
    status: "waiting_confirmation",
    currentStage: "waiting_confirmation",
    researchType: { type: "technology", topic: "Node.js 模块解析" },
    subQuestions: [
      { id: "q1", question: "CJS 与 ESM 如何解析", priority: 1, importance: "high", searchStatus: "pending", analysisStatus: "pending", informationGap: "" },
    ],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索 Node.js 模块解析 官方文档", searchQuery: "Node.js 模块解析机制是怎样的", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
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

function makeStore(task) {
  let current = structuredClone(task);
  return {
    async load(id) { return id === task.taskId ? structuredClone(current) : null; },
    async save(next) { current = structuredClone(next); return structuredClone(current); },
    get() { return current; },
  };
}

function webItem(index = 1) {
  return {
    url: `https://nodejs.org/docs/latest/api/modules-${index}.html`,
    title: "Node.js modules " + index,
    snippet: "Node.js 官方文档摘要",
    content: "Node.js 官方文档正文".repeat(60),
    contentStatus: "FULL_TEXT",
    contentType: "article",
    contentKind: "official_doc",
  };
}

function makeTools({ webByQuery = {}, zhihuCount = 1 } = {}) {
  const calls = [];
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "zhihu_search") {
        return {
          ok: true,
          data: {
            items: Array.from({ length: zhihuCount }, (_, index) => ({
              url: `https://www.zhihu.com/question/1/answer/${index + 1}`,
              title: "知乎回答 " + (index + 1),
              snippet: "摘要",
              contentType: "answer",
              contentStatus: "PARTIAL_TEXT",
            })),
          },
        };
      }
      if (name === "web_search") {
        const handler = webByQuery[args.query];
        const items = typeof handler === "function" ? handler(args) : handler || [];
        return { ok: true, data: { items, dropped: 0, rejectedByRelevance: 0 } };
      }
      if (name === "web_fetch") {
        return { ok: true, data: { items: [{ content: "正文".repeat(200), title: "深链文档" }] } };
      }
      if (name === "knowledge_analyze_content" || name === "knowledge_compare_answers") {
        return { ok: true, data: { items: [{ overview: "观点", summary: { main_point: "要点" }, viewpoints: [] }] } };
      }
      if (name === "knowledge_generate_report" || name === "research_generate_report") {
        return { ok: true, data: { items: [{ title: "报告", abstract: "摘要", conclusion: "结论", key_findings: [], evidence: [], references: [] }] } };
      }
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
}

async function run(task, tools) {
  const store = makeStore(task);
  const executor = createResearchExecutor({ store, tools, adaptive: false, initialWebSearch: true, maxSources: 5 });
  return executor.start(task.taskId);
}

test("D1 首条模板查询无新增来源时，自动尝试第二优先候选", async () => {
  const tools = makeTools({
    webByQuery: {
      "Node js 模块解析 官方文档": () => [],
      "Node js 模块解析 site:github.com": () => [webItem(1)],
    },
  });
  const result = await run(makeTask(), tools);
  const webCalls = tools.calls.filter((call) => call.name === "web_search").map((call) => call.args.query);
  assert.equal(webCalls.length, 2);
  assert.equal(webCalls[0], "Node js 模块解析 官方文档");
  assert.equal(webCalls[1], "Node js 模块解析 site:github.com");
  assert.equal(result.sources.filter((source) => source.sourceProvider === "web").length, 1);
});

test("D2 首条查询已有新增来源时，不额外消耗检索", async () => {
  const tools = makeTools({
    webByQuery: { "Node js 模块解析 官方文档": () => [webItem(1)] },
  });
  await run(makeTask(), tools);
  const webCalls = tools.calls.filter((call) => call.name === "web_search");
  assert.equal(webCalls.length, 1);
});

test("D3 两条候选都为空时停止，不进入第三条", async () => {
  const tools = makeTools({ webByQuery: {} });
  await run(makeTask(), tools);
  const webCalls = tools.calls.filter((call) => call.name === "web_search");
  assert.equal(webCalls.length, 2);
});

test("D4 搜索尝试记录逐条留痕，且标出新增为 0 与新增为 1", async () => {
  const tools = makeTools({
    webByQuery: {
      "Node js 模块解析 官方文档": () => [],
      "Node js 模块解析 site:github.com": () => [webItem(1)],
    },
  });
  const result = await run(makeTask(), tools);
  const webAttempts = (result.searchAttempts || []).filter((row) => row.provider === "web");
  assert.equal(webAttempts.length, 2);
  assert.equal(webAttempts[0].added, 0);
  assert.equal(webAttempts[1].added, 1);
  assert.equal(webAttempts[1].failed, false);
});

test("D5 来源分类使用 contentKind 兜底并记录判定依据", async () => {
  const item = { ...webItem(1), url: "https://example-modules.dev/guide/resolve.html" };
  const tools = makeTools({
    webByQuery: { "Node js 模块解析 官方文档": () => [item] },
  });
  const result = await run(makeTask(), tools);
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web);
  assert.equal(web.sourceType, "documentation");
  assert.equal(web.sourceTypeEvidence, "content_kind");
});
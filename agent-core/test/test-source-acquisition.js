import test from "node:test";
import assert from "node:assert/strict";

import { createResearchExecutor, shapeAdaptiveQuery } from "../research/executor.js";

// P1.5-A：一手来源获取专项（配额预留 / Web 优先 / 参数修正 / 可观测性）。
// 全部为确定性 Mock 搜索工具，不访问网络、不调用模型。

function makeTask(overrides = {}) {
  const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
  return {
    taskId: "research_abcdefgh",
    title: "研究 AI Agent",
    topic: "AI Agent",
    originalQuery: "AI Agent 官方 文档",
    status: "waiting_confirmation",
    currentStage: "waiting_confirmation",
    subQuestions: [
      { id: "q1", question: "什么是 AI Agent", priority: 1, importance: "high", searchStatus: "pending", analysisStatus: "pending", informationGap: "" },
    ],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索 AI Agent 官方 文档", searchQuery: "AI Agent 官方 文档", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
      { stepId: "s2", stepType: "analysis", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "分析概念", selectedTool: "knowledge_analyze_content", status: "pending", dependencies: ["s1"] },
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

function zhihuItems(count, prefix = "zhihu") {
  return Array.from({ length: count }, (_, index) => ({
    url: `https://www.zhihu.com/answer/${prefix}-${index + 1}`,
    title: "知乎来源 " + (index + 1),
    snippet: "摘要内容",
    contentType: "answer",
    contentStatus: "PARTIAL_TEXT",
  }));
}

function webItems(count, prefix = "web") {
  return Array.from({ length: count }, (_, index) => ({
    url: `https://nodejs.org/docs/${prefix}-${index + 1}`,
    title: "官方文档 " + (index + 1),
    snippet: "官方文档摘要",
    content: "官方文档正文".repeat(40),
    contentStatus: "FULL_TEXT",
    sourceProvider: "web",
    contentType: "article",
  }));
}

function makeTools(options = {}) {
  const {
    zhihuCount = 5,
    webCount = 2,
    webFails = false,
    webThrows = false,
    zhihuDuplicates = false,
  } = options;
  const calls = [];
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "zhihu_search") {
        if (zhihuDuplicates) {
          const items = zhihuItems(2, "dup");
          return { ok: true, data: { items: [items[0], items[0], items[1]] } };
        }
        return { ok: true, data: { items: zhihuItems(zhihuCount) } };
      }
      if (name === "web_search") {
        if (webThrows) throw new Error("web 工具异常");
        if (webFails) return { ok: false, error: { code: "WEB_FAILED", message: "fetch failed" } };
        return { ok: true, data: { items: webItems(webCount), dropped: 0 } };
      }
      if (name === "web_fetch") {
        return { ok: true, data: { items: [{ content: "官方文档正文".repeat(40), title: "官方文档" }] } };
      }
      if (name === "knowledge_analyze_content" || name === "knowledge_compare_answers") {
        return { ok: true, data: { items: [{ overview: "观点", summary: { main_point: "要点" }, viewpoints: [{ content: "观点一" }] }] } };
      }
      if (name === "knowledge_generate_report" || name === "research_generate_report") {
        return { ok: true, data: { items: [{ title: "报告", abstract: "摘要", conclusion: "结论", key_findings: ["发现"], evidence: [], references: [], source_analyses: [] }] } };
      }
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
}

function run(task, tools, options = {}) {
  const store = makeStore(task);
  const executor = createResearchExecutor({ store, tools, ...options });
  return executor.start(task.taskId);
}

test("自适应任务为 Web 预留配额：知乎不会占满全部来源槽位", async () => {
  const tools = makeTools({ zhihuCount: 5, webCount: 2 });
  const result = await run(makeTask(), tools, { adaptive: true, maxSources: 5 });
  const zhihu = result.sources.filter((source) => source.sourceProvider === "zhihu");
  const web = result.sources.filter((source) => source.sourceProvider === "web");
  assert.equal(result.sources.length <= 5, true);
  assert.equal(zhihu.length <= 4, true);
  assert.equal(web.length >= 1, true);
  assert.equal(result.sourceStats.rejectedByQuota >= 1, true);
});

test("Web 来源被明确标记为 web provider 且保留正文状态", async () => {
  const tools = makeTools({ zhihuCount: 2, webCount: 1 });
  const result = await run(makeTask(), tools, { adaptive: true, maxSources: 5 });
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web);
  assert.equal(web.url.startsWith("https://nodejs.org/"), true);
  assert.ok(["FULL_TEXT", "PARTIAL_TEXT", "SUMMARY_ONLY"].includes(web.contentStatus));
});

test("配额拒绝被记录，不再静默丢弃", async () => {
  const tools = makeTools({ zhihuCount: 5, webCount: 0 });
  const result = await run(makeTask(), tools, { adaptive: true, maxSources: 4 });
  assert.equal(result.sourceStats.rejectedByQuota >= 1, true);
  assert.equal(result.sourceStats.totalSearchCount >= 1, true);
  assert.equal(result.sourceStats.rawResults >= 5, true);
});

test("P1.7-B 实验开关：关闭自适应但开启初始 Web 检索时仍会搜 Web，且不进入自适应轮次", async () => {
  const tools = makeTools({ zhihuCount: 5, webCount: 2 });
  const result = await run(makeTask(), tools, { adaptive: false, initialWebSearch: true, maxSources: 5 });
  const web = result.sources.filter((source) => source.sourceProvider === "web");
  const zhihu = result.sources.filter((source) => source.sourceProvider === "zhihu");
  assert.equal(web.length >= 1, true);
  assert.equal(zhihu.length >= 1, true);
  assert.equal(result.sources.length <= 5, true);
  assert.equal(tools.calls.some((call) => call.name === "web_search"), true);
  assert.equal(Array.isArray(result.adaptiveRounds) ? result.adaptiveRounds.length : 0, 0);
});

test("P1.7-B 实验开关：initialWebSearch 默认跟随 adaptive，未传参时行为不变", async () => {
  const toolsOff = makeTools({ zhihuCount: 2, webCount: 2 });
  const off = await run(makeTask(), toolsOff, { adaptive: false, maxSources: 5 });
  assert.equal(toolsOff.calls.some((call) => call.name === "web_search"), false);
  assert.equal(off.sources.filter((source) => source.sourceProvider === "web").length, 0);

  const toolsOn = makeTools({ zhihuCount: 2, webCount: 2 });
  const on = await run(makeTask(), toolsOn, { adaptive: true, maxSources: 5 });
  assert.equal(toolsOn.calls.some((call) => call.name === "web_search"), true);
  assert.equal(on.sources.filter((source) => source.sourceProvider === "web").length >= 1, true);
});

test("非自适应任务不预留配额，行为与旧版一致", async () => {
  const tools = makeTools({ zhihuCount: 5, webCount: 2 });
  const result = await run(makeTask(), tools, { adaptive: false, maxSources: 5 });
  assert.equal(result.sources.filter((source) => source.sourceProvider === "web").length, 0);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "zhihu").length, 5);
  assert.equal(tools.calls.some((call) => call.name === "web_search"), false);
});

test("偏好 Web 的缺口先搜 Web 再搜知乎", async () => {
  const tools = makeTools({ zhihuCount: 2, webCount: 1 });
  await run(makeTask(), tools, { adaptive: true, maxSources: 5 });
  const order = tools.calls.filter((call) => call.name === "zhihu_search" || call.name === "web_search").map((call) => call.name);
  assert.equal(order[0], "web_search");
  assert.equal(order.includes("zhihu_search"), true);
});

test("混合偏好保持知乎优先，但仍获得 Web 来源", async () => {
  const task = makeTask();
  task.explorationPlan[0].objective = "检索 AI Agent 证据不足的主要观点";
  task.explorationPlan[0].searchQuery = "AI Agent 主要观点";
  task.subQuestions[0].informationGap = "missing_evidence";
  task.researchType = { type: "topic" };
  const tools = makeTools({ zhihuCount: 3, webCount: 2 });
  const result = await run(task, tools, { adaptive: true, maxSources: 6 });
  assert.equal(tools.calls[0].name, "zhihu_search");
  assert.equal(result.sources.filter((source) => source.sourceProvider === "web").length >= 1, true);
});

test("Web 搜索失败时仍执行知乎搜索并记录失败原因", async () => {
  const tools = makeTools({ zhihuCount: 3, webFails: true });
  const result = await run(makeTask(), tools, { adaptive: true, maxSources: 5 });
  assert.equal(tools.calls.some((call) => call.name === "zhihu_search"), true);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "zhihu").length >= 1, true);
  assert.equal(result.sourceStats.failedSearchCount >= 1, true);
  assert.equal(result.warnings.some((item) => item.startsWith("Web 初始检索失败：")), true);
  assert.equal(result.searchAttempts.some((attempt) => attempt.provider === "web" && attempt.failed === true), true);
});

test("web_search 使用 limit 参数而不是被忽略的 count", async () => {
  const tools = makeTools({ zhihuCount: 2, webCount: 1 });
  await run(makeTask(), tools, { adaptive: true, maxSources: 5 });
  const webCall = tools.calls.find((call) => call.name === "web_search");
  assert.ok(webCall);
  assert.equal(webCall.args.limit, 3);
  assert.equal(webCall.args.count, undefined);
});

test("总来源上限保持不变：maxSources 3 时不超过 3 条", async () => {
  const tools = makeTools({ zhihuCount: 5, webCount: 2 });
  const result = await run(makeTask(), tools, { adaptive: true, maxSources: 3 });
  assert.equal(result.sources.length <= 3, true);
});

test("同一 URL 重复出现不会重复入库", async () => {
  const tools = makeTools({ zhihuDuplicates: true });
  const result = await run(makeTask(), tools, { adaptive: false, maxSources: 10 });
  const urls = result.sources.map((source) => source.url);
  assert.equal(new Set(urls).size, urls.length);
});

test("searchAttempts 与 sourceStats 记录到任务且可回读", async () => {
  const tools = makeTools({ zhihuCount: 3, webCount: 1 });
  const result = await run(makeTask(), tools, { adaptive: true, maxSources: 5 });
  assert.equal(Array.isArray(result.searchAttempts), true);
  assert.equal(result.searchAttempts.length >= 1, true);
  const attempt = result.searchAttempts[0];
  assert.ok(["web", "zhihu"].includes(attempt.provider));
  assert.equal(typeof attempt.returned, "number");
  assert.equal(typeof attempt.added, "number");
  assert.equal(attempt.query.length <= 80, true);
  const stats = result.sourceStats;
  // P1.6-B4：统计字段统一命名，旧名（searchTotal/webSearches/zhihuSearches/webFailed）不再写入。
  for (const key of [
    "initialSearchCount", "adaptiveSearchCount", "totalSearchCount", "zhihuSearchCount", "webSearchCount",
    "successfulSearchCount", "failedSearchCount", "rejectedByRelevance", "rejectedByQuota",
    "queryUnavailableCount", "acceptedSourceCount", "degradedSourceCount", "rejectedSourceCount",
    "rawResults", "addedSources",
  ]) {
    assert.equal(typeof stats[key], "number", key);
  }
  assert.equal(stats.totalSearchCount, stats.initialSearchCount + stats.adaptiveSearchCount);
});

test("初始 Web 检索失败后，自适应轮次会重新尝试 Web 并最终入库", async () => {
  const task = makeTask();
  task.explorationPlan[0].objective = "检索 AI Agent 的主要观点";
  task.explorationPlan[0].searchQuery = "AI Agent 主要观点";
  task.subQuestions[0].informationGap = "missing_evidence";
  task.researchType = { type: "topic" };
  let webAttempts = 0;
  const tools = makeTools({ zhihuCount: 3, webCount: 1 });
  const base = tools.execute;
  tools.execute = async (name, args) => {
    if (name === "web_search") {
      webAttempts += 1;
      // Stage 41：初始阶段有“首条模板 + 下一优先候选”，每条允许重试一次；全部失败后
      // 仍要保证自适应轮次能再次尝试 Web（不能因为一次抖动把 Web 通道永久关掉）。
      if (webAttempts <= 4) return { ok: false, error: { code: "WEB_FAILED", message: "fetch failed" } };
    }
    return base(name, args);
  };
  const result = await run(task, tools, { adaptive: true, maxSources: 6 });
  const round = (result.adaptiveRounds || [])[0];
  assert.ok(round);
  assert.equal(webAttempts >= 2, true);
  assert.equal(round.webSearches >= 1, true);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "web").length >= 1, true);
  assert.equal(result.sourceStats.failedSearchCount >= 1, true);
});

test("缺一手来源时，长的 Web 检索词改用缺口给出的短检索词", () => {
  const gaps = [{ type: "missing_primary_source", queryCandidates: ["AI Agent 官方 文档"] }];
  const long = "AI Agent 的主要技术架构及其局限性 当前主流技术路线和架构由哪些部分组成";
  assert.equal(shapeAdaptiveQuery(long, "web", gaps), "AI Agent 官方 文档");
  assert.equal(shapeAdaptiveQuery(long, "zhihu", gaps), long);
  assert.equal(shapeAdaptiveQuery("AI Agent 官方 文档", "web", gaps), "AI Agent 官方 文档");
  assert.equal(shapeAdaptiveQuery(long, "web", [{ type: "missing_evidence" }]), long);
});

test("自适应研究为轮次保留两份 Web 槽位：知乎最多占用 3 条", async () => {
  const tools = makeTools({ zhihuCount: 5, webCount: 2 });
  const result = await run(makeTask(), tools, { adaptive: true, maxSources: 5 });
  assert.equal(result.sources.filter((source) => source.sourceProvider === "zhihu").length <= 3, true);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "web").length >= 1, true);
  assert.equal(result.sources.length <= 5, true);
});

test("研究类型缺失但缺口偏好 Web 时，初始 Web 检索同样整形", async () => {
  const task = makeTask({
    researchType: null,
    topic: "AI Agent",
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索官方文档", searchQuery: "AI Agent 的主要技术架构及其局限性 官方 文档 有哪些", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
      { stepId: "s2", stepType: "report", relatedSubQuestion: "", relatedSubQuestions: [], objective: "生成报告", selectedTool: "research_generate_report", status: "pending", dependencies: ["s1"] },
    ],
  });
  const tools = makeTools({ zhihuCount: 1, webCount: 1 });
  await run(task, tools, { adaptive: true, maxSources: 5 });
  const webCall = tools.calls.find((call) => call.name === "web_search");
  assert.ok(webCall);
  assert.equal(webCall.args.query.length <= 24, true);
  assert.match(webCall.args.query, /官方|论文/);
});

test("需要一手来源的研究，初始 Web 检索使用主题加官方文档的短词", async () => {
  const task = makeTask();
  task.topic = "AI Agent";
  task.researchType = { type: "technology" };
  task.subQuestions[0].informationGap = "missing_primary_source";
  task.explorationPlan[0].objective = "检索 AI Agent 的技术架构、工具调用机制与已知局限性";
  task.explorationPlan[0].searchQuery = "AI Agent 的主要技术架构及其局限性 当前主流技术路线由哪些部分组成";
  const tools = makeTools({ zhihuCount: 2, webCount: 1 });
  await run(task, tools, { adaptive: true, maxSources: 5 });
  const webCall = tools.calls.find((call) => call.name === "web_search");
  assert.ok(webCall);
  assert.equal(webCall.args.query.length <= 24, true);
  assert.equal(webCall.args.query.includes("官方"), true);
});

test("站点首页不当作全文证据，按摘要处理并记录警告", async () => {
  const task = makeTask();
  task.researchType = { type: "topic" };
  const tools = makeTools({ zhihuCount: 2, webCount: 1 });
  const original = tools.execute;
  tools.execute = async (name, args) => {
    if (name === "web_search") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{ url: "https://ai.example.com/", title: "某 AI 门户", snippet: "门户摘要，介绍产品与入口。", contentStatus: "FULL_TEXT" }] } };
    }
    if (name === "web_fetch") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{ title: "某 AI 门户", url: args.url, content: "导航".repeat(5000) }] } };
    }
    return original(name, args);
  };
  const result = await run(task, tools, { adaptive: true, maxSources: 5 });
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web);
  assert.equal(web.pageKind, "homepage");
  assert.equal(web.contentStatus, "SUMMARY_ONLY");
  assert.equal(web.textScope, "homepage");
  assert.equal(web.contentLength < 200, true);
  assert.equal(result.warnings.some((row) => String(row).includes("站点首页")), true);
});

test("同一整形查询在多个步骤里只请求一次 Web", async () => {
  const task = makeTask();
  task.subQuestions = [
    { id: "q1", question: "什么是 AI Agent", searchStatus: "pending" },
    { id: "q2", question: "它与替代方案的区别", searchStatus: "pending" },
  ];
  task.explorationPlan = [
    { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索 AI Agent 官方 文档", searchQuery: "AI Agent 官方 文档", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
    { stepId: "s2", stepType: "search", relatedSubQuestion: "q2", relatedSubQuestions: ["q2"], objective: "检索 AI Agent 官方 文档", searchQuery: "AI Agent 官方 文档", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
  ];
  const tools = makeTools({ zhihuCount: 1, webCount: 1 });
  const result = await run(task, tools, { adaptive: true, maxSources: 5 });
  const webCalls = tools.calls.filter((call) => call.name === "web_search");
  assert.equal(webCalls.length, 1, "重复的 Web 查询不应重复请求");
  assert.equal(new Set(webCalls.map((call) => call.args.query)).size, 1);
  assert.ok(result.sources.length >= 1);
});

test("Web 来源先入库时，知乎仍能用自己的槽位入库", async () => {
  const webSources = [1, 2, 3].map((index) => ({
    id: `web_${index}`,
    url: `https://example.org/page-${index}`,
    title: `Web 页面 ${index}`,
    sourceProvider: "web",
    contentStatus: "FULL_TEXT",
    contentLength: 1200,
  }));
  const task = makeTask({ sources: webSources });
  const tools = makeTools({ zhihuCount: 3, webCount: 0 });
  const result = await run(task, tools, { adaptive: true, maxSources: 5 });
  const zhihu = result.sources.filter((source) => source.sourceProvider === "zhihu");
  assert.equal(zhihu.length >= 1, true, "知乎来源不应因为 Web 已入库而被误判配额已满");
  assert.equal(result.sources.length <= 5, true);
});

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
  // P1.6-D-B：没有正文存储时，搜索摘要不得再充当摘录；引用与证据都必须是空摘录。
  assert.ok(result.report.references.every((ref) => ref.excerpt === ""), "引用不得使用搜索摘要");
  assert.ok(result.report.references.every((ref) => ref.verificationReason === "missing_excerpt"));
  assert.ok(result.report.evidence.every((row) => row.excerpt === ""), "证据不得使用搜索摘要");
  // P1.7-C P0-3-A：references 由真实来源确定性生成；无可用正文时不生成摘录、不伪造来源。
  const sourceIds = new Set((result.sources || []).map((source) => source.id));
  assert.ok(result.report.references.every((ref) => sourceIds.has(ref.sourceId)));
  assert.ok(result.report.references.every((ref) => /^https?:\/\//.test(ref.url || "")));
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
  // P1.7-C P0-1：初始查询进入去重集合。这里让初始查询带一个真实的后缀（“官方 文档”），
  // 使缺口查询“不同观点：AI Agent”成为真正不同的检索意图；若初始查询就等于主题，
  // 该缺口查询会（正确地）被判为近似重复而不搜索。
  task.explorationPlan[0].searchQuery = "AI Agent 官方 文档";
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
  assert.ok(result.sources.some((source) => source.sourceProvider === "web"), "初始 Web 来源未进入主分析");
  // P1-2 全文验证：web_fetch 返回未截断的整页文本时按 FULL_TEXT 记录，并标明范围是整页。
  assert.equal(webSource.contentStatus, "FULL_TEXT", "未截断的 Web 正文应判定为 FULL_TEXT");
  assert.equal(webSource.availability, "full");
  assert.equal(webSource.textScope, "page");
  assert.equal(webSource.extractionMethod, "html_to_text");
  assert.equal(webSource.isTruncated, false);
});

test("Web 正文达到抓取上限时降级为 PARTIAL_TEXT 并标记截断", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const base = makeTools({ items: 1 });
  const webItem = { title: "超长网页", url: "https://example.com/huge", snippet: "网页摘要" };
  const longBody = "正文".repeat(30_000); // 60,000 字符，命中 web_fetch 默认上限
  const tools = {
    async execute(name, args) {
      if (name === "web_search") return { ok: true, data: { items: [webItem] } };
      if (name === "web_fetch") {
        return { ok: true, data: { bytes: 400_000, items: [{ title: "超长网页", url: webItem.url, content: longBody }] } };
      }
      if (name === "knowledge_analyze_content") {
        return { ok: true, data: { items: [{ summary: { main_point: "要点" }, viewpoints: [{ content: "要点" }] }] } };
      }
      return base.execute(name, args);
    },
  };
  const executor = createResearchExecutor({ store, tools, adaptive: true });
  const result = await executor.start(task.taskId);
  const webSource = (result.sources || []).find((source) => source.url === webItem.url);
  assert.ok(webSource, "Web 来源未进入统一来源列表");
  assert.equal(webSource.contentStatus, "PARTIAL_TEXT");
  assert.equal(webSource.isTruncated, true);
  assert.equal(webSource.textScope, "page");
});

test("逐字引文保留，改写引文丢弃并记录 verbatimCheck", async () => {
  const body = "Node.js 是一个基于 Chrome V8 引擎的 JavaScript 运行时环境，采用事件驱动和非阻塞 IO 模型。它的包管理器 npm 提供了大量可复用模块，但也带来依赖膨胀与安全审计成本。";
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ contentStatus: "FULL_TEXT", content: body });
  const baseExecute = tools.execute.bind(tools);
  const verbatim = "Node.js 是一个基于 Chrome V8 引擎的 JavaScript 运行时环境，采用事件驱动和非阻塞 IO 模型。";
  const rewritten = "Node.js 使用事件循环处理所有回调，因此性能总是优于其它运行时。";
  tools.execute = async (name, args) => {
    if (name === "zhihu_get_answer") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{ content: body, sourceMethod: "page_dom" }] } };
    }
    if (name === "knowledge_analyze_content") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{
        overview: "观点",
        summary: { main_point: "核心观点", conclusion: "结论" },
        viewpoints: [{ content: "Node.js 适合 IO 密集型场景", supportingArguments: [verbatim, rewritten], excerpt: "Node.js是一个基于Chrome V8引擎的JavaScript运行环境。" }],
        classifications: [{ claim: "Node.js 适合 IO 密集型场景", type: "fact", status: "verified", excerpt: verbatim }],
        evidence: [{ claim: "npm 带来依赖膨胀", type: "fact", status: "verified", excerpt: "它的包管理器 npm 提供了大量可复用模块，但也带来依赖膨胀与安全审计成本。" }],
      }] } };
    }
    return baseExecute(name, args);
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  const record = Object.values(result.sourceAnalyses)[0];
  assert.deepEqual(record.analysis.verbatimCheck, { checked: 2, kept: 1, dropped: 1, excerptChecked: 3, excerptKept: 2, excerptDropped: 1 });
  assert.deepEqual(record.analysis.viewpoints[0].supportingArguments, [verbatim]);
  assert.equal(record.analysis.viewpoints[0].excerpt, "");
  assert.ok(result.viewpoints.length >= 1);
  assert.deepEqual(result.viewpoints[0].premises, [verbatim]);
  const claim = result.argumentAnalysis.claims[result.viewpoints[0].claimId];
  assert.ok(claim);
  assert.equal(claim.arguments[0].type, "premise");
  assert.equal(claim.arguments[0].text, verbatim);
  assert.equal(claim.arguments[0].excerpt, verbatim);
  assert.ok(!JSON.stringify(result.argumentAnalysis).includes(rewritten));
});

test("正文中没有的引文一律清空，不进入证据与报告", async () => {
  const body = "这是一段足够长的正文，用于验证非逐字引文会被清空而不是伪造。这里是第二句，用来凑够可核验的长度要求。";
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ contentStatus: "FULL_TEXT", content: body });
  const baseExecute = tools.execute.bind(tools);
  tools.execute = async (name, args) => {
    if (name === "zhihu_get_answer") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{ content: body, sourceMethod: "page_dom" }] } };
    }
    if (name === "knowledge_analyze_content") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{
        overview: "观点",
        summary: { main_point: "核心观点", conclusion: "结论" },
        viewpoints: [{ content: "观点一", supportingArguments: ["这是一段足够长的正文，用于验证非逐字引文会被清空而不是伪造。"] }],
        classifications: [{ claim: "证据一", type: "fact", status: "verified", excerpt: "正文里完全没有出现过的这句话不应该被保留下来。" }],
        evidence: [{ claim: "证据二", type: "fact", status: "verified", excerpt: "这里是第二句，用来凑够可核验的长度要求。" }],
      }] } };
    }
    return baseExecute(name, args);
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  const record = Object.values(result.sourceAnalyses)[0];
  assert.equal(record.analysis.classifications[0].excerpt, "");
  assert.equal(record.analysis.evidence[0].excerpt, "这里是第二句，用来凑够可核验的长度要求。");
  assert.equal(record.analysis.verbatimCheck.excerptDropped, 1);
  assert.equal(record.analysis.verbatimCheck.excerptKept, 1);
  assert.ok(!JSON.stringify(result.sourceAnalyses).includes("正文里完全没有出现过的这句话不应该被保留下来。"));
});

test("模型只在 source.excerpt 给逐字原句时，允许提升为论据", async () => {
  const body = "Node.js 是一个免费、开源、跨平台的 JavaScript 运行时环境，允许开发者创建服务器、Web 应用、命令行工具和脚本。";
  const verbatim = "Node.js 是一个免费、开源、跨平台的 JavaScript 运行时环境，允许开发者创建服务器、Web 应用、命令行工具和脚本。";
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ contentStatus: "FULL_TEXT", content: body });
  const baseExecute = tools.execute.bind(tools);
  tools.execute = async (name, args) => {
    if (name === "zhihu_get_answer") return { ok: true, data: { items: [{ content: body, sourceMethod: "page_dom" }] } };
    if (name === "knowledge_analyze_content") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{
        overview: "观点",
        summary: { main_point: "核心观点", conclusion: "结论" },
        viewpoints: [{ content: "Node.js 是跨平台运行时", supportingArguments: [], source: { excerpt: verbatim } }],
        classifications: [{ claim: "Node.js 是跨平台运行时", type: "fact", status: "source_present", excerpt: verbatim }],
      }] } };
    }
    return baseExecute(name, args);
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  const record = Object.values(result.sourceAnalyses)[0];
  assert.equal(record.analysis.verbatimCheck.promoted, 1);
  assert.deepEqual(record.analysis.viewpoints[0].supportingArguments, [verbatim]);
  assert.equal(record.analysis.viewpoints[0].argumentOrigin, "verbatim_excerpt");
  const claim = result.argumentAnalysis.claims[result.viewpoints[0].claimId];
  assert.equal(claim.arguments.length, 1);
  assert.equal(claim.arguments[0].text, verbatim);
  assert.equal(claim.arguments[0].excerpt, verbatim);
});

test("source.excerpt 不是逐字原句时不得提升为论据", async () => {
  const body = "Node.js® 是一个免费、开源、跨平台的 JavaScript 运行时环境。";
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ contentStatus: "FULL_TEXT", content: body });
  const baseExecute = tools.execute.bind(tools);
  tools.execute = async (name, args) => {
    if (name === "zhihu_get_answer") return { ok: true, data: { items: [{ content: body, sourceMethod: "page_dom" }] } };
    if (name === "knowledge_analyze_content") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{
        overview: "观点",
        summary: { main_point: "核心观点", conclusion: "结论" },
        viewpoints: [{ content: "Node.js 是跨平台运行时", supportingArguments: [], source: { excerpt: "Node.js 是一个免费、开源、跨平台的 JavaScript 运行时环境。" } }],
        classifications: [],
      }] } };
    }
    return baseExecute(name, args);
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  const record = Object.values(result.sourceAnalyses)[0];
  // 非逐字的模型摘录不得被当成逐字论据；若正文里确有相似句，只能以 retrieved_sentence 身份出现。
  assert.equal(record.analysis.verbatimCheck.promoted, undefined);
  assert.notEqual(record.analysis.viewpoints[0].argumentOrigin, "verbatim_excerpt");
  assert.ok(!JSON.stringify(result.argumentAnalysis).includes("Node.js 是一个免费"));
});

test("没有逐字论据时从正文检索候选句，标记来源且不改写", async () => {
  const body = "Node.js 采用事件驱动、非阻塞 IO 模型，适合处理高并发的网络请求。它通过 libuv 把异步操作交给线程池执行，因此单线程也能承载大量连接。";
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ contentStatus: "FULL_TEXT", content: body });
  const baseExecute = tools.execute.bind(tools);
  tools.execute = async (name, args) => {
    if (name === "zhihu_get_answer") return { ok: true, data: { items: [{ content: body, sourceMethod: "page_dom" }] } };
    if (name === "knowledge_analyze_content") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{
        overview: "观点",
        summary: { main_point: "核心观点", conclusion: "结论" },
        viewpoints: [{ content: "Node.js 适合处理高并发的网络请求", supportingArguments: [], source: {} }],
        classifications: [],
      }] } };
    }
    return baseExecute(name, args);
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  const record = Object.values(result.sourceAnalyses)[0];
  assert.equal(record.analysis.verbatimCheck.retrieved, 1);
  assert.equal(record.analysis.viewpoints[0].argumentOrigin, "retrieved_sentence");
  assert.ok(record.analysis.viewpoints[0].quoteCoverage >= 0.6);
  assert.deepEqual(record.analysis.viewpoints[0].supportingArguments, ["Node.js 采用事件驱动、非阻塞 IO 模型，适合处理高并发的网络请求。"]);
  const claim = result.argumentAnalysis.claims[result.viewpoints[0].claimId];
  assert.equal(claim.argumentOrigin, "retrieved_sentence");
  assert.equal(claim.retrievedArgumentCount, 1);
  assert.equal(claim.arguments[0].origin, "retrieved_sentence");
  assert.equal(claim.arguments[0].verifiedBy, "exact_substring");
  assert.equal(claim.arguments[0].excerpt, "Node.js 采用事件驱动、非阻塞 IO 模型，适合处理高并发的网络请求。");
});

test("正文没有足够相似的句子时不检索、不编造候选句", async () => {
  const body = "这段正文讨论的是数据库索引与事务隔离级别，和下面的观点没有关系。补充一句让正文长度足够用于分析。";
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ contentStatus: "FULL_TEXT", content: body });
  const baseExecute = tools.execute.bind(tools);
  tools.execute = async (name, args) => {
    if (name === "zhihu_get_answer") return { ok: true, data: { items: [{ content: body, sourceMethod: "page_dom" }] } };
    if (name === "knowledge_analyze_content") {
      tools.calls.push({ name, args });
      return { ok: true, data: { items: [{
        overview: "观点",
        summary: { main_point: "核心观点", conclusion: "结论" },
        viewpoints: [{ content: "海洋酸化会显著降低珊瑚钙化速率", supportingArguments: [], source: {} }],
        classifications: [],
      }] } };
    }
    return baseExecute(name, args);
  };
  const executor = createResearchExecutor({ store, tools });
  const result = await executor.start(task.taskId);
  const record = Object.values(result.sourceAnalyses)[0];
  assert.equal(record.analysis.verbatimCheck.retrieved, undefined);
  assert.deepEqual(record.analysis.viewpoints[0].supportingArguments, []);
  assert.ok(!JSON.stringify(result.argumentAnalysis).includes("数据库索引"));
});

test("主来源检索失败时同一查询回退另一来源并记录 fallbackSearches", async () => {
  const task = makeTask();
  // P1.7-C P0-1：初始查询带后缀，缺口查询才是“新检索意图”，保证轮次真实发生。
  task.explorationPlan[0].searchQuery = "AI Agent 官方 文档";
  const store = makeStore(task);
  const base = makeTools({ items: 1 });
  const calls = [];
  const tools = {
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "web_search") {
        return { ok: false, error: { code: "WEB_SEARCH_FAILED", message: "fetch failed" } };
      }
      if (name === "zhihu_search" && String(args.query || "").includes("官方")) {
        return { ok: true, data: { items: [{
          url: "https://www.zhihu.com/answer/fallback",
          title: "回退来源",
          snippet: "回退摘要",
          content: "",
          contentStatus: "SUMMARY_ONLY",
        }] } };
      }
      return base.execute(name, args);
    },
  };
  const executor = createResearchExecutor({ store, tools, adaptive: true });
  const result = await executor.start(task.taskId);
  assert.equal(result.status, "completed");
  const round = (result.adaptiveRounds || [])[0];
  assert.ok(round, "没有自适应轮次记录");
  assert.ok(round.webSearches >= 1, "应当先尝试 web_search");
  assert.ok(round.zhihuSearches >= 1, "web_search 失败后应回退 zhihu_search");
  assert.ok((round.fallbackSearches || 0) >= 1, "未记录 fallbackSearches");
  assert.ok(round.failureReasons.some((item) => item.startsWith("web_search_failed:")), "失败原因未保留");
});

test("工具预算耗尽时标记 partial 与 budget_exhausted，不伪装成研究完成", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 2 });
  const executor = createResearchExecutor({ store, tools, adaptive: true, maxToolCalls: 1 });
  const result = await executor.start(task.taskId);
  assert.equal(result.completion, "partial");
  assert.equal(result.stopReason, "研究工具调用达到本次预算");
  assert.equal(result.adaptiveStopReason, "budget_exhausted");
  assert.equal(result.status, "completed");
  assert.ok(result.warnings.some((item) => item.includes("预算耗尽")));
});

test("超出时间预算时标记 partial 与 timeout", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const tools = makeTools({ items: 2 });
  const executor = createResearchExecutor({ store, tools, adaptive: true, maxTaskMs: 1 });
  const result = await executor.start(task.taskId);
  assert.equal(result.completion, "partial");
  assert.equal(result.stopReason, "研究超出时间预算");
  assert.equal(result.adaptiveStopReason, "timeout");
  assert.ok(result.warnings.some((item) => item.includes("时间预算")));
});

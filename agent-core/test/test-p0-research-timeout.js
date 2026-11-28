import test from "node:test";
import assert from "node:assert/strict";
import { createResearchExecutor } from "../research/executor.js";

const now = "2026-01-01T00:00:00.000Z";
function makeTask() {
  return {
    taskId: "research_timeout01",
    title: "研究 AI Agent 技术规格",
    topic: "AI Agent 技术规格",
    status: "waiting_confirmation",
    currentStage: "waiting_confirmation",
    adaptive: true,
    researchType: { type: "technology" },
    subQuestions: [{ id: "q1", question: "官方技术规格", priority: 1, importance: "high", searchStatus: "pending", analysisStatus: "pending", informationGap: "" }],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索官方技术规格", searchQuery: "AI Agent 官方技术规格", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
      { stepId: "s2", stepType: "analysis", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "分析规格", selectedTool: "knowledge_compare_answers", status: "pending", dependencies: ["s1"] },
      { stepId: "s3", stepType: "report", relatedSubQuestion: "", relatedSubQuestions: [], objective: "生成报告", selectedTool: "knowledge_generate_report", status: "pending", dependencies: ["s2"] },
    ],
    sources: [], sourceAnalyses: {}, warnings: [], toolCalls: 0, rounds: 0, evaluations: [], progress: null, report: null,
    createdAt: now, updatedAt: now,
  };
}
function makeStore(initial) {
  let current = structuredClone(initial);
  return {
    async load() { return structuredClone(current); },
    async save(next) { current = structuredClone(next); return structuredClone(current); },
    get() { return current; },
    cancel() { current.status = "cancelled"; },
  };
}
function makeTools({ failZhihu = false } = {}) {
  const calls = [];
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "zhihu_search") return { ok: true, data: { items: [{ url: "https://www.zhihu.com/answer/1", title: "知乎回答", snippet: "知乎摘要", contentType: "answer" }] } };
      if (name === "web_search") return { ok: true, data: { items: [{ url: "https://example.com/spec", title: "官方规格", snippet: "官方摘要" }] } };
      if (name === "web_fetch") return { ok: true, data: { items: [{ title: "官方规格", url: args.url, content: "官方技术规格正文，包含模型参数、接口说明和限制条件。".repeat(50), summary: "官方摘要", contentType: "text/html" }] } };
      if (name === "zhihu_get_answer" || name === "zhihu_get_article") return { ok: false, error: { code: "NOT_CACHED", message: "未缓存" } };
      if (name === "knowledge_analyze_content") {
        if (failZhihu && String(args.url || "").includes("zhihu.com")) return { ok: false, error: { code: "TIMEOUT", message: "模型响应超时" } };
        return { ok: true, data: { items: [{ overview: "分析", summary: { main_point: "要点" }, viewpoints: [{ content: "观点" }], classifications: [{ claim: "证据", type: "fact", status: "verified" }] }] } };
      }
      if (name === "research_generate_report") {
        const id = args.sources?.[0]?.id || "1";
        return { ok: true, data: { items: [{ title: "报告", abstract: "摘要", background: "背景", method: "方法", source_overview: "来源", source_analyses: [], key_findings: ["发现"], comparison: [], evidence: [{ evidence_id: "ev1", claim: "证据", supporting_source_ids: [id], excerpt: "", type: "fact", verification_status: "verified" }], discussion: "讨论", conclusion: "结论", limitations: [], future_research: [], references: [{ source_id: id, title: "来源", url: args.sources?.[0]?.url || "", excerpt: "" }], summaryOnly: false, partial: true }] } };
      }
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
}

test("初始搜索将 Web 来源并入主分析流程", async () => {
  const store = makeStore(makeTask());
  const tools = makeTools();
  const executor = createResearchExecutor({ store, tools, adaptive: true, maxSources: 3 });
  const result = await executor.start("research_timeout01");
  assert.equal(result.status, "completed");
  assert.ok(tools.calls.some((call) => call.name === "web_search"), "未调用 Web 搜索");
  assert.ok(tools.calls.some((call) => call.name === "web_fetch"), "Web 来源未抓正文");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web, "Web 来源未进入 sources");
  assert.equal(result.sourceAnalyses[web.id]?.status, "done", "Web 来源未进入主分析");
  assert.ok(result.report);
});

test("单来源超时不会阻塞后续来源并保留失败原因", async () => {
  const store = makeStore(makeTask());
  const tools = makeTools({ failZhihu: true });
  const executor = createResearchExecutor({ store, tools, adaptive: true, maxSources: 3 });
  const result = await executor.start("research_timeout01");
  const zhihu = result.sources.find((source) => source.sourceProvider === "zhihu");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.equal(result.sourceAnalyses[zhihu.id]?.status, "failed");
  assert.match(result.sourceAnalyses[zhihu.id]?.error || "", /超时/);
  assert.equal(result.sourceAnalyses[web.id]?.status, "done");
  assert.equal(result.status, "completed");
});

test("取消后不再启动新的分析请求", async () => {
  const store = makeStore(makeTask());
  const tools = makeTools();
  const original = tools.execute;
  let analyses = 0;
  tools.execute = async (name, args) => {
    const result = await original(name, args);
    // 与来源顺序无关：在第一次单篇分析返回后取消，之后不得再启动分析。
    if (name === "knowledge_analyze_content") {
      analyses += 1;
      if (analyses === 1) store.cancel();
    }
    return result;
  };
  const executor = createResearchExecutor({ store, tools, adaptive: true, maxSources: 3 });
  const result = await executor.start("research_timeout01");
  assert.equal(result.status, "cancelled");
  assert.equal(tools.calls.filter((call) => call.name === "knowledge_analyze_content").length, 1, "取消后不应再分析第二个来源");
});

import test from "node:test";
import assert from "node:assert/strict";

import { detectGaps, isUsableQuery } from "../exploration/gaps.js";
import { planAdaptiveRound } from "../exploration/adaptive.js";
import { createResearchExecutor } from "../research/executor.js";

// P1.6-B1：无效查询生成修复。
// 规则：查询必须来自“真实研究主题 + 具体缺口”；只有泛词的查询标 query_unavailable，
// 绝不带占位串进入 Web/知乎搜索，也不把“查询不可用”记成搜索失败。

const NOW = Date.parse("2026-06-01T00:00:00.000Z");

function viewpoint(id, claim, sourceIds = ["s1"]) {
  return { id, claimId: `clm_${id}`, claim, sourceIds, evidenceIds: [], scope: "", premises: [] };
}

function gapOf(gaps, type) {
  return gaps.find((gap) => gap.type === type);
}

test("只有泛词的查询被判为不可用", () => {
  assert.equal(isUsableQuery("补充 该子问题 资料"), false);
  assert.equal(isUsableQuery("研究主题 官方 文档"), false);
  assert.equal(isUsableQuery("资料"), false);
  assert.equal(isUsableQuery(""), false);
  assert.equal(isUsableQuery("补充 问题 资料 内容 说明"), false);
});

test("主题词或技术缩写使查询可用", () => {
  assert.equal(isUsableQuery("AI Agent 案例 数据"), true);
  assert.equal(isUsableQuery("Python 3.13 发布说明"), true);
  assert.equal(isUsableQuery("Node.js 官方 文档"), true);
  assert.equal(isUsableQuery("iPhone 16 评测"), true);
});

test("有具体缺口时生成基于主题的有效查询", () => {
  const gaps = detectGaps({
    viewpoints: [viewpoint("vp1", "远程办公提升个人生产力但削弱团队协同")],
    relations: [],
    evidence: [],
    researchType: { type: "topic", topic: "远程办公生产力" },
    sources: [{ url: "https://a.example/1", title: "来源一", snippet: "摘要" }],
    now: NOW,
  });
  const gap = gapOf(gaps, "missing_evidence");
  assert.ok(gap, "应当识别出缺少证据的缺口");
  assert.ok(gap.queryCandidates.length >= 1);
  assert.equal(gap.queryStatus, "ready");
  for (const query of gap.queryCandidates) {
    assert.equal(isUsableQuery(query), true, `查询应可用：${query}`);
    assert.ok(query.includes("远程办公") || query.includes("生产力"), `查询应含主题词：${query}`);
    assert.ok(!query.includes("该子问题"));
  }
});

test("没有具体缺口时不生成占位查询", () => {
  const gaps = detectGaps({
    viewpoints: [],
    relations: [],
    evidence: [],
    researchType: { type: "topic", topic: "" },
    sources: [{ url: "https://a.example/1", title: "来源一", snippet: "摘要" }],
    sourceAssessment: { coverage: { score: 20, subQuestionCoverage: 0, missingQueries: [] } },
    now: NOW,
  });
  const coverageGap = gapOf(gaps, "incomplete_coverage");
  assert.ok(coverageGap, "覆盖率不足应被识别");
  assert.deepEqual(coverageGap.queryCandidates, []);
  assert.equal(coverageGap.queryStatus, "query_unavailable");
  assert.ok(!JSON.stringify(gaps).includes("该子问题"));
});

test("缺失来源类型时用真实主题拼查询，而不是占位串", () => {
  const gaps = detectGaps({
    viewpoints: [],
    relations: [],
    evidence: [],
    researchType: { type: "technology", topic: "Node.js 24" },
    sources: [{ url: "https://a.example/1", title: "来源一", snippet: "摘要", sourceType: "community" }],
    sourceAssessment: { coverage: { score: 30, subQuestionCoverage: 0.2, missingQueries: [], requiredMissing: ["documentation"] } },
    now: NOW,
  });
  const ready = gaps.filter((gap) => gap.queryStatus === "ready");
  assert.ok(ready.length >= 1, "缺失来源类型应生成可执行查询");
  assert.ok(ready.every((gap) => gap.queryCandidates.every((query) => isUsableQuery(query))));
  assert.ok(ready.some((gap) => gap.queryCandidates.some((query) => /Node/.test(query))), "查询应含主题词");
  assert.ok(!JSON.stringify(gaps).includes("该子问题"));
});

test("缺口描述为空时安全处理，不产生空缺口", () => {
  const gaps = detectGaps({ viewpoints: [], relations: [], evidence: [], sources: [], now: NOW });
  assert.deepEqual(gaps, []);
});

test("多个缺口生成不同且有针对性的查询", () => {
  const gaps = detectGaps({
    viewpoints: [
      viewpoint("vp1", "远程办公让沟通成本上升"),
      viewpoint("vp2", "远程办公提高专注度"),
    ],
    relations: [],
    evidence: [],
    researchType: { type: "topic", topic: "远程办公" },
    sources: [
      { url: "https://a.example/1", title: "来源一", snippet: "摘要" },
      { url: "https://b.example/2", title: "来源二", snippet: "摘要" },
    ],
    now: NOW,
  });
  const queries = gaps.flatMap((gap) => gap.queryCandidates);
  assert.ok(queries.length >= 2, "应生成多条查询");
  assert.equal(new Set(queries).size, queries.length, "查询之间不应重复");
  assert.ok(queries.every((query) => isUsableQuery(query)));
});

test("跨缺口重复的查询标 duplicate，而不是 query_unavailable", () => {
  const vp1 = { ...viewpoint("vp1", "远程办公提高专注度"), evidenceIds: ["ev1"] };
  const vp2 = { ...viewpoint("vp2", "远程办公提升效率"), evidenceIds: ["ev2"] };
  const gaps = detectGaps({
    viewpoints: [vp1, vp2],
    relations: [],
    evidence: [
      { evidenceId: "ev1", claim: "远程办公提高专注度", sourceId: "s1", sourceUrl: "https://a.example/1", excerpt: "摘录一", verificationStatus: "verified" },
      { evidenceId: "ev2", claim: "远程办公提升效率", sourceId: "s1", sourceUrl: "https://a.example/1", excerpt: "摘录二", verificationStatus: "verified" },
    ],
    researchType: { type: "topic", topic: "远程办公" },
    sources: [{ url: "https://a.example/1", title: "来源一", snippet: "摘要" }],
    now: NOW,
  });
  const duplicates = gaps.filter((gap) => gap.queryStatus === "duplicate");
  assert.ok(duplicates.length >= 1, "同一查询被多个缺口命中时应标 duplicate");
  assert.ok(duplicates.every((gap) => gap.queryCandidates.length === 0));
});

test("只有不可用查询时，自适应规划返回 query_unavailable 而不是发起搜索", () => {
  const plan = planAdaptiveRound({
    round: 1,
    gaps: [
      {
        id: "gap1",
        type: "incomplete_coverage",
        description: "研究覆盖度不足",
        queryCandidates: [],
        queryStatus: "query_unavailable",
        preferredSource: "any",
        priority: "medium",
        status: "open",
        confidence: 0.8,
      },
    ],
    history: [],
    researchType: { type: "topic", topic: "" },
  });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "query_unavailable");
});

// ---- executor：无效查询不调用搜索工具 ----

function makeTask(overrides = {}) {
  const stamp = new Date("2026-01-01T00:00:00.000Z").toISOString();
  return {
    taskId: "research_abcdefgh",
    title: "研究缺口查询",
    topic: "远程办公",
    originalQuery: "远程办公",
    status: "waiting_confirmation",
    subQuestions: [{ id: "q1", question: "远程办公影响", priority: 1, searchStatus: "pending", analysisStatus: "pending", informationGap: "" }],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索", searchQuery: "补充 该子问题 资料", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
    ],
    sources: [],
    analyses: {},
    warnings: [],
    toolCalls: 0,
    rounds: 0,
    evaluations: [],
    report: null,
    updatedAt: stamp,
    createdAt: stamp,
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

test("不可执行的初始查询不会调用任何搜索工具，也不记成失败", async () => {
  const task = makeTask();
  const store = makeStore(task);
  const calls = [];
  const tools = {
    async execute(name, args) {
      calls.push({ name, args });
      throw new Error("不应调用搜索工具：" + name);
    },
  };
  const executor = createResearchExecutor({ store, tools, adaptive: true, maxSearchCount: 3 });
  const saved = await executor.run(task.taskId);
  assert.equal(calls.filter((call) => call.name === "zhihu_search" || call.name === "web_search").length, 0);
  assert.notEqual(saved.status, "failed", "查询不可用不应把任务判为失败");
  assert.equal(saved.toolCalls || 0, 0, "不应消耗工具预算");
  assert.equal(saved.queryUnavailable, 1);
  assert.ok(saved.warnings.some((line) => line.includes("检索查询不可用")));
  assert.equal(saved.sourceStats?.webSearches ?? 0, 0);
  const attempt = (saved.searchAttempts || []).find((row) => row.reason === "query_unavailable");
  assert.ok(attempt, "应记录 query_unavailable 尝试而不是失败");
  assert.equal(attempt.failed, false);
});
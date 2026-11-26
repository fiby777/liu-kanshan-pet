import test from "node:test";
import assert from "node:assert/strict";

import {
  SOURCE_TYPES,
  classifySourceType,
  sourceTypeLabel,
  sourcePreferenceForGap,
  planSourceRound,
  summarizeSourceStats,
} from "../exploration/sources.js";
import { isPrivateAddress } from "../web/fetch.js";

test("来源分类：官方、学术、社区、经验、新闻、商业、未知", () => {
  assert.equal(classifySourceType({ url: "https://learn.microsoft.com/en-us/azure/" }), "official");
  assert.equal(classifySourceType({ url: "https://www.ibm.com/think/topics/artificial-intelligence" }), "official");
  assert.equal(classifySourceType({ url: "https://developers.google.com/ai" }), "official");
  assert.equal(classifySourceType({ url: "https://arxiv.org/abs/2401.00001" }), "academic");
  assert.equal(classifySourceType({ url: "https://www.v2ex.com/t/1" }), "community");
  assert.equal(classifySourceType({ url: "https://www.zhihu.com/question/1/answer/2", contentType: "answer" }), "user_experience");
  assert.equal(classifySourceType({ url: "https://www.zhihu.com/question/1", contentType: "question" }), "community");
  assert.equal(classifySourceType({ url: "https://www.reuters.com/technology/" }), "news");
  assert.equal(classifySourceType({ url: "https://item.jd.com/1.html" }), "commercial");
  assert.equal(classifySourceType({ url: "https://example.org/post" }), "unknown");
  assert.deepEqual(SOURCE_TYPES.includes("official"), true);
});

test("来源分类只看 URL/元数据，不因标题权威而判定", () => {
  assert.equal(classifySourceType({ url: "https://example.org/post", title: "官方权威发布" }), "unknown");
  assert.equal(sourceTypeLabel("user_experience"), "用户经验");
  assert.equal(sourceTypeLabel("nope"), "未知来源");
});

test("来源偏好：价格/报价缺口必须 blocked，不伪装实时价格", () => {
  const preference = sourcePreferenceForGap({ description: "球拍当前价格", queryCandidates: ["乒乓球拍 价格"] }, { type: "product" });
  assert.equal(preference.preferredSource, "blocked");
  assert.match(preference.reason, /价格/);
});

test("来源偏好：官方规格/文档优先 Web", () => {
  const preference = sourcePreferenceForGap({ description: "官方技术规格与接口文档" }, { type: "product" });
  assert.equal(preference.preferredSource, "web");
});

test("来源偏好：社区体验/争议优先知乎", () => {
  const preference = sourcePreferenceForGap({ description: "用户实际使用体验和不同观点" }, { type: "topic" });
  assert.equal(preference.preferredSource, "zhihu");
});

test("来源偏好：冲突与商品主题采用混合来源", () => {
  assert.equal(sourcePreferenceForGap({ type: "unresolved_conflict", description: "观点冲突" }, { type: "topic" }).preferredSource, "mixed");
  assert.equal(sourcePreferenceForGap({ type: "missing_evidence", description: "证据不足" }, { type: "commodity" }).preferredSource, "mixed");
});

test("来源偏好：单一来源证据缺口优先混合，不被不同观点误导为知乎", () => {
  const preference = sourcePreferenceForGap({ type: "single_source", description: "观点只有单一来源支持", queryCandidates: ["AI Agent 不同观点"] }, { type: "technology" });
  assert.equal(preference.preferredSource, "mixed");
});

test("来源偏好：blockedReason 优先返回 blocked", () => {
  const preference = sourcePreferenceForGap({ blockedReason: "需要登录" }, { type: "topic" });
  assert.equal(preference.preferredSource, "blocked");
  assert.match(preference.reason, /登录/);
});

test("planSourceRound：按 gap 来源偏好生成 provider", () => {
  const plan = planSourceRound({
    round: 0,
    gaps: [{ id: "g1", description: "官方规格", queryCandidates: ["AI Agent 官方文档"] }],
    researchType: { type: "technology" },
  });
  assert.equal(plan.action, "search");
  assert.equal(plan.queryPlan[0].provider, "web");
  assert.equal(plan.queryPlan[0].gapId, "g1");
});

test("planSourceRound：社区体验选择知乎", () => {
  const plan = planSourceRound({
    round: 0,
    gaps: [{ id: "g1", description: "社区用户实际体验", queryCandidates: ["AI Agent 用户评价"] }],
  });
  assert.equal(plan.queryPlan[0].provider, "zhihu");
});

test("planSourceRound：混合缺口同时生成 Web/知乎（有足够候选）", () => {
  const plan = planSourceRound({
    round: 0,
    gaps: [{ id: "g1", type: "unresolved_conflict", description: "冲突", queryCandidates: ["AI Agent 规格", "AI Agent 体验"] }],
    researchType: { type: "technology" },
  });
  const providers = plan.queryPlan.map((item) => item.provider);
  assert.deepEqual(providers.sort(), ["web", "zhihu"]);
});

test("planSourceRound：预算耗尽停止", () => {
  const plan = planSourceRound({
    round: 0,
    gaps: [{ id: "g1", description: "官方文档", queryCandidates: ["a"] }],
    history: [{ searchCount: 6 }],
  });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "search_budget");
});

test("planSourceRound：轮次上限停止", () => {
  const plan = planSourceRound({ round: 3, gaps: [{ id: "g1", queryCandidates: ["a"] }] });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "max_rounds");
});

test("planSourceRound：历史查询不重复", () => {
  const plan = planSourceRound({
    round: 1,
    gaps: [{ id: "g1", description: "官方文档", queryCandidates: ["same query"] }],
    history: [{ queries: ["same query"], searchCount: 1 }],
  });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "no_new_queries");
});

test("planSourceRound：同一查询不得因 provider 不同而重复", () => {
  const plan = planSourceRound({
    round: 0,
    gaps: [
      { id: "g1", description: "官方规格", queryCandidates: ["shared query"] },
      { id: "g2", description: "社区体验", queryCandidates: ["shared query"] },
    ],
  });
  const queries = plan.queryPlan.map((item) => item.query.toLowerCase());
  assert.equal(new Set(queries).size, queries.length);
});

test("planSourceRound：所有缺口均 blocked 时停止", () => {
  const plan = planSourceRound({
    gaps: [{ id: "g1", blockedReason: "需要登录", queryCandidates: ["a"] }],
  });
  assert.equal(plan.action, "stop");
  assert.equal(plan.reason, "only_blocked_gaps");
});

test("planSourceRound：保留 queries 字符串兼容旧入口", () => {
  const plan = planSourceRound({ gaps: [{ id: "g1", queryCandidates: ["q1", "q2"] }] });
  assert.deepEqual(plan.queries, plan.queryPlan.map((item) => item.query));
});

test("来源统计：分别累计知乎/Web/失败/新增/类型", () => {
  const stats = summarizeSourceStats([
    { searchCount: 2, zhihuSearches: 1, webSearches: 1, failedSearches: 0, newSources: 2, sourceTypes: { official: 1, community: 1 } },
    { searchCount: 3, zhihuSearches: 0, webSearches: 3, failedSearches: 1, newSources: 1, sourceTypes: { news: 1 } },
  ]);
  assert.equal(stats.totalSearches, 5);
  assert.equal(stats.zhihuSearches, 1);
  assert.equal(stats.webSearches, 4);
  assert.equal(stats.failedSearches, 1);
  assert.equal(stats.newSources, 3);
  assert.deepEqual(stats.sourceTypes, { official: 1, community: 1, news: 1 });
});

test("SSRF 防护：私网/回环地址被识别", () => {
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("10.0.0.1"), true);
  assert.equal(isPrivateAddress("192.168.1.1"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
});

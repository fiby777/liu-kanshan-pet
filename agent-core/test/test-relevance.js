/**
 * 阶段四十 P1.6-B2：相关性判断测试（分层、可解释、不按域名）。
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateRelevance,
  filterRelevant,
  isRelevant,
  tokenize,
  buildQueryTokens,
  RELEVANCE_VERSION,
  RELEVANCE_VERDICTS,
} from "../web/relevance.js";

test("只有正文命中且查询只有一个内容词时判 degrade，不算相关", () => {
  const result = evaluateRelevance({
    topic: "Python",
    query: "Python",
    title: "nodejs概述 - 知乎",
    snippet: "",
    body: "这段内容大量讨论 Python 的语法与运行时，共出现多次 Python。",
  });
  assert.equal(result.verdict, "degrade");
  assert.equal(result.reason, "single_token_body_only");
  assert.ok(result.score <= 45);
});

test("标题不匹配但正文强相关时接受，并标注原因", () => {
  const result = evaluateRelevance({
    topic: "AI Agent 的主要技术架构及其局限性",
    query: "AI Agent 的主要技术架构及其局限性",
    title: "某篇没有标题关键词的文章",
    snippet: "",
    body: "本文讨论 AI Agent 的技术架构：从单 Agent 到多 Agent 协作，并分析其局限性，例如工具调用的边界与成本。",
  });
  assert.equal(result.verdict, "accept");
  assert.equal(result.reason, "body_relevant_title_mismatch");
});

test("标题命中但正文明确无关时不得接受", () => {
  const padding = "该页面介绍的是线上购物优惠与配送说明，与问题无关。".repeat(40);
  const result = evaluateRelevance({
    topic: "AI Agent 技术架构",
    query: "AI Agent 技术架构",
    title: "AI Agent 技术架构全解析",
    snippet: "AI Agent 技术架构",
    body: padding,
  });
  assert.equal(result.verdict, "degrade");
  assert.equal(result.reason, "title_match_body_irrelevant");
  assert.ok(result.score <= 40);
});

test("占位词查询不会误收任何页面", () => {
  for (const body of ["补充 该子问题 资料 的页面内容", "关于资料的说明", ""]) {
    const result = evaluateRelevance({
      query: "补充 该子问题 资料",
      title: "补充 | 简体中文-英语翻译——剑桥词典",
      snippet: "补充 资料",
      body,
    });
    assert.equal(result.verdict, "reject");
    assert.equal(result.reason, "query_unusable");
  }
});

test("技术缩写参与判定（AI/API 不被丢弃）", () => {
  const tokens = buildQueryTokens({ topic: "AI API 文档" }).map((item) => item.token);
  assert.ok(tokens.includes("ai"));
  assert.ok(tokens.includes("api"));
  const result = evaluateRelevance({
    query: "AI Agent 架构",
    title: "AI Agent 架构说明",
    snippet: "",
    body: "",
  });
  assert.equal(result.verdict, "accept");
});

test("中文虚词构成的二元组不算主题词", () => {
  const tokens = tokenize("AI Agent 的主要技术架构及其局限性").map((item) => item.token);
  const weights = Object.fromEntries(buildQueryTokens({ topic: "AI Agent 的主要技术架构及其局限性" }).map((item) => [item.token, item.weight]));
  for (const noise of ["及其", "其局", "构及", "的主"]) {
    assert.ok((weights[noise] || 0) <= 0.5, `${noise} 只能是弱权重的语法粘合`);
  }
  assert.ok(weights["架构"] >= 1, "架构应按内容词计权");
  assert.ok(tokens.includes("架构"));
  assert.ok(tokens.includes("局限"));
});

test("英文按词边界匹配：ai 不应命中 artificial", () => {
  const result = evaluateRelevance({
    topic: "AI",
    query: "AI",
    title: "artificial intelligence overview",
    snippet: "",
    body: "",
  });
  assert.equal(result.verdict, "reject");
});

test("中文查询配纯英文正文时返回 uncertain，而不是判无关", () => {
  const result = evaluateRelevance({
    topic: "Python 3.13 发布说明",
    query: "Python 3.13 发布说明",
    title: "Download page",
    snippet: "",
    body: "This page contains release notes for the new version with download links and installation steps for all platforms. ".repeat(10),
  });
  assert.equal(result.verdict, "uncertain");
  assert.equal(result.reason, "cross_language_uncertain");
  assert.equal(result.score, null);
});

test("等级与分数区间一致", () => {
  const samples = [
    { title: "Python 基础教程", body: "" },
    { title: "Python 学习笔记（含大量语法与示例）", body: "" },
    { title: "完全无关的页面", body: "" },
  ];
  for (const sample of samples) {
    const result = evaluateRelevance({ topic: "Python", query: "Python", title: sample.title, snippet: "", body: sample.body });
    if (result.verdict === "accept") assert.ok(result.score >= 50);
    if (result.verdict === "degrade") assert.ok(result.score >= 0 && result.score < 50);
    if (result.verdict === "reject") assert.ok(result.score <= 25);
  }
});

test("同一页面在不同查询下判定不同：不按域名判定", () => {
  const page = {
    url: "https://dictionary.cambridge.org/zhs/词典",
    title: "补充 | 简体中文-英语翻译——剑桥词典",
    snippet: "补充 释义",
    body: "补充的含义与用法；释义：增加、补足。",
  };
  const unrelated = evaluateRelevance({ query: "Node.js 24 性能基准", ...page });
  const related = evaluateRelevance({ query: "中文 词典", ...page });
  assert.notEqual(unrelated.verdict, "accept");
  assert.equal(related.verdict, "accept");
});

test("filterRelevant 保留来源与原始 URL，并附带判定", () => {
  const results = [
    { url: "https://nodejs.org/zh-cn", title: "Node.js 官方文档", snippet: "运行时" },
    { url: "https://example.com/shop", title: "双十一优惠", snippet: "满减" },
  ];
  const kept = filterRelevant("Node.js 官方文档", results);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].url, "https://nodejs.org/zh-cn");
  assert.equal(kept[0].relevance.verdict, "accept");
  assert.equal(kept[0].relevance.version, RELEVANCE_VERSION);
});

test("空查询返回 uncertain，不伪造相关性", () => {
  const result = evaluateRelevance({ title: "任意页面", body: "任意正文" });
  assert.equal(result.verdict, "uncertain");
  assert.equal(result.reason, "query_tokens_unavailable");
});

test("版本与判定枚举稳定", () => {
  assert.equal(RELEVANCE_VERSION, "relevance-2.0");
  assert.deepEqual(RELEVANCE_VERDICTS, ["accept", "degrade", "reject", "uncertain"]);
});

test("长问句命中架构与局限的页面应被接受", () => {
  const result = evaluateRelevance({
    topic: "AI Agent 的主要技术架构及其局限性",
    query: "AI Agent 的主要技术架构及其局限性",
    title: "AI Agent 主流架构全解析",
    snippet: "从单 Agent 到企业级 Workflow 的技术架构与局限",
    body: "围绕 AI Agent 的技术架构展开，讨论架构模式与其局限性。",
  });
  assert.equal(result.verdict, "accept");
  assert.ok(result.score >= 50);
});

test("旧接口 isRelevant 与分层判定保持一致（uncertain 不算相关）", () => {
  assert.equal(isRelevant("Node.js 官方文档", { title: "Node.js 官方文档", snippet: "", url: "" }), true);
  assert.equal(isRelevant("Node.js 官方文档", { title: "购物优惠", snippet: "", url: "" }), false);
});

test("泛词短语拆出的粘连 bigram 不参与相关性计算", () => {
  // “Node.js 官方文档”里“官方/文档”是泛词，拆出的“方文”曾把 node.js 的覆盖稀释到 0.4，
  // 导致真正的官方页面被判 no_layer_match。
  const tokens = tokenize("Node.js 官方文档");
  assert.equal(tokens.some((item) => item.token === "方文"), false, "不应产生“方文”这种粘连词");
  const result = evaluateRelevance({
    topic: "Node.js 官方文档",
    title: "Node.js — 在任何地方运行 JavaScript",
    body: "Node.js 是一个开源跨平台的 JavaScript 运行时环境，官方文档在此。",
  });
  assert.notEqual(result.verdict, "reject", "真实官方页面不应被判为不相关");
  assert.ok(["accept", "degrade"].includes(result.verdict));
});

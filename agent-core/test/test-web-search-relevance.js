/**
 * 阶段四十 P1.6-B2：搜索层相关性闸门（复用分层判定）。
 *
 * 旧的“任一关键词命中即相关”已废弃：B2 要求至少两个有区分度的词命中，
 * 或标题命中（单 token 查询）；因此这里的用例同时验证“垃圾页被拦”和
 * “标题只沾一个宽泛词不再被放行”。
 */

import test from "node:test";
import assert from "node:assert/strict";
import { filterRelevant, isRelevant } from "../web/search.js";

const QUERY = "中小企业 AI Agent 客服 成本 案例";

test("无关页面被相关性闸门丢弃", () => {
  const junk = { title: "腾讯视频 - 中国领先的在线视频媒体平台", url: "https://v.qq.com/", snippet: "热门电视剧 综艺 电影" };
  assert.equal(isRelevant(QUERY, junk), false);
  assert.deepEqual(filterRelevant(QUERY, [junk]), []);
});

test("包含多个查询关键词的页面被保留", () => {
  const good = { title: "AI Agent 客服落地成本分析", url: "https://example.com/a", snippet: "中小企业部署智能客服的成本结构" };
  assert.equal(isRelevant(QUERY, good), true);
  assert.equal(filterRelevant(QUERY, [good]).length, 1);
});

test("标题只沾一个宽泛词不再被放行", () => {
  // 旧实现会因为标题里有 “AI” 就放行；B2 要求至少两个内容词。
  const weak = { title: "AI 工具集官网", url: "https://ai-bot.cn/", snippet: "" };
  assert.equal(isRelevant("AI Agent 官方 文档", weak), false);
});

test("英文查询按词边界匹配", () => {
  const good = { title: "Node.js vs Deno: module resolution", url: "https://nodejs.org/a", snippet: "permission model differences" };
  const junk = { title: "Best novels 2025", url: "https://example.com/b", snippet: "read online" };
  assert.equal(isRelevant("Node.js Deno module resolution permission model", good), true);
  assert.equal(isRelevant("Node.js Deno module resolution permission model", junk), false);
});

test("空查询或空结果不会误伤", () => {
  assert.equal(isRelevant("", { title: "任意" }), true);
  assert.deepEqual(filterRelevant(QUERY, []), []);
});

test("两字母技术词参与相关性判断（AI/ML/UI）", () => {
  assert.equal(isRelevant("AI ML 框架", { title: "AI 与 ML 框架对比", url: "https://example.com/ml", snippet: "" }), true);
  const kept = filterRelevant("UI 组件库 设计", [
    { title: "UI 组件库设计规范", url: "https://example.com/ui", snippet: "" },
    { title: "天气", url: "https://example.com/weather", snippet: "" },
  ]);
  assert.equal(kept.length, 1);
});
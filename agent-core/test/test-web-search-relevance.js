import test from "node:test";
import assert from "node:assert/strict";
import { filterRelevant, isRelevant } from "../web/search.js";

const QUERY = "中小企业 AI Agent 客服 成本 案例";

test("无关页面被相关性闸门丢弃", () => {
  const junk = { title: "腾讯视频 - 中国领先的在线视频媒体平台", url: "https://v.qq.com/", snippet: "热门电视剧 综艺 电影" };
  assert.equal(isRelevant(QUERY, junk), false);
  assert.deepEqual(filterRelevant(QUERY, [junk]), []);
});

test("包含查询关键词的页面被保留", () => {
  const good = { title: "AI Agent 客服落地成本分析", url: "https://example.com/a", snippet: "中小企业部署智能客服的成本结构" };
  assert.equal(isRelevant(QUERY, good), true);
  assert.equal(filterRelevant(QUERY, [good]).length, 1);
});

test("英文查询按词匹配", () => {
  const good = { title: "Node.js vs Deno: module resolution", url: "https://nodejs.org/a", snippet: "permission model differences" };
  const junk = { title: "Best novels 2025", url: "https://example.com/b", snippet: "read online" };
  assert.equal(isRelevant("Node.js Deno module resolution permission model", good), true);
  assert.equal(isRelevant("Node.js Deno module resolution permission model", junk), false);
});

test("空查询或空结果不会误伤", () => {
  assert.equal(isRelevant("", { title: "任意" }), true);
  assert.deepEqual(filterRelevant(QUERY, []), []);
});

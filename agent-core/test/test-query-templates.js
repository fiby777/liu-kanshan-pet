import test from "node:test";
import assert from "node:assert/strict";

import {
  QUERY_TEMPLATE_VERSION,
  buildWebQueries,
  firstWebQuery,
  nextWebQuery,
} from "../exploration/query-templates.js";

// Stage 41 Web 查询模板：优先一手来源，保留通用兜底，数量有界。

test("Q1 技术主题首条查询指向官方文档", () => {
  const rows = buildWebQueries({ topic: "Node.js 模块解析", researchType: { type: "technology" } });
  assert.equal(rows[0].query, "Node.js 模块解析 官方文档");
  assert.equal(rows[0].kind, "official");
});

test("Q2 技术主题第二条是仓库站点限定，且标记 siteLimited", () => {
  const rows = buildWebQueries({ topic: "Node.js 模块解析", researchType: { type: "technology" } });
  assert.equal(rows[1].query, "Node.js 模块解析 site:github.com");
  assert.equal(rows[1].siteLimited, true);
  assert.equal(rows[1].kind, "repository");
});

test("Q3 学术主题优先论文与预印本", () => {
  const rows = buildWebQueries({ topic: "远程办公 生产力", researchType: { type: "academic" } });
  assert.equal(rows[0].query, "远程办公 生产力 论文");
  assert.equal(rows[1].query, "远程办公 生产力 site:arxiv.org");
});

test("Q4 产品主题包含官方参数与实测", () => {
  const rows = buildWebQueries({ topic: "iPhone 16 华为 Mate 70", researchType: { type: "product" } });
  assert.equal(rows[0].query, "iPhone 16 华为 Mate 70 官方 参数");
  assert.equal(rows.some((row) => row.kind === "review"), true);
});

test("Q5 无研究类型时使用默认计划，并保留通用查询兜底", () => {
  const rows = buildWebQueries({ topic: "某个主题", query: "某个主题 的实际问题", limit: 4 });
  assert.equal(rows[0].query, "某个主题 官方 文档");
  assert.equal(rows[rows.length - 1].query, "某个主题 的实际问题");
  assert.equal(rows[rows.length - 1].kind, "generic");
});

test("Q6 limit 生效且有上界", () => {
  assert.equal(buildWebQueries({ topic: "主题", limit: 1 }).length, 1);
  assert.equal(buildWebQueries({ topic: "主题", limit: 2 }).length, 2);
  assert.equal(buildWebQueries({ topic: "主题", limit: 99 }).length <= 4, true);
});

test("Q7 查询去重：主题与查询相同不会产生重复行", () => {
  const rows = buildWebQueries({ topic: "AI Agent", query: "AI Agent", limit: 4 });
  const texts = rows.map((row) => row.query);
  assert.equal(new Set(texts).size, texts.length);
});

test("Q8 主题为空时返回空数组，不构造无效查询", () => {
  assert.deepEqual(buildWebQueries({ topic: "", query: "" }), []);
});

test("Q9 firstWebQuery 与 nextWebQuery 保持顺序", () => {
  const options = { topic: "Node.js 模块解析", researchType: { type: "technology" } };
  assert.equal(firstWebQuery(options), "Node.js 模块解析 官方文档");
  assert.equal(nextWebQuery("Node.js 模块解析 官方文档", options), "Node.js 模块解析 site:github.com");
  assert.equal(nextWebQuery("不存在的查询", options), "Node.js 模块解析 官方文档");
});

test("Q10 模板版本固定，便于报告标注", () => {
  assert.equal(QUERY_TEMPLATE_VERSION, "web-query-templates-1.0");
});
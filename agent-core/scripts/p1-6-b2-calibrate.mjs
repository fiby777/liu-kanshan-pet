/**
 * 阶段四十 P1.6-B2：相关性判定在 160 份真实页面样本上的校准。
 *
 * 只读：读取 `.data/research-content/*.json`，用 6 组真实查询跑 `evaluateRelevance`，
 * 输出判定分布、逐条误收/误拒案例，供阈值校准。不访问网络、不写历史任务。
 *
 * 用法：node scripts/p1-6-b2-calibrate.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { evaluateRelevance, RELEVANCE_VERSION } from "../web/relevance.js";

const corpusDir = path.join(process.cwd(), ".data", "research-content");
const files = fs.readdirSync(corpusDir).filter((name) => name.endsWith(".json"));
const pages = files.map((name) => {
  const record = JSON.parse(fs.readFileSync(path.join(corpusDir, name), "utf8"));
  return {
    url: record.url || "",
    title: record.title || "",
    content: record.content || "",
    status: record.status || "",
    length: Number(record.length) || 0,
    origin: record.origin || "",
  };
});

const QUERIES = [
  { id: "Q1", topic: "", query: "补充 该子问题 资料", expect: "reject（查询本身无内容词，任何页面都不该被接受）" },
  { id: "Q2", topic: "Node.js", query: "Node.js 官方 文档", expect: "接收 nodejs.org，拒 Gartner 发布页" },
  { id: "Q3", topic: "手机", query: "手机 评测 对比", expect: "接收真实手机评测，拒 AI Agent 评测页" },
  { id: "Q4", topic: "AI Agent 的主要技术架构及其局限性", query: "AI Agent 的主要技术架构及其局限性", expect: "接收 IBM/知乎技术讨论，拒 App Store / 导航站 / 首页" },
  { id: "Q5", topic: "Python", query: "Python 3.13 发布说明", expect: "接收 python.org/getit、runoob，首页降级" },
  { id: "Q6", topic: "远程办公", query: "远程办公 效率 争议", expect: "接收远程办公讨论，不应把远程桌面产品页当强相关" },
];

const report = {
  version: RELEVANCE_VERSION,
  corpus: { files: pages.length, byStatus: countBy(pages, "status"), byOrigin: countBy(pages, "origin") },
  queries: [],
};

for (const query of QUERIES) {
  const rows = pages.map((page) => {
    const result = evaluateRelevance({
      topic: query.topic,
      query: query.query,
      title: page.title,
      snippet: "",
      url: page.url,
      body: page.content,
    });
    return {
      url: page.url,
      title: page.title.slice(0, 60),
      status: page.status,
      verdict: result.verdict,
      score: result.score,
      reason: result.reason,
      titleCoverage: round(result.layers.title.coverage),
      bodyCoverage: round(result.layers.body.coverage),
    };
  });
  const distribution = countBy(rows, "verdict");
  report.queries.push({
    id: query.id,
    topic: query.topic,
    query: query.query,
    expect: query.expect,
    distribution,
    accepted: rows.filter((row) => row.verdict === "accept").map(pick),
    degraded: rows.filter((row) => row.verdict === "degrade").map(pick),
    rejectedCount: rows.filter((row) => row.verdict === "reject").length,
    uncertain: rows.filter((row) => row.verdict === "uncertain").map(pick),
  });
}

function pick(row) {
  return { url: row.url, title: row.title, score: row.score, reason: row.reason };
}

function round(value) {
  return typeof value === "number" ? Math.round(value * 100) / 100 : value;
}

function countBy(rows, key) {
  return rows.reduce((acc, row) => {
    const value = row[key] || "unknown";
    acc[value] = (acc[value] || 0) + 1;
    return acc;
  }, {});
}

const out = path.join(process.cwd(), "..", "tests", "p1-6-b2-calibration.json");
fs.writeFileSync(out, JSON.stringify(report, null, 2));

// 控制台摘要
for (const query of report.queries) {
  console.log(`\n=== ${query.id} ${query.query} ===`);
  console.log("distribution:", JSON.stringify(query.distribution));
  console.log("accepted:", query.accepted.length, query.accepted.slice(0, 6).map((row) => `${row.title} (${row.score})`).join(" | "));
  console.log("degraded:", query.degraded.length, query.degraded.slice(0, 6).map((row) => `${row.title} (${row.score})`).join(" | "));
}
console.log(`\n报告：${out}`);
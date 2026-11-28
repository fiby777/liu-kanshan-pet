/**
 * P1.6-B3 真实数据只读复核：对 .data/research-content 中已保存的真实页面
 * 运行内容形态分类与“能否进入证据分析”判定，统计分布并抽取关键样本。
 * 只读：不写任务、不写内容库、不发网络请求。
 * 用法：node scripts/p1-6-b3-real-check.mjs [topic]
 */
import fs from "node:fs";
import path from "node:path";
import { analyzeSource, classifyContentKind } from "../exploration/source-insight.js";

const topic = process.argv[2] || "AI Agent 的主要技术架构及其局限性";
const dir = path.resolve(".data/research-content");
const files = fs.readdirSync(dir).filter((name) => name.endsWith(".json"));

const records = [];
for (const name of files) {
  let record = null;
  try {
    record = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
  } catch {
    continue;
  }
  if (!record || !record.url) continue;
  records.push(record);
}

const SCENARIOS = [
  { key: "ai_agent", topic: "AI Agent 的主要技术架构及其局限性" },
  { key: "nodejs_doc", topic: "Node.js 官方文档" },
  { key: "phone_review", topic: "手机 评测 对比" },
  { key: "remote_work", topic: "远程办公 效率" },
];
const scenarioStats = {};
for (const scenario of SCENARIOS) {
  const bucket = { eligible: 0, degraded: 0, rejected: 0, uncertain: 0 };
  for (const record of records) {
    const insight = analyzeSource({
      url: record.url,
      title: record.title || "",
      content: record.content || "",
      contentStatus: record.status || "",
      sourceType: "unknown",
      topic: scenario.topic,
      question: scenario.topic,
    });
    if (insight.evidenceEligible) bucket.eligible += 1;
    else if (insight.eligibilityReason === "low_relevance") bucket.degraded += 1;
    else if (insight.eligibilityReason === "relevance_uncertain") bucket.uncertain += 1;
    else bucket.rejected += 1;
  }
  scenarioStats[scenario.key] = { topic: scenario.topic, ...bucket };
}

const kindCounts = {};
const reasonCounts = {};
const verdictCounts = {};
const rows = [];
for (const record of records) {
  const insight = analyzeSource({
    url: record.url,
    title: record.title || "",
    content: record.content || "",
    contentStatus: record.status || "",
    sourceType: "unknown",
    topic,
    question: topic,
  });
  kindCounts[insight.contentKind] = (kindCounts[insight.contentKind] || 0) + 1;
  const reason = insight.evidenceEligible ? "eligible" : insight.eligibilityReason;
  reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
  verdictCounts[insight.relevance.verdict] = (verdictCounts[insight.relevance.verdict] || 0) + 1;
  rows.push({
    url: record.url,
    host: (() => {
      try { return new URL(record.url).host; } catch { return ""; }
    })(),
    title: record.title || "",
    status: record.status || "",
    length: Number(record.length || (record.content || "").length || 0),
    contentKind: insight.kind,
    relevanceVerdict: insight.relevance.verdict,
    relevanceScore: insight.relevance.score,
    relevanceReason: insight.relevance.reason,
    eligible: insight.evidenceEligible,
    eligibilityReason: insight.eligibilityReason,
  });
}

const interesting = (pattern) => rows.filter((row) => pattern.test(row.url) || pattern.test(row.title));

const samples = {
  cambridge: interesting(/cambridge|剑桥/i),
  baike: interesting(/baike|百科/i),
  nodejsHome: interesting(/^https?:\/\/nodejs\.org\/?$/i),
  appleHome: interesting(/^https?:\/\/www\.apple\.com\/?$/i),
  appleIphone: interesting(/apple\.com.*iphone/i),
  ibm: interesting(/ibm\.com/i),
  python: interesting(/python\.org/i),
  zhihu: interesting(/zhihu\.com/i).slice(0, 5),
};

const ineligibleSamples = rows.filter((row) => !row.eligible).slice(0, 20);

const summary = {
  topic,
  corpusFiles: files.length,
  analysed: rows.length,
  contentKinds: kindCounts,
  eligibility: reasonCounts,
  relevanceVerdicts: verdictCounts,
  eligibleRate: rows.length ? Math.round((rows.filter((row) => row.eligible).length / rows.length) * 1000) / 10 : null,
  byStatus: records.reduce((acc, record) => {
    const key = record.status || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  samples,
  ineligibleSamples,
  scenarioStats,
  classifierCheck: {
    dictionary: classifyContentKind({ url: "https://dictionary.cambridge.org/zhs/词典", title: "补充", content: "补充 释义 例句" }).kind,
    encyclopedia: classifyContentKind({ url: "https://baike.baidu.com/item/Node.js", title: "Node.js", content: "Node.js 是一个开源跨平台 JavaScript 运行时环境" }).kind,
    homepage: classifyContentKind({ url: "https://nodejs.org/", title: "Node.js", content: "Node.js 首页 导航" }).kind,
    officialDoc: classifyContentKind({ url: "https://nodejs.org/zh-cn/docs", title: "文档", content: "## 安装 Node.js 安装方式 Node.js 是一个开源跨平台运行时环境。" }).kind,
  },
};

fs.writeFileSync("../tests/p1-6-b3-real.json", JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify({
  analysed: summary.analysed,
  contentKinds: summary.contentKinds,
  eligibility: summary.eligibility,
  relevanceVerdicts: summary.relevanceVerdicts,
  eligibleRate: summary.eligibleRate,
  byStatus: summary.byStatus,
  classifierCheck: summary.classifierCheck,
  scenarioStats: summary.scenarioStats,
  keySamples: Object.fromEntries(Object.entries(samples).map(([key, value]) => [key, value.slice(0, 3)])),
}, null, 2) + "\n");
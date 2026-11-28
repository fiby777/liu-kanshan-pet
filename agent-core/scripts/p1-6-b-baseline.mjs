/**
 * P1.6-B 修改前基准：用当前（未修改）算法对已保存的 160 份真实页面做相关性判断。
 *
 * - 只读：不修改业务代码、不写任务文件、不访问网络
 * - 相关性输入与 `web/search.js` 的 `isRelevant` 完全一致：title + snippet + url
 *   （已保存页面没有搜索摘要，snippet 一律为空，这一点在报告里必须写明）
 * - 页面类型标签由本脚本内的 `labelKind()` 依 URL/标题人工规则给出，仅用于统计误收，
 *   不代表产品代码的分类能力（产品侧 `classifySourceType` 目前只到 unknown）
 *
 * 用法：node scripts/p1-6-b-baseline.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { isRelevant } from "../web/search.js";
import { isHomepageUrl } from "../research/executor.js";
import { classifySourceType } from "../exploration/sources.js";

// 冻结的旧分词逻辑：与 web/search.js:46-65（P1.6-B 修改前）逐行等价。
// 复制一份是为了让基准不随 B2 改动漂移。
const STOP_TOKENS = new Set(["the", "and", "for", "with", "how", "what", "why", "are", "is", "of", "to", "in", "on", "vs", "a", "an"]);
function queryTokensBaseline(query) {
  const text = String(query || "").toLowerCase();
  const tokens = new Set();
  for (const word of text.match(/[a-z][a-z0-9.+#-]{1,}/g) || []) {
    if (!STOP_TOKENS.has(word)) tokens.add(word);
  }
  const cjk = text.replace(/[^\u4e00-\u9fff]+/g, " ");
  for (const run of cjk.split(/\s+/)) {
    if (run.length < 2) continue;
    for (let i = 0; i + 1 < run.length; i += 1) tokens.add(run.slice(i, i + 2));
  }
  return tokens;
}

const dir = path.join(process.cwd(), ".data/research-content");
const files = fs.readdirSync(dir).filter((name) => name.endsWith(".json"));

function labelKind(url, title) {
  const u = String(url || "").toLowerCase();
  const t = String(title || "");
  if (/dictionary\.cambridge\.org|\/dict\/|\/zici\/|词典|翻译/.test(u + t)) return "dictionary";
  if (/baike\.baidu\.com|wikipedia\.org|百科/.test(u + t)) return "encyclopedia";
  if (/apps\.apple\.com|play\.google\.com/.test(u)) return "app_store";
  if (/ai-bot\.cn|tool|导航|工具集/.test(u + t)) return "tool_directory";
  if (isHomepageUrl(url)) return "homepage";
  if (/nodejs\.org|python\.org\/getit|docs\.|developer|documentation|\/docs\//.test(u + t)) return "documentation";
  if (/apple\.com|ibm\.com\/think|microsoft\.com|google\.cn/.test(u)) return "official_product";
  if (/arxiv|\.edu|论文|paper/i.test(u + t)) return "paper";
  if (/gov\.|who\.int|sec\.gov|\.org\/about/.test(u)) return "institution";
  return "article";
}

const samples = files.map((name) => {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
  const url = String(raw.url || "");
  const title = String(raw.title || "");
  const content = String(raw.content || "");
  return {
    file: name,
    url,
    title,
    status: String(raw.status || ""),
    length: content.length,
    bodyHead: content.slice(0, 400),
    kind: labelKind(url, title),
    sourceType: classifySourceType({ url, provider: "web" }),
    homepage: isHomepageUrl(url),
  };
});

// 六个查询都来自 P1.5 的真实任务，可复核。
const queries = [
  { id: "Q1-placeholder", text: "补充 该子问题 资料", note: "primary 任务真实用过的占位查询" },
  { id: "Q2-node", text: "Node.js 24 的官方发布说明与性能基准数据", note: "primary 任务主题" },
  { id: "Q3-phone", text: "iPhone 16 与华为 Mate 70 的官方参数、独立评测与用户体验差异", note: "product 任务主题" },
  { id: "Q4-agent", text: "AI Agent 的主要技术架构及其局限性", note: "tech 任务主题" },
  { id: "Q5-python", text: "Python 3.13 free-threading 的性能与兼容性", note: "no-new-value 任务主题" },
  { id: "Q6-remote", text: "远程办公生产力 工具 对比", note: "counter 任务主题" },
];

function matchTokens(query, sample) {
  const tokens = [...queryTokensBaseline(query)];
  const hay = { title: sample.title.toLowerCase(), url: sample.url.toLowerCase() };
  const matched = [];
  for (const token of tokens) {
    if (hay.title.includes(token)) matched.push(`title:${token}`);
    else if (hay.url.includes(token)) matched.push(`url:${token}`);
  }
  return matched;
}

const verdicts = queries.map((query) => {
  const hits = samples.filter((sample) => isRelevant(query.text, { title: sample.title, snippet: "", url: sample.url }));
  const byKind = {};
  for (const hit of hits) byKind[hit.kind] = (byKind[hit.kind] || 0) + 1;
  return {
    id: query.id,
    query: query.text,
    note: query.note,
    total: samples.length,
    accepted: hits.length,
    byKind,
    acceptedSamples: hits.map((hit) => ({
      kind: hit.kind,
      title: hit.title.slice(0, 40),
      url: hit.url.slice(0, 90),
      status: hit.status,
      length: hit.length,
      matched: matchTokens(query.text, hit),
    })),
  };
});

const kindCounts = {};
for (const sample of samples) kindCounts[sample.kind] = (kindCounts[sample.kind] || 0) + 1;
const statusCounts = {};
for (const sample of samples) statusCounts[sample.status] = (statusCounts[sample.status] || 0) + 1;
const homepageCount = samples.filter((sample) => sample.homepage).length;
const unknownSourceType = samples.filter((sample) => sample.sourceType === "unknown").length;

const report = {
  generatedAt: new Date().toISOString(),
  corpusDir: ".data/research-content",
  files: samples.length,
  kindCounts,
  statusCounts,
  homepageCount,
  unknownSourceType,
  queries: verdicts,
  samples: samples.map(({ bodyHead, ...rest }) => rest),
};

const out = path.join(process.cwd(), "..", "tests", "p1-6-b-baseline.json");
fs.writeFileSync(out, JSON.stringify(report, null, 2));

console.log(`samples=${samples.length} homepage=${homepageCount} unknownSourceType=${unknownSourceType}`);
console.log("kinds", kindCounts);
console.log("status", statusCounts);
for (const row of verdicts) {
  console.log(`\n[${row.id}] accepted ${row.accepted}/${row.total}  byKind=${JSON.stringify(row.byKind)}`);
  for (const hit of row.acceptedSamples) {
    const structural = ["dictionary", "encyclopedia", "app_store", "tool_directory", "homepage"].includes(hit.kind);
    if (!structural && row.acceptedSamples.length > 8) continue;
    console.log(`   - ${hit.kind} | ${hit.status} ${hit.length} | ${hit.title} | ${hit.url} | ${hit.matched.join(",")}`);
  }
}
console.log(`\nwritten ${out}`);
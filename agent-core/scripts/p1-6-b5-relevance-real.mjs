/** 用真实 Bing 结果校准相关性判定（只读网络探测，不写任何数据）。 */
import { bingSearch } from "../web/search.js";
import { evaluateRelevance } from "../web/relevance.js";

const queries = [
  "Node js 24 的官方发布说明与性能基准数 官方 文档",
  "AI Agent 的主要技术架构及其局限性",
  "补充 该子问题 资料",
];

for (const query of queries) {
  let items = [];
  try {
    const data = await bingSearch(query, 4, {});
    items = data.results || [];
  } catch (error) {
    console.log(query, "-> BING_ERROR", error.code || "", error.message);
    continue;
  }
  console.log("\nQUERY", query, "results", items.length);
  for (const item of items) {
    const verdict = evaluateRelevance({ query, title: item.title, snippet: item.snippet, url: item.url, body: null });
    console.log(`  ${verdict.verdict} ${verdict.score} ${verdict.reason} | T=${JSON.stringify(verdict.layers?.title)} B=${JSON.stringify(verdict.layers?.body)} | ${item.title.slice(0, 40)}`);
  }
}

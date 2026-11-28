/**
 * 阶段三十八：公开 Web 搜索（Bing HTML，DuckDuckGo 备用）。
 *
 * 无官方 API；只解析公开 HTML 结果。网络不可用/被限流时明确失败，
 * 不伪造结果。
 */

import { fetchPublicPage, WebError } from "./fetch.js";
import { evaluateRelevance, isRelevant, filterRelevant, RELEVANCE_VERSION } from "./relevance.js";

export { isRelevant, filterRelevant };

const NAMED_ENTITIES = {
  amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
  nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  hellip: "…", mdash: "—", ndash: "–", middot: "·",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
};

function decode(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/&([a-z]+);/gi, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\s+/g, " ")
    .replace(/\s*阅读更多\s*$/i, "")
    .trim();
}

function targetUrl(href) {
  try {
    const url = new URL(href, "https://duckduckgo.com");
    return url.searchParams.get("uddg") || url.toString();
  } catch {
    return "";
  }
}

function bingResults(html, limit) {
  const results = [];
  const blocks = html.split(/<li class="b_algo"/i).slice(1);
  for (const block of blocks) {
    if (results.length >= limit) break;
    const link = block.match(/<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    let href = decode(link[1]);
    if (href.startsWith("/")) href = new URL(href, "https://www.bing.com").toString();
    if (!/^https?:\/\//i.test(href)) continue;
    const title = decode(link[2]).slice(0, 200);
    if (!title) continue;
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = decode(snippetMatch?.[1] || "").slice(0, 400);
    results.push({ title, url: href, snippet });
  }
  return results;
}

async function duckResults(text, limit, options) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(text)}`;
  const page = await fetchPublicPage(url, {
    signal: options.signal,
    timeoutMs: 12_000,
    maxBytes: 800_000,
    maxChars: 200_000,
  });
  const html = page.html || "";
  const results = [];
  const blocks = html.split(/class="[^"]*result__body[^"]*"/i).slice(1);
  for (const block of blocks) {
    if (results.length >= limit) break;
    const link = block.match(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/<a[^>]+href="([^"]+)"[^>]+class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const href = targetUrl(decode(link[1]));
    if (!/^https?:\/\//i.test(href)) continue;
    const title = decode(link[2]).slice(0, 200);
    const snippetMatch = block.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    const snippet = decode(snippetMatch?.[1] || "").slice(0, 400);
    results.push({ title, url: href, snippet });
  }
  return { results, source: "duckduckgo_html" };
}

// Bing 对非浏览器 UA 会返回 302 或长时间不响应；读取公开搜索结果页需要浏览器 UA。
const BING_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export async function bingSearch(text, limit, options) {
  const encoded = encodeURIComponent(text);
  const page = await fetchPublicPage(`https://www.bing.com/search?q=${encoded}&setlang=zh-CN`, {
    signal: options.signal,
    timeoutMs: 15_000,
    maxBytes: 900_000,
    maxChars: 250_000,
    userAgent: BING_USER_AGENT,
  });
  return { results: bingResults(page.html || "", limit), source: "bing_html" };
}

export async function webSearch(query, options = {}) {
  const text = String(query || "").trim();
  if (!text) throw new WebError("WEB_QUERY_REQUIRED", "搜索词不能为空");
  const limit = Math.min(8, Math.max(1, Number(options.limit) || 5));
  let lastError = null;
  for (const provider of [bingSearch, duckResults]) {
    try {
      const data = await provider(text, limit, options);
      const judged = data.results.map((item) => ({
        ...item,
        relevance: evaluateRelevance({ query: text, title: item.title || "", snippet: item.snippet || "", url: item.url || "" }),
      }));
      const relevant = judged.filter((item) => item.relevance.verdict !== "reject").slice(0, limit);
      if (!data.results.length) throw new WebError("WEB_EMPTY", "搜索没有返回结果");
      if (!relevant.length) {
        throw new WebError("WEB_NO_RELEVANT", `搜索返回 ${data.results.length} 条结果，但没有与查询相关的页面`);
      }
      return {
        kind: "search",
        query: text,
        items: relevant,
        results: relevant,
        total: relevant.length,
        dropped: data.results.length - relevant.length,
        rejectedByRelevance: judged.filter((item) => item.relevance.verdict === "reject").length,
        degradedByRelevance: relevant.filter((item) => item.relevance.verdict === "degrade").length,
        relevanceVersion: RELEVANCE_VERSION,
        source: data.source,
      };
    } catch (error) {
      if (process.env.LKS_SEARCH_DEBUG === "1") {
        console.error("[search-debug]", provider.name, error.code || "", error.message);
      }
      if (options.signal?.aborted) throw error;
      lastError = error;
    }
  }
  throw lastError || new WebError("WEB_SEARCH_FAILED", "公开搜索暂时不可用");
}

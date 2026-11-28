/**
 * P1.6-C 受控真实网络验证（不调用模型、不创建研究任务、不写历史任务）。
 * 检查：首页深链发现、深链抓取、内容形态判定、locale 首页识别、最终 URL。
 * 用法：node scripts/p1-6-c-real-check.mjs
 */
import fs from "node:fs";
import { fetchPublicPage, clearHtmlCache, primeHtmlCache, takeCachedHtml } from "../web/fetch.js";
import { discoverDeepLinks } from "../web/deep-link-discovery.js";
import { analyzeSource } from "../exploration/source-insight.js";
import { isHomepageUrl } from "../research/executor.js";

const out = { startedAt: new Date().toISOString(), homes: [], direct: [], locale: [], errors: [] };

function firstContent(page) {
  return page?.content || "";
}

async function inspect(url, { via = "direct", topic = "Node.js 官方文档", question = "Node.js 24 的官方发布说明与性能基准数据" } = {}) {
  try {
    const page = await fetchPublicPage(url, { timeoutMs: 20000 });
    const insight = analyzeSource({
      url: page.finalUrl || page.url,
      title: page.title,
      content: firstContent(page),
      contentStatus: "FULL_TEXT",
      topic,
      question,
    });
    return {
      via,
      requestedUrl: url,
      finalUrl: page.finalUrl || page.url,
      redirected: (page.finalUrl || page.url) !== url,
      redirectChain: page.redirectChain || [],
      title: page.title?.slice(0, 80),
      bytes: page.bytes,
      contentLength: firstContent(page).length,
      homepage: isHomepageUrl(page.finalUrl || page.url),
      contentKind: insight.contentKind,
      contentKindLabel: insight.contentKindLabel,
      evidenceEligible: insight.evidenceEligible,
      eligibilityReason: insight.eligibilityReason,
      ok: true,
    };
  } catch (error) {
    return { via, requestedUrl: url, ok: false, code: error.code || "ERR", message: String(error.message || error).slice(0, 160) };
  }
}

async function homepageFlow(url) {
  const result = { homepage: url, ok: false };
  try {
    const page = await fetchPublicPage(url, { timeoutMs: 20000 });
    const finalUrl = page.finalUrl || page.url;
    const html = page.html || "";
    const discovery = discoverDeepLinks(html, finalUrl, { limit: 2 });
    result.ok = true;
    result.finalUrl = finalUrl;
    result.redirected = finalUrl !== url;
    result.homepageDetected = isHomepageUrl(finalUrl);
    result.htmlBytes = html.length;
    result.totalLinks = discovery.totalLinks;
    result.candidates = discovery.top.map((row) => ({ url: row.candidateUrl, score: row.discoveryScore, reason: row.discoveryReason }));
    // 复用缓存，模拟执行器“不重复抓首页”的行为
    primeHtmlCache(url, html);
    result.cacheHitAfterPriming = Boolean(takeCachedHtml(url));
    result.adopted = [];
    for (const candidate of discovery.top) {
      const fetched = await inspect(candidate.candidateUrl, { via: "deep_link" });
      result.adopted.push(fetched);
    }
  } catch (error) {
    result.ok = false;
    result.code = error.code || "ERR";
    result.message = String(error.message || error).slice(0, 160);
  }
  return result;
}

clearHtmlCache();

out.homes.push(await homepageFlow("https://nodejs.org/"));
out.direct.push(await inspect("https://nodejs.org/docs/latest/api/"));
out.direct.push(await inspect("https://nodejs.org/en/blog/release/v22.11.0"));
out.direct.push(await inspect("https://www.ibm.com/think/topics/artificial-intelligence"));
out.homes.push(await homepageFlow("https://www.ibm.com/"));

out.locale.push({ url: "https://nodejs.org/zh-cn", homepage: isHomepageUrl("https://nodejs.org/zh-cn"), final: await inspect("https://nodejs.org/zh-cn") });
out.locale.push({ url: "https://nodejs.org/zh-cn/", homepage: isHomepageUrl("https://nodejs.org/zh-cn/") });
out.locale.push({ url: "https://nodejs.org/en", homepage: isHomepageUrl("https://nodejs.org/en") });
out.locale.push({ url: "https://nodejs.org/zh-cn/blog/release/", homepage: isHomepageUrl("https://nodejs.org/zh-cn/blog/release/") });
out.locale.push({ url: "https://nodejs.org/en/news/item-1", homepage: isHomepageUrl("https://nodejs.org/en/news/item-1") });
out.locale.push({ url: "https://dictionary.cambridge.org/", homepage: isHomepageUrl("https://dictionary.cambridge.org/"), final: await inspect("https://dictionary.cambridge.org/") });

out.finishedAt = new Date().toISOString();
fs.writeFileSync("../tests/p1-6-c-real.json", JSON.stringify(out, null, 2));
process.stdout.write(JSON.stringify(out, null, 2) + "\n");
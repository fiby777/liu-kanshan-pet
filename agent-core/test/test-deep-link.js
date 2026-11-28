import test from "node:test";
import assert from "node:assert/strict";

import { discoverDeepLinks, DEEP_LINK_VERSION } from "../web/deep-link-discovery.js";
import { primeHtmlCache, clearHtmlCache } from "../web/fetch.js";
import { createResearchExecutor, isHomepageUrl, normalizeSourceUrl } from "../research/executor.js";
import { canonicalSourceIdOf, resolveSourceIdentity } from "../research/source-identity.js";

// P1.6-C P0/P1：首页同域深链发现、locale 首页识别、最终 URL 规范化。
// A/C/D 为纯函数与本地 HTML fixture 测试；E 为执行器级确定性测试（无网络、无模型）。

const HOMEPAGE = "https://nodejs.org/";

function htmlOf(links, { extra = "" } = {}) {
  return `<html><head><title>Node.js</title></head><body>${extra}<nav>${links
    .map(([href, text]) => `<a href="${href}">${text}</a>`)
    .join("")}</nav></body></html>`;
}

// ---------- A. 深链解析 ----------
test("A1 解析 /docs/latest/api/ 这类文档深链", () => {
  const result = discoverDeepLinks(htmlOf([["/docs/latest/api/", "API 文档"]]), HOMEPAGE);
  assert.equal(result.version, DEEP_LINK_VERSION);
  assert.equal(result.top.length, 1);
  assert.equal(result.top[0].path, "/docs/latest/api/");
  assert.match(result.top[0].discoveryReason, /api|documentation|docs/);
  assert.ok(result.top[0].discoveryScore > 0);
});

test("A2 解析 /blog/release/ 这类发布说明", () => {
  const result = discoverDeepLinks(htmlOf([["/blog/release/v26.13.1", "Release v26"]]), HOMEPAGE);
  assert.equal(result.top.length, 1);
  assert.match(result.top[0].discoveryReason, /release|blog/);
});

test("A3 外部域名链接只计数、不返回", () => {
  const result = discoverDeepLinks(htmlOf([["https://evil.example.com/docs", "外部文档"]]), HOMEPAGE);
  assert.equal(result.top.length, 0);
  assert.equal(result.externalCount, 1);
});

test("A4 重复链接只保留一条", () => {
  const result = discoverDeepLinks(htmlOf([
    ["/docs/latest/api/", "API"],
    ["/docs/latest/api/", "API 文档"],
    ["/docs/latest/api#section", "API 锚点"],
  ]), HOMEPAGE);
  assert.equal(result.top.length, 1);
  assert.equal(result.duplicateCount, 2);
});

test("A5 javascript: 伪链接被跳过", () => {
  const result = discoverDeepLinks(htmlOf([["javascript:void(0)", "展开"]]), HOMEPAGE);
  assert.equal(result.top.length, 0);
  assert.equal(result.invalidCount, 1);
});

test("A6 非法协议（file/mailto）被跳过", () => {
  const result = discoverDeepLinks(htmlOf([["file:///etc/passwd", "文件"], ["mailto:a@b.c", "邮件"]]), HOMEPAGE);
  assert.equal(result.top.length, 0);
  assert.equal(result.invalidCount, 2);
});

test("A7 首页没有有效深链时返回空候选", () => {
  const result = discoverDeepLinks(htmlOf([["/", "首页"], ["/#top", "顶部"]]), HOMEPAGE);
  assert.equal(result.top.length, 0);
  assert.equal(result.candidates.length, 0);
});

test("A8 大量链接时优先返回评分更高、噪声更少的候选", () => {
  const links = [];
  for (let index = 0; index < 30; index += 1) links.push([`/about/team-${index}`, "关于"]);
  links.push(["/docs/latest/api/", "API 文档"]);
  links.push(["/blog/release/v1", "发布说明"]);
  const result = discoverDeepLinks(htmlOf(links), HOMEPAGE);
  assert.ok(result.totalLinks >= 32);
  assert.equal(result.top.length, 2);
  assert.ok(result.top.every((row) => !row.noisy));
  assert.ok(result.top.some((row) => row.path.startsWith("/docs/")));
});

test("A9 候选超过上限（20）时被截断", () => {
  const links = Array.from({ length: 40 }, (_, index) => [`/docs/page-${index}`, "文档"]);
  const result = discoverDeepLinks(htmlOf(links), HOMEPAGE, { maxCandidates: 50 });
  assert.equal(result.candidates.length <= 20, true);
});

test("A10 相对路径按 base URL 解析", () => {
  const result = discoverDeepLinks(htmlOf([["docs/latest/api/index.html", "文档"], ["../blog/release/", "发布"]]), "https://nodejs.org/zh-cn/");
  assert.equal(result.top.length, 2);
  assert.equal(result.top[0].candidateUrl.startsWith("https://nodejs.org/"), true);
});

// ---------- C. locale 首页识别 ----------
test("C1 根路径是首页", () => {
  assert.equal(isHomepageUrl("https://nodejs.org/"), true);
  assert.equal(isHomepageUrl("https://nodejs.org"), true);
});

test("C2 index.html 是首页", () => {
  assert.equal(isHomepageUrl("https://nodejs.org/index.html"), true);
  assert.equal(isHomepageUrl("https://nodejs.org/index.htm"), true);
  assert.equal(isHomepageUrl("https://nodejs.org/default.html"), true);
});

test("C3 locale 根（/zh-cn、/en、/zh）是首页", () => {
  for (const path of ["/zh-cn", "/zh-cn/", "/en", "/en/", "/zh", "/zh/"]) {
    assert.equal(isHomepageUrl("https://nodejs.org" + path), true, path);
  }
});

test("C4 locale 下的深层页面不是首页", () => {
  assert.equal(isHomepageUrl("https://nodejs.org/en/docs/latest/api/"), false);
  assert.equal(isHomepageUrl("https://nodejs.org/zh-cn/blog/release/"), false);
});

test("C5 语言代码开头的业务路径不被误判", () => {
  assert.equal(isHomepageUrl("https://example.com/en/news/item-1"), false);
  assert.equal(isHomepageUrl("https://example.com/zh-cn/p/123"), false);
});

test("C6 其他语言的根路径同样识别", () => {
  for (const path of ["/ja", "/ja-jp", "/ko", "/de", "/fr-fr", "/pt-br"]) {
    assert.equal(isHomepageUrl("https://example.com" + path), true, path);
  }
});

test("C7 非法 URL 不抛异常", () => {
  assert.equal(isHomepageUrl("not a url"), false);
  assert.equal(isHomepageUrl(""), false);
  assert.equal(isHomepageUrl(null), false);
});

test("C8 带查询串的根路径仍是首页", () => {
  assert.equal(isHomepageUrl("https://nodejs.org/?from=nav"), true);
});

test("C9 单段非语言路径（/docs/）不是首页", () => {
  assert.equal(isHomepageUrl("https://nodejs.org/docs/"), false);
});

test("C10 与 www 前缀无关", () => {
  assert.equal(isHomepageUrl("https://www.nodejs.org/en"), true);
});

// ---------- D. 最终 URL 规范化 ----------
test("D1 规范化忽略协议大小写差异、尾斜杠与锚点", () => {
  assert.equal(normalizeSourceUrl("https://nodejs.org/docs/latest/api/"), normalizeSourceUrl("https://nodejs.org/docs/latest/api"));
  assert.equal(normalizeSourceUrl("https://nodejs.org/a#x"), normalizeSourceUrl("https://nodejs.org/a"));
  assert.equal(normalizeSourceUrl("HTTPS://nodejs.org/a"), normalizeSourceUrl("https://nodejs.org/a"));
});

test("D2 规范化把 www 与原域视为同一页面", () => {
  assert.equal(normalizeSourceUrl("https://www.nodejs.org/en/"), normalizeSourceUrl("https://nodejs.org/en"));
});

test("D3 规范化区分不同路径", () => {
  assert.notEqual(normalizeSourceUrl("https://nodejs.org/en"), normalizeSourceUrl("https://nodejs.org/en/docs"));
});

test("D4 规范化保留查询串（不做推测性合并）", () => {
  assert.notEqual(normalizeSourceUrl("https://example.com/p?id=1"), normalizeSourceUrl("https://example.com/p?id=2"));
});

test("D5 非法 URL 返回空串", () => {
  assert.equal(normalizeSourceUrl(""), "");
  assert.equal(normalizeSourceUrl("not-a-url"), "");
});

test("D6 locale 首页与带斜杠写法规范化后一致", () => {
  assert.equal(normalizeSourceUrl("https://nodejs.org/zh-cn/"), normalizeSourceUrl("https://nodejs.org/zh-cn"));
});

// ---------- E. 执行器级：最终 URL 与深链采纳 ----------
function makeTask(overrides = {}) {
  const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
  return {
    taskId: "research_deeplink",
    title: "研究 Node.js",
    topic: "Node.js 官方文档",
    originalQuery: "Node.js 官方文档",
    status: "waiting_confirmation",
    currentStage: "waiting_confirmation",
    subQuestions: [{ id: "q1", question: "Node.js 官方文档", priority: 1, importance: "high", searchStatus: "pending", analysisStatus: "pending", informationGap: "" }],
    explorationPlan: [
      { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "检索官方文档", searchQuery: "Node.js 官方 文档", selectedTool: "zhihu_search", status: "pending", dependencies: [] },
      { stepId: "s2", stepType: "analysis", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "分析官方文档", selectedTool: "knowledge_analyze_content", status: "pending", dependencies: ["s1"] },
      { stepId: "s3", stepType: "report", relatedSubQuestion: "", relatedSubQuestions: [], objective: "生成报告", selectedTool: "research_generate_report", status: "pending", dependencies: ["s2"] },
    ],
    sources: [], analyses: {}, warnings: [], toolCalls: 0, rounds: 0, evaluations: [], progress: null, report: null,
    updatedAt: now, createdAt: now,
    ...overrides,
  };
}

function makeStore(task) {
  let current = structuredClone(task);
  return {
    async load(id) { return id === current.taskId ? structuredClone(current) : null; },
    async save(next) { current = structuredClone(next); return structuredClone(current); },
    get() { return current; },
  };
}

function executorWith(task, tools, options = {}) {
  return createResearchExecutor({ store: makeStore(task), tools, ...options });
}

const DOC_BODY = "Node.js 官方文档正文。".repeat(60);

function makeTools(webFetchMap) {
  const calls = [];
  return {
    calls,
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "zhihu_search") return { ok: true, data: { items: [] } };
      if (name === "web_search") {
        return { ok: true, data: { items: [{ url: HOMEPAGE, title: "Node.js", snippet: "Node.js 官网导航", contentType: "article" }] } };
      }
      if (name === "web_fetch") {
        const handler = webFetchMap[args.url];
        if (!handler) return { ok: false, error: { code: "WEB_HTTP_ERROR", message: "404" } };
        return { ok: true, data: { items: [handler] } };
      }
      if (name === "knowledge_analyze_content" || name === "knowledge_compare_answers") {
        return { ok: true, data: { items: [{ overview: "观点", summary: { main_point: "要点" }, viewpoints: [{ content: "Node.js 使用事件循环" }] }] } };
      }
      if (name === "knowledge_generate_report" || name === "research_generate_report") {
        return { ok: true, data: { items: [{ title: "报告", abstract: "摘要", conclusion: "结论", key_findings: ["发现"], evidence: [], references: [] }] } };
      }
      return { ok: false, error: { code: "UNKNOWN", message: name } };
    },
  };
}

test("E1 首页 HTML 里发现同域深链后，来源记录改指向深链并保留首页快照", async () => {
  clearHtmlCache();
  primeHtmlCache(HOMEPAGE, htmlOf([["/docs/latest/api/", "API 文档"]], { extra: "<p>导航</p>" }));
  const tools = makeTools({
    [HOMEPAGE]: { title: "Node.js", url: HOMEPAGE, finalUrl: HOMEPAGE, content: "Node.js 官网导航与下载入口", contentType: "text/html" },
    "https://nodejs.org/docs/latest/api/": { title: "Node.js API 文档", url: "https://nodejs.org/docs/latest/api/", finalUrl: "https://nodejs.org/docs/latest/api/", content: DOC_BODY, contentType: "text/html" },
  });
  const result = await executorWith(makeTask(), tools, { adaptive: true, maxSources: 4 }).start("research_deeplink");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web);
  assert.equal(web.url, "https://nodejs.org/docs/latest/api/");
  assert.equal(web.originalUrl, HOMEPAGE);
  assert.equal(web.contentStatus, "FULL_TEXT");
  assert.equal(web.homepage.contentStatus, "SUMMARY_ONLY");
  assert.equal(web.discovery.acceptedUrl, "https://nodejs.org/docs/latest/api/");
  assert.equal(result.sourceStats.linkAcceptedCount, 1);
  assert.equal(result.sources.filter((source) => source.sourceProvider === "web").length, 1);
});

test("E2 首页没有合格深链时保持 SUMMARY_ONLY，不伪造全文", async () => {
  clearHtmlCache();
  primeHtmlCache(HOMEPAGE, htmlOf([["/about", "关于我们"], ["/pricing", "定价"]]));
  const tools = makeTools({
    [HOMEPAGE]: { title: "Node.js", url: HOMEPAGE, finalUrl: HOMEPAGE, content: "导航页", contentType: "text/html" },
  });
  const result = await executorWith(makeTask(), tools, { adaptive: true, maxSources: 4 }).start("research_deeplink");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web);
  assert.equal(web.contentStatus, "SUMMARY_ONLY");
  assert.equal(web.pageKind, "homepage");
  assert.equal(web.discovery.attempted, true);
  assert.equal(result.sourceStats.linkAcceptedCount, 0);
});

test("E3 重定向后的最终 URL 参与首页识别与去重", async () => {
  clearHtmlCache();
  const redirectTarget = "https://nodejs.org/zh-cn/";
  const tools = makeTools({
    "https://nodejs.org/": { title: "Node.js", url: redirectTarget, finalUrl: redirectTarget, redirectChain: ["https://nodejs.org/", redirectTarget], content: "导航", contentType: "text/html" },
  });
  const result = await executorWith(makeTask(), tools, { adaptive: true, maxSources: 4 }).start("research_deeplink");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web);
  assert.equal(web.url, redirectTarget);
  assert.equal(web.originalUrl, HOMEPAGE);
  assert.deepEqual(web.redirectChain, ["https://nodejs.org/", redirectTarget]);
  assert.equal(web.pageKind, "homepage");
});

test("E4 两个搜索 URL 重定向到同一页面时只分析一次", async () => {
  clearHtmlCache();
  const final = "https://nodejs.org/docs/latest/api/";
  const task = makeTask({
    explorationPlan: [
      { stepId: "s2", stepType: "analysis", relatedSubQuestion: "q1", relatedSubQuestions: ["q1"], objective: "分析官方文档", selectedTool: "knowledge_analyze_content", status: "pending", dependencies: [] },
      { stepId: "s3", stepType: "report", relatedSubQuestion: "", relatedSubQuestions: [], objective: "生成报告", selectedTool: "research_generate_report", status: "pending", dependencies: ["s2"] },
    ],
    sources: [
      { id: "src_a", url: "https://nodejs.org/en/docs/latest/api/", title: "A", snippet: "摘要", sourceProvider: "web", sourceType: "official", contentStatus: "FULL_TEXT", evidenceEligible: true, subQuestionIds: ["q1"] },
      { id: "src_b", url: "https://nodejs.org/zh-cn/docs/latest/api/", title: "B", snippet: "摘要", sourceProvider: "web", sourceType: "official", contentStatus: "FULL_TEXT", evidenceEligible: true, subQuestionIds: ["q1"] },
    ],
  });
  const tools = makeTools({
    "https://nodejs.org/en/docs/latest/api/": { title: "API", url: final, finalUrl: final, content: DOC_BODY, contentType: "text/html" },
    "https://nodejs.org/zh-cn/docs/latest/api/": { title: "API", url: final, finalUrl: final, content: DOC_BODY, contentType: "text/html" },
  });
  // 关闭自适应轮次，只观察“同一次分析步骤”内的重定向去重。
  const result = await executorWith(task, tools, { maxSources: 4 }).start(task.taskId);
  const analyses = Object.values(result.sourceAnalyses || {});
  const done = analyses.filter((row) => row.status === "done").length;
  const skipped = analyses.filter((row) => row.reason === "duplicate_url").length;
  assert.equal(done, 1);
  assert.equal(skipped, 1);
});

// ---------- E5–E8（P1.6-E-C）：深链采纳后的双轨身份 ----------

test("E5 深链采纳后保留历史 id，并生成基于深链的 canonicalSourceId", async () => {
  clearHtmlCache();
  primeHtmlCache(HOMEPAGE, htmlOf([["/docs/latest/api/", "API 文档"]], { extra: "<p>导航</p>" }));
  const tools = makeTools({
    [HOMEPAGE]: { title: "Node.js", url: HOMEPAGE, finalUrl: HOMEPAGE, content: "Node.js 官网导航与下载入口", contentType: "text/html" },
    "https://nodejs.org/docs/latest/api/": { title: "Node.js API 文档", url: "https://nodejs.org/docs/latest/api/", finalUrl: "https://nodejs.org/docs/latest/api/", content: DOC_BODY, contentType: "text/html" },
  });
  const result = await executorWith(makeTask(), tools, { adaptive: true, maxSources: 4 }).start("research_deeplink");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.equal(web.id, HOMEPAGE);
  assert.equal(web.deepLinkUrl, "https://nodejs.org/docs/latest/api/");
  assert.equal(web.url, "https://nodejs.org/docs/latest/api/");
  assert.equal(web.canonicalSourceId, canonicalSourceIdOf("https://nodejs.org/docs/latest/api/").canonicalSourceId);
  assert.equal(web.canonicalSourceIdStatus, "resolved");
  assert.equal(web.identityVersion, 1);
  assert.ok(!web.canonicalSourceId || web.canonicalSourceId !== canonicalSourceIdOf(HOMEPAGE).canonicalSourceId);
});

test("E6 未采纳深链时身份仍基于首页，deepLinkUrl 为空", async () => {
  clearHtmlCache();
  primeHtmlCache(HOMEPAGE, htmlOf([["/about", "关于我们"], ["/pricing", "定价"]]));
  const tools = makeTools({
    [HOMEPAGE]: { title: "Node.js", url: HOMEPAGE, finalUrl: HOMEPAGE, content: "导航页", contentType: "text/html" },
  });
  const result = await executorWith(makeTask(), tools, { adaptive: true, maxSources: 4 }).start("research_deeplink");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.equal(web.deepLinkUrl, "");
  assert.equal(web.canonicalSourceIdStatus, "resolved");
  assert.equal(web.canonicalSourceId, canonicalSourceIdOf(HOMEPAGE).canonicalSourceId);
});

test("E7 只采纳合格深链，被拒绝的候选不会获得身份", async () => {
  clearHtmlCache();
  primeHtmlCache(HOMEPAGE, htmlOf([
    ["/docs/latest/api/", "API 文档"],
    ["/blog/release/v26.13.1", "Release v26"],
  ]));
  const tools = makeTools({
    [HOMEPAGE]: { title: "Node.js", url: HOMEPAGE, finalUrl: HOMEPAGE, content: "导航页", contentType: "text/html" },
    "https://nodejs.org/blog/release/v26.13.1": { title: "Release v26", url: "https://nodejs.org/blog/release/v26.13.1", finalUrl: "https://nodejs.org/blog/release/v26.13.1", content: `Release notes. ${DOC_BODY}`, contentType: "text/html" },
  });
  const result = await executorWith(makeTask(), tools, { adaptive: true, maxSources: 4 }).start("research_deeplink");
  const web = result.sources.find((source) => source.sourceProvider === "web");
  assert.ok(web.discovery.rejected.length >= 1);
  assert.equal(web.deepLinkUrl, "https://nodejs.org/blog/release/v26.13.1");
  assert.equal(web.canonicalSourceId, canonicalSourceIdOf("https://nodejs.org/blog/release/v26.13.1").canonicalSourceId);
});

test("E8 首页与深链身份不同（不会把首页身份赋给深链）", () => {
  const home = resolveSourceIdentity({ url: HOMEPAGE });
  const deep = resolveSourceIdentity({ url: "https://nodejs.org/docs/latest/api/" });
  assert.notEqual(home.canonicalSourceId, deep.canonicalSourceId);
  assert.match(deep.canonicalSourceId, /^src_[0-9a-f]{16}$/);
});

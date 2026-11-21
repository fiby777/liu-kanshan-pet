import { createZhihuCli, ZhihuError } from "./cli.js";
import { contentToSearchItem, dedupeZhihuContents, normalizeText, normalizeZhihuContent } from "./content.js";
import { createZhihuStore } from "./store.js";
import { parseZhihuUrl } from "./url.js";

export const ZHIHU_TOOL_NAMES = Object.freeze([
  "zhihu_search",
  "zhihu_get_hot_list",
  "zhihu_get_question",
  "zhihu_get_answer",
  "zhihu_get_article",
  "zhihu_get_current_page",
  "zhihu_normalize_content",
  "zhihu_get_content_source",
]);

function normalizeSearchType(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("answer")) return "answer";
  if (text.includes("article") || text.includes("post")) return "article";
  if (text.includes("question")) return "question";
  return "unknown";
}

function mapCliSearchItem(item, fetchedAt, now) {
  const contentType = normalizeSearchType(item?.ContentType || item?.Type || "");
  const url = String(item?.Url || item?.url || "");
  const parsed = parseZhihuUrl(url);
  const contentId = String(item?.ContentID || item?.ContentToken || parsed.contentId || "");
  return normalizeZhihuContent({
    contentType: contentType === "unknown" ? parsed.contentType : contentType,
    contentId: contentId || parsed.contentId,
    questionId: parsed.questionId,
    title: item?.Title || "",
    content: item?.ContentText || "",
    snippet: item?.ContentText || "",
    author: item?.AuthorName || "",
    authorId: item?.AuthorSignature || "",
    url,
    voteCount: item?.VoteUpCount,
    commentCount: item?.CommentCount,
    publishedAt: item?.CreateTime,
    updatedAt: item?.EditTime,
    verified: false,
  }, { sourceMethod: "official_api", now });
}

function mapHotItem(item, index, fetchedAt, now) {
  const url = String(item?.Url || "");
  const parsed = parseZhihuUrl(url);
  return normalizeZhihuContent({
    contentType: parsed.contentType || "question",
    contentId: parsed.contentId,
    questionId: parsed.questionId,
    title: item?.Title || "",
    content: item?.Summary || "",
    snippet: item?.Summary || "",
    url,
    rank: index + 1,
    verified: false,
  }, { sourceMethod: "official_api", now });
}

function mapQuestionAnswer(item, questionId, fetchedAt, now) {
  const url = String(item?.Url || item?.url || "");
  const parsed = parseZhihuUrl(url);
  return normalizeZhihuContent({
    contentType: "answer",
    contentId: parsed.contentId || item?.ContentToken,
    questionId,
    title: "",
    content: "",
    snippet: item?.Summary || "",
    url,
    verified: false,
  }, { sourceMethod: "official_api", now });
}

export function createZhihuService(options = {}) {
  const cli = options.cli || createZhihuCli(options);
  const store = options.store || createZhihuStore({
    filePath: options.cacheFile,
    logger: options.logger,
    ttlMs: options.ttlMs,
  });
  const logger = options.logger || null;
  const now = options.now || (() => new Date());

  async function search({ query, count = 5, scope = "zhihu", signal } = {}) {
    const q = normalizeText(query, 200);
    if (!q) throw new ZhihuError("ZHIHU_INVALID_QUERY", "搜索关键词不能为空");
    if (scope === "global") {
      // 全网搜索不属于知乎内容结构；由工具层保留旧格式，不伪装成知乎来源。
      throw new ZhihuError("ZHIHU_UNSUPPORTED_SCOPE", "当前统一知识接口只支持知乎站内搜索");
    }
    const json = await cli.searchZhihu({ query: q, count, signal });
    const fetchedAt = now().toISOString();
    const rawItems = Array.isArray(json?.Data?.Items) ? json.Data.Items : [];
    const mapped = rawItems.map((item) => mapCliSearchItem(item, fetchedAt, now()));
    const withCache = [];
    for (const item of mapped) {
      const cached = await store.findByUrl(item.url);
      withCache.push(cached ? dedupeZhihuContents([cached, item])[0] : item);
    }
    const items = dedupeZhihuContents(withCache);
    await store.upsertMany(items);
    return {
      query: q,
      scope: "zhihu",
      items: items.map(contentToSearchItem),
      contents: items,
      total: items.length,
      hasMore: Boolean(json?.Data?.HasMore),
      searchHashId: normalizeText(json?.Data?.SearchHashId, 80),
      sourceMethod: "official_api",
      fetchedAt,
    };
  }

  async function hot({ limit = 10, signal } = {}) {
    const json = await cli.hot({ limit, signal });
    const fetchedAt = now().toISOString();
    const rawItems = Array.isArray(json?.Data?.Items) ? json.Data.Items : [];
    const contents = dedupeZhihuContents(rawItems.slice(0, limit).map((item, index) => mapHotItem(item, index, fetchedAt, now())));
    await store.upsertMany(contents);
    return {
      items: contents.map((item, index) => ({ ...contentToSearchItem(item), rank: index + 1 })),
      contents,
      total: contents.length,
      sourceMethod: "official_api",
      fetchedAt,
    };
  }

  async function getQuestion({ url, id, limit = 10, offset = 0, signal } = {}) {
    const questionUrl = url || (id ? `https://www.zhihu.com/question/${id}` : "");
    const parsed = parseZhihuUrl(questionUrl);
    if (!parsed.ok || (parsed.contentType !== "question" && parsed.contentType !== "answer")) {
      throw new ZhihuError("ZHIHU_INVALID_URL", "需要知乎问题链接");
    }
    const questionId = parsed.questionId || parsed.contentId;
    const json = await cli.questionAnswers({ questionUrl: `https://www.zhihu.com/question/${questionId}`, limit, offset, signal });
    const fetchedAt = now().toISOString();
    const rawItems = Array.isArray(json?.Data?.Items) ? json.Data.Items : [];
    const contents = dedupeZhihuContents(rawItems.map((item) => mapQuestionAnswer(item, questionId, fetchedAt, now())));
    await store.upsertMany(contents);
    return {
      question: {
        contentType: "question",
        contentId: questionId,
        questionId,
        title: "",
        url: `https://www.zhihu.com/question/${questionId}`,
        contentAvailable: false,
        note: "开放能力只返回问题下回答摘要，不返回问题全文或回答全文。",
      },
      answers: contents.map((item) => ({ ...contentToSearchItem(item), summaryOnly: true })),
      contents,
      total: contents.length,
      paging: json?.Data?.Paging || null,
      sourceMethod: "official_api",
      fetchedAt,
    };
  }

  async function resolve({ url } = {}) {
    const parsed = parseZhihuUrl(url);
    if (!parsed.ok) throw new ZhihuError(parsed.code, parsed.message);
    return parsed;
  }

  async function getContent({ url } = {}) {
    const parsed = parseZhihuUrl(url);
    if (!parsed.ok) throw new ZhihuError(parsed.code, parsed.message);
    const cached = await store.findByUrl(parsed.canonicalUrl);
    if (!cached) {
      throw new ZhihuError(
        "ZHIHU_CONTENT_REQUIRES_PAGE",
        "该内容未缓存。请在浏览器打开页面并使用页面辅助读取，或使用官方搜索摘要。",
        { url: parsed.canonicalUrl, contentType: parsed.contentType }
      );
    }
    return cached;
  }

  /** 页面辅助读取完成后写入缓存；归属不一致时拒绝。 */
  async function cachePage(page = {}) {
    const parsed = parseZhihuUrl(page.url);
    const content = normalizeText(page.content, 200000);
    if (!content) throw new ZhihuError("ZHIHU_EMPTY_CONTENT", "页面正文为空，未缓存");
    if (!parsed.ok) throw new ZhihuError(parsed.code, parsed.message);
    const providedType = String(page.content_type || page.contentType || "").trim();
    if (providedType && providedType !== "generic_text" && providedType !== parsed.contentType) {
      throw new ZhihuError("ZHIHU_TARGET_ID_MISMATCH", "页面内容类型与 URL 不一致，拒绝缓存");
    }
    const contentId = parsed.contentId;
    const item = normalizeZhihuContent({
      contentType: parsed.contentType,
      contentId,
      questionId: parsed.questionId,
      title: page.title,
      author: page.author,
      content,
      url: parsed.canonicalUrl,
      sections: page.sections,
      verified: true,
    }, { sourceMethod: page.selected_text ? "manual_selection" : "page_dom" });
    await store.upsertMany([item]);
    return item;
  }

  return {
    cli,
    store,
    search,
    hot,
    getQuestion,
    resolve,
    getContent,
    cachePage,
    normalize: (raw, opts) => normalizeZhihuContent(raw, opts),
    sourceOf: (item) => item?.provenance || null,
    listCached: (limit) => store.list(limit),
  };
}

export { ZhihuError };

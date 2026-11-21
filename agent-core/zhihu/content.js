import { createHash } from "node:crypto";

import { canonicalZhihuUrl, normalizeZhihuUrl, parseZhihuUrl } from "./url.js";

export const ZHIHU_CONTENT_VERSION = 1;

export const SOURCE_METHODS = Object.freeze([
  "official_api",
  "page_dom",
  "manual_selection",
  "user_provided",
  "mock_data",
]);

const TYPE_MAP = Object.freeze({
  answer: "answer",
  article: "article",
  question: "question",
  pin: "pin",
  video: "video",
  zvideo: "video",
});

const SOURCE_RANK = Object.freeze({
  mock_data: 0,
  user_provided: 1,
  manual_selection: 2,
  official_api: 3,
  page_dom: 4,
});

export function normalizeText(value, max = 20000) {
  if (value === undefined || value === null) return "";
  return String(value)
    .replace(/\r\n?/g, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

function toIso(value) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "number") {
    const ms = value > 100000000000 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeType(value) {
  return TYPE_MAP[String(value || "").trim().toLowerCase()] || "";
}

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function hashZhihuContent({ title = "", content = "", url = "" } = {}) {
  return createHash("sha256")
    .update(`${normalizeZhihuUrl(url)}\n${normalizeText(title, 500)}\n${normalizeText(content, 200000)}`)
    .digest("hex");
}

/** 统一搜索、热榜、页面提取、手动选区到同一个 ZhihuContent 结构。 */
export function normalizeZhihuContent(raw = {}, { sourceMethod = "official_api", urlFallback = "", now = new Date() } = {}) {
  const parsed = parseZhihuUrl(raw.url || urlFallback);
  const contentType = normalizeType(raw.contentType || raw.content_type || parsed.contentType || "");
  const contentId = String(raw.contentId || raw.content_id || parsed.contentId || "").trim();
  const questionId = String(raw.questionId || raw.question_id || parsed.questionId || "").trim();
  const url = parsed.ok
    ? parsed.canonicalUrl
    : canonicalZhihuUrl({ contentType, contentId, questionId }) || normalizeZhihuUrl(raw.url || urlFallback);
  const title = normalizeText(raw.title, 300);
  const content = normalizeText(raw.content || raw.ContentText || raw.text, 200000);
  const snippet = normalizeText(raw.snippet || raw.summary || raw.ContentText || content, 500);
  const authorName = normalizeText(raw.author?.name || raw.author || raw.AuthorName || "", 120);
  const authorId = normalizeText(raw.author?.id || raw.AuthorSignature || "", 120) || null;
  const createdAt = toIso(raw.metadata?.publishedAt || raw.publishedAt || raw.CreateTime || raw.created_at);
  const updatedAt = toIso(raw.metadata?.updatedAt || raw.updatedAt || raw.EditTime || raw.updated_at);
  const fetchedAt = toIso(now) || new Date().toISOString();
  const contentHash = hashZhihuContent({ title, content: content || snippet, url });
  const id = contentId ? `${contentType || "content"}:${contentId}` : contentHash.slice(0, 24);
  const verified = raw.verified === true || raw.contentVerified === true;

  return {
    id,
    source: "zhihu",
    contentType: contentType || "unknown",
    contentId,
    questionId,
    title,
    content,
    snippet,
    author: { name: authorName, id: authorId },
    url,
    metadata: {
      publishedAt: createdAt,
      updatedAt,
      voteCount: asNumber(raw.metadata?.voteCount ?? raw.voteCount ?? raw.VoteUpCount),
      commentCount: asNumber(raw.metadata?.commentCount ?? raw.commentCount ?? raw.CommentCount),
      rank: asNumber(raw.rank ?? raw.metadata?.rank),
    },
    provenance: {
      sourceMethod: SOURCE_METHODS.includes(sourceMethod) ? sourceMethod : "unknown",
      sourceUrl: url,
      fetchedAt,
      contentVerified: verified,
    },
    contentHash,
    sections: Array.isArray(raw.sections) ? raw.sections.slice(0, 60).map((section) => ({
      title: normalizeText(section?.title, 200),
      content: normalizeText(section?.content, 50000),
      level: Number.isInteger(section?.level) ? section.level : null,
    })) : [],
    version: ZHIHU_CONTENT_VERSION,
  };
}

export function contentKey(item) {
  if (item?.contentType && item?.contentId) return `${item.contentType}:${item.contentId}`;
  if (item?.url) return `url:${normalizeZhihuUrl(item.url)}`;
  return `hash:${item?.contentHash || ""}`;
}

/**
 * 同一内容从官方搜索与页面 DOM 获取时合并成一条：
 * - 正文优先 page_dom/manual_selection，元数据优先 official_api；
 * - 来源方法保留为 provenance.sourceMethods；
 * - 不把相似但 answerId 不同的回答合并。
 */
export function dedupeZhihuContents(items = []) {
  const map = new Map();
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const normalized = normalizeZhihuContent(item, {
      sourceMethod: item.provenance?.sourceMethod || "official_api",
      urlFallback: item.url,
    });
    const key = contentKey(normalized);
    const existing = map.get(key);
    if (!existing) {
      normalized.provenance.sourceMethods = [normalized.provenance.sourceMethod];
      map.set(key, normalized);
      continue;
    }
    const preferNewBody = (SOURCE_RANK[normalized.provenance.sourceMethod] || 0) >
      (SOURCE_RANK[existing.provenance.sourceMethod] || 0);
    const methods = new Set([
      ...(existing.provenance.sourceMethods || [existing.provenance.sourceMethod]),
      ...(normalized.provenance.sourceMethods || [normalized.provenance.sourceMethod]),
    ]);
    const merged = {
      ...existing,
      title: existing.title || normalized.title,
      content: preferNewBody && normalized.content ? normalized.content : (existing.content || normalized.content),
      snippet: existing.snippet || normalized.snippet,
      author: existing.author?.name ? existing.author : normalized.author,
      metadata: {
        ...existing.metadata,
        publishedAt: existing.metadata.publishedAt || normalized.metadata.publishedAt,
        updatedAt: existing.metadata.updatedAt || normalized.metadata.updatedAt,
        voteCount: existing.metadata.voteCount ?? normalized.metadata.voteCount,
        commentCount: existing.metadata.commentCount ?? normalized.metadata.commentCount,
        rank: existing.metadata.rank ?? normalized.metadata.rank,
      },
      provenance: {
        ...existing.provenance,
        sourceMethod: preferNewBody ? normalized.provenance.sourceMethod : existing.provenance.sourceMethod,
        sourceMethods: [...methods],
        contentVerified: existing.provenance.contentVerified || normalized.provenance.contentVerified,
        fetchedAt: normalized.provenance.fetchedAt || existing.provenance.fetchedAt,
      },
    };
    map.set(key, merged);
  }
  return [...map.values()];
}

export function contentStatusOf(item) {
  const method = item?.provenance?.sourceMethod || "";
  const content = normalizeText(item?.content, 200000);
  if (!content && !normalizeText(item?.snippet, 500)) return "FAILED";
  if (!content) return "SUMMARY_ONLY";
  if (method === "page_dom" || method === "manual_selection" || method === "user_provided") {
    return item?.provenance?.contentVerified === true ? "FULL_TEXT" : "PARTIAL_TEXT";
  }
  return "PARTIAL_TEXT";
}

/**
 * 搜索/热榜结果是展示层数据，同时携带正文可用性，供研究执行器判断能否做原文分析。
 * official_api 返回的 ContentText 可能只是检索片段，必须标为 PARTIAL_TEXT，不能冒充全文。
 */
export function contentToSearchItem(item) {
  const status = contentStatusOf(item);
  const content = normalizeText(item.content, 12000);
  const truncated = item.provenance.sourceMethod === "official_api" || content.length >= 12000;
  return {
    contentType: item.contentType,
    contentId: item.contentId,
    title: item.title,
    snippet: item.snippet,
    summary: item.snippet,
    content,
    contentStatus: status,
    contentOrigin: item.provenance.sourceMethod,
    contentLength: normalizeText(item.content, 200000).length || normalizeText(item.snippet, 500).length,
    isTruncated: truncated,
    extractionMethod: item.provenance.sourceMethod === "official_api" ? "official_search_content" : "page_dom_visible_text",
    extractionTime: item.provenance.fetchedAt,
    extractionError: "",
    author: item.author.name,
    url: item.url,
    publishedAt: item.metadata.publishedAt,
    fetchedAt: item.provenance.fetchedAt,
    sourceMethod: item.provenance.sourceMethod,
    contentHash: item.contentHash,
  };
}

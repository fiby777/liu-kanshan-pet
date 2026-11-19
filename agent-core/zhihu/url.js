const ZHIHU_HOSTS = new Set(["www.zhihu.com", "zhihu.com", "zhuanlan.zhihu.com"]);

const CONTENT_TYPE_LABELS = Object.freeze({
  question: "问题",
  answer: "回答",
  article: "专栏文章",
  pin: "想法",
  video: "视频",
});

const TRACKING_KEYS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "share_code",
  "utm_psn",
  "utm_id",
]);

function asId(value) {
  const text = String(value ?? "").trim();
  return /^\d{1,30}$/.test(text) ? text : "";
}

/** 解析知乎 URL，并返回内容类型、内容 ID、问题 ID 与规范 URL。 */
export function parseZhihuUrl(input) {
  let url;
  try {
    url = new URL(String(input || "").trim());
  } catch {
    return { ok: false, code: "INVALID_URL", message: "不是合法 URL" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, code: "INVALID_URL", message: "仅支持 http/https 知乎链接" };
  }
  if (!ZHIHU_HOSTS.has(url.hostname)) {
    return { ok: false, code: "NOT_ZHIHU_URL", message: "不是知乎链接" };
  }

  const parts = url.pathname.split("/").filter(Boolean);
  let contentType = "";
  let contentId = "";
  let questionId = "";

  if (parts[0] === "question" && asId(parts[1])) {
    questionId = asId(parts[1]);
    if (parts[2] === "answer" && asId(parts[3])) {
      contentType = "answer";
      contentId = asId(parts[3]);
    } else {
      contentType = "question";
      contentId = questionId;
    }
  } else if ((parts[0] === "p" || (url.hostname === "zhuanlan.zhihu.com" && parts[0] === "p")) && asId(parts[1])) {
    contentType = "article";
    contentId = asId(parts[1]);
  } else if (parts[0] === "pin" && asId(parts[1])) {
    contentType = "pin";
    contentId = asId(parts[1]);
  } else if (parts[0] === "zvideo" && asId(parts[1])) {
    contentType = "video";
    contentId = asId(parts[1]);
  }

  if (!contentType || !contentId) {
    return { ok: false, code: "UNSUPPORTED_ZHIHU_URL", message: "不支持的知乎页面类型" };
  }

  const canonical = canonicalZhihuUrl({ contentType, contentId, questionId });
  return {
    ok: true,
    contentType,
    contentId,
    questionId,
    canonicalUrl: canonical,
    typeLabel: CONTENT_TYPE_LABELS[contentType] || "知乎内容",
  };
}

/** 去掉追踪参数并生成稳定链接。 */
export function canonicalZhihuUrl({ contentType, contentId, questionId = "" } = {}) {
  if (contentType === "answer" && questionId && contentId) {
    return `https://www.zhihu.com/question/${questionId}/answer/${contentId}`;
  }
  if (contentType === "question" && contentId) {
    return `https://www.zhihu.com/question/${contentId}`;
  }
  if (contentType === "article" && contentId) {
    return `https://zhuanlan.zhihu.com/p/${contentId}`;
  }
  if (contentType === "pin" && contentId) {
    return `https://www.zhihu.com/pin/${contentId}`;
  }
  if (contentType === "video" && contentId) {
    return `https://www.zhihu.com/zvideo/${contentId}`;
  }
  return "";
}

export function normalizeZhihuUrl(input) {
  const parsed = parseZhihuUrl(input);
  if (parsed.ok) return parsed.canonicalUrl;
  try {
    const url = new URL(String(input || "").trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_KEYS.has(key) || key.startsWith("utm_")) url.searchParams.delete(key);
    }
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

export function isValidContentId(value) {
  return Boolean(asId(value));
}

export { CONTENT_TYPE_LABELS, TRACKING_KEYS };

/**
 * 阶段四十 P1.6-B3：来源分类与“是否可用于证据分析”的判定。
 *
 * 三个概念必须分开，不能互相替代：
 *   1) contentStatus（FULL_TEXT / PARTIAL_TEXT / SUMMARY_ONLY）：只表示正文完整度；
 *   2) sourceType（official / documentation / community / commercial / …）：发布主体性质；
 *   3) contentKind（dictionary / encyclopedia / navigation / homepage / official_doc / paper /
 *      product / video / article / unknown）：页面内容形态。
 * 主题相关性由 `web/relevance.js` 判定（B2），本模块只负责把三者拼起来给出
 * “能不能进正常证据分析”的结论，并给出可解释的原因。
 *
 * 不按域名一刀切：所有判断都基于标题、路径结构、正文特征；域名只作为弱信号参与
 * 官方/文档类判定，从不单独决定“拒绝”。
 */

import { evaluateRelevance } from "../web/relevance.js";

export const CONTENT_KIND_VERSION = "content-kind-1.0";

export const CONTENT_KINDS = [
  "dictionary",
  "encyclopedia",
  "navigation",
  "homepage",
  "official_doc",
  "paper",
  "product",
  "video",
  "forum_answer",
  "article",
  "unknown",
];

export const CONTENT_KIND_LABELS = {
  dictionary: "词典",
  encyclopedia: "百科",
  navigation: "导航/工具集",
  homepage: "站点首页",
  official_doc: "官方文档",
  paper: "论文/研究报告",
  product: "产品/商品页",
  video: "视频页",
  forum_answer: "问答/论坛",
  article: "文章",
  unknown: "未知",
};

const DICTIONARY_TITLE = /(词典|字典|翻译|释义|汉英|英汉|dictionary|translation)/i;
const DICTIONARY_BODY = /(释义|词义|读音|例句|词性|拼音|翻译[:：])/;
const ENCYCLOPEDIA_TITLE = /(百科|词条|维基|encyclopedia|wiki)/i;
const NAVIGATION_TITLE = /(导航|网址大全|工具集|合集|目录|排行榜|聚合|toolbox|directory)/i;
const OFFICIAL_DOC_TITLE = /(文档|手册|指南|参考|documentation|reference|manual|guide)/i;
const PAPER_TITLE = /(论文|研究|白皮书|报告|preprint|arxiv|paper|survey|综述)/i;
const PRODUCT_TITLE = /(购买|价格|官方商城|旗舰店|buy now|price)/i;
const VIDEO_TITLE = /(视频|video|直播|课程回放)/i;

function pathOf(url) {
  try {
    return new URL(url).pathname.toLowerCase();
  } catch {
    return "";
  }
}

/** 首页：路径为空或 /index.html 等（与 executor 的 isHomepageUrl 语义一致）。 */
export function isHomepage(url) {
  const path = pathOf(url).replace(/\/+$/, "");
  return path === "" || path === "/index.html" || path === "/index.htm" || path === "/default.html";
}

function linkDensity(text) {
  if (!text) return 0;
  const urls = (text.match(/https?:\/\//g) || []).length;
  const chars = Math.max(1, text.length);
  return (urls * 40) / chars;
}

/**
 * 判断页面内容形态。只看标题、路径、正文结构，不看域名清单。
 * @returns {{kind: string, confidence: number, signals: string[]}}
 */
export function classifyContentKind({ url = "", title = "", content = "" } = {}) {
  const path = pathOf(url);
  const body = String(content || "");
  const text = body.slice(0, 4000);
  const signals = [];

  if (isHomepage(url)) {
    return { kind: "homepage", confidence: 0.9, signals: ["path_is_root"] };
  }

  if (DICTIONARY_TITLE.test(title) || /^\s*(释义|词义|读音)/.test(text)) {
    const bodyHit = DICTIONARY_BODY.test(text);
    signals.push(DICTIONARY_TITLE.test(title) ? "title_dictionary" : "body_definition");
    if (bodyHit) signals.push("body_dictionary_marks");
    return { kind: "dictionary", confidence: bodyHit ? 0.85 : 0.7, signals };
  }

  if (ENCYCLOPEDIA_TITLE.test(title) || /\/wiki\/|\/item\//.test(path)) {
    signals.push(ENCYCLOPEDIA_TITLE.test(title) ? "title_encyclopedia" : "path_encyclopedia");
    return { kind: "encyclopedia", confidence: 0.75, signals };
  }

  if (NAVIGATION_TITLE.test(title) || path.includes("/search") || linkDensity(text) > 0.12) {
    if (NAVIGATION_TITLE.test(title)) signals.push("title_navigation");
    if (path.includes("/search")) signals.push("path_search");
    if (linkDensity(text) > 0.12) signals.push("high_link_density");
    return { kind: "navigation", confidence: signals.length >= 2 ? 0.8 : 0.6, signals };
  }

  if (VIDEO_TITLE.test(title) || /\/video|\/watch|\/v\//.test(path)) {
    signals.push(VIDEO_TITLE.test(title) ? "title_video" : "path_video");
    return { kind: "video", confidence: 0.7, signals };
  }

  if (PAPER_TITLE.test(title) && /(摘要|abstract|参考文献|references|doi)/i.test(text)) {
    signals.push("title_paper", "body_paper_structure");
    return { kind: "paper", confidence: 0.8, signals };
  }

  if (PRODUCT_TITLE.test(title) || /\/product|\/goods|\/item\//.test(path)) {
    signals.push(PRODUCT_TITLE.test(title) ? "title_product" : "path_product");
    return { kind: "product", confidence: 0.65, signals };
  }

  if (OFFICIAL_DOC_TITLE.test(title) || /\/docs?\/|\/manual|\/reference|\/api\//.test(path)) {
    if (OFFICIAL_DOC_TITLE.test(title)) signals.push("title_documentation");
    if (/\/docs?\/|\/manual|\/reference|\/api\//.test(path)) signals.push("path_documentation");
    return { kind: "official_doc", confidence: signals.length >= 2 ? 0.85 : 0.7, signals };
  }

  if (/(回答|问答|论坛|讨论|comment|answer)/i.test(title) || /\/question\/|\/answers?\//.test(path)) {
    signals.push("title_or_path_qa");
    return { kind: "forum_answer", confidence: 0.65, signals };
  }

  if (body.length >= 800) {
    return { kind: "article", confidence: 0.6, signals: ["long_body"] };
  }

  return { kind: "unknown", confidence: 0.3, signals: ["insufficient_signals"] };
}

/**
 * 结合相关性、内容形态与正文完整度，判断来源能否进入正常证据分析。
 * 返回的 `reason` 一律可解释；`degrade` 不等于垃圾，只是“不作强证据”。
 */
/**
 * Stage 41 第四阶段：把“能否逐字引用”与“是否与主题相关”解耦。
 * - quoteEligible：只要正文完整、形态可引用、长度足够，就允许逐字引用（不看相关性）。
 * - citationAllowed：在 quoteEligible 基础上再要求相关性不是 reject/uncertain（degrade 仍可引用但要标注）。
 * 原有 evidenceEligible 语义保持不变（严格：低相关即不合格），供历史报告与既有闸门继续使用。
 */
export function evaluateQuoteEligibility({ contentStatus = "", contentKind = "unknown", contentLength = 0 } = {}) {
  if (contentStatus === "SUMMARY_ONLY") return { eligible: false, reason: "summary_only" };
  if (contentStatus === "FAILED") return { eligible: false, reason: "content_failed" };
  if (["dictionary", "encyclopedia", "navigation", "homepage"].includes(contentKind)) {
    return { eligible: false, reason: `content_kind_${contentKind}` };
  }
  if (!(Number(contentLength) > 0)) return { eligible: false, reason: "content_unavailable" };
  if (Number(contentLength) < 200) return { eligible: false, reason: "too_short" };
  return { eligible: true, reason: "ok" };
}

export function evaluateEvidenceEligibility({ contentStatus = "", contentKind = "unknown", relevance = null, contentLength = 0 } = {}) {
  if (!relevance) return { eligible: false, reason: "relevance_unavailable" };
  if (relevance.verdict === "reject") return { eligible: false, reason: "irrelevant" };
  if (relevance.verdict === "uncertain") return { eligible: false, reason: "relevance_uncertain" };
  if (relevance.verdict === "degrade") return { eligible: false, reason: "low_relevance" };
  if (["dictionary", "encyclopedia", "navigation", "homepage"].includes(contentKind)) {
    return { eligible: false, reason: `content_kind_${contentKind}` };
  }
  if (contentStatus === "SUMMARY_ONLY") return { eligible: false, reason: "summary_only" };
  if (contentStatus === "FAILED") return { eligible: false, reason: "content_failed" };
  if (Number(contentLength) > 0 && Number(contentLength) < 200) return { eligible: false, reason: "too_short" };
  return { eligible: true, reason: "ok" };
}

/**
 * 一次算齐：内容形态 + 相关性 + 证据资格 + 来源类型（由调用方传入已有的 classifySourceType 结果）。
 * 保持纯函数，方便单测；不改动入参。
 */
export function analyzeSource({
  url = "",
  title = "",
  content = "",
  contentStatus = "",
  sourceType = "unknown",
  topic = "",
  question = "",
  query = "",
} = {}) {
  const kind = classifyContentKind({ url, title, content });
  const relevance = content
    ? evaluateRelevance({ topic, question, query, title, snippet: "", url, body: content })
    : evaluateRelevance({ topic, question, query, title, snippet: "", url });
  const eligibility = evaluateEvidenceEligibility({
    contentStatus,
    contentKind: kind.kind,
    relevance,
    contentLength: content.length,
  });
  const quote = evaluateQuoteEligibility({ contentStatus, contentKind: kind.kind, contentLength: content.length });
  const citationAllowed = quote.eligible && ["accept", "degrade"].includes(relevance.verdict);
  const quoteReason = !quote.eligible
    ? quote.reason
    : relevance.verdict === "reject"
      ? "irrelevant"
      : relevance.verdict === "uncertain"
        ? "relevance_uncertain"
        : relevance.verdict === "degrade"
          ? "low_relevance"
          : "ok";
  return {
    version: CONTENT_KIND_VERSION,
    contentKind: kind.kind,
    contentKindLabel: CONTENT_KIND_LABELS[kind.kind],
    contentKindConfidence: kind.confidence,
    contentKindSignals: kind.signals,
    sourceType,
    contentStatus,
    relevance,
    evidenceEligible: eligibility.eligible,
    eligibilityReason: eligibility.reason,
    quoteEligible: quote.eligible,
    citationAllowed,
    citationReason: quoteReason,
    relevanceVerdict: relevance.verdict,
  };
}
/**
 * P1.6-C P0：从已经抓取到的首页 HTML 中发现同域深链。
 *
 * 设计约束（见 docs/STAGE40_P1_6_C_A_DEEP_LINK_AUDIT.md）：
 * - 只解析真实存在的 `<a href>`，不执行脚本、不跟随 javascript:/mailto: 等。
 * - 不做递归：只解析传入的这份 HTML，候选页面里的链接不再展开。
 * - 只保留同域链接；跨域链接计入 externalCount，不返回。
 * - 评分只反映“路径/锚文本像不像文档、发布说明、文章”，不代表内容相关性；
 *   是否可用仍然由抓取、内容形态、主题相关性和证据验证决定。
 */

export const DEEP_LINK_VERSION = "deep-link-1.0";

const MAX_CANDIDATES = 20;
const MAX_RETURNED = 2;

// 路径词：越靠前权重越高。只做提示，不构成“内容有效”的证据。
const PATH_HINTS = [
  [/\/docs?\//i, 30, "docs"],
  [/\/documentation\//i, 30, "documentation"],
  [/\/api(\/|$)/i, 28, "api"],
  [/\/reference\//i, 24, "reference"],
  [/\/releases?\//i, 26, "release"],
  [/\/changelog\//i, 24, "changelog"],
  [/\/blog\//i, 20, "blog"],
  [/\/guides?\//i, 22, "guides"],
  [/\/tutorials?\//i, 22, "tutorials"],
  [/\/manual\//i, 20, "manual"],
  [/\/whitepaper\//i, 18, "whitepaper"],
  [/\/news\//i, 12, "news"],
  [/\/learn\//i, 14, "learn"],
];

// 这些路径几乎一定是导航、列表或账户页，不能当作“深层内容”。
const NOISE_PATTERNS = [
  [/^\/(login|signin|signup|register|account|cart|checkout)(\/|$)/i, "navigation"],
  [/^\/(search|tag|tags|category|categories|topics?)(\/|$)/i, "navigation"],
  [/^\/(about|contact|privacy|terms|cookie|cookies|legal)(\/|$)/i, "navigation"],
  [/^\/(pricing|download|downloads|install)(\/|$)/i, "navigation"],
  [/(\/page\/\d+|\/p\/\d+|\?page=\d+)/i, "pagination"],
];

const ANCHOR_HINTS = [
  [/文档|文档首页|文档中心|documentation|docs/i, 8],
  [/reference|api|接口/i, 6],
  [/release|发布说明|更新日志|changelog/i, 8],
  [/指南|教程|guide|tutorial/i, 6],
  [/blog|博客|news|新闻/i, 4],
];

const ENTITY_MAP = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(value) {
  return String(value || "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body) => {
      const key = String(body).toLowerCase();
      if (key.startsWith("#x")) {
        const code = Number.parseInt(key.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      if (key.startsWith("#")) {
        const code = Number.parseInt(key.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return ENTITY_MAP[key] ?? match;
    });
}

function stripTags(value) {
  return decodeEntities(String(value || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/** 域名等价的简单判断：`nodejs.org` 与 `www.nodejs.org` 视为同站，其他子域不算。 */
function sameSite(a, b) {
  const strip = (host) => String(host || "").toLowerCase().replace(/^www\./, "");
  return Boolean(a) && Boolean(b) && strip(a) === strip(b);
}

function safeUrl(value, base) {
  try {
    const url = base ? new URL(value, base) : new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

/**
 * 从 HTML 中提取同域深链候选。
 * @param {string} html 首页原始 HTML（只读）
 * @param {string} baseUrl 首页最终 URL（用于解析相对路径）
 * @param {{limit?:number,maxCandidates?:number}} options
 */
export function discoverDeepLinks(html, baseUrl, options = {}) {
  const limit = Math.min(MAX_RETURNED, Math.max(1, Number(options.limit) || MAX_RETURNED));
  const maxCandidates = Math.min(MAX_CANDIDATES, Math.max(1, Number(options.maxCandidates) || MAX_CANDIDATES));
  const base = safeUrl(baseUrl);
  const source = String(html || "");
  const result = {
    version: DEEP_LINK_VERSION,
    baseUrl: base ? base.toString() : "",
    totalLinks: 0,
    externalCount: 0,
    invalidCount: 0,
    duplicateCount: 0,
    noiseCount: 0,
    candidates: [],
  };
  if (!base || !source) return result;

  const anchorPattern = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  const seen = new Set();
  let match;
  while ((match = anchorPattern.exec(source))) {
    result.totalLinks += 1;
    if (result.totalLinks > 4000) break;
    const href = String(match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!href || href.startsWith("#") || /^(javascript|mailto|tel|data|file):/i.test(href)) {
      result.invalidCount += 1;
      continue;
    }
    const url = safeUrl(href, base);
    if (!url) {
      result.invalidCount += 1;
      continue;
    }
    if (!sameSite(url.hostname, base.hostname)) {
      result.externalCount += 1;
      continue;
    }
    if (url.pathname === base.pathname && url.search === base.search) {
      result.invalidCount += 1;
      continue;
    }
    const key = `${url.origin}${url.pathname}${url.search}`.replace(/\/+$/, "");
    if (seen.has(key)) {
      result.duplicateCount += 1;
      continue;
    }
    seen.add(key);

    const path = url.pathname.replace(/\/{2,}/g, "/");
    const anchorText = stripTags(match[4]).slice(0, 120);
    let score = 0;
    const reasons = [];
    let noise = "";
    for (const [pattern, reason] of NOISE_PATTERNS) {
      if (pattern.test(path)) {
        noise = reason;
        break;
      }
    }
    for (const [pattern, points, reason] of PATH_HINTS) {
      if (pattern.test(path)) {
        score += points;
        reasons.push(reason);
        break;
      }
    }
    if (anchorText) {
      for (const [pattern, points] of ANCHOR_HINTS) {
        if (pattern.test(anchorText)) {
          score += points;
          reasons.push("anchor_text");
          break;
        }
      }
    }
    // 过深的路径更像具体文章，轻微加分；首页下的单段路径不加分。
    const depth = path.split("/").filter(Boolean).length;
    if (depth >= 2) score += Math.min(6, depth);
    if (noise) {
      score = Math.max(0, score - 20);
      result.noiseCount += 1;
    }

    result.candidates.push({
      candidateUrl: url.toString(),
      path,
      anchorText,
      discoveryReason: noise ? `${noise}_link` : reasons.join("+") || "same_site_link",
      discoveryScore: score,
      noisy: Boolean(noise),
    });
  }

  result.candidates.sort((a, b) => b.discoveryScore - a.discoveryScore || a.path.length - b.path.length);
  result.candidates = result.candidates.slice(0, maxCandidates);
  result.returned = Math.min(limit, result.candidates.filter((row) => !row.noisy && row.discoveryScore > 0).length);
  result.top = result.candidates.filter((row) => !row.noisy && row.discoveryScore > 0).slice(0, limit);
  return result;
}
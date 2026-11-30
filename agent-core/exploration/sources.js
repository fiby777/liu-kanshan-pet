/**
 * 阶段四十 P0-3：跨来源（知乎 / Web）选择与来源类别标注。
 *
 * 这里只做可解释的规则判断：
 * - 来源类别基于 URL 域名和工具提供的元数据，不看标题是否“权威”；
 * - 来源类别不代表内容真实性，最终仍由 P0-1 的证据验证决定；
 * - 不在此处发起网络请求。
 */

export const SOURCE_CLASSIFICATION_VERSION = "source-classification-2.0";

export const SOURCE_TYPES = Object.freeze([
  "primary",
  "documentation",
  "personal",
  "official",
  "academic",
  "community",
  "user_experience",
  "news",
  "commercial",
  "unknown",
]);

export const SOURCE_PROVIDERS = Object.freeze(["zhihu", "web"]);

const SOURCE_TYPE_LABELS = Object.freeze({
  primary: "一手材料",
  documentation: "产品文档",
  personal: "个人发布",
  official: "官方来源",
  academic: "学术来源",
  community: "社区讨论",
  user_experience: "用户经验",
  news: "新闻媒体",
  commercial: "商业页面",
  unknown: "未知来源",
});

const DOMAIN_RULES = [
  ["primary", [
    "sec.gov", "europa.eu", "who.int", "un.org", "worldbank.org", "imf.org",
    "oecd.org", "stats.gov.cn", "nber.org",
  ]],
  ["documentation", [
    "docs.python.org", "nodejs.org", "react.dev", "vuejs.org", "kubernetes.io",
    "go.dev", "rust-lang.org", "postgresql.org", "redis.io", "docs.docker.com",
    "nginx.org", "typescriptlang.org", "docs.rs", "pkg.go.dev", "docs.npmjs.com",
    "helm.sh", "pytorch.org", "tensorflow.org", "docs.kernel.org", "kernel.org",
    "php.net", "docs.oracle.com", "docs.aws.amazon.com", "docs.gitlab.com",
    "docs.anthropic.com", "man7.org",
  ]],
  ["personal", [
    "substack.com", "medium.com", "github.io", "notion.site",
  ]],
  ["academic", [
    "arxiv.org", "doi.org", "pubmed.ncbi.nlm.nih.gov", "ncbi.nlm.nih.gov",
    "nature.com", "science.org", "ieee.org", "acm.org", "springer.com",
    "sciencedirect.com", "researchgate.net", "scholar.google.com",
    "edu.cn", "ac.uk", "edu",
  ]],
  ["official", [
    "gov.cn", "gov", "mil", "w3.org", "ietf.org", "iso.org", "unicode.org",
    "docs.microsoft.com", "learn.microsoft.com", "developer.mozilla.org",
    "developer.apple.com", "support.google.com", "nvidia.com", "amd.com",
    "intel.com", "openai.com", "anthropic.com", "deepseek.com", "zhipuai.cn",
    "ibm.com", "microsoft.com", "apple.com", "google.com", "google.cn",
    "developers.google.com", "cloud.google.com", "docs.github.com",
    "aws.amazon.com",
  ]],
  ["community", [
    "zhihu.com", "zhuanlan.zhihu.com", "reddit.com", "v2ex.com", "douban.com",
    "stackoverflow.com", "github.com", "linux.do", "hupu.com", "tieba.baidu.com",
  ]],
  ["news", [
    "xinhuanet.com", "people.com.cn", "thepaper.cn", "reuters.com", "bbc.com",
    "cnn.com", "nytimes.com", "bloomberg.com", "techcrunch.com", "36kr.com",
    "ithome.com", "cnbeta.com", "sina.com.cn", "163.com",
  ]],
  ["commercial", [
    "jd.com", "taobao.com", "tmall.com", "amazon.com", "amazon.cn",
    "pinduoduo.com", "suning.com", "ebay.com", "walmart.com", "dangdang.com",
    "ai-bot.cn",
  ]],
];

// contentKind → 来源类别兜底：只用于“域名规则无法识别”的情况，避免把官方文档页记成 unknown。
// 不根据标题或页面自述判断，只看抓取层已经给出的内容形态。
const CONTENT_KIND_FALLBACKS = Object.freeze({
  official_doc: "documentation",
  forum_answer: "community",
});

function hostOf(url) {
  try {
    const parsed = new URL(String(url || ""));
    if (!/^https?:$/i.test(parsed.protocol)) return "";
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function matchesDomain(host, suffix) {
  return host === suffix || host.endsWith("." + suffix);
}

export function classifySourceType({ url = "", provider = "", contentType = "" } = {}) {
  const host = hostOf(url);
  if (host) {
    for (const [type, domains] of DOMAIN_RULES) {
      if (domains.some((domain) => matchesDomain(host, domain))) {
        if (type === "community" && /^zhihu\.com$/.test(host) && /answer|article/i.test(contentType)) {
          return "user_experience";
        }
        return type;
      }
    }
  }
  if (provider === "zhihu") return "community";
  return "unknown";
}

/**
 * 来源分类（v2）：域名规则优先，识别不到时用 contentKind 兜底，并返回判定依据。
 * 分类只表达“来源形态”，不代表内容真实性；真实性仍由证据验证决定。
 */
export function classifySource({ url = "", provider = "", contentType = "", contentKind = "" } = {}) {
  // 先看域名规则本身（不受 provider 兜底影响），才能区分“域名命中”与“provider 兜底”。
  const byDomainOnly = classifySourceType({ url, contentType });
  if (byDomainOnly !== "unknown") {
    return { sourceType: byDomainOnly, sourceTypeEvidence: "domain", version: SOURCE_CLASSIFICATION_VERSION };
  }
  const fallback = CONTENT_KIND_FALLBACKS[String(contentKind || "").toLowerCase()];
  if (fallback) {
    return { sourceType: fallback, sourceTypeEvidence: "content_kind", version: SOURCE_CLASSIFICATION_VERSION };
  }
  if (provider === "zhihu") {
    return { sourceType: "community", sourceTypeEvidence: "provider", version: SOURCE_CLASSIFICATION_VERSION };
  }
  return { sourceType: "unknown", sourceTypeEvidence: "none", version: SOURCE_CLASSIFICATION_VERSION };
}

export function sourceTypeLabel(type) {
  return SOURCE_TYPE_LABELS[type] || SOURCE_TYPE_LABELS.unknown;
}

function textOf(...values) {
  return values.filter(Boolean).join(" ");
}

export function sourcePreferenceForGap(gap, researchType = {}) {
  if (gap?.blockedReason) {
    return { preferredSource: "blocked", reason: gap.blockedReason };
  }
  const queryText = textOf(
    gap?.description,
    ...(Array.isArray(gap?.queryCandidates) ? gap.queryCandidates : []),
  );
  if (/价格|报价|多少钱|price|售价|元|性价比/i.test(queryText)) {
    return {
      preferredSource: "blocked",
      reason: "价格需要实时电商/报价接口；当前公开搜索不能证明实时价格。",
    };
  }
  if (gap?.type === "unresolved_conflict") {
    return { preferredSource: "mixed", reason: "冲突需要社区观点与外部事实交叉核对。" };
  }
  if (/官方|规格|参数|标准|规范|政策|接口|文档|公告|版本|release|spec|documentation/i.test(queryText)) {
    return { preferredSource: "web", reason: "该缺口需要官方文档、规格或公告核实。" };
  }
  if (gap?.type === "missing_evidence" || gap?.type === "single_source") {
    return { preferredSource: "mixed", reason: "证据不足时需要扩展不同来源。" };
  }
  if (/体验|评价|讨论|社区|争议|不同观点|用户|口碑|对比|实际使用/i.test(queryText)) {
    return { preferredSource: "zhihu", reason: "该缺口适合社区讨论与用户经验。" };
  }
  if (/product|commodity|technology/i.test(String(researchType?.type || ""))) {
    return { preferredSource: "mixed", reason: "商品/技术主题需要参数与真实体验交叉核对。" };
  }
  return { preferredSource: "any", reason: "没有足够信息限定单一来源。" };
}

function providerFor(preference, round, index) {
  if (preference === "zhihu" || preference === "web") return preference;
  if (preference === "mixed") return (round + index) % 2 === 0 ? "web" : "zhihu";
  return index % 2 === 0 ? "zhihu" : "web";
}

function normalizeQuery(value) {
  const raw = String(value || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  // Search engines treat long natural-language sentences poorly; keep the first
  // meaningful clause and drop trailing editorial markers, without inventing terms.
  const firstClause = raw.split(/[。！？!?；;]/)[0].split(/[，,]/)[0].trim();
  const cleaned = firstClause
    .replace(/(不同观点|需要核实|证据不足|有待核实|主要原因|具体表现)$/g, "")
    .replace(/[：:]+$/g, "")
    .trim();
  return (cleaned || raw).slice(0, 60).trim();
}

/**
 * 在 planNextRound 的 gap/预算基础上，生成带来源的路由计划。
 * 保留 queries 字符串数组，兼容旧测试；新增 queryPlan。
 */
export function planSourceRound({
  round = 0,
  gaps = [],
  history = [],
  initialQueries = [],
  researchType = {},
  limits = {},
} = {}) {
  const maxRounds = Number(limits.maxRounds) || 3;
  const maxSearchesPerRound = Number(limits.maxSearchesPerRound) || 3;
  const maxTotalSearches = Number(limits.maxTotalSearches) || 6;
  const maxNewQueriesPerRound = Number(limits.maxNewQueriesPerRound) || 3;
  if (round >= maxRounds) return { action: "stop", reason: "max_rounds", queries: [], queryPlan: [] };

  const totalSearches = (history || []).reduce((sum, entry) => sum + (entry.searchCount || 0), 0);
  if (totalSearches >= maxTotalSearches) {
    return { action: "stop", reason: "search_budget", queries: [], queryPlan: [] };
  }
  // P1.7-C P0-1：初始检索实际执行过的查询也进入去重集合。initialQueries 只收真实
  // 执行过的查询（executor 由 searchAttempts 提取），不计 searchCount，避免挤占自适应预算。
  const usedQueries = new Set([
    ...(history || []).flatMap((entry) => (entry.queries || []).map((query) => normalizeQuery(query).toLowerCase())),
    ...(initialQueries || []).map((query) => normalizeQuery(query).toLowerCase()),
  ].filter(Boolean));
  const queryPlan = [];
  const selectedGaps = [];
  const blocked = [];
  for (const raw of gaps) {
    const gap = raw || {};
    const preference = sourcePreferenceForGap(gap, researchType);
    if (preference.preferredSource === "blocked") {
      blocked.push(gap);
      continue;
    }
    const candidates = (Array.isArray(gap.queryCandidates) ? gap.queryCandidates : [])
      .map(normalizeQuery)
      .filter((query) => query && !usedQueries.has(query.toLowerCase()));
    if (!candidates.length) continue;
    selectedGaps.push(gap);
    const providers = preference.preferredSource === "mixed"
      ? ["web", "zhihu"]
      : [providerFor(preference.preferredSource, round, queryPlan.length)];
    for (let index = 0; index < candidates.length; index += 1) {
      if (queryPlan.length >= Math.min(maxSearchesPerRound, maxNewQueriesPerRound)) break;
      const query = candidates[index];
      const provider = providers[index % providers.length];
      const queryKey = query.toLowerCase();
      if (usedQueries.has(queryKey)) continue;
      usedQueries.add(queryKey);
      queryPlan.push({
        query,
        provider,
        gapId: gap.id || "",
        reason: preference.reason,
        preferredSource: preference.preferredSource,
      });
      if (preference.preferredSource !== "mixed") break;
    }
    if (queryPlan.length >= Math.min(maxSearchesPerRound, maxNewQueriesPerRound)) break;
  }
  if (!queryPlan.length) {
    return {
      action: "stop",
      reason: blocked.length ? "only_blocked_gaps" : "no_new_queries",
      queries: [],
      queryPlan: [],
      gaps: blocked,
    };
  }
  return {
    action: "search",
    reason: "knowledge_gaps",
    round: round + 1,
    queries: [...new Set(queryPlan.map((item) => item.query))],
    queryPlan,
    gaps: selectedGaps.slice(0, queryPlan.length),
  };
}

export function summarizeSourceStats(history = []) {
  const stats = {
    zhihuSearches: 0,
    webSearches: 0,
    failedSearches: 0,
    totalSearches: 0,
    newSources: 0,
    sourceTypes: {},
  };
  for (const entry of history || []) {
    stats.zhihuSearches += Number(entry.zhihuSearches) || 0;
    stats.webSearches += Number(entry.webSearches) || 0;
    stats.failedSearches += Number(entry.failedSearches) || 0;
    stats.totalSearches += Number(entry.searchCount) || 0;
    stats.newSources += Number(entry.newSources) || 0;
    for (const [type, count] of Object.entries(entry.sourceTypes || {})) {
      stats.sourceTypes[type] = (stats.sourceTypes[type] || 0) + Number(count || 0);
    }
  }
  return stats;
}

/**
 * 阶段四十 P1-1：跨来源质量评估（纯本地、可解释、无模型调用）。
 *
 * 设计要点：
 * - 来源质量只用于展示与缺口判断，不改写 P0 的引用/证据验证结论；
 * - 每个维度缺失即 unavailable，不猜测、不补造；
 * - 独立性判定综合 URL、正文相似度与转载声明，不确定一律 uncertain，绝不合并；
 * - 同标题不同回答不合并（审计已证实）。
 */

export const SOURCE_QUALITY_VERSION = "source-quality-1.0";

const DIMENSION_WEIGHTS = Object.freeze({
  relevance: 0.2,
  authority: 0.15,
  completeness: 0.2,
  verifiability: 0.2,
  attribution: 0.1,
  recency: 0.1,
  originality: 0.05,
});

const AUTHORITY_BY_TYPE = Object.freeze({
  official: 90,
  academic: 90,
  documentation: 85,
  primary: 80,
  news: 70,
  community: 55,
  user_experience: 50,
  commercial: 40,
  unknown: 35,
});

const COMPLETENESS_BY_STATUS = Object.freeze({
  FULL_TEXT: 90,
  PARTIAL_TEXT: 65,
  SUMMARY_ONLY: 40,
  FAILED: 15,
  PENDING: 15,
});

const REPOST_PATTERN = /转载自|本文转自|转自[:：]|原文链接|发表于|来源[:：]\s*\S/;

function text(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value) {
  return Math.round(value);
}

function hostOf(url) {
  try {
    const parsed = new URL(String(url || ""));
    if (!/^https?:$/i.test(parsed.protocol)) return "";
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** 规范化 URL：去 fragment、追踪参数、尾斜杠，供去重与独立性判断。 */
export function normalizeUrlKey(url) {
  try {
    const parsed = new URL(String(url || ""));
    if (!/^https?:$/i.test(parsed.protocol)) return "";
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const params = [...parsed.searchParams.entries()]
      .filter(([key]) => !/^(utm_|spm$|from$|share_|ref$|source$|scene$)/i.test(key))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join("&");
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${host}${path}${params ? `?${params}` : ""}`;
  } catch {
    return "";
  }
}

/**
 * 规范化来源元数据。作者为对象时取 name/nick/username/id；
 * "[object Object]" 一律视为缺失，避免再次污染数据。
 */
export function normalizeSourceMeta(item = {}) {
  const rawAuthor = item.author;
  let author = "";
  if (typeof rawAuthor === "string") {
    author = rawAuthor;
  } else if (rawAuthor && typeof rawAuthor === "object") {
    author = rawAuthor.name || rawAuthor.nick || rawAuthor.username || rawAuthor.id || "";
  }
  author = text(author);
  if (/\[object \w+\]/i.test(author)) author = "";
  return {
    author: author.slice(0, 80),
    publishedAt: normalizeDate(item.publishedAt || item.publishTime || item.createdAt),
    retrievedAt: normalizeDate(item.retrievedAt || item.extractionTime) || "",
    domain: hostOf(item.url),
  };
}

/** 解析常见日期字符串；无法解析时返回空字符串，不猜测。 */
export function normalizeDate(value) {
  if (value == null || value === "") return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  }
  const raw = text(value);
  if (!raw) return "";
  const dateOnly = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T00:00:00.000Z`;
    return Number.isNaN(new Date(iso).getTime()) ? "" : iso;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

function grams(value, size = 3) {
  const cleaned = text(value).toLowerCase().replace(/[\s\p{P}]+/gu, "");
  if (!cleaned) return new Set();
  if (cleaned.length <= size) return new Set([cleaned]);
  const set = new Set();
  for (let index = 0; index + size <= cleaned.length; index += 1) {
    set.add(cleaned.slice(index, index + size));
  }
  return set;
}

/** 3-gram Jaccard 相似度（0–1），只用于同语言正文比较。 */
export function textSimilarity(a, b) {
  const setA = grams(a);
  const setB = grams(b);
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const gram of setA) {
    if (setB.has(gram)) inter += 1;
  }
  return inter / (setA.size + setB.size - inter);
}

function tokensOf(value) {
  const raw = text(value).toLowerCase();
  const words = raw.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);
  const chinese = raw.replace(/[^\u4e00-\u9fa5]/g, "");
  const bigrams = [];
  for (let index = 0; index + 2 <= chinese.length; index += 2) {
    bigrams.push(chinese.slice(index, index + 2));
  }
  return [...new Set([...words, ...bigrams])];
}

function relevanceScore(source, ctx) {
  const target = text([ctx.topic, ctx.question, ...(ctx.subQuestions || []).map((item) => item?.question)].filter(Boolean).join(" "));
  const body = text(`${source.title || ""} ${source.snippet || ""} ${source.analysis?.summary || ""}`);
  if (!target || !body) return null;
  const targetTokens = tokensOf(target);
  const bodyTokens = tokensOf(body);
  if (!targetTokens.length || !bodyTokens.length) return null;
  const bodySet = new Set(bodyTokens);
  let hit = 0;
  for (const token of targetTokens) {
    if (bodySet.has(token) || body.includes(token)) hit += 1;
  }
  const ratio = hit / targetTokens.length;
  return round(clamp(35 + ratio * 65, 0, 100));
}

function completenessScore(source) {
  const base = COMPLETENESS_BY_STATUS[source.contentStatus] ?? COMPLETENESS_BY_STATUS.FAILED;
  return clamp(base - (source.isTruncated ? 10 : 0), 0, 100);
}

function verifiabilityScore(source) {
  const status = source.contentStatus;
  const length = Number(source.contentLength) || 0;
  if (!["FULL_TEXT", "PARTIAL_TEXT"].includes(status)) return status === "SUMMARY_ONLY" ? 40 : null;
  if (length >= 400) return 80;
  if (length > 0) return 50;
  return null;
}

function attributionScore(meta) {
  // 作者与时间都缺失时无法判断出处，标 unavailable，不猜测一个“低分”。
  if (!meta.author && !meta.publishedAt) return null;
  let score = 60;
  if (meta.author) score += 10;
  if (meta.publishedAt) score += 10;
  return clamp(score, 0, 80);
}

function recencyScore(publishedAt, now) {
  if (!publishedAt) return null;
  const published = new Date(publishedAt).getTime();
  if (Number.isNaN(published)) return null;
  const days = (now - published) / 86400000;
  if (days < 0) return 90;
  if (days <= 180) return 90;
  if (days <= 365) return 70;
  if (days <= 730) return 50;
  return 30;
}

function originalityScore(source) {
  const body = text(`${source.snippet || ""} ${source.content || ""}`);
  if (!body) return null;
  if (REPOST_PATTERN.test(body)) return 40;
  return 70;
}

/** 单来源可解释质量。缺失维度不猜测，直接列为 unavailable。 */
export function evaluateSource(source = {}, ctx = {}) {
  const meta = {
    author: text(source.author),
    publishedAt: normalizeDate(source.publishedAt),
  };
  if (/\[object \w+\]/i.test(meta.author)) meta.author = "";
  const now = ctx.now instanceof Date ? ctx.now.getTime() : Number(ctx.now) || Date.now();
  const dimensions = {
    relevance: relevanceScore(source, ctx),
    authority: AUTHORITY_BY_TYPE[source.sourceType] ?? AUTHORITY_BY_TYPE.unknown,
    completeness: completenessScore(source),
    verifiability: verifiabilityScore(source),
    attribution: attributionScore(meta),
    recency: recencyScore(meta.publishedAt, now),
    originality: originalityScore(source),
  };
  const available = Object.keys(dimensions).filter((key) => dimensions[key] != null);
  const unavailable = Object.keys(dimensions).filter((key) => dimensions[key] == null);
  const reasons = [];
  if (dimensions.completeness <= 40) reasons.push("仅获取摘要，正文可核验性受限");
  if (source.isTruncated) reasons.push("正文被截断，完整性下降");
  if (dimensions.recency == null) reasons.push("缺少发布时间，无法判断时效");
  if (!meta.author) reasons.push("缺少作者信息，出处可信度受限");
  if (dimensions.verifiability == null) reasons.push("没有可核验正文");
  if (dimensions.originality < 60) reasons.push("检测到转载声明，原始性较低");
  if (!reasons.length) reasons.push("元数据与正文完整，未发现明显质量风险");

  if (available.length < 3) {
    return {
      score: null,
      status: "unavailable",
      dimensions,
      available,
      unavailable,
      reasons: [...reasons, "可用维度不足 3 个，无法给出可靠评分"],
      version: SOURCE_QUALITY_VERSION,
    };
  }
  const weightSum = available.reduce((sum, key) => sum + DIMENSION_WEIGHTS[key], 0);
  const weighted = available.reduce((sum, key) => sum + dimensions[key] * DIMENSION_WEIGHTS[key], 0);
  const score = round(weighted / weightSum);
  return {
    score,
    status: available.length >= 5 ? "assessed" : "partial",
    dimensions,
    available,
    unavailable,
    reasons,
    version: SOURCE_QUALITY_VERSION,
  };
}

function repostOf(source) {
  const body = text(`${source.snippet || ""} ${source.content || ""}`);
  return REPOST_PATTERN.test(body);
}

/**
 * 来源独立性：同 URL 或高相似+同作者才算重复；0.6–0.85 无依据一律 uncertain 不合并。
 */
export function checkIndependence(sources = []) {
  const pairs = [];
  const clusters = [];
  const uncertain = [];
  const parent = new Map();
  const find = (id) => {
    let node = id;
    while (parent.get(node) && parent.get(node) !== node) node = parent.get(node);
    return node;
  };
  const union = (a, b) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };
  for (const source of sources) parent.set(source.id, source.id);

  for (let i = 0; i < sources.length; i += 1) {
    for (let j = i + 1; j < sources.length; j += 1) {
      const a = sources[i];
      const b = sources[j];
      const basis = [];
      let relation = "independent";
      const keyA = normalizeUrlKey(a.url);
      const keyB = normalizeUrlKey(b.url);
      const sameUrl = Boolean(keyA) && keyA === keyB;
      const snippetA = text(a.snippet);
      const snippetB = text(b.snippet);
      const shortSnippet = snippetA.length < 80 || snippetB.length < 80;
      const similarity = shortSnippet ? null : textSimilarity(snippetA, snippetB);
      const sameAuthor = Boolean(text(a.author)) && text(a.author) === text(b.author);
      const repost = repostOf(a) || repostOf(b);

      if (sameUrl) {
        relation = "duplicate";
        basis.push("url");
      } else if (similarity != null && similarity >= 0.85 && (sameAuthor || (!text(a.author) && !text(b.author)))) {
        relation = "duplicate";
        basis.push("content", sameAuthor ? "author" : "author_missing");
      } else if (similarity != null && similarity >= 0.6) {
        if (repost) {
          relation = "derived";
          basis.push("content", "repost");
        } else {
          relation = "uncertain";
          basis.push("content", shortSnippet ? "short_snippet" : "no_repost_evidence");
        }
      } else if (similarity == null && !sameUrl) {
        relation = "uncertain";
        basis.push("short_snippet");
      } else {
        basis.push("low_similarity");
      }

      if (relation === "duplicate" || relation === "derived") union(a.id, b.id);
      if (relation === "uncertain") uncertain.push([a.id, b.id]);
      pairs.push({
        a: a.id,
        b: b.id,
        relation,
        similarity: similarity == null ? null : Math.round(similarity * 100) / 100,
        basis,
      });
    }
  }

  const groups = new Map();
  for (const source of sources) {
    const root = find(source.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(source.id);
  }
  for (const members of groups.values()) {
    if (members.length > 1) clusters.push(members);
  }
  const independentCount = groups.size;
  return { pairs, clusters, uncertain, independentCount };
}

function typeDistributionOf(sources) {
  const distribution = {};
  for (const source of sources) {
    const type = source.sourceType || "unknown";
    distribution[type] = (distribution[type] || 0) + 1;
  }
  return distribution;
}

/** 覆盖度：子问题覆盖、类型多样性、可核验比例。缺数据项剔除并归一。 */
export function coverageOf({
  sources = [],
  subQuestions = [],
  requiredTypes = [],
  now = Date.now(),
} = {}) {
  const usable = sources.filter((source) => source.contentStatus !== "FAILED");
  if (!sources.length) {
    return {
      score: null,
      subQuestionCoverage: null,
      typeDiversity: null,
      verifiableRatio: null,
      requiredMissing: [],
      reasons: ["没有可用来源"],
      version: SOURCE_QUALITY_VERSION,
    };
  }
  const covered = subQuestions.filter((question) =>
    usable.some((source) => (source.subQuestionIds || []).includes(question.id))
  ).length;
  const subQuestionCoverage = subQuestions.length ? covered / subQuestions.length : null;
  const distribution = typeDistributionOf(sources);
  const typeCount = Object.keys(distribution).length;
  const typeDiversity = Math.min(1, typeCount / Math.max(3, requiredTypes.length || 3));
  const verifiable = sources.filter((source) => verifiabilityScore(source) != null).length;
  const verifiableRatio = sources.length ? verifiable / sources.length : null;

  const requiredMissing = requiredTypes.filter((type) => !distribution[type]);
  const reasons = [];
  if (subQuestionCoverage != null && subQuestionCoverage < 0.6) {
    reasons.push(`仅 ${covered}/${subQuestions.length} 个子问题有可用来源`);
  }
  if (requiredMissing.length) {
    reasons.push(`缺少必需来源类型：${requiredMissing.join("、")}`);
  }
  if (verifiableRatio != null && verifiableRatio < 0.5) {
    reasons.push("可核验正文来源不足一半");
  }
  if (!reasons.length) reasons.push("子问题覆盖与来源类型基本齐全");

  const parts = [];
  if (subQuestionCoverage != null) parts.push([subQuestionCoverage, 0.5]);
  if (typeDiversity != null) parts.push([typeDiversity, 0.25]);
  if (verifiableRatio != null) parts.push([verifiableRatio, 0.25]);
  const weightSum = parts.reduce((sum, [, weight]) => sum + weight, 0);
  const score = weightSum
    ? round((parts.reduce((sum, [value, weight]) => sum + value * weight, 0) / weightSum) * 100)
    : null;

  return {
    score,
    subQuestionCoverage: subQuestionCoverage == null ? null : Math.round(subQuestionCoverage * 100) / 100,
    typeDiversity: typeDiversity == null ? null : Math.round(typeDiversity * 100) / 100,
    verifiableRatio: verifiableRatio == null ? null : Math.round(verifiableRatio * 100) / 100,
    distribution,
    requiredMissing,
    reasons,
    version: SOURCE_QUALITY_VERSION,
  };
}

/** 覆盖度缺口 → gaps 草案（复用现有 gap 结构，可被 planSourceRound 消费）。 */
export function sourceAssessmentGaps(assessment = {}) {
  const coverage = assessment.coverage || {};
  const sourceCount = Number(assessment.summary?.total) || 0;
  const gaps = [];
  if (!sourceCount) {
    gaps.push({
      type: "incomplete_coverage",
      description: "没有任何可用来源支撑研究结论",
      queryCandidates: [],
      preferredSource: "mixed",
      severity: "high",
    });
    return gaps;
  }
  if (coverage.requiredMissing?.length) {
    gaps.push({
      type: "missing_primary_source",
      description: `缺少${coverage.requiredMissing.join("、")}类型来源`,
      queryCandidates: [],
      preferredSource: "web",
      severity: "medium",
    });
  }
  if (coverage.subQuestionCoverage != null && coverage.subQuestionCoverage < 0.6) {
    gaps.push({
      type: "incomplete_coverage",
      description: "部分子问题没有可用来源",
      queryCandidates: [],
      preferredSource: "mixed",
      severity: "medium",
    });
  }
  return gaps;
}

/** 汇总：不修改入参，历史任务不补造。 */
export function assessSources({
  sources = [],
  topic = "",
  question = "",
  subQuestions = [],
  researchType = {},
  requiredTypes = [],
  now = Date.now(),
} = {}) {
  const ctx = { topic, question, subQuestions, now };
  const perSource = {};
  const scored = [];
  for (const source of sources) {
    const evaluation = evaluateSource(source, ctx);
    perSource[source.id] = evaluation;
    if (evaluation.score != null) scored.push(evaluation.score);
  }
  const independence = checkIndependence(sources);
  const coverage = coverageOf({ sources, subQuestions, requiredTypes, now });
  const averageScore = scored.length
    ? round(scored.reduce((sum, value) => sum + value, 0) / scored.length)
    : null;
  const summary = {
    total: sources.length,
    assessed: Object.values(perSource).filter((item) => item.status === "assessed").length,
    partial: Object.values(perSource).filter((item) => item.status === "partial").length,
    unavailable: Object.values(perSource).filter((item) => item.status === "unavailable").length,
    averageScore,
    independentCount: independence.independentCount,
    typeDistribution: typeDistributionOf(sources),
  };
  const assessment = {
    version: SOURCE_QUALITY_VERSION,
    computedAt: new Date(now).toISOString(),
    researchType: researchType?.type || "topic",
    sources: perSource,
    summary,
    independence,
    coverage,
  };
  assessment.gaps = sourceAssessmentGaps(assessment);
  return assessment;
}
/**
 * P1-5 知识图谱质量增强：跨报告关联、重复分级、过时标记。
 *
 * 设计约束（见 docs/STAGE40_P1_IMPLEMENTATION_PLAN.md 第 6 节）：
 * - 纯函数、无网络、无模型；只读入参，不修改传入对象。
 * - 关系复用 related_to / supports / contradicts，带 method/status/confidenceScore/evidenceIds/explanation。
 * - 只有真实共同证据才能 verified；只共享来源 URL 只能 inferred；纯关键词重叠只能是 candidate。
 * - 判定不看标题相同就合并（同标题可能是不同回答）。
 */

export const CROSS_REPORT_VERSION = "kb-links-1.0";

const MONTH_DAYS = 30.44;
const FRESHNESS_MONTHS_BY_TYPE = { technology: 18, commodity: 18, product: 18, commerce: 18, academic: 36, topic: 36 };

function text(value, max = 4000) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}

function lower(value) {
  return String(value || "").normalize("NFKC").toLowerCase().trim();
}

export function normalizeUrlKey(value) {
  const raw = text(value, 2000);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|spm|from|ref|share)/i.test(key)) url.searchParams.delete(key);
    }
    const pathname = url.pathname.replace(/\/+$/, "");
    return `${url.protocol}//${url.host.toLowerCase()}${pathname}${url.search}`;
  } catch {
    return raw;
  }
}

const STOP_TOKENS = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "was", "has", "have", "not", "but", "you", "我们", "可以", "以及", "所以", "因为", "一个"]);

export function tokensOf(value) {
  const normalized = lower(value).replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
  const tokens = new Set();
  for (const word of normalized.split(" ")) {
    if (!word) continue;
    if (/^[\p{Script=Latin}\p{N}]+$/u.test(word)) {
      if (word.length >= 3 && !STOP_TOKENS.has(word)) tokens.add(word);
      continue;
    }
    const chars = [...word];
    for (let index = 0; index < chars.length - 1; index += 1) {
      const bigram = chars[index] + chars[index + 1];
      if (!STOP_TOKENS.has(bigram)) tokens.add(bigram);
    }
  }
  return tokens;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function evidenceIdOf(asset) {
  return text(asset?.metadata?.evidenceId, 80);
}

function urlOf(asset) {
  return normalizeUrlKey(asset?.source?.url || asset?.metadata?.url || "");
}

/**
 * 重复分级：exact（同 URL / 同 canonical 证据）、near（正文高度相似）、topic（同主题）、distinct。
 * 只对 exact 合并；near 标 uncertain；topic 不合并。
 */
export function classifyDuplicate(a, b) {
  const basis = [];
  const urlA = urlOf(a);
  const urlB = urlOf(b);
  if (urlA && urlA === urlB) {
    return { verdict: "exact", basis: ["来源 URL 相同：" + urlA], confidenceScore: 0.95 };
  }
  const evidenceA = evidenceIdOf(a);
  const evidenceB = evidenceIdOf(b);
  if (evidenceA && evidenceA === evidenceB) {
    return { verdict: "exact", basis: ["canonical evidenceId 相同：" + evidenceA], confidenceScore: 0.95 };
  }
  const textA = tokensOf(`${a?.title || ""} ${a?.summary || ""} ${a?.content || ""}`.slice(0, 4000));
  const textB = tokensOf(`${b?.title || ""} ${b?.summary || ""} ${b?.content || ""}`.slice(0, 4000));
  const similarity = jaccard(textA, textB);
  if (similarity >= 0.85) {
    basis.push(`正文相似度 ${similarity.toFixed(2)} ≥ 0.85，但 URL 与证据 ID 不同`);
    return { verdict: "near", basis, confidenceScore: similarity };
  }
  const titleSimilarity = jaccard(tokensOf(a?.title || ""), tokensOf(b?.title || ""));
  if (similarity >= 0.3 || titleSimilarity >= 0.5) {
    basis.push(`主题相似（正文 ${similarity.toFixed(2)} / 标题 ${titleSimilarity.toFixed(2)}），无共同 URL 或证据`);
    return { verdict: "topic", basis, confidenceScore: Math.max(similarity, titleSimilarity) };
  }
  basis.push("没有共同 URL、证据或足够关键词重叠");
  return { verdict: "distinct", basis, confidenceScore: similarity };
}

/**
 * 过时标记：只根据时间计算；已有 superseded 状态原样保留，历史记录不被改写。
 */
export function computeFreshness(asset, { now = Date.now, months } = {}) {
  const metadata = asset?.metadata || {};
  const existing = metadata.freshness && typeof metadata.freshness === "object" ? metadata.freshness : null;
  const referenceRaw = text(metadata.retrievedAt || metadata.publishedAt || asset?.source?.retrievedAt || asset?.createdAt || "", 60);
  const referenceAt = referenceRaw ? Date.parse(referenceRaw) : NaN;
  const currentMs = typeof now === "function" ? now() : Number(now) || Date.now();
  const ageDays = Number.isFinite(referenceAt) ? Math.max(0, Math.round((currentMs - referenceAt) / 86400000)) : null;
  const researchType = text(metadata.researchType, 40) || "";
  const thresholdMonths = Number(months) > 0 ? Number(months) : (FRESHNESS_MONTHS_BY_TYPE[researchType] || 36);
  const thresholdDays = Math.round(thresholdMonths * MONTH_DAYS);
  const basis = [];
  if (existing?.status === "superseded") {
    return {
      ...existing,
      status: "superseded",
      ageDays,
      thresholdDays,
      referenceAt: referenceRaw || null,
      computedAt: new Date(currentMs).toISOString(),
      basis: [...(Array.isArray(existing.basis) ? existing.basis : []), "已有 superseded 标记，计算不覆盖"],
      version: CROSS_REPORT_VERSION,
    };
  }
  if (ageDays == null) {
    return {
      status: "current",
      ageDays: null,
      thresholdDays,
      referenceAt: null,
      computedAt: new Date(currentMs).toISOString(),
      basis: ["缺少可用时间字段，按 current 处理但不作为核验依据"],
      version: CROSS_REPORT_VERSION,
    };
  }
  const status = ageDays > thresholdDays ? "possibly_outdated" : "current";
  basis.push(`参考时间 ${referenceRaw}`);
  basis.push(`距今天数 ${ageDays}，阈值 ${thresholdMonths} 个月（${thresholdDays} 天）`);
  return { status, ageDays, thresholdDays, referenceAt: referenceRaw, computedAt: new Date(currentMs).toISOString(), basis, version: CROSS_REPORT_VERSION };
}

function reportBundle(state, report) {
  const taskId = text(report?.metadata?.researchTaskId, 80);
  const children = (state.assets || []).filter((asset) => !asset.deletedAt && taskId && String(asset.metadata?.researchTaskId || "") === taskId);
  const evidenceIds = new Set();
  const urls = new Set();
  const claims = new Set();
  const concepts = tokensOf(`${report?.title || ""} ${report?.summary || ""}`);
  for (const asset of children) {
    if (asset.type === "evidence") {
      const id = evidenceIdOf(asset);
      if (id) evidenceIds.add(id);
    }
    if (asset.type === "source") {
      const url = urlOf(asset);
      if (url) urls.add(url);
    }
    if (asset.type === "viewpoint") {
      const claim = lower(asset.title);
      if (claim) claims.add(claim);
      for (const token of tokensOf(asset.title)) concepts.add(token);
    }
  }
  return { taskId, children, evidenceIds, urls, claims, concepts };
}

function opposingPairs(state, bundleA, bundleB) {
  const idsA = new Set(bundleA.children.map((asset) => asset.id));
  const idsB = new Set(bundleB.children.map((asset) => asset.id));
  return (state.relations || []).filter((relation) => {
    if (!["opposes", "contradicts"].includes(relation.type)) return false;
    const forward = idsA.has(relation.fromId) && idsB.has(relation.toId);
    const backward = idsB.has(relation.fromId) && idsA.has(relation.toId);
    return forward || backward;
  });
}

/**
 * 为两份报告计算一条跨报告关系；没有共性时返回 null。
 * 返回对象可直接交给 graphRelation 写入（幂等按 from/to/type 去重）。
 */
export function buildCrossReportLink(state, { reportIdA, reportIdB } = {}) {
  const reports = (state.assets || []).filter((asset) => asset.type === "research_report" && !asset.deletedAt);
  const reportA = reports.find((asset) => asset.id === reportIdA);
  const reportB = reports.find((asset) => asset.id === reportIdB);
  if (!reportA || !reportB || reportA.id === reportB.id) return null;
  const [fromId, toId] = [reportA.id, reportB.id].sort();
  const bundleA = reportBundle(state, reportA);
  const bundleB = reportBundle(state, reportB);
  const sharedEvidence = [...bundleA.evidenceIds].filter((id) => bundleB.evidenceIds.has(id)).slice(0, 50);
  const sharedUrls = [...bundleA.urls].filter((url) => bundleB.urls.has(url)).slice(0, 20);
  const sharedClaims = [...bundleA.claims].filter((claim) => bundleB.claims.has(claim)).slice(0, 20);
  const conceptOverlap = jaccard(bundleA.concepts, bundleB.concepts);
  const conflicts = opposingPairs(state, bundleA, bundleB);
  const base = {
    version: CROSS_REPORT_VERSION,
    fromId,
    toId,
    method: "rule",
    evidenceIds: sharedEvidence,
    sharedUrls,
    sharedClaimCount: sharedClaims.length,
    conceptOverlap: Number(conceptOverlap.toFixed(3)),
  };
  if (conflicts.length) {
    const verified = sharedEvidence.length > 0;
    return {
      ...base,
      type: "contradicts",
      status: verified ? "verified" : "inferred",
      confidence: verified ? "high" : "medium",
      confidenceScore: verified ? 0.8 : 0.6,
      description: "两份报告存在相互对立的观点",
      explanation: `报告内观点为 opposes/contradicts 关系 ${conflicts.length} 对；共同证据 ${sharedEvidence.length} 条`,
    };
  }
  if (sharedEvidence.length) {
    return {
      ...base,
      type: "related_to",
      status: "verified",
      confidence: "high",
      confidenceScore: 0.9,
      description: "两份报告引用了相同的 canonical 证据",
      explanation: `共同 canonical evidenceId ${sharedEvidence.length} 条`,
    };
  }
  if (sharedUrls.length) {
    return {
      ...base,
      type: "related_to",
      status: "inferred",
      confidence: "medium",
      confidenceScore: 0.7,
      description: "两份报告引用了相同来源",
      explanation: `共同来源 URL ${sharedUrls.length} 条（仅来源相同，不能据此认定结论一致）`,
    };
  }
  if (sharedClaims.length || conceptOverlap >= 0.35) {
    return {
      ...base,
      evidenceIds: [],
      type: "related_to",
      status: "candidate",
      confidence: "low",
      confidenceScore: Math.max(0.3, Math.min(0.5, Number(conceptOverlap.toFixed(3)))),
      description: "主题相关，但没有共同证据",
      explanation: `关键词重叠 ${conceptOverlap.toFixed(2)}，共同观点 ${sharedClaims.length} 条；没有共同证据或来源`,
    };
  }
  return null;
}

/**
 * 枚举知识库中全部报告对的跨报告关联（只读计算，不写库）。
 */
export function findCrossReportLinks(state, { limit = 50 } = {}) {
  const reports = (state.assets || []).filter((asset) => asset.type === "research_report" && !asset.deletedAt);
  const links = [];
  for (let i = 0; i < reports.length; i += 1) {
    for (let j = i + 1; j < reports.length; j += 1) {
      const link = buildCrossReportLink(state, { reportIdA: reports[i].id, reportIdB: reports[j].id });
      if (link) links.push(link);
      if (links.length >= Math.max(1, Math.min(200, Number(limit) || 50))) return links;
    }
  }
  return links;
}
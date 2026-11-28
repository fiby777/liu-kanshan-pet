/**
 * 阶段四十最终收尾：统一证据验证服务。
 *
 * 同一份证据（来源 + 摘录）只能有一个验证结论。报告引用、报告证据、
 * 探索证据链、知识图谱都必须读取这里产出的记录，不得各自判断。
 *
 * 设计约束：
 * - 只做精确子串匹配；规范化仅限换行与首尾空白，避免模糊匹配造成假阳性；
 * - evidenceId 由来源集合与摘录内容哈希得到，跨报告、跨任务稳定；
 * - 没有摘录、来源缺失、原文不可用分别给出可区分的状态与原因；
 * - 历史数据里的 verified 只有在摘录与原文命中时才保留，否则降级。
 */
import { createHash } from "node:crypto";
import { canonicalSourceIdsOfSources, SOURCE_IDENTITY_VERSION } from "./source-identity.js";

export const EVIDENCE_ALGORITHM_VERSION = "ev-verify-1.1";

/** 比较用规范化版本。只影响“是否视为同一段文字”，不改写展示文本。 */
export const EVIDENCE_NORMALIZATION_VERSION = "norm-2.0";

/** 摘录抽取状态：verbatim 逐字 / paraphrased 改写 / snippet_unlocated 摘要未定位 / summary_only 仅摘要 / legacy 历史。 */
export const EXTRACTION_STATUSES = Object.freeze(["verbatim", "paraphrased", "snippet_unlocated", "summary_only", "legacy"]);

export const EVIDENCE_VERIFICATION_STATUSES = Object.freeze([
  "verified",
  "unverified",
  "missing_source",
]);

export const EVIDENCE_VERIFICATION_REASONS = Object.freeze([
  "exact_excerpt",
  "missing_excerpt",
  "excerpt_mismatch",
  "source_missing",
  "source_id_missing",
  "source_not_found",
  "content_unavailable",
  "url_mismatch",
  "missing_evidence",
  "not_checked",
  "unverified_unified",
  "invalid_source_id",
  "summary_only_source",
  "unsupported_content_type",
  "historical_legacy",
]);

function text(value, max = 4000) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}

/** 只统一换行与首尾空白，不做大小写、标点或 Unicode 归一，避免误匹配。 */
export function normalizeExcerpt(value) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim();
}

const HTML_ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&#x27;": "'", "&nbsp;": " " };

function decodeEntities(value) {
  return String(value || "").replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/gi, (match) => HTML_ENTITIES[match.toLowerCase()] || match);
}

/**
 * 比较用规范化（norm-2.0）：NFKC、HTML 实体、零宽字符、连续空白。
 *
 * 只用于“是否同一段文字”的判断，绝不写回展示文本；必须与原文逐字一致才可能 verified。
 * 不做同义词、翻译、标点删除或语义相似度替换。
 */
export function normalizeForCompare(value) {
  return decodeEntities(String(value == null ? "" : value))
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200b\u200c\u200d\ufeff]/g, "")
    .replace(/[\u00a0\u3000]/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .trim();
}

function uniqueIds(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((id) => String(id == null ? "" : id).trim()).filter(Boolean))];
}

/** 稳定证据 ID：同一来源集合 + 同一摘录恒等；空摘录用 claim 区分。 */
export function canonicalEvidenceId({ sourceIds = [], excerpt = "", claim = "" } = {}) {
  const ids = uniqueIds(sourceIds).sort();
  const normalized = normalizeExcerpt(excerpt);
  const payload = normalized
    ? `${ids.join("|")}\u0000${normalized}`
    : `${ids.join("|")}\u0000claim:${text(claim, 1500)}`;
  return `ev_${createHash("sha256").update(payload).digest("hex").slice(0, 16)}`;
}

export function evidenceSourceIds(item) {
  return uniqueIds([...(item?.supportingSourceIds || []), ...(item?.opposingSourceIds || [])]);
}

async function readContent(contentStore, source) {
  if (!contentStore || !source || !source.contentRef) return "";
  const saved = await contentStore.get(source.contentRef).catch(() => null);
  return saved && typeof saved.content === "string" ? saved.content : "";
}

/**
 * 对一条证据做权威验证（不写回对象）。
 * 返回的记录可直接落库/落报告，是所有展示层的唯一事实来源。
 */
export async function verifyEvidence({ sourceIds, excerpt, claim, sourcesById, contentStore, now = Date.now, verifiedAt } = {}) {
  const ids = uniqueIds(sourceIds);
  const raw = normalizeExcerpt(excerpt);
  const comparable = normalizeForCompare(raw);
  const record = {
    evidenceId: canonicalEvidenceId({ sourceIds: ids, excerpt: raw, claim }),
    sourceIds: ids,
    sourceId: ids[0] || "",
    excerpt: raw,
    excerptLength: raw.length,
    excerptRaw: raw,
    excerptNormalized: comparable,
    normalizationVersion: EVIDENCE_NORMALIZATION_VERSION,
    verificationStatus: "unverified",
    verificationReason: "not_checked",
    extractionStatus: raw ? "verbatim" : "",
    matchMode: "",
    verifiedAgainst: "",
    algorithmVersion: EVIDENCE_ALGORITHM_VERSION,
    verifiedAt: "",
  };
  const stamp = () => (verifiedAt || new Date(now()).toISOString());
  if (!ids.length) {
    record.verificationReason = "missing_evidence";
    record.excerpt = "";
    return record;
  }
  const missing = ids.filter((id) => !sourcesById || !sourcesById.has(id));
  if (missing.length) {
    record.verificationStatus = "missing_source";
    record.verificationReason = "source_missing";
    record.excerpt = "";
    return record;
  }
  if (!comparable) {
    record.verificationReason = "missing_excerpt";
    record.excerpt = "";
    return record;
  }
  const candidates = ids.map((id) => sourcesById.get(id)).filter((source) => source && source.contentRef);
  if (!contentStore || !candidates.length) {
    record.verificationReason = "content_unavailable";
    record.extractionStatus = "snippet_unlocated";
    record.excerpt = "";
    return record;
  }
  let contentRead = false;
  let mismatchAgainst = "";
  for (const source of candidates) {
    const content = await readContent(contentStore, source);
    if (content) contentRead = true;
    if (content && content.includes(raw)) {
      record.verificationStatus = "verified";
      record.verificationReason = "exact_excerpt";
      record.sourceId = source.id;
      record.verifiedAgainst = source.contentStatus || "UNKNOWN";
      record.matchMode = "exact";
      record.extractionStatus = "verbatim";
      record.verifiedAt = stamp();
      return record;
    }
    if (content && normalizeForCompare(content).includes(comparable)) {
      record.verificationStatus = "verified";
      record.verificationReason = "exact_excerpt";
      record.sourceId = source.id;
      record.verifiedAgainst = source.contentStatus || "UNKNOWN";
      record.matchMode = "normalized";
      record.extractionStatus = "verbatim";
      record.verifiedAt = stamp();
      return record;
    }
    if (content) mismatchAgainst = source.id;
  }
  // 区分“原文拿不到”与“原文拿到了但摘录不在其中”，避免把不可用说成不匹配。
  record.verificationReason = contentRead ? "excerpt_mismatch" : "content_unavailable";
  record.extractionStatus = contentRead ? "paraphrased" : "snippet_unlocated";
  record.mismatchAgainst = mismatchAgainst;
  // 非逐字文本不得作为引用展示：保留到 excerptRaw 供审计，正式字段置空。
  record.excerpt = "";
  return record;
}

/** 批量构建证据索引：返回 { index }，不修改入参。相同 evidenceId 只保留一条记录。 */
export async function buildEvidenceIndex({ evidence = [], sources = [], contentStore, now = Date.now } = {}) {
  const sourcesById = new Map((sources || []).map((source) => [String(source.id || ""), source]));
  const index = {};
  for (const item of evidence || []) {
    if (!item || typeof item !== "object") continue;
    const record = await verifyEvidence({
      sourceIds: evidenceSourceIds(item),
      excerpt: item.excerpt,
      claim: item.claim,
      sourcesById,
      contentStore,
      now,
    });
    if (!index[record.evidenceId]) index[record.evidenceId] = { ...record, verifiedAt: record.verifiedAt || new Date(now()).toISOString() };
  }
  return { index };
}

function applyRecord(target, record) {
  target.evidenceId = record.evidenceId;
  target.excerpt = record.excerpt;
  target.excerptLength = record.excerptLength;
  if (record.excerptRaw && record.excerptRaw !== record.excerpt) target.excerptRaw = record.excerptRaw;
  target.extractionStatus = record.extractionStatus || "";
  target.matchMode = record.matchMode || "";
  target.normalizationVersion = record.normalizationVersion || "";
  target.verificationStatus = record.verificationStatus;
  target.verificationReason = record.verificationReason;
  target.verifiedAgainst = record.verifiedAgainst || "";
  target.sourceId = record.sourceId || target.sourceId || "";
  target.algorithmVersion = record.algorithmVersion;
  target.verifiedAt = record.verifiedAt;
}

function emptyChecks() {
  return {
    checked: 0,
    verified: 0,
    unverified: 0,
    missing_source: 0,
    missing_excerpt: 0,
    content_unavailable: 0,
    excerpt_mismatch: 0,
    url_mismatch: 0,
    excerpt_hidden: 0,
    invalid_source_id: 0,
    summary_only_source: 0,
    unsupported_content_type: 0,
    excerpt_borrowed: 0,
    evidence_checked: 0,
    evidence_hidden: 0,
    evidence_verified: 0,
    evidence_unverified: 0,
    evidence_missing_source: 0,
    evidence_missing_evidence: 0,
    evidence_invalid_source_id: 0,
  };
}

/** 只保留确实存在于 sources 的来源 ID；占位符（single_source / source_id_1）不会被猜测成真实来源。 */
function sanitizeIds(ids, sourcesById) {
  const kept = [];
  const dropped = [];
  for (const id of uniqueIds(ids)) {
    if (sourcesById.has(id)) kept.push(id);
    else dropped.push(id);
  }
  return { kept, dropped };
}

/**
 * 统一报告：证据先验证进索引，引用只从索引读取结论。
 * 返回 { index, checks }；report.evidenceIndex 同步写入，便于沉淀复用。
 */
export async function unifyReportEvidence({ report, sources = [], contentStore, now = Date.now } = {}) {
  const target = report && typeof report === "object" ? report : {};
  const sourcesById = new Map((sources || []).map((source) => [String(source.id || ""), source]));
  const checks = emptyChecks();
  const index = {};

  const evidence = Array.isArray(target.evidence) ? target.evidence : [];
  for (const item of evidence) {
    if (!item || typeof item !== "object") continue;
    const legacyId = text(item.evidenceId || item.evidence_id, 80);
    const legacyStatus = text(item.verificationStatus, 40);
    const rawSourceIds = evidenceSourceIds(item);
    const { kept, dropped } = sanitizeIds(rawSourceIds, sourcesById);
    if (dropped.length) {
      item.invalidSourceIds = dropped;
      checks.invalid_source_id += dropped.length;
      checks.evidence_invalid_source_id += 1;
    }
    // 混合合法/非法 ID 时：合法关系仍要验证，非法关系只记录不猜测。
    const record = await verifyEvidence({
      sourceIds: kept.length ? kept : rawSourceIds,
      excerpt: item.excerpt,
      claim: item.claim,
      sourcesById,
      contentStore,
      now,
    });
    const boundSources = (kept.length ? kept : rawSourceIds)
      .map((id) => sourcesById.get(id))
      .filter(Boolean);
    // P1.6-E-C：身份新轨只作旁挂元数据，绝不参与 evidenceId / 校验结论。
    item.canonicalSourceIds = canonicalSourceIdsOfSources(boundSources);
    item.sourceIdentityVersion = item.canonicalSourceIds.length ? SOURCE_IDENTITY_VERSION : 0;
    const ineligible = boundSources.find((source) => source.evidenceEligible === false);
    if (ineligible && record.verificationStatus === "verified") {
      // 来源形态不允许作为证据：即便摘录能在（摘要型）正文里命中，也不得计为已验证。
      record.verificationStatus = "unverified";
      record.verificationReason =
        ineligible.contentStatus === "SUMMARY_ONLY" ? "summary_only_source" : "unsupported_content_type";
      record.excerptRaw = record.excerptRaw || normalizeForCompare(record.excerpt || "");
      record.excerpt = "";
      record.excerptLength = 0;
      record.extractionStatus = ineligible.contentStatus === "SUMMARY_ONLY" ? "summary_only" : "paraphrased";
      checks.evidence_hidden += 1;
    }
    if (!record.verifiedAt) record.verifiedAt = new Date(now()).toISOString();
    index[record.evidenceId] = index[record.evidenceId] || record;
    applyRecord(item, record);
    if (legacyId && legacyId !== record.evidenceId) item.legacyEvidenceId = legacyId;
    if (legacyStatus && legacyStatus !== record.verificationStatus) item.legacyVerificationStatus = legacyStatus;
    if (dropped.length && !kept.length) {
      item.invalidSourceId = true;
    }

    checks.evidence_checked += 1;
    if (record.verificationStatus === "verified") checks.evidence_verified += 1;
    else {
      checks.evidence_unverified += 1;
      if (record.verificationStatus === "missing_source") checks.evidence_missing_source += 1;
      if (record.verificationReason === "missing_evidence") checks.evidence_missing_evidence += 1;
    }
  }

  // 同一来源的已验证摘录：引用缺摘录时复用（标注来源），但仍按原算法重新校验。
  const verifiedBySource = new Map();
  for (const record of Object.values(index)) {
    if (record.verificationStatus !== "verified" || !record.excerpt) continue;
    for (const id of record.sourceIds || []) {
      if (!verifiedBySource.has(id)) verifiedBySource.set(id, record);
    }
  }

  const references = Array.isArray(target.references) ? target.references : [];
  for (const reference of references) {
    if (!reference || typeof reference !== "object") continue;
    checks.checked += 1;
    const legacyStatus = text(reference.verificationStatus, 40);
    reference.excerpt = normalizeExcerpt(reference.excerpt);
    const refSourceId = text(reference.sourceId, 120);
    if (!reference.excerpt && refSourceId && verifiedBySource.has(refSourceId)) {
      const borrowed = verifiedBySource.get(refSourceId);
      reference.excerpt = borrowed.excerpt;
      reference.excerptOrigin = "verified_evidence";
      reference.excerptEvidenceId = borrowed.evidenceId;
      checks.excerpt_borrowed = (checks.excerpt_borrowed || 0) + 1;
    }
    reference.excerptLength = reference.excerpt.length;
    const sourceId = refSourceId;
    if (!sourceId) {
      reference.verificationStatus = "missing_source";
      reference.verificationReason = "source_id_missing";
      reference.evidenceId = null;
      checks.missing_source += 1;
      continue;
    }
    const source = sourcesById.get(sourceId);
    if (!source) {
      reference.verificationStatus = "missing_source";
      reference.verificationReason = "source_not_found";
      reference.evidenceId = null;
      checks.missing_source += 1;
      continue;
    }
    if (source.evidenceEligible === false) {
      reference.excerptRaw = reference.excerpt;
      reference.excerpt = "";
      reference.excerptLength = 0;
      reference.verificationStatus = "unverified";
      reference.verificationReason = "unsupported_content_type";
      reference.extractionStatus = "summary_only";
      reference.evidenceId = null;
      checks.unverified += 1;
      checks.unsupported_content_type += 1;
      if (legacyStatus && legacyStatus !== "unverified") reference.legacyVerificationStatus = legacyStatus;
      continue;
    }
    if (!reference.excerpt) {
      reference.verificationStatus = "unverified";
      reference.verificationReason = "missing_excerpt";
      reference.evidenceId = null;
      if (legacyStatus && legacyStatus !== "unverified") reference.legacyVerificationStatus = legacyStatus;
      checks.unverified += 1;
      checks.missing_excerpt += 1;
      continue;
    }
    let record = index[canonicalEvidenceId({ sourceIds: [sourceId], excerpt: reference.excerpt })];
    if (!record) {
      const referenceUrl = text(reference.url, 1000);
      const sourceUrl = text(source.url, 1000);
      if (referenceUrl && sourceUrl && referenceUrl !== sourceUrl) {
        reference.verificationStatus = "unverified";
        reference.verificationReason = "url_mismatch";
        reference.evidenceId = null;
        checks.unverified += 1;
        checks.url_mismatch += 1;
        if (legacyStatus && legacyStatus !== "unverified") reference.legacyVerificationStatus = legacyStatus;
        continue;
      }
      record = await verifyEvidence({ sourceIds: [sourceId], excerpt: reference.excerpt, sourcesById, contentStore, now });
      if (!record.verifiedAt) record.verifiedAt = new Date(now()).toISOString();
      index[record.evidenceId] = index[record.evidenceId] || record;
    }
    applyRecord(reference, record);
    if (reference.evidenceId !== record.evidenceId) reference.evidenceId = record.evidenceId;
    if (legacyStatus && legacyStatus !== record.verificationStatus) reference.legacyVerificationStatus = legacyStatus;
    if (record.verificationReason === "content_unavailable" && source.contentStatus === "SUMMARY_ONLY") {
      reference.verificationReason = "summary_only_source";
      reference.extractionStatus = "summary_only";
      checks.summary_only_source += 1;
    }
    if (record.verificationReason === "excerpt_mismatch") checks.excerpt_hidden += 1;
    if (record.verificationStatus === "verified") checks.verified += 1;
    else {
      checks.unverified += 1;
      if (record.verificationReason === "missing_excerpt") checks.missing_excerpt += 1;
      if (record.verificationReason === "excerpt_mismatch") checks.excerpt_mismatch += 1;
      if (record.verificationReason === "content_unavailable") checks.content_unavailable += 1;
    }
  }

  target.evidenceIndex = index;
  target.verificationAlgorithm = EVIDENCE_ALGORITHM_VERSION;
  target.verifiedAt = new Date(now()).toISOString();
  target.citationChecks = checks;
  return { index, checks };
}

export function summarizeVerification({ index } = {}) {
  const records = Object.values(index || {});
  return {
    total: records.length,
    verified: records.filter((row) => row.verificationStatus === "verified").length,
    unverified: records.filter((row) => row.verificationStatus === "unverified").length,
    missing_source: records.filter((row) => row.verificationStatus === "missing_source").length,
    algorithmVersion: EVIDENCE_ALGORITHM_VERSION,
  };
}

/**
 * 探索证据链与统一索引对齐：链上条目只借用索引结论，不自行判定。
 * 索引里没有对应记录时保持 unverified，并保留原始状态便于追溯。
 */
export function syncEvidenceChain({ chain = [], index = {}, sourcesById } = {}) {
  const records = index || {};
  const map = sourcesById instanceof Map ? sourcesById : new Map();
  for (const item of chain || []) {
    if (!item || typeof item !== "object") continue;
    const legacyId = text(item.id, 80);
    const sourceId = text(item.sourceId, 120);
    const source = map.get(sourceId) || null;
    const ids = source || !sourceId ? [sourceId].filter(Boolean) : [];
    const evidenceId = canonicalEvidenceId({ sourceIds: ids.length ? ids : [sourceId].filter(Boolean), excerpt: item.excerpt, claim: item.claim });
    const record = records[evidenceId];
    if (legacyId && legacyId !== evidenceId) item.legacyEvidenceId = legacyId;
    if (record) {
      item.evidenceId = evidenceId;
      item.verificationStatus = record.verificationStatus;
      item.verificationReason = record.verificationReason;
      item.verifiedAt = record.verifiedAt;
    } else {
      item.evidenceId = evidenceId;
      item.verificationStatus = "unverified";
      item.verificationReason = item.excerpt ? "unverified_unified" : "missing_excerpt";
      item.verifiedAt = "";
    }
    if (item.status && item.verificationStatus !== "verified") item.legacyStatus = item.status;
  }
  return chain;
}

/** 观点关系里的 evidenceIds 统一映射为稳定 evidenceId，原始 ID 保留。 */
export function mapRelationEvidenceIds({ relations = [], chain = [] } = {}) {
  const byLegacy = new Map();
  for (const item of chain || []) {
    if (!item) continue;
    const key = text(item.id, 80);
    if (key) byLegacy.set(key, item.evidenceId || "");
  }
  return (relations || []).map((relation) => {
    const legacy = uniqueIds(relation?.evidenceIds);
    const mapped = uniqueIds(legacy.map((id) => byLegacy.get(id) || (/^ev_[0-9a-f]{16}$/.test(id) ? id : "")));
    return {
      ...relation,
      evidenceIds: mapped,
      legacyEvidenceIds: relation?.legacyEvidenceIds || legacy,
    };
  });
}

export function isCanonicalEvidenceId(value) {
  return /^ev_[0-9a-f]{16}$/.test(String(value || ""));
}
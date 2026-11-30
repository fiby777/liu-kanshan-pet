/**
 * P1.7-C P0-3-A：报告 References 的确定性生成。
 *
 * 规则：
 * - 只从真实存在的来源记录生成引用；没有 URL 的来源不进入有效 references（记录原因）。
 * - 标题/作者/平台/URL 一律来自来源数据，不采信模型编造的字段。
 * - 模型给出的 reference 只有在 sourceId 存在且 URL 一致时才保留其摘录提示；
 *   摘录是否成立仍由既有逐字验证（evidence-verify）判定，本模块不做放宽。
 * - 摘录只使用该来源已通过验证的证据链摘录，不跨来源借用。
 */

export const REPORT_REFERENCES_VERSION = "report-references-1.0";
export const REFERENCE_LIMIT = 30;

function text(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function isHttpUrl(value) {
  const raw = String(value || "");
  return /^https?:\/\/[^\s]+$/i.test(raw);
}

export function hostOf(value) {
  try {
    return new URL(String(value)).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function urlKeyOf(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    url.hash = "";
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    url.hostname = url.hostname.replace(/^www\./i, "").toLowerCase();
    return url.toString();
  } catch {
    return raw;
  }
}

function verifiedExcerptOf(evidenceChain, sourceId) {
  const list = Array.isArray(evidenceChain) ? evidenceChain : [];
  for (const item of list) {
    if (!item || String(item.sourceId || "") !== String(sourceId || "")) continue;
    if (item.verificationStatus !== "verified") continue;
    const excerpt = text(item.excerpt, 300);
    if (!excerpt) continue;
    return { excerpt, evidenceId: text(item.evidenceId || item.id, 80) };
  }
  return { excerpt: "", evidenceId: "" };
}

/**
 * 生成确定性 references，并与模型提供的引用合并（模型只贡献“指向哪个来源”和摘录提示）。
 * 返回 { references, diagnostics }。
 */
export function buildDeterministicReferences({
  sources = [],
  evidenceChain = [],
  modelReferences = [],
  limit = REFERENCE_LIMIT,
} = {}) {
  const list = Array.isArray(sources) ? sources.filter((source) => source && typeof source === "object") : [];
  const diagnostics = {
    version: REPORT_REFERENCES_VERSION,
    sourceCount: list.length,
    dropped: [],
    duplicates: [],
    modelRefs: { received: Array.isArray(modelReferences) ? modelReferences.length : 0, kept: 0, dropped: [] },
  };

  const byUrl = new Map();
  const byId = new Map();
  const references = [];
  for (const source of list) {
    const sourceId = text(source.id, 120);
    const url = text(source.url || source.finalUrl, 1000);
    if (!isHttpUrl(url)) {
      diagnostics.dropped.push({ sourceId, reason: "missing_url" });
      continue;
    }
    const key = urlKeyOf(url);
    const duplicate = byUrl.get(key);
    if (duplicate) {
      diagnostics.duplicates.push({ sourceId, duplicateOf: duplicate.sourceId });
      byId.set(sourceId, duplicate);
      continue;
    }
    const verified = verifiedExcerptOf(evidenceChain, sourceId);
    const reference = {
      sourceId,
      title: text(source.title || hostOf(url), 240),
      url,
      finalUrl: text(source.finalUrl || url, 1000),
      author: text(source.author, 120),
      publisher: hostOf(url),
      contentType: text(source.contentType, 40),
      contentStatus: text(source.contentStatus, 40),
      canonicalSourceId: text(source.canonicalSourceId, 40),
      retrievedAt: text(source.retrievedAt || source.fetchedAt, 40),
      excerpt: verified.excerpt,
      excerptLength: verified.excerpt.length,
      excerptOrigin: verified.excerpt ? "verified_evidence" : "",
      excerptEvidenceId: verified.evidenceId,
      verificationStatus: verified.excerpt ? "verified" : "unverified",
      verificationReason: verified.excerpt ? "exact_excerpt" : "missing_excerpt",
    };
    byUrl.set(key, reference);
    byId.set(sourceId, reference);
    references.push(reference);
  }

  // 模型提供的引用：只保留指向真实来源的记录；URL 不一致直接丢弃（防编造）。
  for (const raw of Array.isArray(modelReferences) ? modelReferences : []) {
    const value = raw && typeof raw === "object" ? raw : {};
    const sourceId = text(value.sourceId || value.source_id, 120);
    const target = byId.get(sourceId);
    if (!target) {
      diagnostics.modelRefs.dropped.push({ sourceId, reason: sourceId ? "unknown_source" : "missing_source_id" });
      continue;
    }
    const modelUrl = text(value.url, 1000);
    if (modelUrl && urlKeyOf(modelUrl) !== urlKeyOf(target.url)) {
      diagnostics.modelRefs.dropped.push({ sourceId, reason: "url_mismatch" });
      continue;
    }
    diagnostics.modelRefs.kept += 1;
    if (!target.excerpt) {
      const hint = text(value.excerpt, 300);
      if (hint) {
        // 只作为待验证候选，最终是否成立由 evidence-verify 决定。
        target.excerpt = hint;
        target.excerptOrigin = "model";
        target.excerptLength = hint.length;
        target.verificationStatus = "unverified";
        target.verificationReason = "pending_verification";
      }
    }
  }

  const finalList = references.slice(0, limit).map((reference) => ({ ...reference }));
  return {
    references: finalList,
    diagnostics: {
      ...diagnostics,
      total: finalList.length,
      withUrl: references.length,
      withVerifiedExcerpt: finalList.filter((item) => item.excerptOrigin === "verified_evidence").length,
      withModelExcerpt: finalList.filter((item) => item.excerptOrigin === "model").length,
    },
  };
}

/**
 * References 完整性摘要：给 partialReasons 使用。
 * 缺失统计全为 null 时表示不可判定（unavailable），不是 0。
 */
export function summarizeReferences(report, sources = []) {
  const references = Array.isArray(report?.references) ? report.references : null;
  const sourceList = Array.isArray(sources) ? sources : [];
  const withUrl = sourceList.filter((source) => isHttpUrl(source?.url || source?.finalUrl)).length;
  if (!references) {
    return { available: false, total: null, withUrl, missing: null, invalidSourceIds: null, withoutExcerpt: null };
  }
  const validIds = new Set(sourceList.map((source) => text(source.id, 120)).filter(Boolean));
  const invalidSourceIds = [...new Set(references
    .map((reference) => text(reference?.sourceId, 120))
    .filter((id) => !id || !validIds.has(id)))];
  return {
    available: true,
    total: references.length,
    withUrl,
    missing: withUrl > 0 && references.length === 0,
    invalidSourceIds,
    withoutExcerpt: references.filter((reference) => !text(reference?.excerpt, 300)).length,
  };
}
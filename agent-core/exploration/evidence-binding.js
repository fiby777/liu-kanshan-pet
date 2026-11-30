/**
 * 观点 ↔ 证据绑定（Stage 40 P1.7-C · P0-2）
 *
 * 规则（严格，不猜）：
 * 1. 证据记录必须真实存在，且有非空 evidenceId（或 id）。
 * 2. 证据必须通过 supportsViewpoints 明确指向该观点（不做文本相似度推断）。
 * 3. 观点必须真实存在（调用方传入的观点集合）。
 * 4. 证据的 sourceId 必须能追溯到真实来源（sources 提供时校验）。
 * 5. 证据必须来自观点自己声明的来源（viewpoint.sourceIds），不跨来源借用。
 * 6. 证据不得被标记为不可用（source_unavailable / source_missing / content_unavailable）。
 * 7. 绑定（关联）与验证是两个维度：默认绑定所有“记录有效、指向该观点、来源可追溯”的证据，
 *    验证状态单独统计（verifiedEvidenceLinks / viewpointsWithVerifiedEvidence）。
 *    若调用方要求只绑定已验证证据，传 requireVerified: true（保持既有验证标准，不放宽）。
 *
 * 输出：新的 viewpoints 数组（不修改入参）+ 统计 + 诊断。
 */

export const EVIDENCE_BINDING_VERSION = "evidence-binding-1.0";
export const EVIDENCE_BINDING_LIMIT = 8;

const UNAVAILABLE_STATUSES = new Set(["source_unavailable", "source_missing"]);
const UNAVAILABLE_REASONS = new Set(["content_unavailable", "missing_source", "source_id_invalid"]);

function text(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function evidenceIdOf(item) {
  return text(item?.evidenceId || item?.id, 80);
}

function sourceIdOf(item) {
  return text(item?.sourceId, 120);
}

/**
 * 判断某条证据能否作为该观点的“有效支持证据”。
 * 返回 { ok, reason }，reason 用于诊断统计。
 */
export function classifyEvidenceLink(item, viewpoint, context = {}) {
  const { sourcesById = null, requireVerified = true } = context;
  if (!item || !viewpoint) return { ok: false, reason: "missing_record" };
  const evidenceId = evidenceIdOf(item);
  if (!evidenceId) return { ok: false, reason: "missing_evidence_id" };
  const supports = Array.isArray(item.supportsViewpoints) ? item.supportsViewpoints : [];
  if (!supports.includes(viewpoint.id)) return { ok: false, reason: "not_linked_to_viewpoint" };
  const sourceId = sourceIdOf(item);
  if (!sourceId) return { ok: false, reason: "missing_source_id" };
  if (sourcesById && !sourcesById.has(sourceId)) return { ok: false, reason: "unknown_source" };
  const viewpointSources = Array.isArray(viewpoint.sourceIds) ? viewpoint.sourceIds : [];
  if (viewpointSources.length && !viewpointSources.includes(sourceId)) {
    return { ok: false, reason: "cross_source_borrow" };
  }
  if (UNAVAILABLE_STATUSES.has(String(item.status || ""))) return { ok: false, reason: "source_unavailable" };
  if (UNAVAILABLE_REASONS.has(String(item.verificationReason || ""))) return { ok: false, reason: "content_unavailable" };
  if (requireVerified && item.verificationStatus !== "verified") {
    return { ok: false, reason: item.verificationStatus === "unverified" ? "unverified_link" : "verification_unknown" };
  }
  return { ok: true, reason: "linked" };
}

export function bindViewpointEvidence({
  viewpoints = [],
  evidenceChain = [],
  sources = null,
  requireVerified = false,
  limit = EVIDENCE_BINDING_LIMIT,
} = {}) {
  const list = Array.isArray(viewpoints) ? viewpoints.filter((item) => item && item.id) : [];
  const chain = Array.isArray(evidenceChain) ? evidenceChain.filter(Boolean) : [];
  const sourcesById = Array.isArray(sources) && sources.length
    ? new Set(sources.map((source) => text(source?.id, 120)).filter(Boolean))
    : null;
  const viewpointIds = new Set(list.map((item) => item.id));

  const diagnostics = {
    version: EVIDENCE_BINDING_VERSION,
    requireVerified,
    invalidViewpointIds: [],
    invalidEvidenceIds: [],
    rejectedLinks: [],
    totals: { evidenceRecords: chain.length, viewpointCount: list.length },
  };
  const reject = (evidenceId, viewpointId, reason, item) => {
    diagnostics.rejectedLinks.push({
      evidenceId: evidenceId || "",
      viewpointId: viewpointId || "",
      reason,
      sourceId: sourceIdOf(item),
    });
  };

  // 诊断：supportsViewpoints 指向不存在的观点；evidenceId 缺失/重复。
  const seenEvidence = new Set();
  for (const item of chain) {
    const evidenceId = evidenceIdOf(item);
    if (!evidenceId) {
      diagnostics.invalidEvidenceIds.push({ evidenceId: "", reason: "missing_evidence_id", sourceId: sourceIdOf(item) });
      continue;
    }
    if (seenEvidence.has(evidenceId)) {
      diagnostics.invalidEvidenceIds.push({ evidenceId, reason: "duplicate_evidence_id" });
      continue;
    }
    seenEvidence.add(evidenceId);
    for (const viewpointId of Array.isArray(item.supportsViewpoints) ? item.supportsViewpoints : []) {
      if (!viewpointIds.has(viewpointId)) {
        diagnostics.invalidViewpointIds.push({ viewpointId: String(viewpointId || ""), evidenceId });
      }
    }
  }

  // 诊断：观点自己声明的 evidenceIds 若在证据链里找不到，记录下来（不静默丢弃）。
  for (const viewpoint of list) {
    for (const id of Array.isArray(viewpoint.evidenceIds) ? viewpoint.evidenceIds : []) {
      const value = text(id, 80);
      if (value && !seenEvidence.has(value)) {
        diagnostics.invalidEvidenceIds.push({ evidenceId: value, reason: "unknown_evidence_id", sourceId: "" });
      }
    }
  }

  const bound = list.map((viewpoint) => {
    const ids = [];
    for (const item of chain) {
      const check = classifyEvidenceLink(item, viewpoint, { sourcesById, requireVerified });
      if (!check.ok) {
        if (check.reason !== "not_linked_to_viewpoint") reject(evidenceIdOf(item), viewpoint.id, check.reason, item);
        continue;
      }
      const evidenceId = evidenceIdOf(item);
      if (!ids.includes(evidenceId)) ids.push(evidenceId);
      if (ids.length >= limit) break;
    }
    return { ...viewpoint, evidenceIds: ids };
  });

  const chainById = new Map(chain.map((row) => [evidenceIdOf(row), row]));
  const allIds = new Set();
  let linksTotal = 0;
  let verifiedLinks = 0;
  let unverifiedLinks = 0;
  for (const viewpoint of bound) {
    for (const evidenceId of viewpoint.evidenceIds) {
      allIds.add(evidenceId);
      linksTotal += 1;
      const item = chainById.get(evidenceId);
      if (item && item.verificationStatus === "verified") verifiedLinks += 1;
      else unverifiedLinks += 1;
    }
  }
  const rejected = diagnostics.rejectedLinks;
  const viewpointsWithVerified = bound.filter((viewpoint) => viewpoint.evidenceIds.some((evidenceId) => {
    const item = chainById.get(evidenceId);
    return item && item.verificationStatus === "verified";
  })).length;
  const stats = {
    version: EVIDENCE_BINDING_VERSION,
    requireVerified,
    viewpointsTotal: bound.length,
    viewpointsWithEvidence: bound.filter((viewpoint) => viewpoint.evidenceIds.length > 0).length,
    viewpointsWithoutEvidence: bound.filter((viewpoint) => viewpoint.evidenceIds.length === 0).length,
    viewpointsWithVerifiedEvidence: viewpointsWithVerified,
    evidenceLinksTotal: linksTotal,
    uniqueEvidenceLinked: allIds.size,
    verifiedEvidenceLinks: verifiedLinks,
    unverifiedEvidenceLinks: unverifiedLinks,
    invalidEvidenceLinks: rejected.filter((item) => item.reason !== "unverified_link").length,
    rejectedUnverifiedLinks: rejected.filter((item) => item.reason === "unverified_link").length,
    invalidViewpointIds: diagnostics.invalidViewpointIds.length,
    invalidEvidenceIds: diagnostics.invalidEvidenceIds.length,
  };
  stats.viewpointsWithEvidenceRatio = stats.viewpointsTotal ? stats.viewpointsWithEvidence / stats.viewpointsTotal : null;
  stats.evidenceTraceabilityRate = stats.viewpointsTotal ? stats.viewpointsWithEvidence / stats.viewpointsTotal : null;

  return { viewpoints: bound, diagnostics, stats };
}

/**
 * 只读统计（可用于指标或报告）：不重建绑定，只按绑定规则统计现状。
 * 所有比率在分母为 0 时返回 null（unavailable），不返回 0。
 */
export function summarizeViewpointEvidence({ viewpoints = [], evidenceChain = [], sources = null, requireVerified = false } = {}) {
  const result = bindViewpointEvidence({ viewpoints, evidenceChain, sources, requireVerified });
  return {
    version: EVIDENCE_BINDING_VERSION,
    ...result.stats,
    evidenceLinksTotal: result.stats.evidenceLinksTotal,
    reference: result.stats.viewpointsWithEvidence,
  };
}
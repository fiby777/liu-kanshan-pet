import { contentHash12 } from "../exploration/schema.js";

/**
 * Claim-Evidence Traceability Checker（P1-3）。
 *
 * 只使用任务/报告中已经存在的数据建立连接：
 * - 结论/主要发现 → 证据（按文本包含关系匹配，不做语义推理）
 * - 证据 → 来源（支持/反对方来源 ID）
 * - 观点（task.viewpoints）→ claimId 同算法对齐
 * 文本相似度只用于给出 “候选证据” 提示，不参与状态判定。
 */

export const CLAIM_TRACE_VERSION = "claim-trace-1.0";
export const TRACE_STATUSES = ["supported", "partial", "insufficient", "countered", "unverifiable"];
export const TRACE_KINDS = ["conclusion", "keyFinding", "evidence"];

const MAX_CLAIMS = 40;
const MAX_EXCERPT = 300;
const MAX_LINKS = 12;

function text(value, max = 600) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function list(value, max = 30) {
  return Array.isArray(value) ? value.slice(0, max) : [];
}

function normalize(value) {
  return String(value || "").replace(/\s+/g, "").toLowerCase();
}

function sentences(value, limit = 12) {
  const raw = text(value, 4000);
  if (!raw) return [];
  return raw
    .split(/(?<=[。！？!?；;\n])/)
    .map((item) => item.trim())
    .filter((item) => item.replace(/[\s。！？!?；;，,、]/g, "").length >= 8)
    .slice(0, limit);
}

function bigramOverlap(left, right) {
  const a = normalize(left);
  const b = normalize(right);
  if (a.length < 4 || b.length < 4) return 0;
  const grams = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a.slice(i, i + 2);
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  let hit = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.slice(i, i + 2);
    const count = grams.get(gram) || 0;
    if (count > 0) {
      hit += 1;
      grams.set(gram, count - 1);
    }
  }
  return hit / Math.max(1, b.length - 1);
}

function evidenceEntries(report) {
  return list(report?.evidence, 40)
    .map((entry) => {
      const value = entry && typeof entry === "object" ? entry : {};
      return {
        evidenceId: text(value.evidenceId ?? value.evidence_id, 80),
        claim: text(value.claim, 1500),
        supportingSourceIds: list(value.supportingSourceIds ?? value.supporting_source_ids, 10),
        opposingSourceIds: list(value.opposingSourceIds ?? value.opposing_source_ids, 10),
        excerpt: text(value.excerpt, MAX_EXCERPT + 100).slice(0, MAX_EXCERPT),
        verificationStatus: text(value.verificationStatus ?? value.verification_status, 40) || "unverified",
        verificationReason: text(value.verificationReason ?? value.verification_reason, 80),
      };
    })
    .filter((entry) => entry.claim);
}

function matchEvidence(claimText, entries) {
  const target = normalize(claimText);
  if (!target) return [];
  const direct = [];
  const candidates = [];
  for (const entry of entries) {
    const candidate = normalize(entry.claim);
    if (!candidate) continue;
    if (candidate === target || candidate.includes(target) || target.includes(candidate)) {
      direct.push(entry);
    } else if (bigramOverlap(claimText, entry.claim) >= 0.5) {
      candidates.push(entry);
    }
  }
  return [direct, candidates];
}

function viewpointsOf(task) {
  return list(task?.viewpoints, 40)
    .map((entry) => {
      const value = entry && typeof entry === "object" ? entry : {};
      const content = text(value.claim ?? value.content, 1500);
      if (!content) return null;
      return {
        claimId: text(value.claimId, 40) || "clm_" + contentHash12(content),
        text: content,
        sourceIds: list(value.sourceIds, 10),
      };
    })
    .filter(Boolean);
}

function relationOpposingClaimIds(task, claimId) {
  const relations = list(task?.viewpointRelations, 80);
  const result = new Set();
  for (const relation of relations) {
    const value = relation && typeof relation === "object" ? relation : {};
    const type = text(value.type, 40);
    if (!["opposes", "contradicts"].includes(type)) continue;
    if (value.fromId === claimId && value.toId) result.add(String(value.toId));
    if (value.toId === claimId && value.fromId) result.add(String(value.fromId));
  }
  return [...result];
}

function traceOf({ text: claimText, kind, entries, viewpoints, task }) {
  const claimId = "clm_" + contentHash12(claimText);
  const [direct, candidates] = matchEvidence(claimText, entries);
  const matchedViewpoints = viewpoints.filter((vp) => vp.claimId === claimId || normalize(vp.text) === normalize(claimText));
  const opposingClaims = relationOpposingClaimIds(task, claimId);
  const links = [];

  for (const entry of direct) {
    links.push({ from: "claim", to: "evidence", targetId: entry.evidenceId, kind: "evidence" });
    for (const sourceId of entry.supportingSourceIds) {
      links.push({ from: "evidence", to: "source", targetId: sourceId, kind: "evidence" });
    }
    for (const sourceId of entry.opposingSourceIds) {
      links.push({ from: "evidence", to: "source", targetId: sourceId, kind: "evidence", opposing: true });
    }
  }
  for (const viewpoint of matchedViewpoints) {
    links.push({ from: "claim", to: "viewpoint", targetId: viewpoint.claimId, kind: "evidence" });
  }
  for (const candidate of candidates) {
    links.push({ from: "claim", to: "evidence", targetId: candidate.evidenceId, kind: "model_inference" });
  }

  const sourceIds = [...new Set([
    ...direct.flatMap((entry) => entry.supportingSourceIds),
    ...matchedViewpoints.flatMap((vp) => vp.sourceIds),
  ])];
  const opposingSourceIds = [...new Set(direct.flatMap((entry) => entry.opposingSourceIds))];
  const verified = direct.filter((entry) => entry.verificationStatus === "verified" && entry.excerpt);
  const excerpt = verified[0]?.excerpt || direct[0]?.excerpt || "";

  let status = "insufficient";
  let reason = "没有找到与该结论直接对应的证据记录。";
  if (direct.length === 0 && sourceIds.length === 0) {
    status = "unverifiable";
    reason = "结论没有任何可追溯的来源记录。";
  } else if (direct.length === 0) {
    status = "insufficient";
    reason = "结论只关联到观点来源，没有直接证据记录。";
  } else if (verified.length === 0) {
    status = "partial";
    reason = "存在对应证据记录，但未通过逐字校验（或有摘录缺失）。";
  } else {
    status = "supported";
    reason = "存在通过逐字校验的证据与对应来源。";
  }
  if (opposingSourceIds.length > 0 || opposingClaims.length > 0) {
    status = "countered";
    reason = "存在反向证据或对立观点，结论需要限定条件。";
  }

  const warnings = [];
  if (candidates.length && direct.length === 0) {
    warnings.push("存在文本相近但未直接对应的证据，仅作候选提示，不计入证据。");
  }

  return {
    claimId,
    text: claimText.slice(0, 1500),
    kind,
    status,
    reason,
    evidenceIds: direct.map((entry) => entry.evidenceId).filter(Boolean).slice(0, MAX_LINKS),
    candidateEvidenceIds: candidates.map((entry) => entry.evidenceId).filter(Boolean).slice(0, MAX_LINKS),
    sourceIds: sourceIds.slice(0, MAX_LINKS),
    opposingSourceIds: opposingSourceIds.slice(0, MAX_LINKS),
    viewpointIds: matchedViewpoints.map((vp) => vp.claimId).slice(0, MAX_LINKS),
    opposingClaimIds: opposingClaims.slice(0, MAX_LINKS),
    excerpt,
    excerptLength: excerpt.length,
    links: links.slice(0, MAX_LINKS * 3),
    warnings,
  };
}

export function summarizeTraces(claims) {
  const counts = { total: claims.length, supported: 0, partial: 0, insufficient: 0, countered: 0, unverifiable: 0 };
  for (const claim of claims) {
    if (counts[claim.status] != null) counts[claim.status] += 1;
  }
  const withEvidence = claims.filter((claim) => claim.evidenceIds.length > 0).length;
  const withExcerpt = claims.filter((claim) => claim.excerpt).length;
  counts.withEvidence = withEvidence;
  counts.withExcerpt = withExcerpt;
  counts.evidenceRatio = claims.length ? Math.round((withEvidence / claims.length) * 100) : 0;
  counts.excerptRatio = claims.length ? Math.round((withExcerpt / claims.length) * 100) : 0;
  return counts;
}

export function buildClaimTraces({ report, task } = {}) {
  const safeReport = report && typeof report === "object" ? report : {};
  const safeTask = task && typeof task === "object" ? task : {};
  const entries = evidenceEntries(safeReport);
  const viewpoints = viewpointsOf(safeTask);
  const claims = [];
  const seen = new Set();
  const push = (claimText, kind) => {
    const value = text(claimText, 1500);
    if (!value) return;
    const id = "clm_" + contentHash12(value);
    const key = `${kind}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    claims.push(traceOf({ text: value, kind, entries, viewpoints, task: safeTask }));
  };

  for (const sentence of sentences(safeReport.conclusion, 8)) push(sentence, "conclusion");
  for (const finding of list(safeReport.keyFindings, 20)) {
    for (const sentence of sentences(finding, 3)) push(sentence, "keyFinding");
  }
  for (const entry of entries) push(entry.claim, "evidence");

  const trimmed = claims.slice(0, MAX_CLAIMS);
  const warnings = [];
  if (claims.length > trimmed.length) warnings.push(`结论条目超过 ${MAX_CLAIMS} 条，仅保留前 ${MAX_CLAIMS} 条。`);
  if (entries.length === 0) warnings.push("报告没有证据记录，所有结论只能标记为证据不足。");

  const deduped = [];
  const seenClaims = new Map();
  for (const claim of claims) {
    const existing = seenClaims.get(claim.claimId);
    if (!existing) {
      seenClaims.set(claim.claimId, claim);
      deduped.push(claim);
      continue;
    }
    // 同一主张可能同时出现在结论与要点里：合并证据/来源/链接，保留先出现的状态。
    for (const key of ["evidenceIds", "candidateEvidenceIds", "sourceIds", "opposingSourceIds", "viewpointIds", "opposingClaimIds"]) {
      if (Array.isArray(claim[key]) && claim[key].length) {
        existing[key] = Array.from(new Set([...(existing[key] || []), ...claim[key]]));
      }
    }
    if (claim.excerpt && !existing.excerpt) {
      existing.excerpt = claim.excerpt;
      existing.excerptLength = claim.excerptLength;
    }
    existing.links = [...(existing.links || []), ...(claim.links || [])].filter(
      (link, index, all) => all.findIndex((row) => row.kind === link.kind && row.targetId === link.targetId && row.from === link.from) === index,
    );
  }

  return {
    version: CLAIM_TRACE_VERSION,
    computedAt: new Date().toISOString(),
    claims: deduped,
    counts: summarizeTraces(deduped),
    warnings,
  };
}
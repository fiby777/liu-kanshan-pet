/**
 * 阶段四十：多观点、关系与证据链的纯数据模型。
 * 这里不调用模型、不访问网络，方便单元测试和跨模块复用。
 */

export const EXPLORATION_VERSION = 1;

export const VIEWPOINT_RELATIONS = Object.freeze([
  "supports",
  "opposes",
  "supplements",
  "conflicts",
  "different_premises",
  "different_scope",
  "different_definitions",
  "insufficient_evidence",
  "unknown",
]);

export const EVIDENCE_STATUSES = Object.freeze([
  "multiple_sources",
  "single_source",
  "contested",
  "insufficient",
  "unverified",
  "source_unavailable",
  "source_missing",
]);

export const RESEARCH_TYPES = Object.freeze([
  "topic",
  "product",
  "commodity",
  "technology",
  "learning_material",
  "knowledge_map",
]);

const EVIDENCE_TYPES = new Set(["fact", "opinion", "experience", "speculation", "value", "advice", "unknown"]);

function text(value, max = 2000) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}

function strings(value, max = 12, chars = 500) {
  return (Array.isArray(value) ? value : []).map((item) => {
    if (item && typeof item === "object") return text(item.content || item.text || item.claim || item.point, chars);
    return text(item, chars);
  }).filter(Boolean).slice(0, max);
}

function sourceIds(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((item) => text(item, 120)).filter(Boolean))].slice(0, 20);
}

function hashId(prefix, value) {
  let hash = 2166136261;
  const raw = String(value || "");
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}_${(hash >>> 0).toString(36)}`;
}

export function normalizeViewpoint(raw = {}, source = {}) {
  const item = raw && typeof raw === "object" ? raw : {};
  const claim = text(item.claim || item.content, 1200);
  return {
    id: text(item.id || item.viewpointId, 80) || hashId("view", `${source.id || source.url || ""}|${claim}`),
    claim,
    subject: text(item.subject, 200),
    premises: strings(item.premises || item.supportingArguments || item.arguments, 10, 400),
    arguments: strings(item.arguments, 10, 500),
    examples: strings(item.examples, 8, 400),
    scope: strings(item.scope, 10, 300),
    sourceIds: sourceIds([...(item.sourceIds || []), item.sourceId, source.id].filter(Boolean)),
    evidenceIds: sourceIds(item.evidenceIds),
    confidence: ["high", "medium", "low", "unknown"].includes(item.confidence) ? item.confidence : "unknown",
    limitations: strings(item.limitations, 8, 400),
    viewpointType: ["fact", "opinion", "experience", "speculation", "value", "advice"].includes(item.viewpointType || item.type)
      ? item.viewpointType || item.type
      : "opinion",
    sourceTitle: text(source.title || item.sourceTitle, 240),
    sourceUrl: text(source.url || item.sourceUrl, 1000),
    verified: sourceIds([...(item.sourceIds || []), item.sourceId, source.id].filter(Boolean)).length > 0,
  };
}

export function normalizeEvidence(raw = {}, source = {}) {
  const item = raw && typeof raw === "object" ? raw : {};
  const claim = text(item.claim, 1500);
  const status = EVIDENCE_STATUSES.includes(item.status) ? item.status : "unverified";
  return {
    id: text(item.id || item.evidenceId, 80) || hashId("ev", `${source.id || source.url || ""}|${claim}`),
    claim,
    sourceId: text(item.sourceId || source.id, 120),
    sourceTitle: text(item.sourceTitle || source.title, 240),
    sourceUrl: text(item.sourceUrl || source.url, 1000),
    sourceType: text(item.sourceType || source.contentType, 40),
    author: text(item.author || source.author, 120),
    publishedAt: text(item.publishedAt, 40),
    retrievedAt: text(item.retrievedAt, 40),
    excerpt: text(item.excerpt, 500),
    supportsViewpoints: sourceIds(item.supportsViewpoints),
    opposesViewpoints: sourceIds(item.opposesViewpoints),
    limitations: strings(item.limitations, 8, 400),
    status,
    type: EVIDENCE_TYPES.has(item.type) ? item.type : "unknown",
  };
}

export const RELATION_METHODS = Object.freeze(["rule", "model", "manual"]);
export const RELATION_STATUSES = Object.freeze(["verified", "inferred", "candidate", "unsupported", "rejected"]);
const CONFIDENCE_SCORE = Object.freeze({ high: 0.72, medium: 0.52, low: 0.32 });

export function normalizeViewpointRelation(raw = {}) {
  const item = raw && typeof raw === "object" ? raw : {};
  const id = text(item.id || item.relationId, 80) || hashId("rel", `${item.from || ""}|${item.to || ""}|${item.type || ""}`);
  const relationType = VIEWPOINT_RELATIONS.includes(item.relationType || item.type) ? (item.relationType || item.type) : "unknown";
  const confidence = ["high", "medium", "low", "unknown"].includes(item.confidence) ? item.confidence : "unknown";
  const evidenceIds = sourceIds(item.evidenceIds);
  let status = RELATION_STATUSES.includes(item.status) ? item.status : "inferred";
  if (status === "verified" && !evidenceIds.length) status = "unsupported";
  const confidenceScore = Number.isFinite(item.confidenceScore)
    ? Math.round(Math.max(0, Math.min(1, item.confidenceScore)) * 100) / 100
    : (CONFIDENCE_SCORE[confidence] ?? null);
  return {
    id,
    relationId: id,
    from: text(item.sourceViewpointId || item.from, 80),
    to: text(item.targetViewpointId || item.to, 80),
    sourceViewpointId: text(item.sourceViewpointId || item.from, 80),
    targetViewpointId: text(item.targetViewpointId || item.to, 80),
    type: relationType,
    relationType,
    method: RELATION_METHODS.includes(item.method) ? item.method : "rule",
    status,
    confidence,
    confidenceScore,
    confidenceHeuristic: true,
    evidenceIds,
    evidenceScope: text(item.evidenceScope, 40) || "relation",
    rationale: text(item.explanation || item.rationale, 500),
    explanation: text(item.explanation || item.rationale, 500),
    createdAt: text(item.createdAt, 40),
  };
}

export function normalizeGap(raw = {}) {
  const item = raw && typeof raw === "object" ? raw : {};
  return {
    id: text(item.id, 80) || hashId("gap", `${item.type || ""}|${item.description || ""}`),
    type: text(item.type, 40) || "unknown",
    description: text(item.description, 600),
    relatedViewpointIds: sourceIds(item.relatedViewpointIds),
    queryCandidates: strings(item.queryCandidates, 5, 200),
    priority: ["high", "medium", "low"].includes(item.priority) ? item.priority : "medium",
    blockedReason: text(item.blockedReason, 300),
    preferredSource: ["zhihu", "web", "mixed", "any", "blocked"].includes(item.preferredSource)
      ? item.preferredSource
      : "any",
    sourceReason: text(item.sourceReason, 300),
    status: ["open", "searching", "resolved", "blocked"].includes(item.status) ? item.status : "open",
    relatedQuestion: text(item.relatedQuestion, 300),
  };
}

export function normalizeResearchType(raw = {}) {
  const item = raw && typeof raw === "object" ? raw : {};
  return {
    type: RESEARCH_TYPES.includes(item.type) ? item.type : "topic",
    confidence: ["high", "medium", "low", "unknown"].includes(item.confidence) ? item.confidence : "unknown",
    dimensions: strings(item.dimensions, 12, 80),
    missingSlots: strings(item.missingSlots, 8, 120),
    assumptions: strings(item.assumptions, 8, 200),
  };
}

export function normalizeExploration(raw = {}) {
  const item = raw && typeof raw === "object" ? raw : {};
  return {
    version: EXPLORATION_VERSION,
    researchType: normalizeResearchType(item.researchType),
    viewpoints: (Array.isArray(item.viewpoints) ? item.viewpoints : []).map((entry) => normalizeViewpoint(entry)),
    relations: (Array.isArray(item.relations) ? item.relations : []).map(normalizeViewpointRelation),
    evidence: (Array.isArray(item.evidence) ? item.evidence : []).map((entry) => normalizeEvidence(entry)),
    gaps: (Array.isArray(item.gaps) ? item.gaps : []).map(normalizeGap),
    rounds: Array.isArray(item.rounds) ? item.rounds.slice(-10) : [],
    stopReason: text(item.stopReason, 300),
  };
}

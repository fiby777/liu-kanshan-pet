/**
 * 阶段三十四：研究任务的领域模型。
 *
 * 任务只保存研究过程需要的最小字段。外部正文和用户长期记忆不能直接写进任务。
 */
import {
  RESEARCH_DEPTHS,
  RESEARCH_ID_PATTERN,
  RESEARCH_LIMITS,
  RESEARCH_OUTPUTS,
  RESEARCH_SCHEMA_VERSION,
  RESEARCH_STATUSES,
} from "./config.js";
import { ResearchError } from "./errors.js";
import { normalizeGap } from "../exploration/schema.js";
import { normalizeSourceStats } from "./source-stats.js";

const IMPORTANCE = new Set(["high", "medium", "low"]);
// P1.6-E-C：来源身份新轨（旁挂元数据）。只做校验与持久化，不参与任何历史 ID 计算。
const CANONICAL_SOURCE_ID_PATTERN = /^src_[0-9a-f]{16}$/;
const IDENTITY_STATUS_VALUES = new Set(["resolved", "missing_url", "invalid_url", "unsupported_scheme", "unresolved"]);
const IDENTITY_FLAG_VALUES = new Set(["http_scheme", "tracking_params_removed", "percent_normalized", "unresolved_ambiguous"]);
const WORK_STATUS = new Set(["pending", "searching", "completed", "failed", "skipped"]);
const ANALYSIS_STATUS = new Set(["pending", "analyzing", "completed", "failed", "skipped"]);
export const SOURCE_CONTENT_STATUSES = Object.freeze([
  "FULL_TEXT",
  "PARTIAL_TEXT",
  "SUMMARY_ONLY",
  "FAILED",
  "PENDING",
]);

function sourceStatus(raw, snippet) {
  if (SOURCE_CONTENT_STATUSES.includes(raw.contentStatus)) return raw.contentStatus;
  if (["page_dom", "manual_selection", "user_provided"].includes(raw.sourceMethod)) return "FULL_TEXT";
  if (raw.availability === "full") return "FULL_TEXT";
  if (raw.availability === "summary") return "SUMMARY_ONLY";
  if (raw.availability === "unavailable") return "FAILED";
  return snippet ? "SUMMARY_ONLY" : "PENDING";
}

function statusAvailability(status) {
  if (status === "FULL_TEXT") return "full";
  if (status === "PARTIAL_TEXT" || status === "SUMMARY_ONLY") return "summary";
  return "unavailable";
}

function text(value, max, field) {
  const result = String(value ?? "").trim();
  if (field && result.length > max) {
    throw new ResearchError("INVALID_RESEARCH_TASK", field + " 超过长度上限", { status: 400 });
  }
  return result.slice(0, max);
}

function list(value, max) {
  return Array.isArray(value)
    ? value.map((item) => text(item, 200)).filter(Boolean).slice(0, max)
    : [];
}

function iso(value, fallback) {
  const date = value ? new Date(value) : new Date(fallback);
  if (Number.isNaN(date.getTime())) {
    throw new ResearchError("INVALID_RESEARCH_TASK", "时间字段不是合法日期", { status: 400 });
  }
  return date.toISOString();
}

export function normalizeReportMeta(raw, now = Date.now()) {
  const source = raw && typeof raw === "object" ? raw : {};
  const alias = text(source.title, 160);
  const topicId = /^topic_[a-z0-9]{6,60}$/i.test(String(source.topicId || "")) ? source.topicId : "";
  const tags = Array.isArray(source.tags) ? source.tags.slice(0, 8).map((item) => text(item, 30)).filter(Boolean) : [];
  return {
    title: alias,
    favorite: Boolean(source.favorite),
    topicId,
    tags,
    savedAt: source.savedAt ? iso(source.savedAt, now) : "",
    updatedAt: source.updatedAt ? iso(source.updatedAt, now) : "",
  };
}

export function normalizeSubQuestion(raw, index) {
  const source = raw && typeof raw === "object" ? raw : {};
  const question = text(source.question, 500, "子问题");
  if (!question) {
    throw new ResearchError("INVALID_RESEARCH_TASK", "子问题不能为空", { status: 400 });
  }
  const priorityNumber = Number(source.priority);
  return {
    id: /^q[1-9]\d{0,2}$/.test(String(source.id || "")) ? source.id : "q" + (index + 1),
    question,
    priority: Number.isFinite(priorityNumber) ? Math.min(99, Math.max(1, Math.round(priorityNumber))) : index + 1,
    importance: IMPORTANCE.has(source.importance) ? source.importance : "medium",
    searchStatus: WORK_STATUS.has(source.searchStatus) ? source.searchStatus : "pending",
    analysisStatus: ANALYSIS_STATUS.has(source.analysisStatus) ? source.analysisStatus : "pending",
    informationGap: text(source.informationGap, 500),
    sources: list(source.sources, 10),
    directionId: /^d[1-9]\d{0,2}$/.test(String(source.directionId || "")) ? source.directionId : "",
    rationale: text(source.rationale, 300),
  };
}

export function normalizeDirection(raw, index) {
  const source = raw && typeof raw === "object" ? raw : {};
  const title = text(source.title, 80, "研究方向");
  if (!title) throw new ResearchError("INVALID_RESEARCH_TASK", "研究方向不能为空", { status: 400 });
  return {
    directionId: /^d[1-9]\d{0,2}$/.test(String(source.directionId || "")) ? source.directionId : "d" + (index + 1),
    title,
    summary: text(source.summary, 300),
    priority: Math.max(1, Math.min(99, Math.round(Number(source.priority) || index + 1))),
    subQuestionIds: list(source.subQuestionIds, 8),
  };
}

const PLAN_STEP_TYPES = new Set(["search", "analysis", "report"]);
const PLAN_TOOLS = new Set([
  "zhihu_search",
  "zhihu_global_search",
  "knowledge_analyze_content",
  "knowledge_compare_answers",
  "knowledge_generate_report",
]);
const PLAN_STEP_STATUSES = new Set(["pending", "running", "completed", "failed", "skipped"]);
const STEP_ID_PATTERN = /^s[1-9]\d{0,2}$/;
const QUESTION_ID_PATTERN = /^q[1-9]\d{0,2}$/;

function normalizeStepTimings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const iso = (value) => {
    if (!value) return "";
    const time = Date.parse(String(value));
    return Number.isFinite(time) ? new Date(time).toISOString() : "";
  };
  const ms = (value) => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.round(number) : 0;
  };
  const result = {
    queuedAt: iso(source.queuedAt),
    startedAt: iso(source.startedAt),
    completedAt: iso(source.completedAt),
    waitingDurationMs: ms(source.waitingDurationMs),
    executionDurationMs: ms(source.executionDurationMs),
    durationMs: ms(source.durationMs),
    resultStatus: text(source.resultStatus, 24),
  };
  return Object.values(result).some(Boolean) ? result : null;
}

export function normalizePlanStep(raw, index) {
  const source = raw && typeof raw === "object" ? raw : {};
  const stepType = PLAN_STEP_TYPES.has(source.stepType) ? source.stepType : "search";
  const selectedTool = PLAN_TOOLS.has(String(source.selectedTool || "")) ? source.selectedTool : "";
  if (!selectedTool) {
    throw new ResearchError("INVALID_RESEARCH_PLAN", "计划步骤缺少可用工具", { status: 400 });
  }
  const relatedSubQuestion = QUESTION_ID_PATTERN.test(String(source.relatedSubQuestion || ""))
    ? source.relatedSubQuestion
    : "";
  const dependencies = Array.isArray(source.dependencies)
    ? source.dependencies.filter((item) => STEP_ID_PATTERN.test(String(item || ""))).slice(0, 12)
    : [];
  return {
    stepId: STEP_ID_PATTERN.test(String(source.stepId || "")) ? source.stepId : "s" + (index + 1),
    stepType,
    relatedSubQuestion,
    relatedSubQuestions: Array.isArray(source.relatedSubQuestions)
      ? source.relatedSubQuestions.filter((item) => QUESTION_ID_PATTERN.test(String(item || ""))).slice(0, 8)
      : relatedSubQuestion ? [relatedSubQuestion] : [],
    objective: text(source.objective, 500, "计划目标"),
    searchQuery: text(source.searchQuery, 500),
    selectedTool,
    expectedInformation: text(source.expectedInformation, 600),
    priority: Math.max(1, Math.min(99, Math.round(Number(source.priority) || index + 1))),
    status: PLAN_STEP_STATUSES.has(source.status) ? source.status : "pending",
    // 阶段四十七：步骤计时。只接受数值/ISO 字符串，其它一律丢弃，避免脏数据污染任务文件。
    timings: normalizeStepTimings(source.timings),
    dependencies,
    inputFrom: Array.isArray(source.inputFrom) ? source.inputFrom.map((item) => text(item, 160)).filter(Boolean).slice(0, 8) : [],
  };
}

export function normalizePlanMeta(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    source: "local_rules",
    confirmationMode: source.confirmationMode === "auto" ? "auto" : "confirm",
    createdAt: iso(source.createdAt, Date.now()),
    estimatedCalls: Math.max(0, Math.min(99, Math.round(Number(source.estimatedCalls) || 0))),
  };
}

export function normalizeScope(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    domains: list(source.domains, RESEARCH_LIMITS.maxScopeItems),
    timeRange: text(source.timeRange, 80),
    geography: text(source.geography, 80),
    exclusions: list(source.exclusions, RESEARCH_LIMITS.maxScopeItems),
  };
}

function normalizeSourceItem(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const snippet = text(source.snippet, 500);
  const contentStatus = sourceStatus(source, snippet);
  return {
    id: text(source.id, 120),
    url: text(source.url, 500),
    title: text(source.title, 200),
    snippet,
    contentType: text(source.contentType, 40),
    typeLabel: text(source.typeLabel, 40),
    author: text(source.author, 80),
    sourceMethod: text(source.sourceMethod, 40),
    sourceProvider: ["zhihu", "web"].includes(source.sourceProvider) ? source.sourceProvider : "",
    sourceType: text(source.sourceType, 30),
    sourceTypeLabel: text(source.sourceTypeLabel, 40),
    sourceTypeEvidence: text(source.sourceTypeEvidence, 20),
    availability: statusAvailability(contentStatus),
    contentStatus,
    contentOrigin: text(source.contentOrigin || source.sourceMethod, 40),
    contentLength: Math.max(0, Math.min(200000, Math.round(Number(source.contentLength) || snippet.length))),
    isTruncated: source.isTruncated === true,
    textScope: ["page", "article", "excerpt"].includes(source.textScope) ? source.textScope : "",
    extractionMethod: text(source.extractionMethod, 80),
    extractionTime: source.extractionTime ? iso(source.extractionTime, Date.now()) : null,
    extractionError: text(source.extractionError, 300),
    contentHash: text(source.contentHash, 80),
    contentRef: text(source.contentRef, 80),
    fullAttempted: source.fullAttempted === true,
    analysisStatus: ["pending", "analyzing", "completed", "failed", "skipped"].includes(source.analysisStatus)
      ? source.analysisStatus
      : "pending",
    analysisError: text(source.analysisError, 300),
    subQuestionIds: list(source.subQuestionIds, 8),
    // P1.6-B3：内容形态与主题相关性必须落盘，否则保存一次就被白名单丢掉，
    // 分析阶段看不到 evidenceEligible，跳过逻辑等于没生效。
    pageKind: ["page", "homepage"].includes(source.pageKind) ? source.pageKind : "",
    contentKind: CONTENT_KIND_VALUES.includes(source.contentKind) ? source.contentKind : "",
    contentKindLabel: text(source.contentKindLabel, 20),
    contentKindConfidence: clamp01(source.contentKindConfidence),
    relevance: normalizeSourceRelevance(source.relevance),
    evidenceEligible: typeof source.evidenceEligible === "boolean" ? source.evidenceEligible : null,
    quoteEligible: typeof source.quoteEligible === "boolean" ? source.quoteEligible : null,
    citationAllowed: typeof source.citationAllowed === "boolean" ? source.citationAllowed : null,
    citationReason: text(source.citationReason, 40),
    ineligibilityReason: text(source.ineligibilityReason, 60),
    contentUnavailable: source.contentUnavailable === true,
    // P1.6-C P1：原始搜索 URL 与重定向后的最终 URL 必须同时保留。
    // 首页识别、来源类型、去重都以 finalUrl 为准，originalUrl 只用于追溯。
    originalUrl: text(source.originalUrl, 500),
    finalUrl: text(source.finalUrl, 500),
    redirectChain: list(source.redirectChain, 5).filter((row) => /^https?:\/\//i.test(row)).map((row) => row.slice(0, 500)),
    // P1.6-C P0：首页深链发现的结果摘要（不含 HTML、不含正文）。
    discovery: normalizeDiscovery(source.discovery),
    homepage: normalizeHomepage(source.homepage),
    // P1.6-E-C：身份新轨。缺失或非法一律回落为空/0，绝不猜测。
    deepLinkUrl: text(source.deepLinkUrl, 500),
    canonicalSourceId: CANONICAL_SOURCE_ID_PATTERN.test(String(source.canonicalSourceId || "")) ? String(source.canonicalSourceId) : "",
    canonicalSourceIdStatus: IDENTITY_STATUS_VALUES.has(String(source.canonicalSourceIdStatus || "")) ? String(source.canonicalSourceIdStatus) : "",
    identityVersion: Number.isFinite(Number(source.identityVersion)) ? Math.max(0, Math.min(9, Math.trunc(Number(source.identityVersion)))) : 0,
    identityFlags: [...new Set(list(source.identityFlags, 12).filter((flag) => IDENTITY_FLAG_VALUES.has(String(flag))).map((flag) => String(flag)))].slice(0, 6),
  };
}

function normalizeDiscovery(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    version: text(raw.version, 20),
    attempted: raw.attempted === true,
    homepageUrl: text(raw.homepageUrl, 500),
    candidateCount: Math.max(0, Math.min(20, Math.round(Number(raw.candidateCount) || 0))),
    fetchedCount: Math.max(0, Math.min(2, Math.round(Number(raw.fetchedCount) || 0))),
    acceptedUrl: text(raw.acceptedUrl, 500),
    reason: text(raw.reason, 60),
    rejected: list(raw.rejected, 2).map((row) => ({
      url: text(row && row.url, 500),
      reason: text(row && row.reason, 60),
    })),
  };
}

function normalizeHomepage(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    url: text(raw.url, 500),
    contentStatus: text(raw.contentStatus, 20),
    textScope: text(raw.textScope, 20),
    contentRef: text(raw.contentRef, 80),
    contentLength: Math.max(0, Math.min(200000, Math.round(Number(raw.contentLength) || 0))),
  };
}

const CONTENT_KIND_VALUES = [
  "dictionary", "encyclopedia", "navigation", "homepage", "official_doc",
  "paper", "product", "video", "forum_answer", "article", "unknown",
];

const RELEVANCE_VERDICT_VALUES = ["accept", "degrade", "reject", "uncertain"];

function clamp01(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(1, Math.round(number * 100) / 100));
}

function normalizeSourceRelevance(raw) {
  const value = raw && typeof raw === "object" ? raw : null;
  if (!value) return null;
  return {
    version: text(value.version, 20),
    verdict: RELEVANCE_VERDICT_VALUES.includes(value.verdict) ? value.verdict : "",
    score: Number.isFinite(Number(value.score)) ? Math.max(0, Math.min(100, Math.round(Number(value.score)))) : null,
    reason: text(value.reason, 60),
    titleCoverage: clamp01(value.titleCoverage),
    bodyCoverage: clamp01(value.bodyCoverage),
  };
}

function normalizeProgress(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    phase: text(source.phase, 40) || "created",
    percent: Math.max(0, Math.min(100, Math.round(Number(source.percent) || 0))),
    currentStep: text(source.currentStep, 80),
    message: text(source.message, 300),
    updatedAt: iso(source.updatedAt, Date.now()),
  };
}

function normalizeSourceAssessment(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const evaluation = (item) => (item && typeof item === "object" ? {
    score: Number.isFinite(Number(item.score)) ? Math.max(0, Math.min(100, Math.round(Number(item.score)))) : null,
    status: ["assessed", "partial", "unavailable"].includes(item.status) ? item.status : "unavailable",
    dimensions: item.dimensions && typeof item.dimensions === "object" ? item.dimensions : {},
    available: list(item.available, 12),
    unavailable: list(item.unavailable, 12),
    reasons: list(item.reasons, 8),
    version: text(item.version, 40),
  } : null);
  const sources = {};
  if (raw.sources && typeof raw.sources === "object" && !Array.isArray(raw.sources)) {
    for (const [id, item] of Object.entries(raw.sources).slice(0, 60)) {
      const normalized = evaluation(item);
      if (normalized) sources[String(id)] = normalized;
    }
  }
  const summary = raw.summary && typeof raw.summary === "object" ? {
    total: Math.max(0, Math.round(Number(raw.summary.total) || 0)),
    assessed: Math.max(0, Math.round(Number(raw.summary.assessed) || 0)),
    partial: Math.max(0, Math.round(Number(raw.summary.partial) || 0)),
    unavailable: Math.max(0, Math.round(Number(raw.summary.unavailable) || 0)),
    averageScore: Number.isFinite(Number(raw.summary.averageScore)) ? Math.round(Number(raw.summary.averageScore)) : null,
    independentCount: Math.max(0, Math.round(Number(raw.summary.independentCount) || 0)),
    typeDistribution: raw.summary.typeDistribution && typeof raw.summary.typeDistribution === "object" ? raw.summary.typeDistribution : {},
  } : null;
  const independence = raw.independence && typeof raw.independence === "object" ? {
    pairs: Array.isArray(raw.independence.pairs) ? raw.independence.pairs.slice(0, 120) : [],
    clusters: Array.isArray(raw.independence.clusters) ? raw.independence.clusters.slice(0, 60) : [],
    uncertain: Array.isArray(raw.independence.uncertain) ? raw.independence.uncertain.slice(0, 120) : [],
    independentCount: Math.max(0, Math.round(Number(raw.independence.independentCount) || 0)),
  } : null;
  const coverage = raw.coverage && typeof raw.coverage === "object" ? {
    score: Number.isFinite(Number(raw.coverage.score)) ? Math.round(Number(raw.coverage.score)) : null,
    subQuestionCoverage: Number.isFinite(Number(raw.coverage.subQuestionCoverage)) ? Number(raw.coverage.subQuestionCoverage) : null,
    typeDiversity: Number.isFinite(Number(raw.coverage.typeDiversity)) ? Number(raw.coverage.typeDiversity) : null,
    verifiableRatio: Number.isFinite(Number(raw.coverage.verifiableRatio)) ? Number(raw.coverage.verifiableRatio) : null,
    distribution: raw.coverage.distribution && typeof raw.coverage.distribution === "object" ? raw.coverage.distribution : {},
    requiredMissing: list(raw.coverage.requiredMissing, 10),
    reasons: list(raw.coverage.reasons, 8),
    version: text(raw.coverage.version, 40),
  } : null;
  return {
    version: text(raw.version, 40) || "source-quality-1.0",
    computedAt: text(raw.computedAt, 40),
    researchType: text(raw.researchType, 40),
    summary,
    sources,
    independence,
    coverage,
    gaps: Array.isArray(raw.gaps) ? raw.gaps.slice(0, 10).map((gap) => normalizeGap(gap)) : [],
    error: text(raw.error, 300),
  };
}

function normalizeArgumentAnalysis(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const claims = {};
  if (raw.claims && typeof raw.claims === "object") {
    for (const [claimId, item] of Object.entries(raw.claims).slice(0, 80)) {
      if (!item || typeof item !== "object") continue;
      claims[String(claimId)] = {
        claimId: text(item.claimId, 80) || String(claimId),
        viewpointId: text(item.viewpointId, 80),
        claim: text(item.claim, 1200),
        arguments: (Array.isArray(item.arguments) ? item.arguments : []).slice(0, 20).map((arg) => ({
          argumentId: text(arg?.argumentId, 80),
          claimId: text(arg?.claimId, 80),
          type: ["premise", "data", "example", "counterexample"].includes(arg?.type) ? arg.type : "premise",
          text: text(arg?.text, 600),
          sourceId: text(arg?.sourceId, 120),
          excerpt: text(arg?.excerpt, 500),
          basis: text(arg?.basis, 200),
        })),
        risks: (Array.isArray(item.risks) ? item.risks : []).slice(0, 12).map((risk) => ({
          kind: text(risk?.kind, 40),
          status: ["confirmed", "suspected", "unknown"].includes(risk?.status) ? risk.status : "unknown",
          basis: text(risk?.basis, 300),
          evidenceIds: list(risk?.evidenceIds, 20),
        })),
        score: Number.isFinite(Number(item.score)) ? Math.max(0, Math.min(100, Math.round(Number(item.score)))) : null,
        unavailable: text(item.unavailable, 300),
        argumentCount: Math.max(0, Math.round(Number(item.argumentCount) || 0)),
        evidenceCount: Math.max(0, Math.round(Number(item.evidenceCount) || 0)),
        sourceCount: Math.max(0, Math.round(Number(item.sourceCount) || 0)),
        averageStrength: Number.isFinite(Number(item.averageStrength)) ? Math.round(Number(item.averageStrength)) : null,
        evidenceStrength: (Array.isArray(item.evidenceStrength) ? item.evidenceStrength : []).slice(0, 20).map((entry) => ({
          evidenceId: text(entry?.evidenceId, 120),
          score: Number.isFinite(Number(entry?.score)) ? Math.round(Number(entry.score)) : null,
          directness: text(entry?.directness, 30),
          primarySource: entry?.primarySource === true,
          verifiable: entry?.verifiable === true,
          hasData: entry?.hasData === true,
          counterEvidence: entry?.counterEvidence === true,
          crossConfirmed: entry?.crossConfirmed === true,
          reasons: list(entry?.reasons, 8),
        })),
      };
    }
  }
  const conflicts = (Array.isArray(raw.conflicts) ? raw.conflicts : []).slice(0, 12).map((item) => ({
    conflictId: text(item?.conflictId, 80),
    relationId: text(item?.relationId, 80),
    type: text(item?.type, 40),
    claimIds: list(item?.claimIds, 4),
    resolution: text(item?.resolution, 200),
    dimensions: (Array.isArray(item?.dimensions) ? item.dimensions : []).slice(0, 10).map((dim) => ({
      key: text(dim?.key, 40),
      status: ["confirmed", "suspected", "unknown"].includes(dim?.status) ? dim.status : "unknown",
      detail: text(dim?.detail, 300),
    })),
  }));
  return {
    version: text(raw.version, 40) || "arguments-1.0",
    computedAt: text(raw.computedAt, 40),
    claims,
    conflicts,
    counts: raw.counts && typeof raw.counts === "object" ? {
      claims: Math.max(0, Math.round(Number(raw.counts.claims) || 0)),
      arguments: Math.max(0, Math.round(Number(raw.counts.arguments) || 0)),
      confirmedRisks: Math.max(0, Math.round(Number(raw.counts.confirmedRisks) || 0)),
      suspectedRisks: Math.max(0, Math.round(Number(raw.counts.suspectedRisks) || 0)),
      conflicts: Math.max(0, Math.round(Number(raw.counts.conflicts) || 0)),
      riskCounts: raw.counts.riskCounts && typeof raw.counts.riskCounts === "object" ? raw.counts.riskCounts : {},
    } : null,
  };
}

export function createResearchTask(parsed, { id, now = () => new Date(), maxSources = 12 } = {}) {
  if (!parsed || parsed.ok !== true) {
    throw new ResearchError("INVALID_RESEARCH_TASK", "目标解析结果不可用", { status: 400 });
  }
  if (!RESEARCH_ID_PATTERN.test(String(id || ""))) {
    throw new ResearchError("INVALID_RESEARCH_TASK", "研究任务 ID 非法", { status: 400 });
  }
  const timestamp = iso(now());
  return normalizeResearchTask({
    schemaVersion: RESEARCH_SCHEMA_VERSION,
    taskId: id,
    title: parsed.title,
    originalQuery: parsed.originalQuery,
    normalizedGoal: parsed.normalizedGoal,
    topic: parsed.topic,
    scope: parsed.scope,
    focusAreas: parsed.focusAreas,
    subQuestions: parsed.subQuestions,
    status: "created",
    currentStage: "created",
    explorationPlan: [],
    constraints: parsed.constraints || {},
    expectedOutput: parsed.expectedOutput,
    depth: parsed.depth,
    sourceLimit: maxSources,
    ambiguities: parsed.ambiguities || [],
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function countField(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.min(100000, Math.round(number)) : null;
}

function ratioField(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1 ? Math.round(number * 10000) / 10000 : null;
}

export function normalizeEvidenceBinding(raw) {
  if (!raw || typeof raw !== "object") return null;
  const record = raw;
  return {
    version: text(record.version, 40) || "evidence-binding-1.0",
    requireVerified: Boolean(record.requireVerified),
    viewpointsTotal: countField(record.viewpointsTotal),
    viewpointsWithEvidence: countField(record.viewpointsWithEvidence),
    viewpointsWithoutEvidence: countField(record.viewpointsWithoutEvidence),
    viewpointsWithVerifiedEvidence: countField(record.viewpointsWithVerifiedEvidence),
    evidenceLinksTotal: countField(record.evidenceLinksTotal),
    uniqueEvidenceLinked: countField(record.uniqueEvidenceLinked),
    verifiedEvidenceLinks: countField(record.verifiedEvidenceLinks),
    unverifiedEvidenceLinks: countField(record.unverifiedEvidenceLinks),
    rejectedUnverifiedLinks: countField(record.rejectedUnverifiedLinks),
    invalidEvidenceLinks: countField(record.invalidEvidenceLinks),
    invalidViewpointIds: countField(record.invalidViewpointIds),
    invalidEvidenceIds: countField(record.invalidEvidenceIds),
    viewpointsWithEvidenceRatio: ratioField(record.viewpointsWithEvidenceRatio),
    evidenceTraceabilityRate: ratioField(record.evidenceTraceabilityRate),
  };
}

function normalizeEvidenceBindingDiagnostics(raw) {
  const record = raw && typeof raw === "object" ? raw : {};
  const ids = (value) => (Array.isArray(value) ? value.slice(0, 40).map((item) => ({
    viewpointId: text(item?.viewpointId, 80),
    evidenceId: text(item?.evidenceId, 80),
  })).filter((item) => item.viewpointId || item.evidenceId) : []);
  const invalidIds = (value) => (Array.isArray(value) ? value.slice(0, 40).map((item) => ({
    evidenceId: text(item?.evidenceId, 80),
    reason: text(item?.reason, 60),
    sourceId: text(item?.sourceId, 120),
  })).filter((item) => item.evidenceId || item.reason) : []);
  return {
    invalidViewpointIds: ids(record.invalidViewpointIds),
    invalidEvidenceIds: invalidIds(record.invalidEvidenceIds),
    rejectedLinks: (Array.isArray(record.rejectedLinks) ? record.rejectedLinks.slice(0, 40) : []).map((item) => ({
      evidenceId: text(item?.evidenceId, 80),
      viewpointId: text(item?.viewpointId, 80),
      reason: text(item?.reason, 60),
      sourceId: text(item?.sourceId, 120),
    })).filter((item) => item.reason),
  };
}

export function normalizeResearchTask(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  if (!RESEARCH_ID_PATTERN.test(String(source.taskId || ""))) {
    throw new ResearchError("INVALID_RESEARCH_TASK", "研究任务 ID 非法", { status: 400 });
  }
  if (Number(source.schemaVersion) !== RESEARCH_SCHEMA_VERSION) {
    throw new ResearchError("UNSUPPORTED_RESEARCH_SCHEMA", "不支持的研究任务版本", { status: 409 });
  }
  const status = RESEARCH_STATUSES.includes(source.status) ? source.status : "created";
  const createdAt = iso(source.createdAt, Date.now());
  const updatedAt = iso(source.updatedAt, createdAt);
  const subQuestions = Array.isArray(source.subQuestions)
    ? source.subQuestions.slice(0, RESEARCH_LIMITS.maxSubQuestions).map(normalizeSubQuestion)
    : [];
  if (!subQuestions.length) {
    throw new ResearchError("INVALID_RESEARCH_TASK", "研究任务至少需要一个子问题", { status: 400 });
  }
  const focusAreas = list(source.focusAreas, RESEARCH_LIMITS.maxFocusAreas);
  const expectedOutput = RESEARCH_OUTPUTS.includes(source.expectedOutput) ? source.expectedOutput : "report";
  const depth = RESEARCH_DEPTHS.includes(source.depth) ? source.depth : "standard";
  const task = {
    schemaVersion: RESEARCH_SCHEMA_VERSION,
    taskId: source.taskId,
    title: text(source.title, RESEARCH_LIMITS.maxTitleChars) || "未命名研究",
    originalQuery: text(source.originalQuery, RESEARCH_LIMITS.maxQueryChars),
    normalizedGoal: text(source.normalizedGoal, RESEARCH_LIMITS.maxGoalChars),
    topic: text(source.topic, RESEARCH_LIMITS.maxGoalChars),
    scope: normalizeScope(source.scope),
    focusAreas,
    subQuestions,
    directions: Array.isArray(source.directions)
      ? source.directions.slice(0, RESEARCH_LIMITS.maxDirections).map(normalizeDirection)
      : [],
    decomposition: source.decomposition && typeof source.decomposition === "object" ? source.decomposition : null,
    status,
    currentStage: RESEARCH_STATUSES.includes(source.currentStage) ? source.currentStage : status,
    explorationPlan: Array.isArray(source.explorationPlan)
      ? source.explorationPlan.slice(0, RESEARCH_LIMITS.maxPlanSteps).map(normalizePlanStep)
      : [],
    planMeta: source.planMeta ? normalizePlanMeta(source.planMeta) : null,
    constraints: source.constraints && typeof source.constraints === "object" ? source.constraints : {},
    expectedOutput,
    depth,
    sourceLimit: Math.max(3, Math.min(40, Math.round(Number(source.sourceLimit) || 40))),
    ambiguities: list(source.ambiguities, 8),
    createdAt,
    updatedAt,
  };
  task.sources = Array.isArray(source.sources) ? source.sources.slice(0, 50).map(normalizeSourceItem) : [];
  task.progress = normalizeProgress(source.progress || { phase: status, percent: 0, updatedAt: updatedAt });
  task.evaluations = Array.isArray(source.evaluations) ? source.evaluations.slice(0, 10) : [];
  task.evaluation = source.evaluation && typeof source.evaluation === "object" ? source.evaluation : null;
  task.analyses = source.analyses && typeof source.analyses === "object" && !Array.isArray(source.analyses) ? source.analyses : {};
  task.sourceAnalyses = source.sourceAnalyses && typeof source.sourceAnalyses === "object" && !Array.isArray(source.sourceAnalyses)
    ? source.sourceAnalyses
    : {};
  task.evidenceMatrix = Array.isArray(source.evidenceMatrix) ? source.evidenceMatrix.slice(0, 80) : [];
  task.report = source.report && typeof source.report === "object" ? source.report : null;
  // 阶段四十七：暂停检查点（新增字段，历史任务缺省为空，不影响旧数据）。
  task.pausedAt = (() => {
    if (!source.pausedAt) return "";
    const time = Date.parse(String(source.pausedAt));
    return Number.isFinite(time) ? new Date(time).toISOString() : "";
  })();
  task.checkpoint = source.checkpoint && typeof source.checkpoint === "object"
    ? {
        completedSteps: Math.max(0, Math.round(Number(source.checkpoint.completedSteps) || 0)),
        totalSteps: Math.max(0, Math.round(Number(source.checkpoint.totalSteps) || 0)),
        stepId: text(source.checkpoint.stepId, 32),
        at: source.checkpoint.at ? String(source.checkpoint.at).slice(0, 40) : "",
      }
    : null;
  task.researchType = source.researchType && typeof source.researchType === "object" ? source.researchType : null;
  task.viewpoints = Array.isArray(source.viewpoints) ? source.viewpoints.slice(0, 80) : [];
  task.viewpointRelations = Array.isArray(source.viewpointRelations) ? source.viewpointRelations.slice(0, 120) : [];
  task.evidenceChain = Array.isArray(source.evidenceChain) ? source.evidenceChain.slice(0, 120) : [];
  task.evidenceRelations = Array.isArray(source.evidenceRelations) ? source.evidenceRelations.slice(0, 120) : [];
  task.evidenceGroups = Array.isArray(source.evidenceGroups) ? source.evidenceGroups.slice(0, 80) : [];
  task.evidenceStats = source.evidenceStats && typeof source.evidenceStats === "object" ? source.evidenceStats : null;
  // P1.7-C P0-2：观点-证据绑定统计（只读展示，不参与任何哈希）。
  task.evidenceBinding = normalizeEvidenceBinding(source.evidenceBinding);
  task.evidenceBindingDiagnostics = normalizeEvidenceBindingDiagnostics(source.evidenceBindingDiagnostics);
  task.gaps = Array.isArray(source.gaps) ? source.gaps.slice(0, 40) : [];
  task.adaptiveRounds = Array.isArray(source.adaptiveRounds) ? source.adaptiveRounds.slice(0, 6) : [];
  task.adaptiveRound = Math.max(0, Math.min(6, Math.round(Number(source.adaptiveRound) || 0)));
  task.adaptiveStopReason = text(source.adaptiveStopReason, 200);
  // P1.7-C P0-1：去重诊断（不含正文），最多 10 条。
  task.adaptiveDuplicates = (Array.isArray(source.adaptiveDuplicates) ? source.adaptiveDuplicates : [])
    .slice(0, 10)
    .map((item) => ({
      query: text(item?.query, 120),
      normalized: text(item?.normalized, 120),
      reason: text(item?.reason, 60),
      duplicateOf: text(item?.duplicateOf, 120),
    }))
    .filter((item) => item.query || item.normalized);
  task.searchAttempts = Array.isArray(source.searchAttempts)
    ? source.searchAttempts.slice(-50).map((attempt) => ({
      provider: attempt?.provider === "web" ? "web" : "zhihu",
      query: text(attempt?.query, 80),
      returned: Math.max(0, Math.round(Number(attempt?.returned) || 0)),
      added: Math.max(0, Math.round(Number(attempt?.added) || 0)),
      failed: attempt?.failed === true,
      error: text(attempt?.error, 120),
      reason: text(attempt?.reason, 40),
    }))
    : [];
  // P1.6-B4：统计字段统一为一套（初始/自适应分开、相关性拒绝与配额拦截分开），
  // 旧任务的历史字段按已知映射在读取层补齐，缺失保持 null（显示“未记录”，不伪造成 0）。
  task.sourceStats = normalizeSourceStats(source.sourceStats);
  task.sourceAssessment = normalizeSourceAssessment(source.sourceAssessment);
  task.argumentAnalysis = normalizeArgumentAnalysis(source.argumentAnalysis);
  task.reportMeta = normalizeReportMeta(source.reportMeta, updatedAt);
  task.quality = source.quality && typeof source.quality === "object" ? source.quality : null;
  task.usage = source.usage && typeof source.usage === "object" ? source.usage : null;
  task.stopReason = text(source.stopReason, 300);
  // 服务重启导致的中断记录：保留最近 10 次，供 UI 说明“为什么被中断”。
  task.interruptions = (Array.isArray(source.interruptions) ? source.interruptions : [])
    .slice(-10)
    .map((item) => ({
      at: iso(item?.at, updatedAt),
      from: RESEARCH_STATUSES.includes(item?.from) ? item.from : "unknown",
      reason: text(item?.reason, 60),
    }));
  task.rounds = Math.max(0, Math.min(5, Math.round(Number(source.rounds) || 0)));
  task.toolCalls = Math.max(0, Math.min(100, Math.round(Number(source.toolCalls) || 0)));
  task.warnings = list(source.warnings, 30);
  task.completion = ["complete", "partial"].includes(source.completion)
    ? source.completion
    : (source.status === "completed" && (task.evaluation?.failedSteps > 0 || task.evaluation?.partial) ? "partial" : "complete");
  return task;
}

export function taskSummary(task) {
  return {
    taskId: task.taskId,
    title: task.title,
    topic: task.topic,
    status: task.status,
    currentStage: task.currentStage,
    focusAreas: task.focusAreas,
    subQuestionCount: task.subQuestions.length,
    directionCount: task.directions.length,
    planStepCount: task.explorationPlan.length,
    confirmationMode: task.planMeta?.confirmationMode || null,
    progress: task.progress || null,
    completion: task.completion || "complete",
    stopReason: task.stopReason || "",
    pausedAt: task.pausedAt || "",
    checkpoint: task.checkpoint || null,
    interruptedAt: task.status === "interrupted" ? task.updatedAt : "",
    hasReport: Boolean(task.report),
    reportTitle: task.reportMeta?.title || task.report?.title || "",
    reportFavorite: Boolean(task.reportMeta?.favorite),
    reportTopicId: task.reportMeta?.topicId || "",
    reportMeta: task.reportMeta || null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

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

const IMPORTANCE = new Set(["high", "medium", "low"]);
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
    availability: statusAvailability(contentStatus),
    contentStatus,
    contentOrigin: text(source.contentOrigin || source.sourceMethod, 40),
    contentLength: Math.max(0, Math.min(200000, Math.round(Number(source.contentLength) || snippet.length))),
    isTruncated: source.isTruncated === true,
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
  task.researchType = source.researchType && typeof source.researchType === "object" ? source.researchType : null;
  task.viewpoints = Array.isArray(source.viewpoints) ? source.viewpoints.slice(0, 80) : [];
  task.viewpointRelations = Array.isArray(source.viewpointRelations) ? source.viewpointRelations.slice(0, 120) : [];
  task.evidenceChain = Array.isArray(source.evidenceChain) ? source.evidenceChain.slice(0, 120) : [];
  task.evidenceRelations = Array.isArray(source.evidenceRelations) ? source.evidenceRelations.slice(0, 120) : [];
  task.evidenceGroups = Array.isArray(source.evidenceGroups) ? source.evidenceGroups.slice(0, 80) : [];
  task.evidenceStats = source.evidenceStats && typeof source.evidenceStats === "object" ? source.evidenceStats : null;
  task.gaps = Array.isArray(source.gaps) ? source.gaps.slice(0, 40) : [];
  task.adaptiveRounds = Array.isArray(source.adaptiveRounds) ? source.adaptiveRounds.slice(0, 6) : [];
  task.adaptiveRound = Math.max(0, Math.min(6, Math.round(Number(source.adaptiveRound) || 0)));
  task.adaptiveStopReason = text(source.adaptiveStopReason, 200);
  task.reportMeta = normalizeReportMeta(source.reportMeta, updatedAt);
  task.quality = source.quality && typeof source.quality === "object" ? source.quality : null;
  task.usage = source.usage && typeof source.usage === "object" ? source.usage : null;
  task.stopReason = text(source.stopReason, 300);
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
    hasReport: Boolean(task.report),
    reportTitle: task.reportMeta?.title || task.report?.title || "",
    reportFavorite: Boolean(task.reportMeta?.favorite),
    reportTopicId: task.reportMeta?.topicId || "",
    reportMeta: task.reportMeta || null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

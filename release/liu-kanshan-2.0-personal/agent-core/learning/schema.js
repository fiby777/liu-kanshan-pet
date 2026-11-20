/**
 * 阶段三十六：统一学习数据模型。
 *
 * 计划、任务、会话、记录、复习和专注命令共用一个本地 state；
 * 时间均为 ISO 字符串，日期键为服务器本地 YYYY-MM-DD，避免 UTC 跨日。
 */

export const LEARNING_SCHEMA_VERSION = 1;

export const PLAN_STATUSES = Object.freeze(["draft", "active", "paused", "completed", "cancelled"]);
export const TASK_STATUSES = Object.freeze(["pending", "in_progress", "done", "paused", "cancelled"]);
export const RECORD_STATUSES = Object.freeze(["completed", "partial", "cancelled"]);
export const SESSION_STATUSES = Object.freeze(["running", "paused", "completed", "cancelled"]);
export const REVIEW_STATUSES = Object.freeze(["pending", "done", "skipped"]);
export const FOCUS_COMMAND_TYPES = Object.freeze(["start", "pause", "resume", "stop"]);

export const LEARNING_LIMITS = Object.freeze({
  plans: 200,
  tasks: 2000,
  sessions: 4000,
  records: 4000,
  reviews: 2000,
  commands: 100,
  draftTasks: 12,
  title: 200,
  text: 4000,
  summary: 2000,
  tags: 20,
  pageSize: 100,
});

const PLAN_SET = new Set(PLAN_STATUSES);
const TASK_SET = new Set(TASK_STATUSES);
const RECORD_SET = new Set(RECORD_STATUSES);
const SESSION_SET = new Set(SESSION_STATUSES);
const REVIEW_SET = new Set(REVIEW_STATUSES);

export function makeId(prefix, now = Date.now()) {
  return `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function localDateKey(value = Date.now()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(iso, days) {
  const date = new Date(iso || Date.now());
  if (Number.isNaN(date.getTime())) return "";
  date.setDate(date.getDate() + Math.max(0, Number(days) || 0));
  return date.toISOString();
}

export function text(value, max = LEARNING_LIMITS.text) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}

export function listText(value, max = 20) {
  return Array.isArray(value)
    ? Array.from(new Set(value.map((item) => text(item, 120)).filter(Boolean))).slice(0, max)
    : [];
}

function iso(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function safeStatus(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function normalizeTaskDraft(item, now) {
  const title = text(item && (item.title || item.text), LEARNING_LIMITS.title);
  if (!title) return null;
  return {
    title,
    description: text(item.description, 1200),
    goal: text(item.goal, 600),
    estimatedMinutes: Math.max(0, Math.min(600, Number(item.estimatedMinutes ?? item.estimated_minutes) || 0)),
    priority: ["high", "normal", "low"].includes(item.priority) ? item.priority : "normal",
    kbAssetIds: listText(item.kbAssetIds || item.assetIds, 12),
    topicId: text(item.topicId, 80),
    dueDate: text(item.dueDate, 40),
  };
}

export function normalizePlan(item, now = Date.now()) {
  if (!item || typeof item !== "object") return null;
  const name = text(item.name || item.title, LEARNING_LIMITS.title);
  if (!name) return null;
  const createdAt = iso(item.createdAt) || new Date(now).toISOString();
  const draftTasks = (Array.isArray(item.draftTasks) ? item.draftTasks : [])
    .map((task) => normalizeTaskDraft(task, now))
    .filter(Boolean)
    .slice(0, LEARNING_LIMITS.draftTasks);
  return {
    id: text(item.id, 80) || makeId("plan", now),
    name,
    goal: text(item.goal, 1200),
    topic: text(item.topic, 160),
    kbTopicId: text(item.kbTopicId, 80),
    kbAssetIds: listText(item.kbAssetIds || item.assetIds, 20),
    startDate: text(item.startDate, 20) || localDateKey(now),
    endDate: text(item.endDate, 20),
    status: safeStatus(item.status, PLAN_STATUSES, "draft"),
    draftTasks,
    confirmedTaskIds: listText(item.confirmedTaskIds, 40),
    createdAt,
    updatedAt: iso(item.updatedAt) || createdAt,
  };
}

export function normalizeTask(item, now = Date.now()) {
  if (!item || typeof item !== "object") return null;
  const title = text(item.title || item.text, LEARNING_LIMITS.title);
  if (!title) return null;
  const createdAt = iso(item.createdAt) || new Date(now).toISOString();
  return {
    id: text(item.id, 80) || makeId("task", now),
    title,
    description: text(item.description, 1200),
    goal: text(item.goal, 600),
    planId: text(item.planId, 80),
    topicId: text(item.topicId, 80),
    kbAssetIds: listText(item.kbAssetIds || item.assetIds, 12),
    estimatedMinutes: Math.max(0, Math.min(600, Number(item.estimatedMinutes ?? item.estimated_minutes) || 0)),
    actualMinutes: Math.max(0, Math.min(1440, Number(item.actualMinutes) || 0)),
    priority: ["high", "normal", "low"].includes(item.priority) ? item.priority : "normal",
    status: safeStatus(item.status, TASK_STATUSES, item.done ? "done" : "pending"),
    date: text(item.date, 20) || localDateKey(now),
    dueDate: text(item.dueDate, 40),
    source: ["agent", "plan", "manual"].includes(item.source) ? item.source : "manual",
    createdAt,
    updatedAt: iso(item.updatedAt) || createdAt,
    completedAt: iso(item.completedAt),
    deletedAt: iso(item.deletedAt),
    completionSummary: text(item.completionSummary, LEARNING_LIMITS.summary),
    lastSessionId: text(item.lastSessionId, 80),
    clientRequestId: text(item.clientRequestId, 100),
  };
}

export function normalizeSession(item, now = Date.now()) {
  if (!item || typeof item !== "object") return null;
  const startedAt = iso(item.startedAt) || new Date(now).toISOString();
  return {
    id: text(item.id, 80) || makeId("session", now),
    taskId: text(item.taskId, 80),
    planId: text(item.planId, 80),
    startedAt,
    endedAt: iso(item.endedAt),
    focusMinutes: Math.max(0, Math.min(1440, Number(item.focusMinutes) || 0)),
    breakMinutes: Math.max(0, Math.min(1440, Number(item.breakMinutes) || 0)),
    status: safeStatus(item.status, SESSION_STATUSES, "running"),
    interruptedReason: text(item.interruptedReason, 300),
    createdAt: iso(item.createdAt) || startedAt,
  };
}

export function normalizeRecord(item, now = Date.now()) {
  if (!item || typeof item !== "object") return null;
  const topic = text(item.topic || item.title, 200);
  if (!topic) return null;
  const createdAt = iso(item.createdAt) || new Date(now).toISOString();
  return {
    id: text(item.id, 80) || makeId("record", now),
    taskId: text(item.taskId, 80),
    planId: text(item.planId, 80),
    sessionId: text(item.sessionId, 80),
    topic,
    date: text(item.date, 20) || localDateKey(now),
    startedAt: iso(item.startedAt),
    endedAt: iso(item.endedAt) || createdAt,
    minutes: Math.max(0, Math.min(1440, Number(item.minutes) || 0)),
    status: safeStatus(item.status, RECORD_STATUSES, "completed"),
    summary: text(item.summary, LEARNING_LIMITS.summary),
    summarySource: item.summarySource === "ai" ? "ai" : "user",
    kbAssetIds: listText(item.kbAssetIds || item.assetIds, 12),
    createdAt,
  };
}

export function normalizeReview(item, now = Date.now()) {
  if (!item || typeof item !== "object") return null;
  const title = text(item.title, LEARNING_LIMITS.title);
  const assetId = text(item.assetId, 80);
  const taskId = text(item.taskId, 80);
  if (!title && !assetId && !taskId) return null;
  const createdAt = iso(item.createdAt) || new Date(now).toISOString();
  return {
    id: text(item.id, 80) || makeId("review", now),
    title: title || "待复习知识",
    assetId,
    taskId,
    topicId: text(item.topicId, 80),
    dueAt: iso(item.dueAt) || new Date(now).toISOString(),
    intervalDays: Math.max(1, Math.min(365, Number(item.intervalDays) || 1)),
    status: safeStatus(item.status, REVIEW_STATUSES, "pending"),
    reviewCount: Math.max(0, Number(item.reviewCount) || 0),
    lastReviewedAt: iso(item.lastReviewedAt),
    nextDueAt: iso(item.nextDueAt),
    feedback: ["mastered", "basic", "again", "relearn"].includes(item.feedback) ? item.feedback : "",
    createdAt,
    updatedAt: iso(item.updatedAt) || createdAt,
  };
}

export function normalizeFocus(item) {
  if (!item || typeof item !== "object") return null;
  return {
    status: ["idle", "starting", "running", "paused"].includes(item.status) ? item.status : "idle",
    taskId: text(item.taskId, 80),
    minutes: Math.max(0, Math.min(120, Number(item.minutes) || 0)),
    startedAt: iso(item.startedAt),
    updatedAt: iso(item.updatedAt),
  };
}

export function normalizeCommand(item, now = Date.now()) {
  if (!item || typeof item !== "object") return null;
  const type = FOCUS_COMMAND_TYPES.includes(item.type) ? item.type : "";
  if (!type) return null;
  return {
    id: text(item.id, 80) || makeId("cmd", now),
    type,
    taskId: text(item.taskId, 80),
    minutes: Math.max(0, Math.min(120, Number(item.minutes) || 0)),
    status: item.status === "applied" ? "applied" : "pending",
    createdAt: iso(item.createdAt) || new Date(now).toISOString(),
    appliedAt: iso(item.appliedAt),
  };
}

export function normalizeState(raw, now = Date.now()) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    version: LEARNING_SCHEMA_VERSION,
    plans: (Array.isArray(source.plans) ? source.plans : []).map((item) => normalizePlan(item, now)).filter(Boolean).slice(0, LEARNING_LIMITS.plans),
    tasks: (Array.isArray(source.tasks) ? source.tasks : []).map((item) => normalizeTask(item, now)).filter(Boolean).slice(0, LEARNING_LIMITS.tasks),
    sessions: (Array.isArray(source.sessions) ? source.sessions : []).map((item) => normalizeSession(item, now)).filter(Boolean).slice(-LEARNING_LIMITS.sessions),
    records: (Array.isArray(source.records) ? source.records : []).map((item) => normalizeRecord(item, now)).filter(Boolean).slice(-LEARNING_LIMITS.records),
    reviews: (Array.isArray(source.reviews) ? source.reviews : []).map((item) => normalizeReview(item, now)).filter(Boolean).slice(-LEARNING_LIMITS.reviews),
    commands: (Array.isArray(source.commands) ? source.commands : []).map((item) => normalizeCommand(item, now)).filter(Boolean).slice(-LEARNING_LIMITS.commands),
    focus: normalizeFocus(source.focus),
    updatedAt: iso(source.updatedAt) || new Date(now).toISOString(),
  };
}

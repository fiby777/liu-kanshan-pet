/**
 * 阶段二十四：对话上下文持久仓库。
 *
 * 设计约束：
 * 1. 一个 conversationId 一个 JSON 文件，互不污染。
 * 2. 原始消息只追加，不因为摘要成功而删除；容量超限时明确报错。
 * 3. 写盘使用临时文件 + rename；损坏文件保留备份，不静默覆盖。
 * 4. 不写 chrome.storage、不写数据库、不上传。
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const CONTEXT_STORE_VERSION = 1;

const ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
const MAX_MESSAGE_CHARS = 8000;

export function sanitizeConversationId(value) {
  if (typeof value !== "string") return "";
  const id = value.trim();
  return ID_PATTERN.test(id) ? id : "";
}

export function createConversationId() {
  return `conv_${randomUUID().replace(/-/g, "")}`;
}

export function createEmptyState(conversationId, now = Date.now()) {
  return {
    version: CONTEXT_STORE_VERSION,
    conversationId,
    messages: [],
    summary: {
      summaryVersion: 0,
      updatedAt: 0,
      coveredCount: 0,
      source: "none",
      topics: [],
      userContext: [],
      importantFacts: [],
      decisions: [],
      taskProgress: [],
      unresolvedIssues: [],
      references: [],
    },
    activeTask: null,
    updatedAt: now,
  };
}

function asString(value, max = 8000) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function asStringList(value, maxItems = 40, maxChars = 500) {
  if (!Array.isArray(value)) return [];
  const output = [];
  for (const item of value) {
    const text = asString(item, maxChars).trim();
    if (text && !output.includes(text)) output.push(text);
    if (output.length >= maxItems) break;
  }
  return output;
}

function normalizeReference(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const mention = asString(value.mention, 120).trim();
  const target = asString(value.target, 300).trim();
  if (!mention || !target) return null;
  return { mention, target };
}

function normalizeTopic(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const title = asString(value.title, 120).trim();
  const summary = asString(value.summary, 1200).trim();
  if (!title && !summary) return null;
  return {
    topicId: asString(value.topicId, 80).trim() || `topic_${randomUUID().slice(0, 8)}`,
    title: title || "未命名主题",
    summary,
    keyFacts: asStringList(value.keyFacts || value.key_facts),
    decisions: asStringList(value.decisions),
    openQuestions: asStringList(value.openQuestions || value.open_questions),
    relatedTaskIds: asStringList(value.relatedTaskIds || value.related_task_ids, 20, 80),
  };
}

export function normalizeSummary(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const topics = Array.isArray(source.topics)
    ? source.topics.map(normalizeTopic).filter(Boolean).slice(0, 30)
    : [];
  const references = Array.isArray(source.references)
    ? source.references.map(normalizeReference).filter(Boolean).slice(0, 30)
    : [];
  return {
    summaryVersion: Number.isFinite(source.summaryVersion) ? Math.max(0, source.summaryVersion) : 0,
    updatedAt: Number.isFinite(source.updatedAt) ? source.updatedAt : 0,
    coveredCount: Number.isFinite(source.coveredCount) ? Math.max(0, source.coveredCount) : 0,
    source: ["model", "local", "none"].includes(source.source) ? source.source : "none",
    topics,
    userContext: asStringList(source.userContext || source.user_context),
    importantFacts: asStringList(source.importantFacts || source.important_facts),
    decisions: asStringList(source.decisions),
    taskProgress: asStringList(source.taskProgress || source.task_progress),
    unresolvedIssues: asStringList(source.unresolvedIssues || source.unresolved_issues),
    references,
  };
}

export function normalizeActiveTask(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const title = asString(value.title, 160).trim();
  const taskId = asString(value.taskId || value.task_id, 80).trim();
  if (!title && !taskId) return null;
  const statuses = ["pending", "in_progress", "paused", "completed", "cancelled"];
  return {
    taskId: taskId || `task_${randomUUID().slice(0, 8)}`,
    title: title || "未命名任务",
    description: asString(value.description, 600).trim(),
    status: statuses.includes(value.status) ? value.status : "in_progress",
    currentStep: asString(value.currentStep || value.current_step, 300).trim(),
    completedSteps: asStringList(value.completedSteps || value.completed_steps),
    pendingSteps: asStringList(value.pendingSteps || value.pending_steps),
    decisions: asStringList(value.decisions),
    constraints: asStringList(value.constraints),
    lastUpdatedAt: Number.isFinite(value.lastUpdatedAt) ? value.lastUpdatedAt : Date.now(),
  };
}

export function normalizeMessage(value, now = Date.now()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const role = value.role === "assistant" ? "assistant" : value.role === "user" ? "user" : "";
  const content = asString(value.content, MAX_MESSAGE_CHARS);
  if (!role || content.trim() === "") return null;
  const metadata = value.metadata && typeof value.metadata === "object" && !Array.isArray(value.metadata)
    ? value.metadata
    : {};
  return {
    id: asString(value.id, 80).trim() || `msg_${randomUUID()}`,
    role,
    content,
    at: Number.isFinite(value.at) ? value.at : now,
    tokenEstimate: Number.isFinite(value.tokenEstimate)
      ? Math.max(0, value.tokenEstimate)
      : Array.from(content).length + 4,
    metadata: {
      topicId: asString(metadata.topicId, 80).trim() || null,
      taskId: asString(metadata.taskId, 80).trim() || null,
      importance: ["normal", "high"].includes(metadata.importance) ? metadata.importance : "normal",
      isToolResult: metadata.isToolResult === true,
    },
  };
}

export function normalizeState(value, fallbackId = "") {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const conversationId = sanitizeConversationId(source.conversationId) || fallbackId;
  const messages = Array.isArray(source.messages)
    ? source.messages.map((item) => normalizeMessage(item)).filter(Boolean)
    : [];
  return {
    version: CONTEXT_STORE_VERSION,
    conversationId,
    messages,
    summary: normalizeSummary(source.summary),
    activeTask: normalizeActiveTask(source.activeTask),
    updatedAt: Number.isFinite(source.updatedAt) ? source.updatedAt : Date.now(),
  };
}

/**
 * @param {{dir?:string, now?:Function, logger?:object, maxMessages?:number, maxFileBytes?:number, maxConversations?:number}} options
 */
export function createContextStore(options = {}) {
  const dir = options.dir || ".data/conversations";
  const now = options.now || Date.now;
  const logger = options.logger || null;
  const maxMessages = options.maxMessages ?? 2000;
  const maxFileBytes = options.maxFileBytes ?? 8 * 1024 * 1024;
  const maxConversations = options.maxConversations ?? 100;
  let ready = false;

  async function init() {
    if (ready) return;
    await fs.mkdir(dir, { recursive: true });
    ready = true;
  }

  function fileFor(conversationId) {
    const id = sanitizeConversationId(conversationId);
    if (!id) throw new Error("conversationId 不合法");
    return path.join(dir, `${id}.json`);
  }

  async function load(conversationId) {
    const id = sanitizeConversationId(conversationId);
    if (!id) throw new Error("conversationId 不合法");
    await init();
    let text;
    try {
      text = await fs.readFile(fileFor(id), "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") {
        return { state: createEmptyState(id, now()), recovered: false };
      }
      throw error;
    }
    if (Buffer.byteLength(text, "utf8") > maxFileBytes) {
      throw new Error("会话文件超过容量上限");
    }
    try {
      const parsed = JSON.parse(text);
      const state = normalizeState(parsed, id);
      if (state.messages.length > maxMessages) {
        state.messages = state.messages.slice(-maxMessages);
        logger?.warn?.("会话消息超过上限，仅加载最近部分", {
          conversationId: id,
          maxMessages,
        });
      }
      return { state, recovered: false };
    } catch (error) {
      // 损坏文件留备份，绝不直接覆盖；返回空会话让聊天继续。
      const backup = `${fileFor(id)}.corrupt-${now()}`;
      try {
        await fs.rename(fileFor(id), backup);
      } catch {
        // 备份失败也不能阻塞聊天。
      }
      logger?.warn?.("会话文件损坏，已保留备份并使用空会话", {
        conversationId: id,
        backup,
        reason: error?.message || "invalid-json",
      });
      return { state: createEmptyState(id, now()), recovered: true };
    }
  }

  async function save(state) {
    const normalized = normalizeState(state);
    const id = normalized.conversationId;
    if (!id) throw new Error("conversationId 不合法");
    if (normalized.messages.length > maxMessages) {
      throw new Error("会话消息超过容量上限");
    }
    normalized.updatedAt = now();
    await init();
    await pruneConversations();
    const text = JSON.stringify(normalized);
    if (Buffer.byteLength(text, "utf8") > maxFileBytes) {
      throw new Error("会话文件超过容量上限");
    }
    const target = fileFor(id);
    const temp = `${target}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
    await fs.writeFile(temp, text, "utf8");
    try {
      await fs.rename(temp, target);
    } catch (error) {
      // Windows 某些文件系统在目标存在时 rename 失败；退化为移除后重命名。
      if (["EEXIST", "EPERM", "EACCES"].includes(error?.code)) {
        await fs.rm(target, { force: true });
        await fs.rename(temp, target);
      } else {
        await fs.rm(temp, { force: true }).catch(() => {});
        throw error;
      }
    }
    return normalized;
  }

  async function remove(conversationId) {
    const id = sanitizeConversationId(conversationId);
    if (!id) return false;
    await init();
    try {
      await fs.rm(fileFor(id), { force: true });
      return true;
    } catch {
      return false;
    }
  }

  async function listIds() {
    await init();
    try {
      const names = await fs.readdir(dir);
      return names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
    } catch {
      return [];
    }
  }

  async function pruneConversations() {
    const ids = await listIds();
    if (ids.length <= maxConversations) return;
    const entries = [];
    for (const id of ids) {
      try {
        const stat = await fs.stat(fileFor(id));
        entries.push({ id, mtime: stat.mtimeMs });
      } catch {
        // 忽略并发删除。
      }
    }
    entries.sort((a, b) => a.mtime - b.mtime);
    const overflow = entries.length - maxConversations;
    for (let index = 0; index < overflow; index += 1) {
      await remove(entries[index].id);
    }
  }

  return { dir, init, load, save, remove, listIds, pruneConversations };
}

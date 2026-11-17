/**
 * 阶段二十四：上下文管理器。
 *
 * 负责把持久会话、最近原文、滚动摘要、任务状态和 token 预算组装成
 * 一次模型请求所需的 messages；不负责模型 HTTP，也不改写 Agent Runtime。
 */

import { AppError, ERROR_CODES } from "../providers/errors.js";
import { CONTEXT_MANAGEMENT } from "../config.js";
import {
  createContextStore,
  normalizeMessage,
  normalizeState,
  sanitizeConversationId,
} from "./context-store.js";
import {
  computeBudget,
  estimateMessageTokens,
  estimateMessagesTokens,
  estimateTextTokens,
  selectRecentMessages,
} from "./context-budget.js";
import {
  createSummaryGenerator,
  mergeSummary,
  renderSummary,
  renderTask,
  buildLocalSummary,
} from "./context-summary.js";

const LOCK_TIMEOUT_MS = 15000;

function sameMessage(a, b) {
  return a && b && a.role === b.role && a.content === b.content;
}

function normalizeIncoming(messages, now) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((item) => item && (item.role === "user" || item.role === "assistant"))
    .map((item) => normalizeMessage(item, now))
    .filter(Boolean);
}

/** 找到客户端历史与仓库末尾的最大重叠，返回应追加的尾部。 */
export function mergeClientMessages(stored, incoming) {
  const base = Array.isArray(stored) ? stored : [];
  const next = Array.isArray(incoming) ? incoming : [];
  if (!base.length) return { messages: next.slice(), overlap: 0, imported: next.length };
  if (!next.length) return { messages: base.slice(), overlap: 0, imported: 0 };

  const max = Math.min(base.length, next.length);
  for (let size = max; size > 0; size -= 1) {
    let match = true;
    for (let index = 0; index < size; index += 1) {
      if (!sameMessage(base[base.length - size + index], next[index])) {
        match = false;
        break;
      }
    }
    if (match) {
      return {
        messages: base.concat(next.slice(size)),
        overlap: size,
        imported: next.length - size,
      };
    }
  }

  // 没有重叠：旧客户端可能只带当前消息，避免重复旧历史。
  const lastUser = [...next].reverse().find((item) => item.role === "user");
  const append = lastUser && !sameMessage(base[base.length - 1], lastUser) ? [lastUser] : [];
  return { messages: base.concat(append), overlap: 0, imported: append.length };
}

function duplicateConsecutive(messages) {
  const output = [];
  for (const message of messages) {
    if (sameMessage(output[output.length - 1], message)) continue;
    output.push(message);
  }
  return output;
}

export function createContextManager(options = {}) {
  const config = { ...CONTEXT_MANAGEMENT, ...(options.config || {}) };
  const now = options.now || Date.now;
  const logger = options.logger || null;
  const store =
    options.store ||
    createContextStore({
      dir: options.dir || config.dir,
      now,
      logger,
      maxMessages: config.maxMessages,
      maxFileBytes: config.maxFileBytes,
      maxConversations: config.maxConversations,
    });
  const summaryGenerator =
    options.summaryGenerator ||
    createSummaryGenerator({
      modelManager: options.modelManager,
      now,
      logger,
      timeoutMs: config.summaryTimeoutMs,
      maxTokens: config.summaryMaxTokens,
    });

  const locks = new Map();
  const summaryJobs = new Map();
  const summaryControllers = new Map();

  async function withLock(key, fn) {
    const previous = locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    locks.set(key, previous.then(() => current));
    await Promise.race([
      previous,
      new Promise((_, reject) =>
        setTimeout(() => reject(new AppError("上下文保存等待超时", ERROR_CODES.TIMEOUT)), LOCK_TIMEOUT_MS),
      ),
    ]).catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === current) locks.delete(key);
    }
  }

  async function init() {
    await store.init();
  }

  function summaryText(state, budget) {
    if (!state.summary || state.summary.summaryVersion <= 0) return "";
    const text = renderSummary(state.summary, config.summaryMaxChars);
    return Array.from(text).slice(0, Math.max(200, budget.summaryBudget)).join("");
  }

  function taskText(state, budget) {
    if (!state.activeTask) return "";
    const text = renderTask(state.activeTask, config.taskMaxChars);
    return Array.from(text).slice(0, Math.max(120, budget.taskBudget)).join("");
  }

  function pendingSummaryTokens(state) {
    const covered = Math.max(0, Number(state.summary?.coveredCount) || 0);
    const end = Math.max(covered, state.messages.length - config.recentKeepMessages);
    return estimateMessagesTokens(state.messages.slice(covered, end));
  }

  function summaryDue(state) {
    const covered = Math.max(0, Number(state.summary?.coveredCount) || 0);
    const end = Math.max(covered, state.messages.length - config.recentKeepMessages);
    const count = end - covered;
    if (count <= 0) return false;
    if (count >= config.summaryTriggerMessages) return true;
    return pendingSummaryTokens(state) >= config.summaryTriggerTokens;
  }

  /**
   * 准备一次请求：只读，不落盘。失败时上层回退旧裁剪。
   */
  async function prepare({ conversationId, messages, scene = "chat", extraTokens = 0 } = {}) {
    const id = sanitizeConversationId(conversationId);
    if (!id) throw new AppError("conversation_id 不合法", ERROR_CODES.INVALID_REQUEST);
    // 用户发来新消息时，先让正在跑的摘要让路，避免摘要的模型调用
    // 占住 GLM 队列导致本轮聊天排队超时。摘要会在下一轮 commit 后重试。
    abortSummary(id);
    await init();
    const { state: loaded, recovered } = await store.load(id);
    const incoming = normalizeIncoming(messages, now());
    const mergedResult = mergeClientMessages(loaded.messages, incoming);
    let working = duplicateConsecutive(mergedResult.messages);
    if (working.length > config.maxMessages) {
      throw new AppError("会话消息超过容量上限", ERROR_CODES.INVALID_REQUEST, { status: 413 });
    }

    const lastUser = [...working].reverse().find((item) => item.role === "user") || null;
    if (!lastUser) {
      throw new AppError("缺少当前用户消息", ERROR_CODES.INVALID_REQUEST);
    }

    const budget = computeBudget({
      modelManager: options.modelManager,
      currentText: lastUser.content,
      extraTokens: Math.max(0, Number(extraTokens) || 0),
      config,
    });
    const selected = selectRecentMessages(working, {
      budget: budget.historyBudget,
      perMessageOverhead: 4,
      maxMessages: config.maxPromptMessages,
    });
    if (selected.currentOverBudget) {
      throw new AppError("当前消息超过模型上下文预算", ERROR_CODES.INVALID_REQUEST, {
        status: 413,
        details: { budget: budget.historyBudget, estimated: budget.estimated },
      });
    }

    // 如果原文被预算截断，先用本地摘要兜住早期信息，保证即使模型摘要
    // 还在后台排队/被新请求打断，早期事实也不会从 prompt 中消失。
    // 一旦已有模型摘要，则不再用本地规则覆盖它。
    let state = { ...loaded, messages: working };
    const covered = Math.max(0, Number(state.summary.coveredCount) || 0);
    if (selected.droppedCount > covered && state.summary.source !== "model") {
      const dropped = working.slice(covered, selected.droppedCount);
      state.summary = mergeSummary(
        state.summary,
        buildLocalSummary(dropped, state.summary, state.activeTask),
        { now: now(), source: "local" },
      );
      state.summary.coveredCount = Math.max(state.summary.coveredCount, selected.droppedCount);
    }

    const promptSummary = summaryText(state, budget);
    const promptTask = taskText(state, budget);
    return {
      conversationId: id,
      state,
      messages: selected.messages,
      selectedMessages: selected.messages,
      currentUser: lastUser,
      imported: mergedResult.imported,
      overlap: mergedResult.overlap,
      recovered,
      droppedCount: selected.droppedCount,
      budget,
      summaryText: promptSummary,
      taskText: promptTask,
      estimatedTokens:
        estimateMessagesTokens(selected.messages) +
        estimateTextTokens(promptSummary) +
        estimateTextTokens(promptTask) +
        config.systemTokens +
        budget.extraTokens,
      contextPatch: {
        ...(promptSummary ? { rolling_summary: promptSummary } : {}),
        ...(promptTask ? { active_task: promptTask } : {}),
      },
      summaryDue: summaryDue(state),
      summaryVersion: state.summary.summaryVersion,
    };
  }

  async function commit({ conversationId, userText, reply, requestId = "" } = {}) {
    const id = sanitizeConversationId(conversationId);
    if (!id) return null;
    return withLock(id, async () => {
      await init();
      const { state: loaded } = await store.load(id);
      const messages = loaded.messages.slice();
      const user = normalizeMessage(
        { role: "user", content: userText, metadata: { importance: "normal" } },
        now(),
      );
      const assistant = normalizeMessage(
        { role: "assistant", content: reply, metadata: { importance: "normal" } },
        now(),
      );
      if (user) {
        const last = messages[messages.length - 1];
        if (last && last.role === "assistant" && sameMessage(last, assistant)) {
          // 同一轮重试：把 assistant 换掉/跳过之前，先确保 user 不重复。
        }
        if (!messages.some((item, index) => index >= messages.length - 2 && sameMessage(item, user))) {
          messages.push(user);
        }
      }
      if (assistant) {
        const last = messages[messages.length - 1];
        if (!last || last.role !== "assistant" || !sameMessage(last, assistant)) {
          messages.push(assistant);
        }
      }
      const state = normalizeState({ ...loaded, messages }, id);
      const saved = await store.save(state);
      if (summaryDue(saved)) {
        scheduleSummary(id);
      }
      return saved;
    });
  }

  function abortSummary(conversationId) {
    const controller = summaryControllers.get(conversationId);
    if (!controller || controller.signal.aborted) return false;
    controller.abort();
    return true;
  }

  function scheduleSummary(conversationId) {
    if (summaryJobs.has(conversationId)) return summaryJobs.get(conversationId);
    const controller = new AbortController();
    summaryControllers.set(conversationId, controller);
    // 关键：模型摘要可能耗时 20s，不能一直占着会话锁；
    // 先快照，模型调用在锁外，最后短暂加锁把结果合并到最新状态。
    const job = (async () => {
      await init();
      const { state: snapshot } = await store.load(conversationId);
      if (!summaryDue(snapshot)) return snapshot;
      const covered = Math.max(0, Number(snapshot.summary.coveredCount) || 0);
      const end = Math.max(covered, snapshot.messages.length - config.recentKeepMessages);
      const pending = snapshot.messages.slice(covered, end);
      if (!pending.length) return snapshot;
      const result = await summaryGenerator.generate({
        messages: pending,
        previous: snapshot.summary,
        previousTask: snapshot.activeTask,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return null;
      return withLock(conversationId, async () => {
        const { state: latest } = await store.load(conversationId);
        const latestCovered = Math.max(0, Number(latest.summary.coveredCount) || 0);
        if (latestCovered >= end) return latest;
        const merged = mergeSummary(latest.summary, result.summary, {
          now: now(),
          source: result.source || "local",
        });
        merged.coveredCount = Math.max(merged.coveredCount, end);
        latest.summary = merged;
        latest.activeTask = result.activeTask || latest.activeTask;
        return store.save(latest);
      });
    })()
      .catch((error) => {
        logger?.warn?.("滚动摘要任务失败，保留旧摘要与原文", {
          conversationId,
          code: error?.code || "SUMMARY_FAILED",
        });
        return null;
      })
      .finally(() => {
        summaryJobs.delete(conversationId);
        if (summaryControllers.get(conversationId) === controller) {
          summaryControllers.delete(conversationId);
        }
      });
    summaryJobs.set(conversationId, job);
    return job;
  }

  async function flushSummary(conversationId) {
    const id = sanitizeConversationId(conversationId);
    if (!id) return null;
    await summaryJobs.get(id);
    return store.load(id);
  }

  async function getStatus(conversationId) {
    const id = sanitizeConversationId(conversationId);
    if (!id) return null;
    const { state } = await store.load(id);
    return {
      conversationId: id,
      messages: state.messages.length,
      summaryVersion: state.summary.summaryVersion,
      coveredCount: state.summary.coveredCount,
      summarySource: state.summary.source,
      activeTask: state.activeTask || null,
      updatedAt: state.updatedAt,
      summaryChars: renderSummary(state.summary).length,
    };
  }

  async function clear(conversationId) {
    const id = sanitizeConversationId(conversationId);
    if (id) abortSummary(id);
    return store.remove(conversationId);
  }

  return {
    init,
    prepare,
    commit,
    scheduleSummary,
    flushSummary,
    getStatus,
    clear,
    mergeClientMessages,
    _store: store,
    _summaryGenerator: summaryGenerator,
  };
}

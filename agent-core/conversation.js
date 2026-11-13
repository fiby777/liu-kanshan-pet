/**
 * Conversation Context Manager（阶段八新增）。
 *
 * 职责边界（很重要）：
 * 1. 前端仍然是「最近 8 轮 / 12000 字符」的第一道裁剪，行为不变。
 * 2. 后端这里是第二道保险：按 token 预算再裁一次，防止有人绕过前端直接
 *    调 /chat 塞进超长历史，既浪费时间也浪费免费额度。
 * 3. 会话隔离：按 sessionId 分开保存，不同会话绝不互相污染。
 * 4. 清空：clear(sessionId) 之后该会话的历史立即为空。
 *
 * 本阶段只做「短期上下文」，不做长期摘要、不写任何持久化记忆（留阶段十）。
 */

import { CONTEXT, LIMITS } from "./config.js";
import { AppError, ERROR_CODES } from "./providers/errors.js";

/**
 * 保守的 token 估算：中文按 1 字符 ≈ 1 token 计算，另加每条消息的固定开销。
 * 这个估算刻意偏高（宁可少发历史），不用于任何计费或统计展示。
 */
export function estimateTokens(messages, options = {}) {
  const perMessageOverhead = options.perMessageOverhead ?? CONTEXT.perMessageOverhead;
  if (!Array.isArray(messages) || messages.length === 0) return 0;

  return messages.reduce((total, message) => {
    const content = message && typeof message.content === "string" ? message.content : "";
    return total + Array.from(content).length + perMessageOverhead;
  }, 0);
}

/**
 * 合并相邻的重复消息（同角色、同内容）。
 * 例如前端重试导致 user 连发两条相同内容时，只保留一条。
 */
export function dedupeConsecutive(messages) {
  if (!Array.isArray(messages)) return [];

  const result = [];
  for (const message of messages) {
    const previous = result[result.length - 1];
    if (
      previous &&
      previous.role === message.role &&
      previous.content === message.content
    ) {
      continue;
    }
    result.push({ role: message.role, content: message.content });
  }
  return result;
}

/**
 * 按预算裁剪消息。
 *
 * 规则（对应阶段八 7.2）：
 * - system 消息全部保留，且永远排在最前面。
 * - 只保留最近 maxRounds 轮（一轮 = user + assistant）。
 * - 裁剪时按「整轮」从最旧的一端删，绝不留下半个问答。
 * - 至少保留最后一条 user 消息，保证本次请求本身不被裁掉。
 *
 * @param {Array<{role:string,content:string}>} messages
 * @param {{budgetTokens?:number,maxRounds?:number,perMessageOverhead?:number}} [options]
 */
export function trimMessages(messages, options = {}) {
  if (!Array.isArray(messages)) return [];

  const budgetTokens = options.budgetTokens ?? CONTEXT.budgetTokens;
  const maxRounds = options.maxRounds ?? CONTEXT.maxRounds;
  const perMessageOverhead = options.perMessageOverhead ?? CONTEXT.perMessageOverhead;
  const tokenOptions = { perMessageOverhead };

  const systemMessages = messages.filter((message) => message.role === "system");
  const dialogue = messages
    .filter((message) => message.role !== "system")
    .map((message) => ({ role: message.role, content: message.content }));

  // 第一步：只保留最近 maxRounds 轮。
  let kept = maxRounds > 0 ? dialogue.slice(-maxRounds * 2) : dialogue.slice();

  // 第二步：裁到第一条 user 开始，避免历史以 assistant 开头。
  let start = kept.findIndex((message) => message.role === "user");
  if (start === -1) {
    start = Math.max(0, kept.length - 1);
  }
  kept = kept.slice(start);

  // 第三步：按 token 预算整轮删除最旧的内容，至少保留最后一条消息。
  while (
    kept.length > 1 &&
    estimateTokens(kept, tokenOptions) > budgetTokens
  ) {
    const nextUser = kept.findIndex(
      (message, index) => index > 0 && message.role === "user",
    );
    if (nextUser <= 0) {
      // 已经没有完整的一轮可删，只能保留最后一条，避免死循环。
      kept = kept.slice(-1);
      break;
    }
    kept = kept.slice(nextUser);
  }

  return systemMessages.concat(kept);
}

/** 把一轮新的问答追加到历史末尾（幂等：完全重复的相邻轮会被忽略）。 */
export function appendRound(history, userText, assistantText) {
  const base = Array.isArray(history) ? history : [];
  const last = base[base.length - 1];
  if (last && last.role === "assistant" && last.content === assistantText) {
    return base.slice();
  }
  return base
    .concat([
      { role: "user", content: userText },
      { role: "assistant", content: assistantText },
    ])
    .slice(-LIMITS.maxMessages);
}

/** 归一化会话 id：只允许短字符串，缺省归入 default 会话。 */
export function normalizeSessionId(value) {
  if (typeof value !== "string") return "default";
  const trimmed = value.trim();
  if (!trimmed) return "default";
  return trimmed.slice(0, 64);
}

/**
 * 会话级上下文管理器。
 *
 * 本阶段只放在内存里（进程重启即清空）：它服务于「去重 / 会话隔离 / 清空」
 * 这类运行时需求，不作为聊天记录的持久化来源。聊天记录仍由前端
 * chrome.storage.local 保存，后端不做永久存储。
 */
export function createConversationManager(options = {}) {
  const budgetTokens = options.budgetTokens ?? CONTEXT.budgetTokens;
  const maxRounds = options.maxRounds ?? CONTEXT.maxRounds;
  const maxSessions = options.maxSessions ?? 20;
  const ttlMs = options.ttlMs ?? 30 * 60 * 1000;
  const now = options.now ?? Date.now;

  /** @type {Map<string, {messages: Array, updatedAt: number}>} */
  const sessions = new Map();

  function prune() {
    const deadline = now() - ttlMs;
    for (const [id, session] of sessions) {
      if (session.updatedAt < deadline) sessions.delete(id);
    }
    // 超出数量上限时，优先丢最久没动过的会话。
    if (sessions.size > maxSessions) {
      const ordered = [...sessions.entries()].sort(
        (a, b) => a[1].updatedAt - b[1].updatedAt,
      );
      const overflow = sessions.size - maxSessions;
      for (let index = 0; index < overflow; index += 1) {
        sessions.delete(ordered[index][0]);
      }
    }
  }

  function history(sessionId) {
    prune();
    const session = sessions.get(normalizeSessionId(sessionId));
    return session ? session.messages.map((message) => ({ ...message })) : [];
  }

  function record(sessionId, messages) {
    const id = normalizeSessionId(sessionId);
    if (!Array.isArray(messages)) {
      throw new AppError("会话历史必须是数组", ERROR_CODES.INVALID_REQUEST);
    }
    const trimmed = trimMessages(dedupeConsecutive(messages), {
      budgetTokens,
      maxRounds,
    });
    sessions.set(id, { messages: trimmed, updatedAt: now() });
    prune();
    return trimmed.map((message) => ({ ...message }));
  }

  function append(sessionId, messages) {
    const id = normalizeSessionId(sessionId);
    const merged = history(id).concat(Array.isArray(messages) ? messages : []);
    return record(id, merged);
  }

  function clear(sessionId) {
    return sessions.delete(normalizeSessionId(sessionId));
  }

  function clearAll() {
    sessions.clear();
  }

  function getStatus() {
    prune();
    return {
      sessions: sessions.size,
      budgetTokens,
      maxRounds,
      messages: [...sessions.values()].reduce(
        (total, session) => total + session.messages.length,
        0,
      ),
    };
  }

  return { history, record, append, clear, clearAll, getStatus, prune, estimateTokens };
}

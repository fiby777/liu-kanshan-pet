/**
 * 阶段二十四：Token 预算与最近对话选择。
 *
 * 重要：这里的 token 数是保守估算，不是供应商计费值。
 * 模型未声明窗口时使用 config 的保守默认，并在结果中标记 estimated。
 */

import { CONTEXT_MANAGEMENT } from "../config.js";

export function estimateTextTokens(text) {
  return Array.from(typeof text === "string" ? text : "").length;
}

export function estimateMessageTokens(message, perMessageOverhead = 4) {
  if (!message || typeof message !== "object") return 0;
  return estimateTextTokens(message.content) + perMessageOverhead;
}

export function estimateMessagesTokens(messages, perMessageOverhead = 4) {
  if (!Array.isArray(messages)) return 0;
  return messages.reduce(
    (total, message) => total + estimateMessageTokens(message, perMessageOverhead),
    0,
  );
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * 读取当前默认模型的窗口。每轮重新读取，模型切换后自动生效。
 */
export function resolveModelWindow(modelManager, defaults = CONTEXT_MANAGEMENT) {
  let adapter = null;
  try {
    adapter = modelManager?.getDefault?.() || null;
  } catch {
    adapter = null;
  }
  const capabilities = adapter?.capabilities || {};
  const contextTokens =
    positiveNumber(capabilities.contextTokens) ||
    positiveNumber(defaults.defaultContextTokens);
  const maxOutputTokens =
    positiveNumber(capabilities.maxOutputTokens) ||
    positiveNumber(defaults.defaultMaxOutputTokens);
  return {
    modelId: adapter?.id || "unknown",
    contextTokens,
    maxOutputTokens,
    estimated:
      !positiveNumber(capabilities.contextTokens) ||
      !positiveNumber(capabilities.maxOutputTokens),
  };
}

/**
 * 计算本轮可用预算。
 *
 * @param {{modelManager?:object,currentText?:string,systemText?:string,taskText?:string,summaryText?:string,extraTokens?:number,config?:object}} options
 * extraTokens 用于长期记忆/个性化等 prompt 固定块，先占用预算再选最近对话。
 */
export function computeBudget(options = {}) {
  const config = options.config || CONTEXT_MANAGEMENT;
  const window = resolveModelWindow(options.modelManager, config);
  const extraTokens = Math.max(0, Number(options.extraTokens) || 0);
  const currentTokens =
    estimateTextTokens(options.currentText) +
    4 +
    Math.max(0, Number(config.currentReserveTokens) || 0);
  const systemTokens = Math.max(
    estimateTextTokens(options.systemText),
    Number(config.systemTokens) || 900,
  );
  const outputReserve = window.maxOutputTokens;
  const safety = Math.max(0, Number(config.safetyTokens) || 0);
  const available = Math.max(
    800,
    window.contextTokens - outputReserve - safety - systemTokens - extraTokens,
  );

  const summaryBudget = Math.floor(available * (Number(config.summaryRatio) || 0.25));
  const taskBudget = Math.floor(available * (Number(config.taskRatio) || 0.1));
  const historyBudget = Math.max(
    400,
    Math.min(
      Math.floor(available * (Number(config.historyRatio) || 0.55)),
      available - summaryBudget - taskBudget - currentTokens,
    ),
  );

  const totalRequested =
    historyBudget + summaryBudget + taskBudget + currentTokens + systemTokens + outputReserve + safety + extraTokens;
  return {
    modelId: window.modelId,
    contextTokens: window.contextTokens,
    maxOutputTokens: window.maxOutputTokens,
    estimated: window.estimated,
    available,
    historyBudget,
    summaryBudget,
    taskBudget,
    currentTokens,
    systemTokens,
    outputReserve,
    safety,
    extraTokens,
    totalRequested,
    overWindow: totalRequested > window.contextTokens,
  };
}

/**
 * 从最新消息向旧选择完整轮次，直到预算用完。
 * 返回的数组仍按时间正序；不会以 assistant 开头。
 */
export function selectRecentMessages(messages, options = {}) {
  const list = Array.isArray(messages)
    ? messages.filter((item) => item && (item.role === "user" || item.role === "assistant"))
    : [];
  const budget = Math.max(1, Number(options.budget) || 1);
  const perMessageOverhead = Number(options.perMessageOverhead) || 4;
  const maxMessages = Math.max(1, Number(options.maxMessages) || Number.POSITIVE_INFINITY);
  if (list.length === 0) {
    return { messages: [], tokens: 0, droppedCount: 0, currentOverBudget: false };
  }

  let used = 0;
  let start = list.length;
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list.length - index > maxMessages) break;
    const tokens = estimateMessageTokens(list[index], perMessageOverhead);
    if (used + tokens > budget && start < list.length) break;
    used += tokens;
    start = index;
  }

  // 保证从 user 开始；否则向前/向后移动，避免只剩 assistant。
  while (start < list.length && list[start].role !== "user") start += 1;
  if (start >= list.length) {
    // 极端情况下只有 assistant：至少保留最后一条，交给上层报超预算。
    start = list.length - 1;
  }

  const kept = list.slice(start);
  const keptTokens = estimateMessagesTokens(kept, perMessageOverhead);
  const current = list[list.length - 1];
  const currentTokens = estimateMessageTokens(current, perMessageOverhead);
  return {
    messages: kept.map((item) => ({ ...item })),
    tokens: keptTokens,
    droppedCount: start,
    currentOverBudget: kept.length === 1 && currentTokens > budget,
  };
}

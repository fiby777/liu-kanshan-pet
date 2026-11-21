/**
 * 阶段二十一：刘看山 Agent Runtime 的硬边界。
 *
 * 这里只放「数值和名字」，不放业务逻辑。所有值都应有明确上限，
 * 防止模型或外部工具把一次聊天变成无界执行。
 */

export const AGENT_LIMITS = Object.freeze({
  /** 用户目标 / 任务描述。 */
  maxGoalChars: 1200,
  /** 随请求带上的历史消息（只用于最终整理，不用于无限循环）。 */
  maxHistoryMessages: 8,
  maxHistoryChars: 5000,
  /** 客户端上下文快照。 */
  maxContextTasks: 20,
  maxContextMemories: 6,
  maxMemoryChars: 220,
  maxPageChars: 6000,
  /** 执行预算。 */
  maxSteps: 12,
  maxToolCalls: 10,
  maxDurationMs: 180_000,
  maxToolTimeoutMs: 25_000,
  maxConcurrentTasks: 1,
  maxRetriesPerStep: 1,
  maxToolOutputChars: 6000,
  maxResultItems: 8,
  maxSources: 6,
  maxAgentReplyChars: 2200,
  /** 持久化任务数量。 */
  maxStoredTasks: 30,
  /** 模型调用。 */
  planMaxTokens: 600,
  planTimeoutMs: 20_000,
  finalMaxTokens: 1000,
  finalTimeoutMs: 30_000,
  /** 轮询/前端使用。 */
  statusVersion: 1,
});

export const AGENT_TOOLS = Object.freeze([
  "zhihu_search",
  "zhihu_global_search",
  "zhihu_hot",
  "zhihu_get_question",
  "zhihu_get_answer",
  "zhihu_get_article",
  "tasks_list",
  "memory_search",
  "page_context",
  "knowledge_analyze_content",
  "knowledge_compare_answers",
  "knowledge_generate_report",
  "knowledge_analyze_evidence",
  "research_generate_report",
  "kb_search",
  "kb_get_asset",
  "kb_list_topics",
  "kb_list_tags",
  "kb_get_relations",
  "kb_get_reports",
  "kb_get_cards",
  "kb_suggest_relations",
  "kb_save_asset",
  "learning_tasks",
  "learning_plans",
  "learning_focus",
  "learning_records",
  "learning_reviews",
  "learning_note",
  "web_search",
  "web_fetch",
]);

export const AGENT_TERMINAL_STATUSES = Object.freeze([
  "completed",
  "partial",
  "failed",
  "cancelled",
  "interrupted",
]);

export const AGENT_STATUSES = Object.freeze([
  "queued",
  "pending",
  "understanding",
  "planning",
  "awaiting_confirmation",
  "running",
  "waiting_tool",
  "observing",
  "verifying",
  "retrying",
  "paused",
  "completed",
  "partial",
  "failed",
  "cancelled",
  "interrupted",
]);

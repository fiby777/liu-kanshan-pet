/**
 * 阶段二十一：受控工具系统。
 *
 * 安全原则：
 * 1. 模型只能选择 AGENT_TOOLS 中的名字，不能传入任意命令。
 * 2. 知乎 CLI 只允许三个固定子命令，参数逐项校验后用 execFile 传递，
 *    不经过 shell，也不拼接字符串。
 * 3. 所有工具都有超时、输出上限和统一结果结构。
 * 4. 外部内容只作为数据返回，绝不在这里执行或解释成指令。
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { AGENT_LIMITS, AGENT_TOOLS } from "./config.js";
import { createZhihuService } from "../zhihu/service.js";
import { fetchPublicPage } from "../web/fetch.js";
import { webSearch } from "../web/search.js";

const TOOL_DEFS = Object.freeze([
  {
    name: "zhihu_search",
    description: "搜索知乎站内内容（回答、文章、讨论），返回标题、作者、摘要和原文链接。",
    permission: "read",
    args: { query: "string", count: "number" },
    timeoutMs: AGENT_LIMITS.maxToolTimeoutMs,
  },
  {
    name: "zhihu_global_search",
    description: "搜索知乎之外的全网来源，用于补充外部证据。",
    permission: "read",
    args: { query: "string", count: "number" },
    timeoutMs: AGENT_LIMITS.maxToolTimeoutMs,
  },
  {
    name: "zhihu_hot",
    description: "读取当前知乎热榜，用于了解近期热点；热榜不等于事实核查。",
    permission: "read",
    args: { limit: "number" },
    timeoutMs: AGENT_LIMITS.maxToolTimeoutMs,
  },
  {
    name: "zhihu_get_question",
    description: "读取知乎问题下的回答摘要列表；开放能力不返回回答全文。",
    permission: "read",
    args: { url: "string", limit: "number", offset: "number" },
    timeoutMs: AGENT_LIMITS.maxToolTimeoutMs,
  },
  {
    name: "zhihu_get_answer",
    description: "返回已缓存的目标回答正文；未缓存时提示用户打开页面读取，不伪造全文。",
    permission: "read",
    args: { url: "string" },
    timeoutMs: 8000,
  },
  {
    name: "zhihu_get_article",
    description: "返回已缓存的目标专栏正文；未缓存时提示用户打开页面读取，不伪造全文。",
    permission: "read",
    args: { url: "string" },
    timeoutMs: 8000,
  },
  {
    name: "tasks_list",
    description: "读取用户当前提供的今日任务快照，只读，不修改任何任务。",
    permission: "read",
    args: {},
    timeoutMs: 5000,
  },
  {
    name: "memory_search",
    description: "在用户本次提供的长期记忆快照中检索相关偏好或项目信息，只读。",
    permission: "read",
    args: { query: "string" },
    timeoutMs: 5000,
  },
  {
    name: "page_context",
    description: "读取用户当前主动分享的知乎页面文本，只读。",
    permission: "read",
    args: {},
    timeoutMs: 5000,
  },
  {
    name: "knowledge_analyze_content",
    description: "对知乎回答或专栏文章做单篇深度理解；可传已缓存 URL，或传官方摘要 content（明确标记为摘要）。",
    permission: "read",
    args: { url: "string", content: "string", title: "string" },
    timeoutMs: 95000,
  },
  {
    name: "knowledge_compare_answers",
    description: "比较多个回答的观点、论据、共识与争议；优先传已缓存 URL，也可传官方摘要 sources。",
    permission: "read",
    args: { urls: "array", sources: "array" },
    timeoutMs: 95000,
  },
  {
    name: "knowledge_generate_report",
    description: "对多个回答生成带来源的知识分析报告；优先传已缓存 URL，也可传官方摘要 sources。",
    permission: "read",
    args: { urls: "array", sources: "array" },
    timeoutMs: 95000,
  },
  {
    name: "research_generate_report",
    description: "基于逐篇真实分析生成正式研究报告，包含观点比较、证据矩阵、引用和 13 节结构；不得把摘要当全文。",
    permission: "read",
    args: { topic: "string", question: "string", sources: "array", analyses: "object", quality: "object", viewpoints: "array", evidence: "array", claims: "array", conflicts: "array", partial: "boolean", summaryOnly: "boolean" },
    timeoutMs: 125000,
  },
  {
    name: "knowledge_analyze_evidence",
    description: "分类内容中的事实、观点、经验、推测并标注证据状态；优先传已缓存 URL，也可传官方摘要 sources。",
    permission: "read",
    args: { urls: "array", sources: "array" },
    timeoutMs: 95000,
  },
  { name: "kb_search", description: "搜索个人知识库中的资产、卡片、报告、观点和证据。", permission: "read", args: { query: "string", type: "string", topicId: "string", tagId: "string", limit: "integer" }, timeoutMs: 10000 },
  { name: "kb_get_asset", description: "按 ID 读取个人知识库中的一条知识资产。", permission: "read", args: { id: "string" }, timeoutMs: 10000 },
  { name: "kb_list_topics", description: "列出个人知识库中的专题。", permission: "read", args: {}, timeoutMs: 10000 },
  { name: "kb_list_tags", description: "列出个人知识库中的标签。", permission: "read", args: {}, timeoutMs: 10000 },
  { name: "kb_get_relations", description: "读取某条知识的关联关系；不传 id 时列出关系。", permission: "read", args: { id: "string", limit: "integer" }, timeoutMs: 10000 },
  { name: "kb_get_reports", description: "列出个人知识库中的研究报告。", permission: "read", args: { limit: "integer" }, timeoutMs: 10000 },
  { name: "kb_get_cards", description: "列出个人知识库中的知识卡片。", permission: "read", args: { limit: "integer" }, timeoutMs: 10000 },
  { name: "kb_suggest_relations", description: "为一条知识推荐潜在关联，需用户确认后再建立关系。", permission: "read", args: { id: "string" }, timeoutMs: 10000 },
  { name: "kb_save_asset", description: "保存一条知识资产到个人知识库；仅保存用户授权或研究完成的内容。", permission: "write", args: { title: "string", type: "string", content: "string", summary: "string", url: "string", note: "string" }, timeoutMs: 15000 },
  { name: "learning_tasks", description: "管理学习任务：list 查询、create 创建、update 修改、complete 完成、delete 删除。创建前先确认用户目标；不要重复建同一任务。", permission: "write", args: { action: "string", id: "string", title: "string", date: "string", estimatedMinutes: "number", priority: "string", planId: "string", topicId: "string", kbAssetIds: "array", summary: "string", minutes: "number", status: "string" }, timeoutMs: 15000 },
  { name: "learning_plans", description: "管理学习计划：list 查询、create 生成草稿、update 修改草稿/暂停恢复、confirm 用户确认后正式创建任务。未确认前不得直接建正式任务。", permission: "write", args: { action: "string", id: "string", name: "string", goal: "string", topic: "string", startDate: "string", endDate: "string", tasks: "array", status: "string" }, timeoutMs: 15000 },
  { name: "learning_focus", description: "查询或控制番茄钟：status、start、pause、resume、stop。只能关联真实学习任务，不要未经同意反复启动。", permission: "write", args: { action: "string", taskId: "string", minutes: "number" }, timeoutMs: 10000 },
  { name: "learning_records", description: "查询或记录学习历史：list 按日期/任务查询，create 写真实学习记录；学习总结需区分用户输入与 AI 生成。", permission: "write", args: { action: "string", date: "string", taskId: "string", topic: "string", minutes: "number", summary: "string" }, timeoutMs: 15000 },
  { name: "learning_reviews", description: "管理复习：list 查询待复习，create 创建复习任务，complete 记录掌握并安排下次复习。", permission: "write", args: { action: "string", id: "string", assetId: "string", taskId: "string", title: "string", dueAt: "string", feedback: "string" }, timeoutMs: 15000 },
  { name: "learning_note", description: "从个人知识库资产或学习任务生成一张简洁知识纸条；只读取已保存内容，不伪造来源。", permission: "read", args: { assetId: "string", taskId: "string" }, timeoutMs: 10000 },
  { name: "web_search", description: "搜索公开互联网网页，返回标题、URL 和摘要；结果不等于事实，读取正文需再用 web_fetch。", permission: "read", args: { query: "string", limit: "number" }, timeoutMs: 20000 },
  { name: "web_fetch", description: "读取一个公开 http/https 网页的文本正文；会拒绝私网、内网、文件和超大响应。", permission: "read", args: { url: "string", maxChars: "number" }, timeoutMs: 20000 },
]);

const TOOL_ALIASES = new Map([
  ["zhihu.search", "zhihu_search"],
  ["zhihu.search_zhihu", "zhihu_search"],
  ["search_zhihu", "zhihu_search"],
  ["zhihu.global_search", "zhihu_global_search"],
  ["search_global", "zhihu_global_search"],
  ["zhihu.hot", "zhihu_hot"],
  ["zhihu.get_hot_list", "zhihu_hot"],
  ["zhihu_get_hot_list", "zhihu_hot"],
  ["hot", "zhihu_hot"],
  ["zhihu.question", "zhihu_get_question"],
  ["zhihu.answer", "zhihu_get_answer"],
  ["zhihu.article", "zhihu_get_article"],
  ["zhihu_get_current_page", "page_context"],
  ["tasks.list", "tasks_list"],
  ["memory.search", "memory_search"],
  ["page.context", "page_context"],
  ["current_page", "page_context"],
  ["zhihu_analyze_single_content", "knowledge_analyze_content"],
  ["knowledge.analyze_content", "knowledge_analyze_content"],
  ["zhihu_compare_answers", "knowledge_compare_answers"],
  ["knowledge.compare_answers", "knowledge_compare_answers"],
  ["zhihu_generate_research_report", "knowledge_generate_report"],
  ["knowledge.generate_report", "knowledge_generate_report"],
  ["research.report", "research_generate_report"],
  ["research_generate_research_report", "research_generate_report"],
  ["zhihu_analyze_evidence", "knowledge_analyze_evidence"],
  ["knowledge.analyze_evidence", "knowledge_analyze_evidence"],
  ["kb.search", "kb_search"],
  ["kb.get_asset", "kb_get_asset"],
  ["kb.list_topics", "kb_list_topics"],
  ["kb.list_tags", "kb_list_tags"],
  ["kb.get_relations", "kb_get_relations"],
  ["kb.get_reports", "kb_get_reports"],
  ["kb.get_cards", "kb_get_cards"],
  ["kb.suggest_relations", "kb_suggest_relations"],
  ["kb.save_asset", "kb_save_asset"],
  ["learning.tasks", "learning_tasks"],
  ["learning_tasks_list", "learning_tasks"],
  ["learning.plans", "learning_plans"],
  ["learning.focus", "learning_focus"],
  ["learning.records", "learning_records"],
  ["learning.reviews", "learning_reviews"],
  ["learning.note", "learning_note"],
]);

export class ToolError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.details = details;
  }
}

export function normalizeToolName(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim().toLowerCase();
  if (AGENT_TOOLS.includes(raw)) return raw;
  return TOOL_ALIASES.get(raw) || null;
}

export function listTools() {
  return TOOL_DEFS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    permission: tool.permission,
    args: { ...tool.args },
    timeoutMs: tool.timeoutMs,
  }));
}

function assertString(value, field, { min = 1, max = 240 } = {}) {
  if (typeof value !== "string") throw new ToolError("INVALID_ARGS", `${field} 必须是字符串`);
  const text = value.trim();
  if (text.length < min) throw new ToolError("INVALID_ARGS", `${field} 不能为空`);
  if (Array.from(text).length > max) throw new ToolError("INVALID_ARGS", `${field} 过长`);
  return text;
}

function assertInteger(value, field, { min, max, fallback }) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new ToolError("INVALID_ARGS", `${field} 必须是 ${min}-${max} 的整数`);
  }
  return number;
}

function normalizeArgs(toolName, args) {
  const source = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  if (toolName === "zhihu_search" || toolName === "zhihu_global_search") {
    return {
      query: assertString(source.query, "query", { max: 200 }),
      count: assertInteger(source.count, "count", { min: 1, max: 8, fallback: 5 }),
    };
  }
  if (toolName === "zhihu_get_question") {
    return {
      url: assertString(source.url, "url", { max: 500 }),
      limit: assertInteger(source.limit, "limit", { min: 1, max: 10, fallback: 5 }),
      offset: assertInteger(source.offset, "offset", { min: 0, max: 100, fallback: 0 }),
    };
  }
  if (toolName === "zhihu_get_answer" || toolName === "zhihu_get_article") {
    return { url: assertString(source.url, "url", { max: 500 }) };
  }
  if (toolName === "zhihu_hot") {
    return { limit: assertInteger(source.limit, "limit", { min: 1, max: 20, fallback: 10 }) };
  }
  if (toolName === "web_search") {
    return {
      query: assertString(source.query, "query", { max: 240 }),
      limit: assertInteger(source.limit, "limit", { min: 1, max: 8, fallback: 5 }),
    };
  }
  if (toolName === "web_fetch") {
    return {
      url: assertString(source.url, "url", { max: 1000 }),
      maxChars: assertInteger(source.maxChars, "maxChars", { min: 500, max: 60000, fallback: 30000 }),
    };
  }
  if (toolName === "memory_search") {
    return { query: assertString(source.query, "query", { min: 0, max: 120 }) };
  }
  if (toolName === "knowledge_analyze_content") {
    const content = normalizeText(source.content, 20000);
    if (content) {
      return {
        content,
        title: normalizeText(source.title, 200),
        url: normalizeText(source.url, 500),
        sourceMethod: "official_api",
      };
    }
    return { url: assertString(source.url, "url", { max: 500 }) };
  }
  if (toolName === "research_generate_report") {
    const sources = Array.isArray(source.sources) ? source.sources : [];
    if (!sources.length || sources.length > 40) throw new ToolError("INVALID_ARGS", "sources 必须是 1-40 条来源");
    return {
      topic: normalizeText(source.topic, 240),
      question: normalizeText(source.question, 500),
      sources: sources.map((item) => {
        const entry = item && typeof item === "object" ? item : {};
        return {
          id: normalizeText(entry.id || entry.sourceId, 120),
          title: normalizeText(entry.title, 240),
          url: normalizeText(entry.url, 1000),
          author: normalizeText(entry.author, 120),
          contentType: normalizeText(entry.contentType, 40),
          contentStatus: normalizeText(entry.contentStatus, 20),
          contentLength: Math.max(0, Number(entry.contentLength) || 0),
          isTruncated: entry.isTruncated === true,
          snippet: normalizeText(entry.snippet, 500),
        };
      }),
      analyses: source.analyses && typeof source.analyses === "object" && !Array.isArray(source.analyses)
        ? source.analyses
        : {},
      quality: source.quality && typeof source.quality === "object" ? source.quality : {},
      viewpoints: (Array.isArray(source.viewpoints) ? source.viewpoints : []).slice(0, 24).map((item) => ({
        claimId: normalizeText(item?.claimId, 80),
        claim: normalizeText(item?.claim, 600),
        sourceIds: Array.isArray(item?.sourceIds) ? item.sourceIds.slice(0, 8).map((id) => normalizeText(id, 120)) : [],
        scope: Array.isArray(item?.scope) ? item.scope.slice(0, 6).map((value) => normalizeText(value, 200)) : [],
      })),
      evidence: (Array.isArray(source.evidence) ? source.evidence : []).slice(0, 24).map((item) => ({
        evidenceId: normalizeText(item?.id || item?.evidenceId, 120),
        claim: normalizeText(item?.claim, 600),
        status: normalizeText(item?.status, 40),
        sourceId: normalizeText(item?.sourceId, 120),
        excerptLength: normalizeText(item?.excerpt, 500).length,
      })),
      claims: (Array.isArray(source.claims) ? source.claims : []).slice(0, 16).map((item) => ({
        claimId: normalizeText(item?.claimId, 80),
        claim: normalizeText(item?.claim, 600),
        risks: (Array.isArray(item?.risks) ? item.risks : []).slice(0, 8).map((risk) => ({
          kind: normalizeText(risk?.kind, 40),
          status: normalizeText(risk?.status, 20),
          basis: normalizeText(risk?.basis, 300),
        })),
        averageStrength: Number.isFinite(Number(item?.averageStrength)) ? Math.round(Number(item.averageStrength)) : null,
      })),
      conflicts: (Array.isArray(source.conflicts) ? source.conflicts : []).slice(0, 8).map((item) => ({
        conflictId: normalizeText(item?.conflictId, 80),
        resolution: normalizeText(item?.resolution, 200),
        dimensions: (Array.isArray(item?.dimensions) ? item.dimensions : []).slice(0, 8).map((dim) => ({
          key: normalizeText(dim?.key, 40),
          status: normalizeText(dim?.status, 20),
        })),
      })),
      partial: source.partial === true,
      summaryOnly: source.summaryOnly === true,
    };
  }
  if (toolName === "knowledge_compare_answers" || toolName === "knowledge_generate_report" || toolName === "knowledge_analyze_evidence") {
    const provided = Array.isArray(source.sources) ? source.sources : [];
    if (provided.length) {
      if (provided.length < 2 || provided.length > 5) throw new ToolError("INVALID_ARGS", "sources 必须是 2-5 条内容");
      return {
        sources: provided.map((item) => {
          const entry = item && typeof item === "object" ? item : {};
          const content = normalizeText(entry.content || entry.snippet, 20000);
          if (!content) throw new ToolError("INVALID_ARGS", "每条来源都必须有 content 或 snippet");
          return {
            content,
            title: normalizeText(entry.title, 200),
            url: normalizeText(entry.url, 500),
            author: normalizeText(entry.author, 80),
            sourceMethod: "official_api",
            contentType: normalizeText(entry.contentType, 40),
          };
        }),
      };
    }
    const urls = Array.isArray(source.urls) ? source.urls : [];
    if (urls.length < 2 || urls.length > 5) throw new ToolError("INVALID_ARGS", "urls 或 sources 必须是 2-5 条");
    return { urls: urls.map((url) => assertString(url, "urls", { max: 500 })) };
  }
  if (toolName === "kb_search") {
    return {
      query: normalizeText(source.query, 200),
      type: normalizeText(source.type, 40),
      topicId: normalizeText(source.topicId, 80),
      tagId: normalizeText(source.tagId, 80),
      limit: assertInteger(source.limit, "limit", { min: 1, max: 50, fallback: 20 }),
    };
  }
  if (toolName === "kb_get_asset" || toolName === "kb_suggest_relations") {
    return { id: assertString(source.id, "id", { max: 80 }) };
  }
  if (toolName === "kb_get_relations") {
    return { id: normalizeText(source.id, 80), limit: assertInteger(source.limit, "limit", { min: 1, max: 200, fallback: 100 }) };
  }
  if (toolName === "kb_get_reports" || toolName === "kb_get_cards") {
    return { limit: assertInteger(source.limit, "limit", { min: 1, max: 50, fallback: 10 }) };
  }
  if (toolName === "kb_list_topics" || toolName === "kb_list_tags") return {};
  if (toolName === "kb_save_asset") {
    return {
      title: assertString(source.title, "title", { max: 200 }),
      type: normalizeText(source.type, 40) || "manual",
      content: normalizeText(source.content, 60000),
      summary: normalizeText(source.summary, 500),
      url: normalizeText(source.url, 500),
      note: normalizeText(source.note, 2000),
    };
  }
  if (toolName === "learning_tasks") {
    const actionAliases = {
      add: "create", new: "create", create_task: "create", update_task: "update",
      done: "complete", finish: "complete", remove: "delete",
    };
    const rawAction = normalizeText(source.action, 20).toLowerCase();
    const action = actionAliases[rawAction] || rawAction || (source.title && !source.id ? "create" : "list");
    if (!["list", "create", "update", "complete", "delete"].includes(action)) {
      throw new ToolError("INVALID_ARGS", "learning_tasks.action 不合法");
    }
    const args = {
      action,
      id: normalizeText(source.id, 80),
      title: normalizeText(source.title, 200),
      date: normalizeText(source.date, 20),
      estimatedMinutes: assertInteger(source.estimatedMinutes, "estimatedMinutes", { min: 0, max: 600, fallback: 0 }),
      priority: ["high", "normal", "low"].includes(source.priority) ? source.priority : "normal",
      planId: normalizeText(source.planId, 80),
      topicId: normalizeText(source.topicId, 80),
      kbAssetIds: normalizeTextArray(source.kbAssetIds, 12),
      summary: normalizeText(source.summary, 2000),
      minutes: assertInteger(source.minutes, "minutes", { min: 0, max: 1440, fallback: 0 }),
      status: normalizeText(source.status, 20),
    };
    if (["update", "complete", "delete"].includes(action) && !args.id) {
      throw new ToolError("INVALID_ARGS", `learning_tasks.${action} 需要 id`);
    }
    if (action === "create" && !args.title) throw new ToolError("INVALID_ARGS", "learning_tasks.create 需要 title");
    return args;
  }
  if (toolName === "learning_plans") {
    const action = normalizeText(source.action, 20) || "list";
    if (!["list", "create", "update", "confirm"].includes(action)) {
      throw new ToolError("INVALID_ARGS", "learning_plans.action 不合法");
    }
    const tasks = Array.isArray(source.tasks) ? source.tasks.slice(0, 12).map((item) => ({
      title: normalizeText(item?.title || item?.text, 200),
      description: normalizeText(item?.description, 1000),
      estimatedMinutes: assertInteger(item?.estimatedMinutes, "estimatedMinutes", { min: 0, max: 600, fallback: 30 }),
      priority: ["high", "normal", "low"].includes(item?.priority) ? item.priority : "normal",
      dueDate: normalizeText(item?.dueDate || item?.date, 20),
    })).filter((item) => item.title) : [];
    const args = {
      action,
      id: normalizeText(source.id, 80),
      name: normalizeText(source.name, 200),
      goal: normalizeText(source.goal, 1000),
      topic: normalizeText(source.topic, 160),
      startDate: normalizeText(source.startDate, 20),
      endDate: normalizeText(source.endDate, 20),
      tasks,
      status: normalizeText(source.status, 20),
    };
    if (["update", "confirm"].includes(action) && !args.id) throw new ToolError("INVALID_ARGS", `learning_plans.${action} 需要 id`);
    if (action === "create" && (!args.name || !tasks.length)) throw new ToolError("INVALID_ARGS", "learning_plans.create 需要 name 和 tasks");
    return args;
  }
  if (toolName === "learning_focus") {
    const action = normalizeText(source.action, 20) || "status";
    if (!["status", "start", "pause", "resume", "stop"].includes(action)) {
      throw new ToolError("INVALID_ARGS", "learning_focus.action 不合法");
    }
    return {
      action,
      taskId: normalizeText(source.taskId, 80),
      minutes: assertInteger(source.minutes, "minutes", { min: 1, max: 120, fallback: 25 }),
    };
  }
  if (toolName === "learning_records") {
    const action = normalizeText(source.action, 20) || "list";
    if (!["list", "create"].includes(action)) throw new ToolError("INVALID_ARGS", "learning_records.action 不合法");
    return {
      action,
      date: normalizeText(source.date, 20),
      taskId: normalizeText(source.taskId, 80),
      topic: normalizeText(source.topic, 200),
      minutes: assertInteger(source.minutes, "minutes", { min: 0, max: 1440, fallback: 0 }),
      summary: normalizeText(source.summary, 2000),
    };
  }
  if (toolName === "learning_reviews") {
    const action = normalizeText(source.action, 20) || "list";
    if (!["list", "create", "complete"].includes(action)) throw new ToolError("INVALID_ARGS", "learning_reviews.action 不合法");
    const args = {
      action,
      id: normalizeText(source.id, 80),
      assetId: normalizeText(source.assetId, 80),
      taskId: normalizeText(source.taskId, 80),
      title: normalizeText(source.title, 200),
      dueAt: normalizeText(source.dueAt, 40),
      feedback: ["mastered", "basic", "again", "relearn"].includes(source.feedback) ? source.feedback : "basic",
    };
    if (action === "create" && !args.assetId && !args.taskId && !args.title) throw new ToolError("INVALID_ARGS", "learning_reviews.create 需要 assetId、taskId 或 title");
    if (action === "complete" && !args.id) throw new ToolError("INVALID_ARGS", "learning_reviews.complete 需要 id");
    return args;
  }
  if (toolName === "learning_note") {
    const assetId = normalizeText(source.assetId, 80);
    const taskId = normalizeText(source.taskId, 80);
    if (!assetId && !taskId) throw new ToolError("INVALID_ARGS", "learning_note 需要 assetId 或 taskId");
    return { assetId, taskId };
  }
  return {};
}

function normalizeTextArray(value, max) {
  return Array.isArray(value) ? Array.from(new Set(value.map((item) => normalizeText(item, 80)).filter(Boolean))).slice(0, max) : [];
}

function invokeKB(toolName, args, kbService) {
  if (!kbService) throw new ToolError("TOOL_UNAVAILABLE", "个人知识库服务尚未配置");
  if (toolName === "kb_search") return kbService.search(args.query || "", { type: args.type, topicId: args.topicId, tagId: args.tagId, limit: args.limit }).then((result) => ({ kind: "kb", items: result.items, total: result.total }));
  if (toolName === "kb_get_asset") return kbService.getAsset(args.id).then((asset) => ({ kind: "kb", items: [asset], total: 1 }));
  if (toolName === "kb_list_topics") return kbService.listTopics().then((items) => ({ kind: "kb", items, total: items.length }));
  if (toolName === "kb_list_tags") return kbService.listTags().then((items) => ({ kind: "kb", items, total: items.length }));
  if (toolName === "kb_get_relations") return kbService.listRelations({ assetId: args.id, limit: args.limit }).then((items) => ({ kind: "kb", items, total: items.length }));
  if (toolName === "kb_get_reports") return kbService.listAssets({ type: "research_report", limit: args.limit }).then((result) => ({ kind: "kb", items: result.items, total: result.total }));
  if (toolName === "kb_get_cards") return kbService.listAssets({ type: "card", limit: args.limit }).then((result) => ({ kind: "kb", items: result.items, total: result.total }));
  if (toolName === "kb_suggest_relations") return kbService.suggestRelations(args.id).then((items) => ({ kind: "kb", items, total: items.length }));
  if (toolName === "kb_save_asset") return kbService.createAsset({ type: args.type, title: args.title, content: args.content, summary: args.summary, source: args.url ? { url: args.url } : {}, note: args.note }).then((result) => ({ kind: "kb", items: [result.asset], total: 1, duplicate: result.duplicate }));
  throw new ToolError("UNKNOWN_TOOL", "知识库工具未注册");
}

async function invokeLearning(toolName, args, learningService, kbService) {
  if (!learningService) throw new ToolError("TOOL_UNAVAILABLE", "学习服务尚未配置");
  if (toolName === "learning_note") {
    if (args.assetId) {
      if (!kbService) throw new ToolError("TOOL_UNAVAILABLE", "知识库服务尚未配置");
      const { asset } = await kbService.getAsset(args.assetId);
      return {
        kind: "learning",
        items: [{ type: "note", title: asset.title, summary: normalizeText(asset.summary || asset.content, 600), source: asset.source?.url || "" }],
        total: 1,
      };
    }
    const { task } = await learningService.getTask(args.taskId);
    return {
      kind: "learning",
      items: [{ type: "note", title: task.title, summary: normalizeText(task.goal || task.description || task.completionSummary, 600), source: "" }],
      total: 1,
    };
  }
  if (toolName === "learning_tasks") {
    if (args.action === "list") return { kind: "learning", items: (await learningService.listTasks({ limit: 50 })).tasks, total: 1 };
    if (args.action === "create") {
      const result = await learningService.createTask({
        title: args.title,
        date: args.date,
        estimatedMinutes: args.estimatedMinutes,
        priority: args.priority,
        planId: args.planId,
        topicId: args.topicId,
        kbAssetIds: args.kbAssetIds,
        source: "agent",
      });
      return { kind: "learning", items: [{ ...result.task, duplicate: result.duplicate }], total: 1 };
    }
    if (args.action === "update") {
      const result = await learningService.updateTask(args.id, {
        title: args.title || undefined,
        estimatedMinutes: args.estimatedMinutes,
        priority: args.priority,
        status: args.status || undefined,
        kbAssetIds: args.kbAssetIds.length ? args.kbAssetIds : undefined,
      });
      return { kind: "learning", items: [result.task], total: 1 };
    }
    if (args.action === "complete") {
      const result = await learningService.completeTask(args.id, { minutes: args.minutes, summary: args.summary });
      return { kind: "learning", items: [result.task], total: 1 };
    }
    const result = await learningService.deleteTask(args.id);
    return { kind: "learning", items: [result.task], total: 1 };
  }
  if (toolName === "learning_plans") {
    if (args.action === "list") return { kind: "learning", items: (await learningService.listPlans()).plans, total: 1 };
    if (args.action === "create") {
      const result = await learningService.createPlan({ name: args.name, goal: args.goal, topic: args.topic, startDate: args.startDate, endDate: args.endDate, tasks: args.tasks });
      return { kind: "learning", items: [result.plan], total: 1, requiresConfirmation: true };
    }
    if (args.action === "update") {
      const result = await learningService.updatePlan(args.id, { name: args.name || undefined, goal: args.goal || undefined, startDate: args.startDate || undefined, endDate: args.endDate || undefined, status: args.status || undefined, tasks: args.tasks.length ? args.tasks : undefined });
      return { kind: "learning", items: [result.plan], total: 1 };
    }
    const result = await learningService.confirmPlan(args.id);
    return { kind: "learning", items: [result.plan, ...result.tasks], total: result.tasks.length };
  }
  if (toolName === "learning_focus") {
    if (args.action === "status") {
      const result = await learningService.getFocus();
      return { kind: "learning", items: [result.focus], total: 1, pendingCommand: result.pendingCommand };
    }
    const result = await learningService.createFocusCommand(args.action, { taskId: args.taskId, minutes: args.minutes });
    return { kind: "learning", items: [result.command], total: 1, focus: result.focus };
  }
  if (toolName === "learning_records") {
    if (args.action === "list") return { kind: "learning", items: (await learningService.listRecords({ date: args.date, taskId: args.taskId })).records, total: 1 };
    const result = await learningService.createRecord({ date: args.date, taskId: args.taskId, topic: args.topic, minutes: args.minutes, summary: args.summary });
    return { kind: "learning", items: [result.record], total: 1 };
  }
  if (toolName === "learning_reviews") {
    if (args.action === "list") return { kind: "learning", items: (await learningService.listReviews({ due: true })).reviews, total: 1 };
    if (args.action === "create") {
      const result = await learningService.createReview({ assetId: args.assetId, taskId: args.taskId, title: args.title, dueAt: args.dueAt });
      return { kind: "learning", items: [result.review], total: 1, duplicate: result.duplicate };
    }
    const result = await learningService.completeReview(args.id, { feedback: args.feedback });
    return { kind: "learning", items: [result.review, result.next], total: 2 };
  }
  throw new ToolError("UNKNOWN_TOOL", "学习工具未注册");
}

function normalizeText(value, max) {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function safeUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString().slice(0, 500);
  } catch {
    return "";
  }
}

function mapSearchItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.slice(0, AGENT_LIMITS.maxResultItems).map((item) => {
    if (!item || typeof item !== "object") return null;
    const title = normalizeText(item.Title || item.title, 180);
    if (!title) return null;
    return {
      title,
      url: safeUrl(item.Url || item.url),
      author: normalizeText(item.AuthorName || item.author, 60),
      summary: normalizeText(item.ContentText || item.Summary || item.Description, 1200),
      contentType: normalizeText(item.ContentType || item.type, 30),
      voteCount: Number(item.VoteUpCount || 0) || 0,
    };
  }).filter(Boolean);
}

function defaultBinaryPath() {
  const configured = process.env.ZHIHU_CLI_PATH;
  if (configured && configured.trim()) return configured.trim();
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "ZhihuCLI", "current", "zhihu-cli.exe");
  }
  return "zhihu-cli";
}

function execFileJson(binaryPath, args, { signal, timeoutMs, execFileImpl = execFile } = {}) {
  return new Promise((resolve, reject) => {
    execFileImpl(binaryPath, args, {
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      encoding: "utf8",
      signal,
    }, (error, stdout, stderr) => {
      if (signal?.aborted) {
        reject(new ToolError("TOOL_CANCELLED", "工具调用已取消"));
        return;
      }
      if (error) {
        const code = error.killed || error.code === "ETIMEDOUT" ? "TOOL_TIMEOUT" : "TOOL_FAILED";
        const detail = normalizeText(stderr || error.message, 200);
        reject(new ToolError(code, detail || "知乎 CLI 调用失败"));
        return;
      }
      const raw = String(stdout || "").trim();
      if (!raw) {
        reject(new ToolError("TOOL_EMPTY", "知乎 CLI 返回为空"));
        return;
      }
      let json;
      try {
        json = JSON.parse(raw);
      } catch {
        reject(new ToolError("TOOL_BAD_OUTPUT", "知乎 CLI 返回不是合法 JSON"));
        return;
      }
      if (Number(json?.Code) !== 0) {
        const message = normalizeText(json?.Message, 200) || "知乎 CLI 返回业务错误";
        const code = /AUTH|登录|授权|凭证/i.test(message) ? "TOOL_AUTH_REQUIRED" : "TOOL_FAILED";
        reject(new ToolError(code, message));
        return;
      }
      resolve(json);
    });
  });
}

/**
 * @param {{
 *   binaryPath?: string,
 *   execFileImpl?: Function,
 *   logger?: {warn?: Function},
 * }} options
 */
export function createToolRegistry(options = {}) {
  const binaryPath = options.binaryPath || defaultBinaryPath();
  const execFileImpl = options.execFileImpl || execFile;
  const logger = options.logger || null;
  const registry = new Map(TOOL_DEFS.map((tool) => [tool.name, tool]));
  const zhihuService = options.zhihuService || createZhihuService({
    binaryPath,
    execFileImpl,
    logger,
    cacheFile: options.cacheFile,
  });
  const knowledgeEngine = options.knowledgeEngine || null;
  const kbService = options.kbService || null;
  const learningService = options.learningService || null;

  async function invokeZhihu(toolName, args, { signal } = {}) {
    if (toolName === "zhihu_global_search") {
      if (!existsSync(binaryPath)) {
        throw new ToolError("TOOL_UNAVAILABLE", "本机没有找到知乎 CLI，请安装并完成认证");
      }
      const json = await execFileJson(
        binaryPath,
        ["search", "global", "--query", args.query, "--count", String(args.count)],
        { signal, timeoutMs: registry.get(toolName).timeoutMs, execFileImpl }
      );
      const items = mapSearchItems(json?.Data?.Items || json?.Data || []);
      return { kind: "search", items, total: items.length, searchHashId: normalizeText(json?.Data?.SearchHashId, 80) };
    }
    if (toolName === "zhihu_search") {
      const result = await zhihuService.search({ query: args.query, count: args.count, signal });
      return { kind: "search", items: result.items, total: result.items.length, searchHashId: result.searchHashId };
    }
    if (toolName === "zhihu_hot") {
      const result = await zhihuService.hot({ limit: args.limit, signal });
      return { kind: "hot", items: result.items, total: result.items.length };
    }
    if (toolName === "zhihu_get_question") {
      const result = await zhihuService.getQuestion({ url: args.url, limit: args.limit, offset: args.offset, signal });
      return {
        kind: "content",
        items: [
          { ...result.question, content: "", note: result.question.note },
          ...result.answers,
        ],
        total: result.total,
      };
    }
    const result = await zhihuService.getContent({ url: args.url });
    return { kind: "content", items: [result], total: 1 };
  }

  async function resolveCachedSources(urls) {
    if (!zhihuService || typeof zhihuService.getContent !== "function") {
      throw new ToolError("TOOL_UNAVAILABLE", "知识分析服务尚未配置");
    }
    const contents = [];
    for (const url of urls) {
      try {
        contents.push(await zhihuService.getContent({ url }));
      } catch (error) {
        if (error?.code === "ZHIHU_CONTENT_REQUIRES_PAGE") {
          throw new ToolError("TOOL_CONTENT_NOT_CACHED", "需要先在浏览器打开并读取该知乎页面，不能仅凭链接获取全文");
        }
        throw error;
      }
    }
    return contents;
  }

  async function invokeKnowledge(toolName, args, context) {
    if (!knowledgeEngine) throw new ToolError("TOOL_UNAVAILABLE", "知识分析服务尚未配置");
    const currentPage = context?.page && typeof context.page === "object" ? context.page : null;
    if (toolName === "research_generate_report") {
      if (typeof knowledgeEngine.generateResearchReport !== "function") {
        throw new ToolError("TOOL_UNAVAILABLE", "正式研究报告服务尚未配置");
      }
      return {
        kind: "knowledge",
        items: [await knowledgeEngine.generateResearchReport(args, { signal: context?.signal })],
        total: 1,
      };
    }
    if (toolName === "knowledge_analyze_content") {
      if (args.content) {
        return {
          kind: "knowledge",
          items: [await knowledgeEngine.analyzeContent({
            contentId: "",
            contentType: "generic_text",
            title: args.title || "",
            author: "",
            url: args.url || "",
            content: args.content,
            sections: [],
            sourceMethod: args.sourceMethod || "official_api",
            summaryOnly: true,
          })],
          total: 1,
        };
      }
      const sources = await resolveCachedSources([args.url]);
      return { kind: "knowledge", items: [await knowledgeEngine.analyzeContent(sources[0])], total: 1 };
    }
    const contents = args.sources || await resolveCachedSources(args.urls);
    const engine = toolName === "knowledge_compare_answers" ? knowledgeEngine.compareContents
      : toolName === "knowledge_generate_report" ? knowledgeEngine.generateReport : knowledgeEngine.analyzeEvidence;
    const result = await engine.call(knowledgeEngine, contents, { title: currentPage?.title || "" });
    return { kind: "knowledge", items: [result], total: contents.length };
  }

  function invokeLocal(toolName, args, context) {
    if (toolName === "tasks_list") {
      const tasks = Array.isArray(context?.tasks) ? context.tasks : [];
      const items = tasks.slice(0, AGENT_LIMITS.maxContextTasks).map((task) => ({
        id: normalizeText(task.id, 80),
        text: normalizeText(task.text, 120),
        done: Boolean(task.done),
        subject: normalizeText(task.subject, 30),
        topic: normalizeText(task.topic, 50),
        estimatedMinutes: Number(task.estimated_minutes || task.estimatedMinutes || 0) || 0,
      }));
      return { kind: "tasks", items, total: items.length };
    }
    if (toolName === "memory_search") {
      const memories = Array.isArray(context?.memories) ? context.memories : [];
      const needle = String(args?.query || "").toLowerCase();
      const items = memories
        .slice(0, AGENT_LIMITS.maxContextMemories)
        .filter((memory) => {
          if (!needle) return true;
          const text = `${memory?.category || ""} ${memory?.content || ""}`.toLowerCase();
          return needle.split(/\s+/).filter(Boolean).some((part) => text.includes(part));
        })
        .map((memory) => ({
          category: normalizeText(memory.category, 30),
          content: normalizeText(memory.content, AGENT_LIMITS.maxMemoryChars),
        }));
      return { kind: "memories", items, total: items.length };
    }
    const page = context?.page;
    if (!page || typeof page !== "object") {
      throw new ToolError("PAGE_NOT_AVAILABLE", "当前没有可用的页面文本");
    }
    return {
      kind: "page",
      items: [{
        title: normalizeText(page.title, 180),
        url: safeUrl(page.url),
        contentType: normalizeText(page.contentType || page.content_type, 30),
        content: normalizeText(page.content, AGENT_LIMITS.maxPageChars),
      }],
      total: 1,
    };
  }

  async function execute(toolName, rawArgs, { context = {}, signal } = {}) {
    const startedAt = Date.now();
    let name = "";
    let args = {};
    try {
      name = normalizeToolName(toolName);
      if (!name) throw new ToolError("UNKNOWN_TOOL", "模型选择了未注册的工具");
      const tool = registry.get(name);
      if (!tool) throw new ToolError("UNKNOWN_TOOL", "工具未注册");
      args = normalizeArgs(name, rawArgs);
    } catch (error) {
      const toolError = error instanceof ToolError
        ? error
        : new ToolError("TOOL_FAILED", "工具参数校验失败");
      return {
        ok: false,
        tool: name || String(toolName || ""),
        args,
        error: { code: toolError.code, message: toolError.message },
        duration_ms: Date.now() - startedAt,
      };
    }
    try {
      const data = name === "web_search"
        ? await webSearch(args.query, { limit: args.limit, signal })
        : name === "web_fetch"
          ? await fetchPublicPage(args.url, { maxChars: args.maxChars, signal }).then((page) => ({
            kind: "content",
            items: [{
              title: page.title,
              url: page.url,
              finalUrl: page.finalUrl || page.url,
              redirectChain: Array.isArray(page.redirectChain) ? page.redirectChain.slice(0, 5) : [],
              content: page.content,
              summary: page.content.slice(0, 600),
              contentType: page.contentType,
            }],
            total: 1,
            bytes: page.bytes,
          }))
          : name.startsWith("knowledge_") || name === "research_generate_report"
            ? await invokeKnowledge(name, args, context)
            : name.startsWith("kb_")
              ? await invokeKB(name, args, kbService)
              : name.startsWith("learning_")
                ? await invokeLearning(name, args, learningService, kbService)
                : name.startsWith("zhihu_")
                  ? await invokeZhihu(name, args, { signal })
                  : invokeLocal(name, args, context);
      const summary = data.kind === "search"
        ? `返回 ${data.items.length} 条结果`
        : data.kind === "hot"
          ? `返回 ${data.items.length} 条热榜`
          : data.kind === "content"
            ? `读取 ${data.items.length} 条内容`
            : data.kind === "tasks"
              ? `读取 ${data.items.length} 个任务`
              : data.kind === "memories"
                ? `读取 ${data.items.length} 条记忆`
                : data.kind === "knowledge"
                  ? `生成知识分析 ${data.items.length} 条`
                  : data.kind === "kb"
                    ? `读取知识库 ${data.items.length} 条`
                    : data.kind === "learning"
                      ? `学习操作返回 ${data.items.length} 条`
                      : "读取当前页面";
      if (logger?.warn && data.items.length === 0) logger.warn("工具返回空结果", { tool: name });
      return {
        ok: true,
        tool: name,
        args,
        data,
        summary,
        duration_ms: Date.now() - startedAt,
      };
    } catch (error) {
      const toolError = error instanceof ToolError
        ? error
        : new ToolError(
          error?.code === "ZHIHU_AUTH_REQUIRED"
            ? "TOOL_AUTH_REQUIRED"
            : error?.code === "ZHIHU_TIMEOUT"
              ? "TOOL_TIMEOUT"
              : typeof error?.code === "string" && error.code.startsWith("ZHIHU_")
                ? error.code
                : "TOOL_FAILED",
          error?.message || "工具执行失败"
        );
      return {
        ok: false,
        tool: name,
        args,
        error: { code: toolError.code, message: toolError.message },
        duration_ms: Date.now() - startedAt,
      };
    }
  }

  return {
    list: listTools,
    execute,
    normalizeToolName,
    binaryPath,
  };
}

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
    name: "knowledge_analyze_evidence",
    description: "分类内容中的事实、观点、经验、推测并标注证据状态；优先传已缓存 URL，也可传官方摘要 sources。",
    permission: "read",
    args: { urls: "array", sources: "array" },
    timeoutMs: 95000,
  },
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
  ["zhihu_analyze_evidence", "knowledge_analyze_evidence"],
  ["knowledge.analyze_evidence", "knowledge_analyze_evidence"],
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
  return {};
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
      const data = name.startsWith("knowledge_")
        ? await invokeKnowledge(name, args, context)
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

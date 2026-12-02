/**
 * Agent Core HTTP 服务（阶段 6C）。
 *
 * 安全基线：
 * 1. 只监听 127.0.0.1，不监听 0.0.0.0，公网/局域网无法直接访问。
 * 2. Host 头校验：只接受 127.0.0.1 / localhost / ::1，缓解 DNS 重绑定。
 * 3. CORS 使用环境变量白名单，绝不返回 Access-Control-Allow-Origin: *。
 * 4. 请求体、消息条数、单条长度、总长度全部有上限。
 * 5. 错误响应只返回 {error:{code,message}}，不含堆栈、请求头、密钥。
 * 6. 日志带 [agent-core] 前缀，并过滤敏感字段。
 *
 * 注意：CORS 只约束浏览器，不能替代身份认证。
 * 本机其他程序仍然可以直接请求本服务；是否需要"本地访问令牌"属于
 * 接口认证约定的变更，必须由用户确认后才能实施（见 README 安全说明）。
 */

import "./env.js";

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import express from "express";

import {
  ALLOWED_EXTENSION_IDS,
  ALLOWED_ORIGINS,
  ALLOW_CHROME_EXTENSION_ORIGINS,
  CHAT,
  CONTEXT,
  CONTEXT_MANAGEMENT,
  HOST,
  LIMITS,
  MEMORY,
  PORT,
  REPLY_MAX_TOKENS,
  SUMMARY,
} from "./config.js";
import { summarizeLongText } from "./summary/pipeline.js";
import { createSummaryCompleter } from "./summary/complete.js";
import { sharedCooldownRegistry } from "./provider-cooldown.js";
import { normalizeMessages } from "./context.js";
import { normalizeSessionId, trimMessages } from "./conversation.js";
import {
  normalizePromptMemories,
  sanitizeContextSummary,
} from "./memory.js";
import { validateResponse } from "./response.js";
import { createStatsRecorder, defaultStatsPath } from "./stats.js";
import { generateReply as defaultGenerateReply } from "./fallback.js";
import { recognizeIntent } from "./intent-engine.js";
import { buildPromptMessages } from "./prompts.js";
import { parseModelReply } from "./providers/parse.js";
import { createIntentAssist } from "./intent-assist.js";
import {
  generateLearningReply as defaultGenerateLearning,
  normalizeLearningRequest,
} from "./learning-engine.js";
import { LEARNING_LIMITS } from "./learning-config.js";
import { AGENT_LIMITS } from "./agent/config.js";
import { createAgentCompleter } from "./agent/completer.js";
import { createDefaultModelManager } from "./model-manager.js";
import { createModelCenter } from "./model-center.js";
import { createModelRoutingStore } from "./model-routing-store.js";
import { buildPersonalization } from "./personalization.js";
import { classifyTask, selectModel } from "./model-router.js";
import { createReadingEngine } from "./reading-engine.js";
import { createKnowledgeEngine } from "./knowledge/engine.js";
import { createResearchTaskStore } from "./research/task-store.js";
import { createResearchContentStore } from "./research/content-store.js";
import { createResearchService } from "./research/service.js";
import { createResearchEventStore } from "./research/events.js";
import { createKBStore } from "./kb/store.js";
import { createKBService } from "./kb/service.js";
import { isKBError } from "./kb/errors.js";
import { createLearningStore } from "./learning/store.js";
import { createLearningService } from "./learning/service.js";
import { isLearningError } from "./learning/errors.js";
import { isResearchError } from "./research/errors.js";
import { createContextManager } from "./context/context-manager.js";
import { sanitizeConversationId } from "./context/context-store.js";
import { estimateTextTokens } from "./context/context-budget.js";
import { createLocalAuth } from "./security/local-auth.js";
import { createBackupManager } from "./security/backup-manager.js";
import { assertVersionConsistency, getVersionInfo } from "./version.js";
import { migrationStatus, runMigrations } from "./migrations/manager.js";
import { redactSensitive } from "./security/redact.js";
import { createAgentRuntime } from "./agent/runtime.js";
import { createTaskStore } from "./agent/task-store.js";
import { createToolRegistry } from "./agent/tools.js";
import { createZhihuService, ZhihuError } from "./zhihu/service.js";
import { createZhihuAssistant } from "./zhihu/assistant.js";
import { MEMORY_CATEGORIES } from "./memory.js";
import {
  analyzeSemanticMemory,
  MAX_RECENT_MESSAGES,
  MAX_RELATED_MEMORIES,
  MAX_SEMANTIC_TEXT_CHARS,
} from "./memory-semantic.js";
import { complete as completeGlm } from "./providers/glm.js";
import { complete as completeZhihu } from "./providers/zhihu.js";
import { AppError, ERROR_CODES, PUBLIC_MESSAGES, isAppError } from "./providers/errors.js";

const LOG_PREFIX = "[agent-core]";

/** 本机允许的 Host 名（不含端口）。 */
const ALLOWED_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

/** 日志里需要脱敏的字段名。 */
const SENSITIVE_KEY_PATTERN = /secret|api[-_]?key|token|authorization|cookie|password|access/i;

/**
 * 递归脱敏：敏感字段替换为 [redacted]，其余只保留可安全序列化的值。
 * 同时限制字符串长度，避免把整段上下文写进日志。
 */
function redactValue(key, value, depth = 0) {
  if (typeof key === "string" && SENSITIVE_KEY_PATTERN.test(key)) return "[redacted]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 2) return "[object]";
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => redactValue("", item, depth + 1));
  if (typeof value === "object") {
    const output = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      output[childKey] = redactValue(childKey, childValue, depth + 1);
    }
    return output;
  }
  return "[unknown]";
}

/** 创建带 [agent-core] 前缀、自动脱敏的日志器。 */
export function createLogger(sink = console) {
  function write(level, message, meta) {
    const line = `${LOG_PREFIX} ${message}`;
    const fn = typeof sink[level] === "function" ? sink[level].bind(sink) : sink.log.bind(sink);
    if (meta === undefined) fn(line);
    else fn(line, redactValue("", meta));
  }
  return {
    info: (message, meta) => write("info", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    error: (message, meta) => write("error", message, meta),
  };
}

/** 从 Host 头里取出主机名（兼容 IPv6 的 [::1]:3210 写法）。 */
function hostnameOf(hostHeader) {
  if (typeof hostHeader !== "string" || hostHeader.trim() === "") return null;
  const host = hostHeader.trim().toLowerCase();
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    return end === -1 ? null : host.slice(1, end);
  }
  return host.split(":")[0];
}

/** 规范化 Origin：只比较 scheme://host:port，忽略末尾斜杠与大小写。 */
function normalizeOrigin(origin) {
  if (typeof origin !== "string" || origin.trim() === "") return null;
  try {
    const url = new URL(origin.trim());
    if (url.protocol === "chrome-extension:") {
      // 非特殊协议的 URL.origin 在 Node 里会变成 "null"，这里手动拼。
      return url.host ? `chrome-extension://${url.host}`.toLowerCase() : null;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** 把白名单转成规范化集合；拒绝空值和通配符。 */
function buildOriginSet(allowedOrigins) {
  if (!Array.isArray(allowedOrigins)) {
    throw new AppError("ALLOWED_ORIGINS 必须是数组", ERROR_CODES.INTERNAL_ERROR);
  }
  const set = new Set();
  for (const item of allowedOrigins) {
    if (typeof item !== "string" || item.trim() === "") continue;
    if (item.trim() === "*") {
      throw new AppError("ALLOWED_ORIGINS 不允许使用通配符 *", ERROR_CODES.INTERNAL_ERROR);
    }
    const normalized = normalizeOrigin(item);
    if (!normalized) {
      throw new AppError("ALLOWED_ORIGINS 中存在不合法的来源", ERROR_CODES.INTERNAL_ERROR);
    }
    set.add(normalized);
  }
  return set;
}

/** 从规范化后的 chrome-extension:// 来源里取出扩展 ID。 */
function extensionIdOf(normalizedOrigin) {
  const prefix = "chrome-extension://";
  if (typeof normalizedOrigin !== "string" || !normalizedOrigin.startsWith(prefix)) return null;
  const id = normalizedOrigin.slice(prefix.length);
  return /^[a-p]{32}$/.test(id) ? id : id || null;
}

/**
 * 判断扩展来源是否允许。
 *
 * 只允许 chrome-extension:// 协议，且始终回显真实 Origin，不返回 `*`。
 * 配置了 ALLOWED_EXTENSION_IDS 时再按扩展 ID 收紧。
 */
function isAllowedExtensionOrigin(normalizedOrigin, options) {
  if (!options.allowExtensionOrigins) return false;
  const id = extensionIdOf(normalizedOrigin);
  if (!id) return false;
  const ids = options.allowedExtensionIds;
  if (Array.isArray(ids) && ids.length > 0) {
    return ids.includes(id);
  }
  return true;
}

/** 统一的错误响应体。 */
function sendError(res, status, code, message) {
  res.status(status).json({ error: { code, message } });
}

/** 校验 scene：必须是去空白后非空的字符串，未知场景交给 router 安全默认。 */
function validateScene(scene) {
  if (typeof scene !== "string") {
    throw new AppError("scene 必须是字符串", ERROR_CODES.INVALID_REQUEST);
  }
  const trimmed = scene.trim();
  if (trimmed === "") {
    throw new AppError("scene 不能为空", ERROR_CODES.INVALID_REQUEST);
  }
  if (trimmed.length > 64) {
    throw new AppError("scene 过长", ERROR_CODES.INVALID_REQUEST);
  }
  return trimmed;
}

/**
 * 校验 generateReply 的返回值，避免把意外结构返回给客户端。
 *
 * 阶段八起统一走 response.validateResponse：
 * - reply / provider / fallback_level 非法 → 视为服务内部错误（500）；
 * - pet_state / intent 非法 → 回退安全默认值（idle / unknown），不整体失败。
 */
function assertReplyShape(result) {
  try {
    return validateResponse(result);
  } catch (cause) {
    throw new AppError("回复结构不合法", ERROR_CODES.INTERNAL_ERROR, { cause });
  }
}

/** 校验并归一化客户端带来的 request_id；不合法时为空，由服务端生成。 */
function normalizeClientRequestId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || Array.from(trimmed).length > 64) return null;
  return trimmed;
}

let defaultSummaryCompleter = null;

/** 阶段十：生产环境默认长文总结入口（依赖延迟创建，保证 dotenv 已加载）。 */
export function generateSummary(input = {}) {
  if (!defaultSummaryCompleter) {
    defaultSummaryCompleter = createSummaryCompleter({
      // P1.11：长文分块与 /chat、知识分析共享同一份 Provider 冷却事实。
      cooldown: sharedCooldownRegistry,
      logger: {
        warn: (message, meta) => console.warn("[agent-core]", message, meta ?? ""),
      },
    });
  }
  return summarizeLongText({
    ...input,
    complete: defaultSummaryCompleter,
  });
}

/**
 * 阶段十三语义专项：生产环境默认语义记忆分析入口。
 * 只使用现有 GLM Provider（同一 Key / 队列 / 超时），不新建客户端。
 */
export function createSemanticAnalyzer({ primary = completeGlm, secondary = completeZhihu } = {}) {
  return async function semanticAnalyzer(input = {}) {
    // 主模型优先；失败时沿用现有辅助模型（知乎直答）做一次同任务兜底，
    // 仍失败才由路由层返回 SEMANTIC_UNAVAILABLE，前端降级本地规则。
    try {
      return await analyzeSemanticMemory({ ...input, complete: primary });
    } catch (primaryError) {
      try {
        return await analyzeSemanticMemory({ ...input, complete: secondary });
      } catch {
        throw primaryError;
      }
    }
  };
}

export function generateSemanticAnalysis(input = {}) {
  return createSemanticAnalyzer()(input);
}

/**
 * 阶段四十二：统一数据目录解析。
 *
 * 凭证/模型配置/路由一直使用 `LKS_DATA_DIR || <安装目录>/.data`，
 * 研究任务、KB、学习、备份此前用 `process.cwd()/.data`，两者在
 * 不同工作目录下会分裂。这里统一到同一规则，保证“用户配置写入哪里、
 * 业务读取哪里”一致；未设置环境变量时保持原有 cwd 行为。
 */
function resolveDataDir(root = null) {
  const fromEnv = String(process.env.LKS_DATA_DIR || "").trim();
  if (fromEnv) return path.resolve(fromEnv);
  return root ? path.join(root, ".data") : path.join(process.cwd(), ".data");
}

/**
 * 创建 Express 应用。
 *
 * 依赖注入（generateReply / logger / allowedOrigins / limits）是为了自动化测试，
 * 生产环境全部使用默认值。
 */
export function createApp(options = {}) {
  const {
    generateReply = defaultGenerateReply,
    summaryGenerator = generateSummary,
    semanticAnalyzer = generateSemanticAnalysis,
    learningGenerator = defaultGenerateLearning,
    agentRuntime = null,
    intentAssist = null,
    logger = createLogger(),
    allowedOrigins = ALLOWED_ORIGINS,
    allowExtensionOrigins = ALLOW_CHROME_EXTENSION_ORIGINS,
    allowedExtensionIds = ALLOWED_EXTENSION_IDS,
    limits = LIMITS,
    stats = createStatsRecorder({ persist: false }),
    deadlineMs = CHAT.deadlineMs,
    dedupeWindowMs = CHAT.dedupeWindowMs,
    securityAuth = null,
    backupManager = null,
    researchService = null,
    kbService = null,
    learningService = null,
  } = options;

  if (typeof generateReply !== "function") {
    throw new AppError("createApp 需要 generateReply 函数", ERROR_CODES.INTERNAL_ERROR);
  }
  if (typeof learningGenerator !== "function") {
    throw new AppError("createApp 需要 learningGenerator 函数", ERROR_CODES.INTERNAL_ERROR);
  }

  const modelManager = options.modelManager || createDefaultModelManager({ logger });
  const modelCenter = options.modelCenter || createModelCenter({ modelManager, logger });
  if (typeof modelCenter?.init === "function") modelCenter.init();
  const modelRouting = options.modelRouting || createModelRoutingStore({ logger });
  const securityBackup = backupManager || createBackupManager({ logger, dataDir: resolveDataDir() });
  const readingEngine = options.readingEngine || createReadingEngine({ modelManager, modelCenter, routingStore: modelRouting, logger });
  const knowledgeEngine = options.knowledgeEngine || createKnowledgeEngine({ modelManager, modelCenter, routingStore: modelRouting, logger });
  const zhihuService = options.zhihuService || createZhihuService({ logger, cacheFile: path.join(resolveDataDir(), "zhihu-cache.json") });
  // 阶段四十六：知乎直答是可选辅助服务，独立于通用模型列表；只读状态与 DPAPI 凭证。
  const zhihuAssistant = options.zhihuAssistant || createZhihuAssistant({
    dataDir: resolveDataDir(),
    credentialStore: modelCenter.credentialStore || null,
    logger,
  });
  // 加载已保存的知乎直答凭证（DPAPI），并同步运行时的启用状态。
  try {
    zhihuAssistant.init();
  } catch (error) {
    logger?.warn?.("知乎直答辅助服务初始化失败", { message: String(error?.message || "").slice(0, 120) });
  }
  const kb = kbService || createKBService({
    store: createKBStore({ dir: path.resolve(resolveDataDir(), "knowledge-base"), logger }),
    logger,
  });
  if (typeof kb.init === "function") {
    Promise.resolve(kb.init()).catch((error) => logger.warn?.("知识库初始化失败", { code: error?.code || "KB_INIT_FAILED" }));
  }
  const learning = learningService || createLearningService({
    store: createLearningStore({ dir: path.resolve(resolveDataDir(), "learning"), logger }),
    kbService: kb,
    logger,
  });
  if (typeof learning.init === "function") {
    Promise.resolve(learning.init()).catch((error) => logger.warn?.("学习数据初始化失败", { code: error?.code || "LEARNING_INIT_FAILED" }));
  }
  const toolRegistry = options.toolRegistry || createToolRegistry({ logger, zhihuService, knowledgeEngine, kbService: kb, learningService: learning });
  const researchContentStore = options.researchContentStore || createResearchContentStore({
    dir: path.resolve(resolveDataDir(), "research-content"),
    logger,
  });
  // 阶段四十七：研究事件流（增量同步）。与任务文件分目录无关，写同一个 dataDir。
  const researchEvents = options.researchEvents || createResearchEventStore({
    dir: resolveDataDir(),
    file: path.resolve(resolveDataDir(), "research-events.jsonl"),
    limit: Number(process.env.LKS_RESEARCH_EVENT_LIMIT || 2000) || 2000,
    logger,
  });
  const research = researchService || createResearchService({
    store: createResearchTaskStore({ dir: path.resolve(resolveDataDir(), "research-tasks"), logger }),
    tools: toolRegistry,
    contentStore: researchContentStore,
    events: researchEvents,
    logger,
  });
  if (typeof research.init === "function") {
    Promise.resolve(research.init()).catch((error) => {
      logger.warn?.("研究任务存储初始化失败", { code: error?.code || "RESEARCH_INIT_FAILED" });
    });
  }
  const contextManager =
    options.contextManager !== undefined
      ? options.contextManager
      : CONTEXT_MANAGEMENT.enabled
        ? createContextManager({ modelManager, logger })
        : null;
  if (typeof contextManager?.init === "function") {
    Promise.resolve(contextManager.init()).catch((error) => {
      logger.warn?.("上下文存储初始化失败，本次仍按旧路径运行", {
        code: error?.code || "CONTEXT_INIT_FAILED",
      });
    });
  }

  function modelListForRouting() {
    try {
      return typeof modelCenter?.listModels === "function" ? modelCenter.listModels() : [];
    } catch (error) {
      logger.warn?.("读取模型列表失败，按 GLM 处理", { code: error?.code || "MODEL_LIST_FAILED" });
      return [];
    }
  }

  function normalizeRoutingMode(value, fallback = "default") {
    if (value === undefined || value === null || value === "") return fallback;
    return ["manual", "default", "auto"].includes(value) ? value : null;
  }

  /** 解析本轮调度：请求字段优先，其次持久化设置；旧请求没有字段时保持默认模式。 */
  function resolveChatRoute({ body, rawContext, scene, messages }) {
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    const messageText = lastUser?.content ?? "";
    const intentResult = recognizeIntent(messageText);
    const taskInfo = classifyTask({ message: messageText, intent: intentResult, scene });
    const saved = modelRouting.get();
    const bodyMode = body.model_mode ?? body.modelMode;
    const mode = normalizeRoutingMode(bodyMode, saved.mode);
    if (!mode) {
      throw new AppError("model_mode 必须是 manual/default/auto", ERROR_CODES.INVALID_REQUEST, { status: 400 });
    }
    const manualId = typeof body.model_id === "string"
      ? body.model_id.trim().slice(0, 80)
      : saved.manualModelId;
    const allowFallback = typeof body.allow_model_fallback === "boolean"
      ? body.allow_model_fallback
      : saved.allowFallback !== false;
    const defaultId = modelCenter.getDefaultId();
    const models = modelListForRouting();
    const route = selectModel({
      task: taskInfo.task,
      models,
      mode,
      manualId,
      defaultId,
      estimatedTokens: rawContext.estimated_context_tokens || 0,
      allowFallback,
    });
    if (route.ok) return { route, taskInfo, intent: intentResult };

    // 手动指定不可用：只有显式允许降级才回退；否则明确报错，不静默替换。
    if (route.code === "MODEL_NOT_FOUND" || route.code === "MODEL_UNAVAILABLE" || route.code === "MODEL_REQUIRED") {
      if (mode === "manual" && allowFallback) {
        const fallback = selectModel({
          task: taskInfo.task, models, mode: "default", defaultId, estimatedTokens: 0, allowFallback: true,
        });
        if (fallback.ok) {
          return {
            route: { ...fallback, requestedModelId: manualId || null, reason: `手动模型不可用，按允许降级使用 ${fallback.model?.label || fallback.modelId}` },
            taskInfo,
            intent: intentResult,
          };
        }
      }
      const status = route.code === "MODEL_REQUIRED" ? 400 : 409;
      throw new AppError(route.message || "指定模型不可用", ERROR_CODES.MODEL_UNAVAILABLE, {
        status,
        details: { modelId: manualId, mode, code: route.code },
      });
    }
    // auto/default 没有候选时回退 GLM；GLM 也不可用才报错。
    if (mode !== "manual") {
      const fallback = selectModel({ task: taskInfo.task, models, mode: "default", defaultId, allowFallback: true });
      if (fallback.ok) {
        return { route: { ...fallback, requestedModelId: route.modelId || null, reason: "自动调度无可用候选，回退默认模型" }, taskInfo, intent: intentResult };
      }
    }
    throw new AppError(route.message || "当前没有可用模型", ERROR_CODES.MODEL_UNAVAILABLE, { status: 503 });
  }

  /**
   * 阶段二十六：按调度结果调用模型并保留三级降级。
   * 默认 GLM 仍走既有 generateReply，避免改变老路径；
   * 手动模式且禁止降级时，失败必须明确返回，不允许静默换模型。
   */
  async function completeWithRoutedModel({ route, scene, messages, signal, context, memories, personalization, intent }) {
    const selectedId = route?.modelId;
    if (!selectedId) return null;
    const selected = modelCenter.getModel(selectedId);
    if (!selected) return null;
    const allowFallback = route.fallbackAllowed !== false;
    // 默认/自动模式指向 GLM 时保持既有 GLM→知乎→本地预设链。
    if (selectedId === "glm" && !(route.mode === "manual" && !allowFallback)) return null;
    if (selected.enabled === false) {
      if (!allowFallback) throw new AppError("指定模型已禁用", ERROR_CODES.MODEL_UNAVAILABLE, { status: 409 });
      return null;
    }
    const order = [selectedId];
    if (allowFallback) {
      for (const id of [route.fallbackModelId, modelCenter.getDefaultId(), "glm"]) {
        if (id && !order.includes(id)) order.push(id);
      }
    }
    try {
      const promptMessages = buildPromptMessages({
        scene,
        mode: "chat",
        messages,
        intent,
        context,
        memories,
        personalization,
      });
      const maxTokens = REPLY_MAX_TOKENS[scene] ?? REPLY_MAX_TOKENS.default;
      const result = await modelManager.chat({ messages: promptMessages, signal, maxTokens, order });
      if (!result || typeof result.reply !== "string" || !result.reply.trim()) {
        throw new AppError("模型返回空回复", ERROR_CODES.INVALID_RESPONSE);
      }
      const parsed = parseModelReply(result.reply, {
        provider: result.provider || selectedId,
        maxReplyChars: LIMITS.maxReplyChars,
      });
      return {
        reply: parsed.reply,
        pet_state: parsed.pet_state,
        provider: result.provider || selectedId,
        usage: result.usage,
        fallback_level: result.provider && result.provider !== selectedId ? 2 : 1,
      };
    } catch (error) {
      if (!allowFallback) {
        throw new AppError("指定模型调用失败，且未允许降级", ERROR_CODES.MODEL_UNAVAILABLE, {
          status: 502,
          cause: error,
          details: { modelId: selectedId },
        });
      }
      logger.warn?.("调度模型调用失败，回退既有降级链", {
        code: error?.code || "UNKNOWN",
        modelId: selectedId,
      });
      return null;
    }
  }
  const agentStore = agentRuntime
    ? null
    : createTaskStore({ file: path.resolve(resolveDataDir(), "agent", "tasks.json") });
  if (agentStore) agentStore.load();
  const agent = agentRuntime || createAgentRuntime({
    complete: createAgentCompleter({ modelManager, logger }),
    toolRegistry,
    store: agentStore,
    logger,
    maxConcurrent: Number(process.env.LKS_AGENT_CONCURRENCY || 1),
    verifyWrites: true,
  });
  if (!agent || typeof agent.run !== "function") {
    throw new AppError("createApp 需要可用的 Agent Runtime", ERROR_CODES.INTERNAL_ERROR);
  }

  const assistIntent =
    typeof intentAssist === "function"
      ? intentAssist
      : createIntentAssist({ logger });

  /**
   * 短时间去重：同一会话短时间内重复提交同一条消息时，直接复用上一次的回复，
   * 不再消耗一次模型额度。key 只包含「会话 + 最后一条用户消息」，
   * 不保存聊天正文到日志或磁盘。
   * @type {Map<string, {at:number, payload:object}>}
   */
  const recentReplies = new Map();

  function dedupeKey(sessionId, messages, routingKey = "") {
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    if (!lastUser) return null;
    // 阶段二十六：同一条消息在不同调度模式下不能复用上一次的模型结果。
    return `${sessionId}\u0000${routingKey}\u0000${lastUser.content.trim()}`;
  }

  function takeRecentReply(key, now) {
    if (!key) return null;
    const hit = recentReplies.get(key);
    if (!hit) return null;
    if (now - hit.at > dedupeWindowMs) {
      recentReplies.delete(key);
      return null;
    }
    return hit.payload;
  }

  function rememberReply(key, payload, now) {
    if (!key) return;
    if (recentReplies.size >= 200) {
      // 简单清理：只保留当前时间窗口内的记录，避免 Map 无限增长。
      for (const [itemKey, item] of recentReplies) {
        if (now - item.at > dedupeWindowMs) recentReplies.delete(itemKey);
      }
    }
    recentReplies.set(key, { at: now, payload });
  }

  const originSet = buildOriginSet(allowedOrigins);
  if (originSet.size === 0) {
    throw new AppError("ALLOWED_ORIGINS 不能为空", ERROR_CODES.INTERNAL_ERROR);
  }

  const app = express();
  app.disable("x-powered-by");
  app.set("etag", false);

  // 1) Host 校验（缓解 DNS 重绑定；与 CORS 是两件事，都要做）。
  app.use((req, res, next) => {
    const hostname = hostnameOf(req.headers.host);
    if (!hostname || !ALLOWED_HOSTNAMES.has(hostname)) {
      logger.warn("安全事件：拒绝异常的 Host 头", {
        host: req.headers.host,
        method: req.method,
        path: req.path,
      });
      sendError(res, 403, ERROR_CODES.INVALID_REQUEST, "请求地址不被允许");
      return;
    }
    next();
  });

  // 2) CORS 白名单 + OPTIONS 预检。
  app.use((req, res, next) => {
    const origin = req.headers.origin;

    if (origin === undefined) {
      // 非浏览器请求（curl / 本机进程）没有 Origin，不属于 CORS 范畴。
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    const normalized = normalizeOrigin(origin);
    const explicitlyAllowed = normalized !== null && originSet.has(normalized);
    // 阶段四十五 P1：扩展 Origin 不再“任意 chrome-extension:// 全放行”。
    // 显式白名单（ALLOWED_EXTENSION_IDS）优先；未配置时只信任已完成配对过的扩展 ID，
    // 首次启动的唯一例外是配对接口本身（否则扩展无法完成首次配对）。
    let extensionAllowed = false;
    let bootstrapAllowed = false;
    if (!explicitlyAllowed && normalized !== null && isAllowedExtensionOrigin(normalized, {
      allowExtensionOrigins,
      allowedExtensionIds,
    })) {
      const decision = securityAuth?.extensionOriginDecision?.(normalized) || "allow";
      if (decision === "allow") {
        extensionAllowed = true;
      } else if (decision === "bootstrap") {
        bootstrapAllowed = req.method === "POST" && req.path === "/security/pair";
      }
    }

    if (!normalized || (!explicitlyAllowed && !extensionAllowed && !bootstrapAllowed)) {
      logger.warn("安全事件：拒绝来源", {
        origin,
        method: req.method,
        path: req.path,
      });
      sendError(res, 403, ERROR_CODES.INVALID_REQUEST, "请求来源不被允许");
      return;
    }

    res.setHeader("Access-Control-Allow-Origin", normalized);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-LKS-Token");
    res.setHeader("Access-Control-Max-Age", "600");

    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  // 2b) 本地配对 Token；CORS/Host 仍保留，Token 只负责本机客户端认证。
  if (securityAuth) app.use(securityAuth.middleware);

  // 3a) 长文总结需要更大的请求体（最多 6 万字符）；仅 /summary 放宽。
  app.use(
    "/summary",
    express.json({
      limit: SUMMARY.bodyLimitBytes,
      strict: true,
      type: "application/json",
    }),
  );

  // 3a-1) 网页阅读理解需要 6 万字符正文，单独放宽。
  app.use(
    "/reading",
    express.json({
      limit: 256 * 1024,
      strict: true,
      type: "application/json",
    }),
  );

  // 3a-2) 记忆语义分析只需短文本，单独限制 32KB；其余接口仍 64KB。
  app.use(
    "/memory",
    express.json({
      limit: MEMORY.bodyLimitBytes,
      strict: true,
      type: "application/json",
    }),
  );

  // 3a-3) 学习助手请求一般只有问题/材料与短历史，单独限制 36KB。
  app.use(
    "/learn",
    express.json({
      limit: LEARNING_LIMITS.bodyLimitBytes,
      strict: true,
      type: "application/json",
    }),
  );

  // 3a-4) 模型管理只接受小体积配置；单独特判。
  app.use(
    "/models",
    express.json({
      limit: 32 * 1024,
      strict: true,
      type: "application/json",
    }),
  );

  // 3a-5) Agent 目标与上下文单独限制 32KB。
  app.use(
    "/agent",
    express.json({
      limit: 32 * 1024,
      strict: true,
      type: "application/json",
    }),
  );

  // 3a-6) 备份携带浏览器快照，单独限制 8MB；恢复只接受密码和备份 ID。
  app.use(
    "/security",
    express.json({
      limit: 8 * 1024 * 1024,
      strict: true,
      type: "application/json",
    }),
  );

  // 3a-7) 知乎页面缓存只接受已提取的正文与元数据。
  app.use(
    "/zhihu",
    express.json({ limit: 2 * 1024 * 1024, strict: true, type: "application/json" }),
  );

  // 3a-8) 知识分析允许多条正文，单独限制 512KB。
  app.use(
    "/knowledge",
    express.json({ limit: 512 * 1024, strict: true, type: "application/json" }),
  );

  // 3a-9) 知识库导入/导出允许较大 JSON。
  app.use(
    "/kb",
    express.json({ limit: 2 * 1024 * 1024, strict: true, type: "application/json" }),
  );

  // 3a-10) 学习计划/任务/记录允许 2MB。
  app.use(
    "/learning",
    express.json({ limit: 2 * 1024 * 1024, strict: true, type: "application/json" }),
  );

  // 3b) 其余接口仍受 64KB 限制。
  app.use(
    express.json({
      limit: limits.bodyLimitBytes,
      strict: true,
      type: "application/json",
    }),
  );

  // 4) 健康检查：不暴露任何环境变量、额度或模型状态。
  /**
   * 阶段四十二：分层健康。`ok` 只代表 Agent Core 进程可用，
   * 模型是否可用必须看 modelConfig / provider / connectionTest。
   */
  function modelHealthSnapshot() {
    try {
      if (typeof modelCenter?.glmStatus !== "function") return { supported: false };
      const status = modelCenter.glmStatus();
      const cooling = sharedCooldownRegistry.get("glm");
      const now = Date.now();
      return {
        supported: true,
        modelConfig: {
          configured: status.configured,
          apiKeyConfigured: status.apiKeyConfigured,
          defaultId: status.defaultId,
          model: status.model,
          baseUrlValid: status.baseUrlValid,
          credentialStoreAvailable: modelCenter.isCredentialStoreAvailable?.() !== false,
        },
        provider: {
          initialized: status.providerInitialized,
          cooling: Boolean(cooling),
          cooldownReason: cooling?.reason || null,
          cooldownRemainingMs: cooling ? Math.max(0, cooling.untilMs - now) : 0,
          allowed: !cooling,
        },
        connectionTest: {
          status: status.lastTestStatus,
          lastTestedAt: status.lastTestedAt,
          lastError: status.lastError || "",
        },
      };
    } catch (error) {
      return { supported: false, error: error?.code || "HEALTH_UNAVAILABLE" };
    }
  }

  function dataDirHealth() {
    const dir = resolveDataDir();
    let writable = false;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }
    return { path: dir, writable };
  }

  app.get("/health", (_req, res) => {
    const models = modelHealthSnapshot();
    res.json({
      ok: true,
      core: { ok: true, uptimeMs: Math.round(process.uptime() * 1000), node: process.version },
      ...models,
      dataDir: dataDirHealth(),
    });
  });

  /** 阶段四十二：可导出的诊断快照（无密钥、无请求头、无正文）。 */
  app.get("/diagnostics", (_req, res) => {
    const models = modelHealthSnapshot();
    res.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      core: { ok: true, node: process.version, platform: process.platform, uptimeMs: Math.round(process.uptime() * 1000) },
      ...models,
      dataDir: dataDirHealth(),
      cooldown: sharedCooldownRegistry.snapshot?.() || null,
    });
  });

  app.get("/version", (_req, res) => {
    const info = getVersionInfo();
    const migration = migrationStatus({ dataDir: resolveDataDir() });
    res.json({
      ok: true,
      softwareVersion: info.softwareVersion,
      agentCoreVersion: info.agentCoreVersion,
      extensionVersion: info.extensionManifestVersion || info.extensionVersion,
      installerVersion: info.installerVersion,
      dataSchemaVersion: info.dataSchemaVersion,
      currentDataSchemaVersion: migration.schemaVersion,
      pendingMigrations: migration.pending,
    });
  });

  // 5) 调用统计：只读快照。不触发任何模型调用，也不暴露密钥或聊天内容。
  app.get("/stats", (_req, res) => {
    res.json(stats.snapshot());
  });

  // 6) 对话接口。
  app.post("/chat", async (req, res, next) => {
    const startedAt = Date.now();
    let controller = null;
    let timedOut = false;
    let recorded = false;

    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }

      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }

      const messageMode = normalizeMessageMode(body.mode, "chat");
      if (messageMode !== "chat") {
        throw new AppError("Agent 消息不能进入普通聊天入口", ERROR_CODES.MODE_MISMATCH, {
          status: 409,
          details: { mode: messageMode, endpoint: "chat" },
        });
      }

      const scene = validateScene(body.scene);
      // 第一道校验：消息数量、单条长度、总长度、role 白名单。
      const normalized = normalizeMessages(body.messages, limits);
      let messages = normalized;
      let preparedContext = null;

      // request_id 由前端提供则复用（便于前后端串起同一次请求），否则服务端生成。
      const requestId = normalizeClientRequestId(body.request_id) ?? randomUUID();
      const sessionId = normalizeSessionId(body.session_id);

      // 阶段十三：可选的长期记忆与短期摘要。旧请求不带这些字段时完全保持原行为。
      const memories = normalizePromptMemories(body.memories);
      const rawContext = body.context && typeof body.context === "object" && !Array.isArray(body.context)
        ? body.context
        : {};
      const promptContext = {};
      const contextFields = [
        "current_task",
        "pomodoro_status",
        "reading_title",
        "reading_section",
        "mood",
      ];
      for (const field of contextFields) {
        if (typeof rawContext[field] === "string" && rawContext[field].trim()) {
          promptContext[field] = rawContext[field].trim().slice(0, 120);
        }
      }
      const lastUserMessage = [...normalized].reverse().find((message) => message.role === "user");
      const routeResult = resolveChatRoute({
        body,
        rawContext,
        scene,
        messages: normalized,
      });
      const personalization = buildPersonalization({
        message: lastUserMessage?.content ?? "",
        intent: routeResult.intent,
        memories,
        context: rawContext,
        settings: body.memory_settings && typeof body.memory_settings === "object"
          ? body.memory_settings
          : rawContext.memory_settings,
      });

      const contextSummary = sanitizeContextSummary(
        body.context_summary ?? rawContext.conversation_summary,
      );
      if (contextSummary) promptContext.conversation_summary = contextSummary;
      if (typeof rawContext.rolling_summary === "string") {
        const rolling = sanitizeContextSummary(rawContext.rolling_summary, 1800);
        if (rolling) promptContext.rolling_summary = rolling;
      }
      if (typeof rawContext.active_task === "string") {
        const activeTask = sanitizeContextSummary(rawContext.active_task, 700);
        if (activeTask) promptContext.active_task = activeTask;
      }

      // 阶段二十四：只有携带 conversation_id 的客户端才启用持久上下文；
      // 旧客户端完全走原来的 8 轮裁剪路径，保证兼容。
      const conversationId = sanitizeConversationId(
        body.conversation_id ?? rawContext.conversation_id,
      );
      if (conversationId && contextManager) {
        try {
          const extraPromptText = [
            personalization.promptText || "",
            ...memories.map((memory) => `${memory.category || "memory"}:${memory.content || ""}`),
          ].join("\n");
          preparedContext = await contextManager.prepare({
            conversationId,
            messages: normalized,
            scene,
            extraTokens: estimateTextTokens(extraPromptText),
          });
          messages = preparedContext.messages;
          Object.assign(promptContext, preparedContext.contextPatch);
        } catch (error) {
          if (isAppError(error) && error.status === 413) throw error;
          logger.warn?.("上下文装配失败，回退旧裁剪路径", {
            code: error?.code || "CONTEXT_FAILED",
          });
          preparedContext = null;
        }
      }
      if (!preparedContext) {
        messages = trimMessages(normalized, {
          budgetTokens: CONTEXT.budgetTokens,
          maxRounds: CONTEXT.maxRounds,
          perMessageOverhead: CONTEXT.perMessageOverhead,
        });
      }

      const key = dedupeKey(
        sessionId,
        messages,
        `${routeResult.route.mode}:${routeResult.route.modelId}:${routeResult.route.fallbackAllowed ? 1 : 0}`,
      );
      const cached = takeRecentReply(key, startedAt);
      if (cached) {
        logger.info("chat 命中短时去重，未调用模型", {
          scene,
          provider: cached.provider,
          fallback_level: cached.fallback_level,
        });
        res.json(cached);
        return;
      }

      // 整个聊天请求有总时限：到点就 abort，让 Provider 立即停止等待。
      controller = new AbortController();
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, deadlineMs);

      let raw;
      try {
        raw = await completeWithRoutedModel({
          route: routeResult.route,
          scene,
          messages,
          signal: controller.signal,
          context: Object.keys(promptContext).length ? promptContext : null,
          memories,
          personalization,
          intent: routeResult.intent,
        });
        if (!raw) {
          raw = await generateReply({
            scene,
            messages,
            signal: controller.signal,
            requestId,
            context: Object.keys(promptContext).length ? promptContext : null,
            memories,
            personalization,
          });
        }
      } finally {
        clearTimeout(timer);
      }

      if (timedOut) {
        throw new AppError("聊天请求超过总时限", ERROR_CODES.TIMEOUT, { status: 504 });
      }

      const payload = assertReplyShape({
        ...raw,
        metadata: { request_id: raw?.metadata?.request_id ?? requestId },
      });
      payload.mode = "chat";
      payload.model_info = {
        mode: routeResult.route.mode,
        task: routeResult.route.task,
        task_label: routeResult.route.taskLabel,
        selected_model_id: routeResult.route.modelId,
        selected_model_label: routeResult.route.model?.label || routeResult.route.modelId,
        reason: routeResult.route.reason,
        requested_model_id: routeResult.route.requestedModelId || null,
        fallback_allowed: routeResult.route.fallbackAllowed !== false,
        fallback_used: payload.provider !== routeResult.route.modelId,
        final_provider: payload.provider,
        warnings: Array.isArray(routeResult.route.warnings) ? routeResult.route.warnings.slice(0, 4) : [],
      };

      if (preparedContext && conversationId) {
        payload.conversation_id = conversationId;
        payload.context_info = {
          managed: true,
          summary_version: preparedContext.summaryVersion,
          summary_due: preparedContext.summaryDue,
          dropped_messages: preparedContext.droppedCount,
          messages_used: preparedContext.messages.length,
          estimated_context_tokens: preparedContext.estimatedTokens ?? null,
          persisted: true,
        };
        try {
          await contextManager.commit({
            conversationId,
            userText: preparedContext.currentUser?.content || "",
            reply: payload.reply,
            requestId,
          });
        } catch (error) {
          logger.warn?.("上下文保存失败，本轮回复仍返回", {
            code: error?.code || "CONTEXT_COMMIT_FAILED",
          });
          payload.context_info.persisted = false;
        }
      }

      recorded = true;
      stats.record({
        provider: payload.provider,
        fallback_level: payload.fallback_level,
        ok: true,
        duration_ms: Date.now() - startedAt,
        usage: payload.usage,
      });
      rememberReply(key, payload, startedAt);

      logger.info("chat 完成", {
        scene,
        provider: payload.provider,
        fallback_level: payload.fallback_level,
        intent: payload.intent,
        request_id: payload.metadata.request_id,
        messages: messages.length,
        replyChars: Array.from(payload.reply).length,
        ms: Date.now() - startedAt,
      });

      res.json(payload);
    } catch (error) {
      if (!recorded) {
        stats.record({
          ok: false,
          timed_out: timedOut,
          duration_ms: Date.now() - startedAt,
        });
      }
      next(error);
    }
  });


  // 阶段二十八：通用网页阅读。与 /summary、/chat 独立，复用同一模型调度。
  app.post("/reading", async (req, res, next) => {
    let controller = null;
    let timer = null;
    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }
      const content = typeof body.content === "string" ? body.content : "";
      if (!content.trim()) {
        throw new AppError("正文为空，无法分析", ERROR_CODES.INVALID_REQUEST, { status: 422 });
      }
      if (Array.from(content).length > 60000) {
        throw new AppError("正文超过 60000 字符上限", ERROR_CODES.INVALID_REQUEST, { status: 413 });
      }
      const action = ["analyze", "ask", "study"].includes(body.action) ? body.action : "analyze";
      if (action === "ask" && !String(body.question || "").trim()) {
        throw new AppError("文章问答需要 question", ERROR_CODES.INVALID_REQUEST);
      }
      const requestId = typeof body.request_id === "string" && body.request_id.trim()
        ? body.request_id.trim().slice(0, 64)
        : randomUUID();
      const sections = Array.isArray(body.sections)
        ? body.sections.slice(0, 60).map((item) => ({
            title: String(item?.title || "").slice(0, 160),
            level: Number.isInteger(item?.level) ? Math.min(6, Math.max(1, item.level)) : 1,
            char_start: Number.isInteger(item?.char_start) ? Math.max(0, item.char_start) : 0,
            char_end: Number.isInteger(item?.char_end) ? Math.max(0, item.char_end) : 0,
          }))
        : [];
      controller = new AbortController();
      res.on("close", () => { if (!res.writableEnded) controller.abort(); });
      timer = setTimeout(() => controller.abort(), 180000);
      const common = {
        title: String(body.title || "").slice(0, 240),
        url: String(body.url || "").slice(0, 2000),
        site: String(body.site || "").slice(0, 160),
        author: String(body.author || "").slice(0, 120),
        publish_time: String(body.publish_time || "").slice(0, 80),
        content,
        content_hash: String(body.content_hash || "").slice(0, 40),
        sections,
        signal: controller.signal,
        model_mode: body.model_mode,
        model_id: body.model_id,
        allow_model_fallback: body.allow_model_fallback !== false,
      };
      let result;
      if (action === "ask") {
        result = await readingEngine.ask(Object.assign({}, common, {
          question: String(body.question || "").slice(0, 2000),
          history: Array.isArray(body.history) ? body.history.slice(-6) : [],
        }));
      } else if (action === "study") {
        result = await readingEngine.study(Object.assign({}, common, {
          study_kind: String(body.study_kind || "notes").slice(0, 30),
        }));
      } else {
        result = await readingEngine.analyze(Object.assign({}, common, {
          mode: String(body.mode || "standard").slice(0, 30),
        }));
      }
      res.json(Object.assign({}, result, { request_id: requestId, action }));
    } catch (error) {
      next(error);
    } finally {
      if (timer) clearTimeout(timer);
    }
  });

  // 6) 长文总结接口。与 /chat 完全独立：不改变聊天契约，也有独立预算。
  app.post("/summary", async (req, res, next) => {
    const startedAt = Date.now();
    let controller = null;
    let timer = null;
    let timedOut = false;
    let recorded = false;
    let onClientClose = null;

    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }

      const content = typeof body.content === "string" ? body.content : "";
      const chars = Array.from(content).length;
      if (content.trim() === "") {
        throw new AppError("正文为空，无法总结", ERROR_CODES.INVALID_REQUEST, { status: 422 });
      }
      if (chars > SUMMARY.maxInputChars) {
        throw new AppError(
          `正文超过 ${SUMMARY.maxInputChars} 个字符上限`,
          ERROR_CODES.INVALID_REQUEST,
          { status: 413 },
        );
      }

      const contentType = typeof body.content_type === "string" ? body.content_type.trim() : "unknown";
      if (!["question", "answer", "article", "pin", "video", "generic_text", "unknown"].includes(contentType)) {
        throw new AppError("content_type 不合法", ERROR_CODES.INVALID_REQUEST);
      }
      const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
      const sections = Array.isArray(body.sections)
        ? body.sections
            .slice(0, 40)
            .map((item) => ({
              title: typeof item?.title === "string" ? item.title.trim().slice(0, 120) : "",
              level: Number.isInteger(item?.level) ? Math.min(6, Math.max(1, item.level)) : 1,
            }))
            .filter((item) => item.title !== "")
        : [];
      const requestId =
        typeof body.request_id === "string" && body.request_id.trim() !== ""
          ? body.request_id.trim().slice(0, 64)
          : randomUUID();

      controller = new AbortController();
      // 前端取消（Background abort）或关闭页面时，让中断信号进入流水线，
      // 避免界面停止后后台仍继续消耗模型调用。
      onClientClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on("close", onClientClose);
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, SUMMARY.deadlineMs);

      const result = await summaryGenerator({
        title,
        content_type: contentType,
        content,
        sections,
        is_truncated: body.is_truncated === true,
        signal: controller.signal,
        logger,
      });

      if (!result || result.ok === false) {
        throw new AppError(
          result?.message || "长文总结失败",
          ERROR_CODES.INVALID_REQUEST,
          { status: 422 },
        );
      }

      const processing = result.summary?.processing || {};
      stats.record({
        provider: result.provider || "local",
        fallback_level: result.fallback_level ?? 3,
        ok: true,
        timed_out: false,
        duration_ms: Date.now() - startedAt,
        usage: result.usage ?? null,
      });
      stats.recordSummary({
        strategy: processing.strategy || "chunked",
        status: processing.summary_status || "partial",
        chunks: processing.total_chunks,
        completed_chunks: processing.completed_chunks,
        failed_chunks: processing.failed_chunks,
        calls: processing.calls,
        provider: result.provider || "local",
        duration_ms: Date.now() - startedAt,
      });
      recorded = true;

      res.json({
        summary: result.summary,
        provider: result.provider || "local",
        fallback_level: result.fallback_level ?? 3,
        usage: result.usage ?? { available: false, reason: "unavailable" },
        request_id: requestId,
      });
    } catch (error) {
      if (!recorded) {
        stats.record({
          ok: false,
          timed_out: timedOut,
          duration_ms: Date.now() - startedAt,
        });
        stats.recordSummary({
          strategy: "chunked",
          status: "failure",
          timed_out: timedOut,
          duration_ms: Date.now() - startedAt,
        });
      }
      if (timedOut && !isAppError(error)) {
        next(new AppError("长文总结超时", ERROR_CODES.TIMEOUT, { status: 504 }));
        return;
      }
      next(error);
    } finally {
      if (timer) clearTimeout(timer);
      if (onClientClose) res.off("close", onClientClose);
    }
  });

  // 7) 意图识别接口：规则优先，规则不确定时才调用模型辅助。只返回分类结果，不执行任何功能。
  app.post("/intent", async (req, res, next) => {
    const startedAt = Date.now();
    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }
      if (typeof body.text !== "string" || !body.text.trim()) {
        throw new AppError("text 不能为空", ERROR_CODES.INVALID_REQUEST);
      }
      const text = body.text.trim().slice(0, 500);
      const context = body.context && typeof body.context === "object" ? body.context : {};

      let result = recognizeIntent(text, context);
      let source = "rule";
      if (result.unknown || result.intent === "ambiguous" || result.confidence < 0.55) {
        const assisted = await assistIntent({ text, context });
        if (
          assisted &&
          (result.unknown || assisted.confidence >= result.confidence)
        ) {
          result = assisted;
          source = "model";
        }
      }

      stats.recordIntent({
        source,
        confidence: result.confidence,
        intent: result.intent,
        ambiguous: result.ambiguous,
        duration_ms: Date.now() - startedAt,
      });

      res.json({ intent: result, source });
    } catch (error) {
      next(error);
    }
  });

  // 7) 语义记忆分析：只返回候选/更新建议，永远不写正式记忆。
  app.post("/memory/analyze", async (req, res, next) => {
    let controller = null;
    let timer = null;
    let onClientClose = null;
    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) {
        throw new AppError("text 不能为空", ERROR_CODES.INVALID_REQUEST);
      }
      if (Array.from(text).length > MAX_SEMANTIC_TEXT_CHARS) {
        throw new AppError(
          `text 超过 ${MAX_SEMANTIC_TEXT_CHARS} 个字符上限`,
          ERROR_CODES.INVALID_REQUEST,
          { status: 413 },
        );
      }

      const recentMessages = Array.isArray(body.recent_messages)
        ? body.recent_messages
            .filter(
              (item) =>
                item &&
                (item.role === "user" || item.role === "assistant") &&
                typeof item.content === "string" &&
                item.content.trim() !== "",
            )
            .slice(-MAX_RECENT_MESSAGES)
            .map((item) => ({
              role: item.role,
              content: item.content.trim().slice(0, MEMORY.maxRecentMessageChars),
            }))
        : [];

      const memories = Array.isArray(body.memories)
        ? body.memories
            .filter(
              (item) =>
                item &&
                typeof item.id === "string" &&
                item.id.trim() !== "" &&
                MEMORY_CATEGORIES.includes(item.category) &&
                typeof item.content === "string" &&
                item.content.trim() !== "",
            )
            .slice(0, MAX_RELATED_MEMORIES)
            .map((item) => ({
              id: item.id.trim().slice(0, 80),
              category: item.category,
              content: item.content.trim().slice(0, MEMORY.maxMemoryChars),
              summary: typeof item.summary === "string" ? item.summary.trim().slice(0, 80) : "",
            }))
        : [];

      controller = new AbortController();
      onClientClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on("close", onClientClose);
      timer = setTimeout(() => controller.abort(), MEMORY.deadlineMs);

      const result = await semanticAnalyzer({
        text,
        recentMessages,
        memories,
        signal: controller.signal,
        logger,
      });

      res.json({
        ok: true,
        candidates: Array.isArray(result?.candidates) ? result.candidates : [],
        updates: Array.isArray(result?.updates) ? result.updates : [],
        warnings: Array.isArray(result?.warnings) ? result.warnings : [],
        source: "semantic_model",
        usage: result?.usage || null,
        request_id:
          typeof body.request_id === "string" ? body.request_id.trim().slice(0, 64) : randomUUID(),
      });
    } catch (error) {
      if (isAppError(error)) {
        next(error);
        return;
      }
      if (controller?.signal.aborted) {
        logger.warn("语义记忆分析已中止", { reason: timer ? "timeout" : "client" });
        if (!res.headersSent) {
          res.json({
            ok: false,
            code: "SEMANTIC_TIMEOUT",
            fallback: "local_rule",
            message: "语义记忆分析超时，已保留本地规则结果。",
          });
        }
        return;
      }
      logger.warn("语义记忆分析失败，前端可降级到本地规则", {
        message: error?.message || "unknown",
      });
      if (!res.headersSent) {
        res.json({
          ok: false,
          code: "SEMANTIC_UNAVAILABLE",
          fallback: "local_rule",
          message: "语义记忆服务暂时不可用，已保留本地规则结果。",
        });
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (onClientClose) res.off("close", onClientClose);
    }
  });

  // 7b) 阶段十五：学习助手结构化接口。与 /chat 独立，不改变聊天契约。
  app.post("/learn", async (req, res, next) => {
    let controller = null;
    let timer = null;
    let onClientClose = null;
    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }

      let request;
      try {
        request = normalizeLearningRequest(body);
      } catch (error) {
        throw new AppError(error?.message || "学习请求不完整", ERROR_CODES.INVALID_REQUEST);
      }

      controller = new AbortController();
      onClientClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on("close", onClientClose);
      timer = setTimeout(() => controller.abort(), LEARNING_LIMITS.deadlineMs);

      let learningRoute = null;
      try {
        const savedRouting = modelRouting.get();
        const requestedMode = normalizeRoutingMode(body.model_mode, savedRouting.mode || "default");
        const mode = requestedMode || "default";
        const manualId =
          (typeof body.model_id === "string" ? body.model_id.trim().slice(0, 80) : "") ||
          savedRouting.manualModelId ||
          "";
        const task = ["math", "linear_algebra", "circuit"].includes(request.subject)
          ? "math"
          : request.subject === "programming"
            ? "coding"
            : "knowledge";
        learningRoute = selectModel({
          task,
          models: modelListForRouting(),
          mode,
          manualId,
          defaultId: modelCenter.getDefaultId?.() || "glm",
          estimatedTokens: (request.question || "").length + (request.context || "").length,
          allowFallback: body.allow_model_fallback !== false && savedRouting.allowFallback !== false,
        });
      } catch (error) {
        logger.warn?.("学习调度选择失败，使用默认学习模型链", { code: error?.code || "LEARNING_ROUTE_FAILED" });
      }
      if (learningRoute && learningRoute.ok !== true) learningRoute = null;
      const selectedId = learningRoute?.modelId || "";
      const useRoutedPrimary = selectedId && selectedId !== "glm";
      const primary = useRoutedPrimary
        ? async ({ messages, signal, maxTokens, timeoutMs }) => {
            const response = await modelManager.chat({
              messages,
              signal,
              maxTokens,
              timeoutMs,
              order: [selectedId],
            });
            return { text: response?.reply || response?.text || "", usage: response?.usage || null };
          }
        : undefined;
      const result = await learningGenerator({
        request,
        signal: controller.signal,
        logger,
        ...(primary ? { primary, primaryLabel: selectedId } : {}),
      });

      res.json({
        ok: true,
        action: request.action,
        result: result?.result || {},
        provider: result?.provider || "local",
        fallback_level: Number.isInteger(result?.fallback_level) ? result.fallback_level : 3,
        warnings: Array.isArray(result?.warnings) ? result.warnings : [],
        duration_ms: Number.isFinite(result?.duration_ms) ? result.duration_ms : null,
        usage: result?.usage || null,
        model_info: learningRoute
          ? {
              mode: learningRoute.mode,
              task: learningRoute.task,
              task_label: learningRoute.taskLabel,
              selected_model_id: learningRoute.modelId,
              selected_model_label: learningRoute.model?.label || learningRoute.modelId,
              reason: learningRoute.reason,
              fallback_allowed: Boolean(learningRoute.fallbackAllowed),
              fallback_used: false,
              final_provider: result?.provider || "local",
              warnings: Array.isArray(learningRoute.warnings) ? learningRoute.warnings : [],
            }
          : null,
        request_id:
          typeof body.request_id === "string" ? body.request_id.trim().slice(0, 64) : randomUUID(),
      });
    } catch (error) {
      if (controller?.signal.aborted) {
        logger.warn("学习请求已中止", { reason: timer ? "timeout" : "client" });
        if (!res.headersSent) {
          res.json({
            ok: false,
            code: "LEARNING_TIMEOUT",
            fallback: "local",
            message: "学习请求超时，请稍后再试。",
          });
        }
        return;
      }
      if (isAppError(error)) {
        next(error);
        return;
      }
      logger.warn("学习请求失败", { message: error?.message || "unknown" });
      if (!res.headersSent) {
        res.json({
          ok: false,
          code: "LEARNING_UNAVAILABLE",
          fallback: "local",
          message: "学习助手暂时不可用，请稍后再试。",
        });
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (onClientClose) res.off("close", onClientClose);
    }
  });

  function publicAgentTask(task) {
    if (!task) return null;
    return {
      id: task.id,
      goal: task.goal,
      kind: task.kind,
      status: task.status,
      created_at: task.created_at,
      updated_at: task.updated_at,
      finished_at: task.finished_at,
      current_step: task.current_step || "",
      plan_source: task.plan_source || "",
      plan: Array.isArray(task.plan) ? task.plan : [],
      steps: Array.isArray(task.steps)
        ? task.steps.map((step) => ({
            id: step.id,
            title: step.title,
            tool: step.tool,
            status: step.status,
            summary: step.summary || "",
            error: step.error || "",
            depends_on: Array.isArray(step.depends_on) ? step.depends_on : [],
            duration_ms: Number.isFinite(step.duration_ms) ? step.duration_ms : null,
          }))
        : [],
      sources: Array.isArray(task.sources) ? task.sources.slice(0, AGENT_LIMITS.maxSources) : [],
      verification: task.verification || null,
      evaluation: task.evaluation || null,
      reply: task.reply || "",
      provider: task.provider || "",
      fallback_level: task.fallback_level || 0,
      usage: Array.isArray(task.usage) ? task.usage.filter(Boolean) : [],
      error: task.error || null,
    };
  }

  function normalizeMessageMode(raw, fallback) {
    if (raw === undefined || raw === null || raw === "") return fallback;
    if (typeof raw !== "string") {
      throw new AppError("mode 必须是字符串", ERROR_CODES.INVALID_REQUEST);
    }
    const mode = raw.trim().toLowerCase();
    if (mode !== "chat" && mode !== "agent") {
      throw new AppError("mode 只允许 chat 或 agent", ERROR_CODES.INVALID_REQUEST);
    }
    return mode;
  }

  function normalizeAgentContext(raw) {
    const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const tasks = Array.isArray(source.tasks)
      ? source.tasks.slice(-AGENT_LIMITS.maxContextTasks).map((task) => ({
          id: String(task?.id || "").slice(0, 80),
          text: String(task?.text || "").slice(0, 120),
          done: Boolean(task?.done),
          subject: String(task?.subject || "").slice(0, 30),
          topic: String(task?.topic || "").slice(0, 50),
          estimated_minutes: Number(task?.estimated_minutes || 0) || 0,
        }))
      : [];
    const memories = Array.isArray(source.memories)
      ? source.memories.slice(0, AGENT_LIMITS.maxContextMemories).map((memory) => ({
          category: String(memory?.category || "preference").slice(0, 30),
          content: String(memory?.content || "").slice(0, AGENT_LIMITS.maxMemoryChars),
        })).filter((memory) => memory.content)
      : [];
    const history = Array.isArray(source.history)
      ? source.history.slice(-8).map((item) => ({
          role: item?.role === "assistant" ? "assistant" : "user",
          content: String(item?.content || "").slice(0, 1200),
        })).filter((item) => item.content)
      : [];
    let page = null;
    if (source.page && typeof source.page === "object" && typeof source.page.content === "string" && source.page.content.trim()) {
      page = {
        title: String(source.page.title || "").slice(0, 180),
        url: String(source.page.url || "").slice(0, 500),
        content_type: String(source.page.content_type || source.page.contentType || "").slice(0, 30),
        content: source.page.content.trim().slice(0, AGENT_LIMITS.maxPageChars),
      };
    }
    return { tasks, memories, history, page };
  }

  // 8a) 阶段二十一：只读工具清单。
  // ---- 阶段二十三：模型管理中心（密钥只在后端，响应永不返回 Key） ----
  const modelAccessLog = new Map();
  function allowModelRequest(req) {
    const key = String(req.ip || req.socket?.remoteAddress || "local");
    const now = Date.now();
    const windowStart = now - 60_000;
    const recent = (modelAccessLog.get(key) || []).filter((at) => at > windowStart);
    if (recent.length >= 60) {
      modelAccessLog.set(key, recent);
      return false;
    }
    recent.push(now);
    modelAccessLog.set(key, recent);
    return true;
  }

  function modelFailure(res, error) {
    const code = String(error?.code || error?.details?.code || "MODEL_ERROR").toUpperCase();
    const retryable = Boolean(error?.retryable);
    // 阶段四十二：错误提示要能指导用户排查，但不能回显任何密钥。
    // 旧逻辑只要消息里出现 "Key" 就统一改成“模型操作失败”，
    // 反而吞掉了“请检查 Key 是否正确”这类可操作提示。
    const message = String(error?.message || "")
      .replace(/sk-[A-Za-z0-9_-]{8,}/g, "***")
      .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer ***")
      .slice(0, 200) || "模型操作失败";
    const status = ["INVALID_BASE_URL", "INVALID_API_KEY", "INVALID_REQUEST", "MODEL_EXISTS", "MODEL_LIMIT", "INVALID_MODEL"].includes(code)
      ? 400
      : code === "MODEL_NOT_FOUND"
        ? 404
        : code === "CREDENTIAL_STORE_UNAVAILABLE"
          ? 503
          : code === "MODEL_DUPLICATE" || code === "MODEL_DEFAULT_IN_USE" || code === "MODEL_NOT_VERIFIED" || code === "MODEL_DISABLED" || code === "MODEL_DEFAULT_REQUIRED"
            ? 409
            : 400;
    return res.status(status).json({
      success: false,
      error: { code, message, retryable },
    });
  }

  function modelOk(res, data, status = 200) {
    res.set("Cache-Control", "no-store");
    return res.status(status).json({ success: true, data });
  }

  function modelGate(req, res, next) {
    if (!allowModelRequest(req)) {
      return res.status(429).json({ success: false, error: { code: "RATE_LIMITED", message: "请求过于频繁，请稍后再试", retryable: true } });
    }
    const apiKey = req.body && typeof req.body === "object" ? req.body.apiKey : undefined;
    if (apiKey !== undefined && typeof apiKey !== "string") {
      return res.status(400).json({ success: false, error: { code: "INVALID_API_KEY", message: "API Key 不合法", retryable: false } });
    }
    return next();
  }

  function zhihuFailure(res, error) {
    const code = String(error?.code || "ZHIHU_ERROR");
    const status = ["INVALID_URL", "NOT_ZHIHU_URL", "UNSUPPORTED_ZHIHU_URL", "ZHIHU_INVALID_QUERY", "ZHIHU_INVALID_URL", "ZHIHU_EMPTY_CONTENT"].includes(code)
      ? 400
      : code === "ZHIHU_AUTH_REQUIRED"
        ? 401
        : code === "ZHIHU_RATE_LIMITED"
          ? 429
          : code === "ZHIHU_TIMEOUT"
            ? 504
            : code === "ZHIHU_CLI_UNAVAILABLE"
              ? 503
              : code === "ZHIHU_CONTENT_REQUIRES_PAGE" || code === "ZHIHU_TARGET_ID_MISMATCH"
                ? 409
                : 502;
    return res.status(status).json({
      success: false,
      error: { code, message: String(error?.message || "知乎能力暂时不可用").slice(0, 240), retryable: ["ZHIHU_TIMEOUT", "ZHIHU_RATE_LIMITED", "ZHIHU_CLI_UNAVAILABLE"].includes(code) },
    });
  }

  function zhihuOk(res, data, status = 200) {
    res.set("Cache-Control", "no-store");
    return res.status(status).json({ success: true, data });
  }

  app.get("/zhihu/search", async (req, res) => {
    try {
      const data = await zhihuService.search({
        query: req.query.q,
        count: Number(req.query.count) || 5,
        scope: req.query.scope || "zhihu",
        signal: AbortSignal.timeout(30000),
      });
      zhihuOk(res, data);
    } catch (error) {
      zhihuFailure(res, error);
    }
  });

  app.get("/zhihu/hot", async (req, res) => {
    try {
      const data = await zhihuService.hot({ limit: Number(req.query.limit) || 10, signal: AbortSignal.timeout(30000) });
      zhihuOk(res, data);
    } catch (error) {
      zhihuFailure(res, error);
    }
  });

  app.get("/zhihu/resolve", (req, res) => {
    try {
      zhihuOk(res, zhihuService.resolve({ url: req.query.url }));
    } catch (error) {
      zhihuFailure(res, error);
    }
  });

  app.get("/zhihu/content", async (req, res) => {
    try {
      zhihuOk(res, await zhihuService.getContent({ url: req.query.url }));
    } catch (error) {
      zhihuFailure(res, error);
    }
  });

  app.get("/zhihu/cache", async (req, res) => {
    try {
      zhihuOk(res, { items: await zhihuService.listCached(Number(req.query.limit) || 20) });
    } catch (error) {
      zhihuFailure(res, error);
    }
  });

  // 阶段四十六：知乎直答可选辅助服务的配置、状态与真实连接测试。
  app.get("/zhihu/assistant", (req, res) => {
    try {
      modelOk(res, zhihuAssistant.status());
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/zhihu/assistant", (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      if (body.accessSecret !== undefined && typeof body.accessSecret !== "string") {
        return res.status(400).json({ success: false, error: { code: "INVALID_API_KEY", message: "知乎直答密钥不合法", retryable: false } });
      }
      if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
        return res.status(400).json({ success: false, error: { code: "INVALID_REQUEST", message: "enabled 必须是布尔值", retryable: false } });
      }
      modelOk(res, zhihuAssistant.save({ accessSecret: body.accessSecret, enabled: body.enabled }));
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/zhihu/assistant/test", async (req, res) => {
    try {
      modelOk(res, await zhihuAssistant.test());
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/zhihu/cache", async (req, res) => {
    try {
      const page = req.body && typeof req.body === "object" ? req.body : {};
      if (!page.url || !page.content) {
        throw new ZhihuError("ZHIHU_EMPTY_CONTENT", "页面 URL 与正文不能为空");
      }
      zhihuOk(res, await zhihuService.cachePage(page), 201);
    } catch (error) {
      zhihuFailure(res, error);
    }
  });

  function knowledgeFailure(res, error) {
    const code = typeof error?.code === "string" ? error.code : "KNOWLEDGE_FAILED";
    const status = code === "INVALID_CONTENT" || code === "INVALID_REQUEST"
      ? 400
      : code === "ZHIHU_CONTENT_REQUIRES_PAGE"
        ? 409
      : code === "INVALID_RESPONSE"
        ? 502
        : code === "MODEL_UNAVAILABLE"
          ? 503
          : 502;
    return res.status(status).json({
      success: false,
      error: { code, message: String(error?.message || "知识分析失败").slice(0, 240), retryable: code === "MODEL_UNAVAILABLE" },
    });
  }

  function knowledgeOk(res, data, status = 200) {
    res.set("Cache-Control", "no-store");
    return res.status(status).json({ success: true, data });
  }

  app.post("/knowledge/analyze", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const content = typeof body.content === "string" ? body.content : "";
      if (!content.trim()) throw Object.assign(new Error("正文为空，无法分析"), { code: "INVALID_CONTENT" });
      if (Array.from(content).length > 20000) throw Object.assign(new Error("正文超过 20000 字符上限"), { code: "INVALID_CONTENT" });
      knowledgeOk(res, await knowledgeEngine.analyzeContent({
        contentId: String(body.content_id || body.contentId || "").slice(0, 120),
        contentType: String(body.content_type || body.contentType || "generic_text").slice(0, 40),
        title: String(body.title || "").slice(0, 240),
        author: String(body.author || "").slice(0, 120),
        url: String(body.url || "").slice(0, 2000),
        content,
        sections: Array.isArray(body.sections) ? body.sections.slice(0, 40) : [],
        sourceMethod: String(body.source_method || body.sourceMethod || "user_provided").slice(0, 30),
      }, { model_mode: body.model_mode, model_id: body.model_id, allow_model_fallback: body.allow_model_fallback }));
    } catch (error) {
      knowledgeFailure(res, error);
    }
  });

  async function knowledgeMulti(req, res, mode) {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      let sources = Array.isArray(body.sources) ? body.sources.slice(0, 5) : [];
      const urls = Array.isArray(body.urls) ? body.urls.slice(0, 5) : [];
      if (!sources.length && urls.length) {
        for (const url of urls) {
          try {
            sources.push(await zhihuService.getContent({ url }));
          } catch (error) {
            if (error?.code === "ZHIHU_CONTENT_REQUIRES_PAGE") {
              throw Object.assign(new Error("需要先在浏览器打开并读取该知乎页面，不能仅凭链接获取全文"), { code: "ZHIHU_CONTENT_REQUIRES_PAGE" });
            }
            throw error;
          }
        }
      }
      if (!sources.length) throw Object.assign(new Error("没有可分析的内容"), { code: "INVALID_CONTENT" });
      if (sources.some((item) => !item || typeof item.content !== "string" || !item.content.trim())) {
        throw Object.assign(new Error("每条内容都需要正文"), { code: "INVALID_CONTENT" });
      }
      const options = {
        title: String(body.title || "").slice(0, 240),
        question: String(body.question || body.title || "").slice(0, 500),
        model_mode: body.model_mode,
        model_id: body.model_id,
        allow_model_fallback: body.allow_model_fallback,
      };
      const engine = mode === "evidence" ? knowledgeEngine.analyzeEvidence
        : mode === "report" ? knowledgeEngine.generateReport : knowledgeEngine.compareContents;
      knowledgeOk(res, await engine.call(knowledgeEngine, sources, options));
    } catch (error) {
      knowledgeFailure(res, error);
    }
  }

  function researchFailure(res, error) {
    const status = isResearchError(error) ? (error.status || 400) : 500;
    const code = isResearchError(error) ? (error.code || "RESEARCH_ERROR") : "INTERNAL_ERROR";
    const message = isResearchError(error) ? error.message : "研究服务暂时不可用";
    const payload = { success: false, error: { code, message } };
    if (isResearchError(error) && error.details) payload.error.details = error.details;
    res.set("Cache-Control", "no-store");
    return res.status(status).json(payload);
  }

  app.post("/research/tasks", async (req, res) => {
    try {
      const task = await research.create(req.body && typeof req.body === "object" ? req.body : {});
      res.set("Cache-Control", "no-store");
      return res.status(201).json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.get("/research/tasks", async (_req, res) => {
    try {
      const tasks = await research.list();
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: { tasks, total: tasks.length } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  /**
   * 阶段四十七：研究任务增量同步。
   * 前端带着最后确认的 sequence 来，只拿新事件，避免每 1.8s 重新下载 66KB 列表 + 78KB 详情。
   */
  app.get("/research/changes", async (req, res) => {
    try {
      const since = Number(req.query.since) || 0;
      const taskId = typeof req.query.taskId === "string" ? req.query.taskId : "";
      const limit = Math.max(1, Math.min(1000, Number(req.query.limit) || 200));
      const result = typeof research.changes === "function"
        ? research.changes(since, { taskId, limit })
        : { sequence: 0, events: [], truncated: false };
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: result });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.get("/research/tasks/:id", async (req, res) => {
    try {
      const task = await research.get(req.params.id);
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.post("/research/tasks/:id/decompose", async (req, res) => {
    try {
      const task = await research.decompose(req.params.id);
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.post("/research/tasks/:id/plan", async (req, res) => {
    try {
      const confirmationMode = req.body && req.body.confirmationMode;
      const task = await research.plan(req.params.id, { confirmationMode });
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.post("/research/tasks/:id/start", async (req, res) => {
    try {
      const task = await research.start(req.params.id);
      res.set("Cache-Control", "no-store");
      return res.status(202).json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.post("/research/tasks/:id/pause", async (req, res) => {
    try {
      const task = await research.pause(req.params.id);
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.post("/research/tasks/:id/resume", async (req, res) => {
    try {
      const task = await research.resume(req.params.id);
      res.set("Cache-Control", "no-store");
      return res.status(202).json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.post("/research/tasks/:id/cancel", async (req, res) => {
    try {
      const task = await research.cancel(req.params.id);
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.patch("/research/tasks/:id/report-meta", async (req, res) => {
    try {
      const task = await research.updateReportMeta(req.params.id, req.body || {});
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: { task } });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  app.delete("/research/tasks/:id", async (req, res) => {
    try {
      const result = await research.remove(req.params.id);
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, data: result });
    } catch (error) {
      return researchFailure(res, error);
    }
  });

  // 7d) 个人知识库：资产、专题、标签、关系、检索、图谱与研究成果沉淀。
  function kbFailure(res, error) {
    const status = isKBError(error) ? (error.status || 400) : 500;
    const code = isKBError(error) ? (error.code || "KB_ERROR") : "INTERNAL_ERROR";
    const message = isKBError(error) ? error.message : "知识库服务暂时不可用";
    const payload = { success: false, error: { code, message } };
    if (isKBError(error) && error.details) payload.error.details = error.details;
    res.set("Cache-Control", "no-store");
    return res.status(status).json(payload);
  }

  app.get("/kb/stats", async (_req, res) => {
    try { return res.json({ success: true, data: await kb.getState().then((result) => result.stats) }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/assets", async (req, res) => {
    try { return res.json({ success: true, data: await kb.listAssets(req.query || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/assets", async (req, res) => {
    try {
      const input = req.body?.asset && typeof req.body.asset === "object" ? req.body.asset : (req.body || {});
      const result = await kb.createAsset(input);
      return res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
    } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/assets/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.getAsset(req.params.id) }); } catch (error) { return kbFailure(res, error); }
  });

  app.put("/kb/assets/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.updateAsset(req.params.id, req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.delete("/kb/assets/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.deleteAsset(req.params.id, { hard: req.query?.hard === "1" }) }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/assets/:id/suggestions", async (req, res) => {
    try { return res.json({ success: true, data: { suggestions: await kb.suggestRelations(req.params.id) } }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/topics", async (_req, res) => {
    try { return res.json({ success: true, data: { topics: await kb.listTopics() } }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/topics", async (req, res) => {
    try { return res.status(201).json({ success: true, data: await kb.createTopic(req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.put("/kb/topics/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.updateTopic(req.params.id, req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.delete("/kb/topics/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.deleteTopic(req.params.id) }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/assets/:id/topics/:topicId", async (req, res) => {
    try { return res.json({ success: true, data: await kb.assignTopic(req.params.id, req.params.topicId) }); } catch (error) { return kbFailure(res, error); }
  });

  app.delete("/kb/assets/:id/topics/:topicId", async (req, res) => {
    try { return res.json({ success: true, data: await kb.removeTopicFromAsset(req.params.id, req.params.topicId) }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/tags", async (_req, res) => {
    try { return res.json({ success: true, data: { tags: await kb.listTags() } }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/tags", async (req, res) => {
    try { return res.status(201).json({ success: true, data: await kb.createTag(req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/tags/merge", async (req, res) => {
    try { return res.json({ success: true, data: await kb.mergeTags(req.body?.sourceId, req.body?.targetId) }); } catch (error) { return kbFailure(res, error); }
  });

  app.put("/kb/tags/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.updateTag(req.params.id, req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.delete("/kb/tags/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.deleteTag(req.params.id) }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/assets/:id/tags/:tagId", async (req, res) => {
    try { return res.json({ success: true, data: await kb.assignTag(req.params.id, req.params.tagId) }); } catch (error) { return kbFailure(res, error); }
  });

  app.delete("/kb/assets/:id/tags/:tagId", async (req, res) => {
    try { return res.json({ success: true, data: await kb.removeTagFromAsset(req.params.id, req.params.tagId) }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/relations", async (req, res) => {
    try { return res.json({ success: true, data: { relations: await kb.listRelations(req.query || {}) } }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/relations", async (req, res) => {
    try { return res.status(201).json({ success: true, data: await kb.createRelation(req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.put("/kb/relations/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.updateRelation(req.params.id, req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.delete("/kb/relations/:id", async (req, res) => {
    try { return res.json({ success: true, data: await kb.deleteRelation(req.params.id) }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/search", async (req, res) => {
    try { return res.json({ success: true, data: await kb.search(req.query?.q || "", req.query || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/graph", async (req, res) => {
    try { return res.json({ success: true, data: await kb.graph(req.query || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/evidence-graph", async (req, res) => {
    try {
      const data = await kb.evidenceGraph({
        reportId: req.query?.reportId || "",
        assetId: req.query?.assetId || "",
        taskId: req.query?.taskId || "",
        depth: req.query?.depth,
      });
      return res.json({ success: true, data });
    } catch (error) { return kbFailure(res, error); }
  });

  // P1-5：跨报告关联（只读枚举）与显式建立关系。
  app.get("/kb/cross-report-links", async (req, res) => {
    try {
      const limit = Number(req.query?.limit || 50);
      return res.json({ success: true, data: { version: kb.crossReportVersion, links: await kb.findCrossReportLinks({ limit: Number.isFinite(limit) ? limit : 50 }) } });
    } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/reports/link", async (req, res) => {
    try {
      const data = await kb.linkReports({ reportIdA: req.body?.reportIdA || "", reportIdB: req.body?.reportIdB || "" });
      return res.json({ success: true, data });
    } catch (error) { return kbFailure(res, error); }
  });

  app.get("/kb/export", async (_req, res) => {
    try { return res.json({ success: true, data: await kb.exportState() }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/kb/import", async (req, res) => {
    try { return res.json({ success: true, data: await kb.importState(req.body || {}) }); } catch (error) { return kbFailure(res, error); }
  });

  app.post("/research/tasks/:id/deposit", async (req, res) => {
    try {
      const task = await research.get(req.params.id);
      const result = await kb.depositResearch(task, { topicId: req.body?.topicId || "", autoConfirm: req.body?.autoConfirm === true });
      return res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
    } catch (error) { return kbFailure(res, error); }
  });


  // 7e) 统一学习系统：任务、计划、记录、复习、专注命令。
  function learningFailure(res, error) {
    const status = isLearningError(error) ? (error.status || 400) : 500;
    const code = isLearningError(error) ? (error.code || "LEARNING_ERROR") : "INTERNAL_ERROR";
    const message = isLearningError(error) ? error.message : "学习服务暂时不可用";
    const payload = { success: false, error: { code, message } };
    if (isLearningError(error) && error.details) payload.error.details = error.details;
    res.set("Cache-Control", "no-store");
    return res.status(status).json(payload);
  }

  app.get("/learning/snapshot", async (req, res) => {
    try { return res.json({ success: true, data: await learning.snapshot(req.query || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.get("/learning/stats", async (req, res) => {
    try { return res.json({ success: true, data: await learning.stats(req.query?.date) }); } catch (error) { return learningFailure(res, error); }
  });

  app.get("/learning/tasks", async (req, res) => {
    try { return res.json({ success: true, data: await learning.listTasks(req.query || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/tasks", async (req, res) => {
    try {
      const result = await learning.createTask(req.body || {});
      return res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
    } catch (error) { return learningFailure(res, error); }
  });

  app.patch("/learning/tasks/:id", async (req, res) => {
    try { return res.json({ success: true, data: await learning.updateTask(req.params.id, req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/tasks/:id/complete", async (req, res) => {
    try { return res.json({ success: true, data: await learning.completeTask(req.params.id, req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/tasks/:id/status", async (req, res) => {
    try { return res.json({ success: true, data: await learning.setTaskStatus(req.params.id, req.body?.status) }); } catch (error) { return learningFailure(res, error); }
  });

  app.delete("/learning/tasks/:id", async (req, res) => {
    try { return res.json({ success: true, data: await learning.deleteTask(req.params.id) }); } catch (error) { return learningFailure(res, error); }
  });

  app.get("/learning/plans", async (req, res) => {
    try { return res.json({ success: true, data: await learning.listPlans(req.query || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/plans", async (req, res) => {
    try { return res.status(201).json({ success: true, data: await learning.createPlan(req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.patch("/learning/plans/:id", async (req, res) => {
    try { return res.json({ success: true, data: await learning.updatePlan(req.params.id, req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/plans/:id/confirm", async (req, res) => {
    try {
      const result = await learning.confirmPlan(req.params.id);
      return res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
    } catch (error) { return learningFailure(res, error); }
  });

  app.get("/learning/records", async (req, res) => {
    try { return res.json({ success: true, data: await learning.listRecords(req.query || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/records", async (req, res) => {
    try { return res.status(201).json({ success: true, data: await learning.createRecord(req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.patch("/learning/records/:id", async (req, res) => {
    try { return res.json({ success: true, data: await learning.updateRecord(req.params.id, req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.delete("/learning/records/:id", async (req, res) => {
    try { return res.json({ success: true, data: await learning.deleteRecord(req.params.id) }); } catch (error) { return learningFailure(res, error); }
  });

  app.get("/learning/reviews", async (req, res) => {
    try { return res.json({ success: true, data: await learning.listReviews(req.query || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/reviews", async (req, res) => {
    try {
      const result = await learning.createReview(req.body || {});
      return res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
    } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/reviews/:id/complete", async (req, res) => {
    try { return res.json({ success: true, data: await learning.completeReview(req.params.id, req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.get("/learning/focus", async (_req, res) => {
    try { return res.json({ success: true, data: await learning.getFocus() }); } catch (error) { return learningFailure(res, error); }
  });

  for (const type of ["start", "pause", "resume", "stop"]) {
    app.post(`/learning/focus/${type}`, async (req, res) => {
      try { return res.status(201).json({ success: true, data: await learning.createFocusCommand(type, req.body || {}) }); } catch (error) { return learningFailure(res, error); }
    });
  }

  app.post("/learning/focus/complete", async (req, res) => {
    try { return res.status(201).json({ success: true, data: await learning.completeFocus(req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.post("/learning/commands/:id/ack", async (req, res) => {
    try { return res.json({ success: true, data: await learning.ackCommand(req.params.id, req.body || {}) }); } catch (error) { return learningFailure(res, error); }
  });

  app.get("/workspace/status", async (_req, res) => {
    try {
      const [researchTasks, kbStats] = await Promise.all([
        research.list().catch(() => []),
        kb.stats().catch(() => ({ assets: 0, topics: 0, tags: 0, relations: 0 })),
      ]);
      const models = modelCenter.listModels();
      const defaultId = modelCenter.getDefaultId();
      const model = models.find((item) => item.id === defaultId) || models[0] || null;
      return res.json({
        success: true,
        data: {
          model: {
            defaultId,
            label: model?.label || "智谱 GLM",
            model: model?.model || "",
            configured: Boolean(model?.apiKeyConfigured),
            credentialStoreAvailable: modelCenter.isCredentialStoreAvailable(),
          },
          zhihu: { available: true, source: "local-cli", keyRequired: false },
          research: {
            total: researchTasks.length,
            active: researchTasks.filter((item) => ["created", "understanding", "searching", "analyzing", "evaluating", "continuing", "generating_report", "waiting_confirmation"].includes(item.status)).length,
            completed: researchTasks.filter((item) => item.status === "completed").length,
          },
          kb: kbStats,
          paths: { workspace: "explore", onboarding: true },
        },
      });
    } catch (error) {
      return modelFailure(res, error);
    }
  });

  app.post("/knowledge/compare", (req, res) => knowledgeMulti(req, res, "compare"));
  app.post("/knowledge/report", (req, res) => knowledgeMulti(req, res, "report"));
  app.post("/knowledge/evidence", (req, res) => knowledgeMulti(req, res, "evidence"));

  app.get("/models", (req, res) => {
    try {
      modelOk(res, {
        models: modelCenter.listModels(),
        defaultId: modelCenter.getDefaultId(),
        credentialStoreAvailable: modelCenter.isCredentialStoreAvailable(),
        presets: modelCenter.presets || {},
      });
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.get("/models/routing", (req, res) => {
    try {
      const routing = modelRouting.get();
      modelOk(res, {
        ...routing,
        availableModes: ["manual", "default", "auto"],
        models: modelCenter.listModels().map((model) => ({
          id: model.id,
          label: model.label,
          enabled: model.enabled,
          status: model.status,
          isDefault: model.isDefault,
        })),
      });
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.put("/models/routing", modelGate, (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const mode = body.mode === undefined ? undefined : String(body.mode);
      if (mode !== undefined && !["manual", "default", "auto"].includes(mode)) {
        return res.status(400).json({ success: false, error: { code: "INVALID_MODEL_MODE", message: "调度模式必须是 manual/default/auto", retryable: false } });
      }
      const manualModelId = body.manualModelId === undefined ? undefined : String(body.manualModelId || "").trim();
      if (manualModelId) {
        const model = modelCenter.getModel(manualModelId);
        if (!model) {
          return res.status(404).json({ success: false, error: { code: "MODEL_NOT_FOUND", message: "指定模型不存在", retryable: false } });
        }
        if (model.enabled === false) {
          return res.status(409).json({ success: false, error: { code: "MODEL_DISABLED", message: "指定模型已禁用", retryable: false } });
        }
      }
      const currentRouting = modelRouting.get();
      const nextMode = mode === undefined ? currentRouting.mode : mode;
      const nextManual = manualModelId === undefined ? currentRouting.manualModelId : manualModelId;
      if (nextMode === "manual" && !nextManual) {
        return res.status(400).json({ success: false, error: { code: "MODEL_REQUIRED", message: "手动模式需要先选择模型", retryable: false } });
      }
      const saved = modelRouting.save({
        ...(mode === undefined ? {} : { mode }),
        ...(manualModelId === undefined ? {} : { manualModelId }),
        ...(typeof body.allowFallback === "boolean" ? { allowFallback: body.allowFallback } : {}),
      });
      modelOk(res, saved);
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.get("/models/:id", (req, res) => {
    try {
      const model = modelCenter.getModel(req.params.id);
      if (!model) return res.status(404).json({ success: false, error: { code: "MODEL_NOT_FOUND", message: "模型不存在", retryable: false } });
      modelOk(res, model);
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/models", modelGate, (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      if (typeof body.apiKey !== "string" || body.apiKey.trim().length < 1 || body.apiKey.length > 4096) {
        return res.status(400).json({ success: false, error: { code: "INVALID_API_KEY", message: "请填写 API Key", retryable: false } });
      }
      modelOk(res, modelCenter.createModel(body, { apiKey: body.apiKey }), 201);
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.put("/models/:id", modelGate, (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const model = modelCenter.updateModel(req.params.id, body, { apiKey: body.apiKey });
      if (!model) return res.status(404).json({ success: false, error: { code: "MODEL_NOT_FOUND", message: "模型不存在", retryable: false } });
      modelOk(res, model);
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/models/glm-key", modelGate, async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const model = await modelCenter.setGlmKey(body.apiKey);
      modelOk(res, { model });
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.delete("/models/glm-key", modelGate, (req, res) => {
    try {
      modelOk(res, { model: modelCenter.clearGlmKey() });
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.delete("/models/:id", (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const removed = modelCenter.deleteModel(req.params.id, { fallbackDefault: body.fallbackDefault });
      if (!removed) return res.status(404).json({ success: false, error: { code: "MODEL_NOT_FOUND", message: "模型不存在", retryable: false } });
      modelOk(res, { removed: true, defaultId: modelCenter.getDefaultId(), models: modelCenter.listModels() });
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/models/test", modelGate, async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25_000);
      try {
        const data = await modelCenter.testDraft(body, { signal: controller.signal });
        return res.json({ success: true, data });
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/models/:id/test", async (req, res) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25_000);
      try {
        const data = await modelCenter.testModel(req.params.id, { signal: controller.signal });
        return res.json({ success: true, data });
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/models/:id/default", (req, res) => {
    try {
      const models = modelCenter.setDefault(req.params.id);
      modelOk(res, { defaultId: modelCenter.getDefaultId(), models });
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/models/:id/enable", (req, res) => {
    try {
      const model = modelCenter.setEnabled(req.params.id, true);
      if (!model) return res.status(404).json({ success: false, error: { code: "MODEL_NOT_FOUND", message: "模型不存在", retryable: false } });
      modelOk(res, model);
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.post("/models/:id/disable", (req, res) => {
    try {
      const model = modelCenter.setEnabled(req.params.id, false);
      if (!model) return res.status(404).json({ success: false, error: { code: "MODEL_NOT_FOUND", message: "模型不存在", retryable: false } });
      modelOk(res, model);
    } catch (error) {
      modelFailure(res, error);
    }
  });

  app.get("/agent/tools", (_req, res) => {
    res.json({ ok: true, tools: agent.listTools() });
  });

  // 8b) 启动一个 Agent 任务；立即返回 task_id，真实进度由轮询获取。
  app.post("/agent/run", async (req, res, next) => {
    let timer = null;
    let responded = false;
    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }
      const messageMode = normalizeMessageMode(body.mode, "agent");
      if (messageMode !== "agent") {
        throw new AppError("普通聊天消息不能进入 Agent 入口", ERROR_CODES.MODE_MISMATCH, {
          status: 409,
          details: { mode: messageMode, endpoint: "agent" },
        });
      }
      const goal = typeof body.goal === "string" ? body.goal.trim() : "";
      if (!goal) {
        throw new AppError("goal 不能为空", ERROR_CODES.INVALID_REQUEST);
      }
      if (Array.from(goal).length > AGENT_LIMITS.maxGoalChars) {
        throw new AppError(`goal 超过 ${AGENT_LIMITS.maxGoalChars} 个字符上限`, ERROR_CODES.INVALID_REQUEST, { status: 413 });
      }
      const context = normalizeAgentContext(body.context);
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), AGENT_LIMITS.maxDurationMs + 5000);

      const running = agent.run({
        goal,
        context,
        signal: controller.signal,
        onTaskCreated: (task) => {
          if (responded) return;
          responded = true;
          res.status(202).json({
            ok: true,
            mode: "agent",
            task_id: task.id,
            task: publicAgentTask(task),
            request_id: randomUUID(),
          });
        },
      });
      running
        .then((task) => {
          if (!responded) {
            responded = true;
            res.json({ ok: true, mode: "agent", task_id: task.id, task: publicAgentTask(task), request_id: randomUUID() });
          }
        })
        .catch((error) => {
          if (!responded) next(error);
          else logger.warn?.("Agent 任务结束后台失败", { code: error?.code || "AGENT_FAILED" });
        })
        .finally(() => {
          if (timer) clearTimeout(timer);
        });
    } catch (error) {
      if (timer) clearTimeout(timer);
      next(error);
    }
  });

  // 8b-2) 阶段三十八：多任务列表与运行控制。
  app.get("/agent/tasks", (req, res, next) => {
    try {
      const tasks = agent.listTasks().slice(0, 100);
      res.json({ ok: true, tasks });
    } catch (error) {
      next(error);
    }
  });

  function agentControl(action) {
    return (req, res, next) => {
      try {
        const task = agent[action](String(req.params.id || ""));
        if (!task) {
          res.status(404).json({ error: { code: ERROR_CODES.INVALID_REQUEST, message: "Agent 任务不存在" } });
          return;
        }
        res.json({ ok: true, task: publicAgentTask(task) });
      } catch (error) {
        next(error);
      }
    };
  }

  app.post("/agent/tasks/:id/pause", agentControl("pause"));
  app.post("/agent/tasks/:id/resume", agentControl("resume"));

  // 8c) 任务状态轮询。
  app.get("/agent/tasks/:id", (req, res, next) => {
    try {
      const task = agent.getTask(String(req.params.id || ""));
      if (!task) {
        res.status(404).json({ error: { code: ERROR_CODES.INVALID_REQUEST, message: "Agent 任务不存在" } });
        return;
      }
      res.json({ ok: true, task: publicAgentTask(task) });
    } catch (error) {
      next(error);
    }
  });

  // 8d) 取消任务；只停止尚未完成的执行。
  app.post("/agent/tasks/:id/retry", async (req, res, next) => {
    try {
      const task = await agent.retry(String(req.params.id || ""));
      if (!task) {
        res.status(404).json({ error: { code: ERROR_CODES.INVALID_REQUEST, message: "Agent 任务不存在" } });
        return;
      }
      res.status(202).json({ ok: true, task: publicAgentTask(task) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/agent/tasks/:id/cancel", (req, res, next) => {
    try {
      const task = agent.cancel(String(req.params.id || ""));
      if (!task) {
        res.status(404).json({ error: { code: ERROR_CODES.INVALID_REQUEST, message: "Agent 任务不存在" } });
        return;
      }
      res.json({ ok: true, task: publicAgentTask(task) });
    } catch (error) {
      next(error);
    }
  });

  // 9) 数据与密钥安全。
  app.post("/security/pair", (req, res) => {
    if (!securityAuth) {
      res.status(404).json({ success: false, error: { code: "SECURITY_DISABLED", message: "本地配对未启用" } });
      return;
    }
    try {
      const data = securityAuth.pair(req.headers.origin);
      res.json({ success: true, data });
    } catch (error) {
      res.status(error?.status || 403).json({
        success: false,
        error: { code: error?.code || "PAIR_FAILED", message: error?.message || "配对失败", retryable: false },
      });
    }
  });

  app.get("/security/status", (_req, res) => {
    try {
      const models = modelCenter.listModels();
      res.json({
        success: true,
        data: {
          authEnabled: Boolean(securityAuth),
          credentialStoreAvailable: modelCenter.isCredentialStoreAvailable(),
          modelCount: models.length,
          configuredKeyCount: models.filter((item) => item.apiKeyConfigured).length,
          backups: securityBackup.listBackups().slice(0, 20),
          dataDir: resolveDataDir(),
          backupFormatVersion: 1,
        },
      });
    } catch (error) {
      res.status(500).json({ success: false, error: { code: "SECURITY_STATUS_FAILED", message: "安全状态读取失败" } });
    }
  });

  app.post("/security/backup", (req, res) => {
    try {
      const body = req.body || {};
      const data = securityBackup.createBackup({
        password: body.password,
        browserData: body.browserData,
        categories: body.categories,
      });
      res.status(201).json({ success: true, data });
    } catch (error) {
      res.status(error?.status || 500).json({
        success: false,
        error: { code: error?.code || "BACKUP_FAILED", message: error?.message || "备份失败", retryable: false },
      });
    }
  });

  app.get("/security/backups", (_req, res) => {
    res.json({ success: true, data: securityBackup.listBackups() });
  });

  app.post("/security/backups/:id/inspect", (req, res) => {
    try {
      res.json({ success: true, data: securityBackup.inspectBackup(req.params.id, req.body?.password) });
    } catch (error) {
      res.status(error?.status || 400).json({
        success: false,
        error: { code: error?.code || "BACKUP_INSPECT_FAILED", message: error?.message || "备份检查失败" },
      });
    }
  });

  app.post("/security/backups/:id/restore", (req, res) => {
    try {
      res.json({ success: true, data: securityBackup.restoreBackup(req.params.id, req.body?.password) });
    } catch (error) {
      res.status(error?.status || 400).json({
        success: false,
        error: { code: error?.code || "BACKUP_RESTORE_FAILED", message: error?.message || "恢复失败" },
      });
    }
  });

  app.delete("/security/backups/:id", (req, res) => {
    try {
      res.json({ success: true, data: securityBackup.deleteBackup(req.params.id) });
    } catch (error) {
      res.status(error?.status || 400).json({
        success: false,
        error: { code: error?.code || "BACKUP_DELETE_FAILED", message: error?.message || "删除备份失败" },
      });
    }
  });

  // 8) 未知路由。
  app.use((req, res) => {
    sendError(res, 404, ERROR_CODES.INVALID_REQUEST, "接口不存在");
  });

  // 7) 统一错误处理：只输出安全文案，详情写内部日志。
  app.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    // 请求体超限 / JSON 语法错误由 body-parser 抛出，带 type 标记。
    if (error?.type === "entity.too.large") {
      logger.warn("请求体超过大小限制", { method: req.method, path: req.path });
      sendError(res, 413, ERROR_CODES.INVALID_REQUEST, "请求体超过大小限制");
      return;
    }
    if (error?.type === "entity.parse.failed") {
      logger.warn("请求体不是合法 JSON", { method: req.method, path: req.path });
      sendError(res, 400, ERROR_CODES.INVALID_REQUEST, "请求体不是合法的 JSON");
      return;
    }
    if (error?.type === "encoding.unsupported" || error?.type === "charset.unsupported") {
      logger.warn("请求体编码不受支持", { method: req.method, path: req.path });
      sendError(res, 400, ERROR_CODES.INVALID_REQUEST, "请求体编码不受支持");
      return;
    }

    // 参数类错误（没有上游状态码）默认按 400 返回；403/413 保留更精确的语义。
    if (isAppError(error) && error.code === ERROR_CODES.INVALID_REQUEST) {
      const status = error.status === 403 || error.status === 413 ? error.status : 400;
      sendError(res, status, ERROR_CODES.INVALID_REQUEST, error.message);
      return;
    }

    if (isAppError(error) && error.status) {
      // 4xx：请求本身的问题，返回我们自己的安全中文文案（不含堆栈）。
      if (error.status >= 400 && error.status < 500) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      // 5xx：模型/服务侧问题，只返回公共文案。
      if (error.status >= 500 && error.status <= 599) {
        const message =
          error.status === 504
            ? "这次回复等待太久，已经停下了。可以稍后再试一次。"
            : PUBLIC_MESSAGES[error.code] ?? PUBLIC_MESSAGES[ERROR_CODES.INTERNAL_ERROR];
        sendError(res, error.status, error.code, message);
        return;
      }
    }

    // 其余错误一律 500，只记录安全元数据，不把 message / stack 返回客户端。
    const code = isAppError(error) ? error.code : ERROR_CODES.INTERNAL_ERROR;
    logger.error("未处理的内部错误", {
      code,
      provider: isAppError(error) ? error.provider : null,
      name: error?.name,
      method: req.method,
      path: req.path,
    });
    if (isAppError(error) && error.status && error.status >= 500 && error.status <= 599) {
      sendError(res, error.status, code, PUBLIC_MESSAGES[code] ?? PUBLIC_MESSAGES[ERROR_CODES.INTERNAL_ERROR]);
      return;
    }
    sendError(res, 500, ERROR_CODES.INTERNAL_ERROR, PUBLIC_MESSAGES[ERROR_CODES.INTERNAL_ERROR]);
  });

  return app;
}

/** 启动前检查明显错误的配置，避免带着通配符 CORS 跑起来。 */
export function validateStartupConfig({
  port = PORT,
  allowedOrigins = ALLOWED_ORIGINS,
  allowExtensionOrigins = ALLOW_CHROME_EXTENSION_ORIGINS,
  allowedExtensionIds = ALLOWED_EXTENSION_IDS,
  logger,
} = {}) {
  // 允许 0：由系统分配空闲端口，仅用于自动化测试。
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new AppError("PORT 必须是 0-65535 之间的整数", ERROR_CODES.INTERNAL_ERROR);
  }
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) {
    throw new AppError("ALLOWED_ORIGINS 不能为空", ERROR_CODES.INTERNAL_ERROR);
  }
  if (allowedOrigins.some((item) => typeof item === "string" && item.trim() === "*")) {
    throw new AppError("ALLOWED_ORIGINS 不允许使用通配符 *", ERROR_CODES.INTERNAL_ERROR);
  }
  if (!process.env.ZHIHU_ACCESS_SECRET && !process.env.GLM_API_KEY) {
    logger?.warn?.("未检测到任何模型密钥，所有回复都会走本地预设");
  }
  if (allowExtensionOrigins && (!Array.isArray(allowedExtensionIds) || allowedExtensionIds.length === 0)) {
    logger?.warn?.(
      "已允许任意 chrome-extension:// 来源访问本机服务（仍只监听 127.0.0.1）；" +
        "如需收紧，请设置 ALLOWED_EXTENSION_IDS",
    );
  }
}

/** 启动 HTTP 服务（只监听 127.0.0.1）。 */
export function startServer(options = {}) {
  const {
    port = PORT,
    host = HOST,
    logger = createLogger(),
    statsPath = defaultStatsPath(),
    stats = createStatsRecorder({ filePath: statsPath, logger }),
    securityAuth = createLocalAuth({
      dataDir: resolveDataDir(),
      logger,
      allowedExtensionIds: ALLOWED_EXTENSION_IDS,
    }),
    app = createApp({ logger, stats, securityAuth }),
  } = options;

  validateStartupConfig({ port, logger });

  // 统计从磁盘恢复（异步、失败不影响启动）。
  stats.load().catch((error) => {
    logger.warn("统计恢复失败，使用空统计", { message: error?.message ?? String(error) });
  });

  const server = app.listen(port, host);
  /** 暴露给优雅退出流程，用于把排队中的统计写盘。 */
  server.stats = stats;

  server.on("listening", () => {
    const address = server.address();
    logger.info(`服务已启动：http://${host}:${typeof address === "object" ? address.port : port}`);
    logger.info("仅监听本机回环地址，公网与局域网无法直接访问");
  });

  server.on("error", (error) => {
    if (error?.code === "EADDRINUSE") {
      logger.error(`端口 ${port} 已被占用，请关闭占用程序或修改 .env 里的 PORT`);
    } else if (error?.code === "EACCES") {
      logger.error(`没有权限监听端口 ${port}`);
    } else {
      logger.error("服务启动失败", { code: error?.code });
    }
    process.exitCode = 1;
  });

  return server;
}

/** 判断当前文件是否被 node server.js 直接执行（而非被测试 import）。 */
function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const logger = createLogger();
  try {
    const versionInfo = assertVersionConsistency();
    runMigrations({
      dataDir: resolveDataDir(),
      appVersion: versionInfo.softwareVersion,
    });
    const server = startServer({ logger });
    const shutdown = (signal) => {
      logger.info(`收到 ${signal}，正在关闭服务`);
      server.close(() => {
        // 关服前把统计写盘，避免最后一次请求的计数丢失。
        const drained = server.stats?.drain?.();
        if (drained && typeof drained.then === "function") {
          drained.finally(() => process.exit(0));
        } else {
          process.exit(0);
        }
      });
      // 兜底：3 秒内没关完就强制退出。
      setTimeout(() => process.exit(1), 3000).unref();
    };
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    logger.error("启动失败", { code: isAppError(error) ? error.code : error?.name });
    process.exitCode = 1;
  }
}

/**
 * 刘看山桌宠 - Background Service Worker（阶段 7）
 *
 * 职责：
 * 1. 接收 content script 的白名单消息。
 * 2. 只允许访问本机 Agent Core：http://127.0.0.1:3210
 * 3. 负责请求超时、取消、HTTP 状态与响应结构校验。
 * 4. 前端拿不到任何 API Key，也不直接请求智谱/知乎服务器。
 *
 * 注意：
 * - 不记录聊天内容、不记录请求体。
 * - 模型路由与三级降级全部由 Agent Core 负责，这里不做任何模型选择。
 * - host_permissions 只申请 127.0.0.1:3210，不使用通配符。
 */
"use strict";

const API_BASE = "http://127.0.0.1:3210";
const REQUEST_TYPE = "lks:agent-core";
const CANCEL_TYPE = "lks:agent-core-cancel";

/** 后端最坏情况：GLM 排队 12s + 请求 12s + 过载重试 + 知乎 5s，35s 留出余量。 */
const CHAT_TIMEOUT_MS = 35000;
const SUMMARY_TIMEOUT_MS = 160000;
const MEMORY_ANALYZE_TIMEOUT_MS = 30000;
const MAX_MEMORY_ANALYZE_TEXT = 1000;
const MEMORY_ANALYZE_CATEGORIES = ["preference", "learning", "project", "interaction", "task"];
const HEALTH_TIMEOUT_MS = 5000;
const LEARNING_TIMEOUT_MS = 65000;
const KNOWLEDGE_TIMEOUT_MS = 130000;
const AGENT_START_TIMEOUT_MS = 15000;
const AGENT_STATUS_TIMEOUT_MS = 10000;
const AGENT_MAX_GOAL_CHARS = 1200;
const MODEL_LIST_TIMEOUT_MS = 15000;
const MODEL_TEST_TIMEOUT_MS = 26000;
const MODEL_MUTATE_TIMEOUT_MS = 15000;
const READING_TIMEOUT_MS = 180000;
const MAX_READING_CHARS = 60000;
const LEARNING_ACTIONS = [
  "explain",
  "tutor",
  "practice_generate",
  "practice_evaluate",
  "summarize",
  "organize",
  "plan",
  "weakness",
];
const LEARNING_LEVELS = ["L1", "L2", "L3", "L4"];
const LEARNING_SUBJECTS = ["math", "linear_algebra", "circuit", "physics", "programming", "other"];

const MAX_SUMMARY_CHARS = 60000;
const SUMMARY_CONTENT_TYPES = [
  "question",
  "answer",
  "article",
  "pin",
  "video",
  "generic_text",
];

const PET_STATES = [
  "idle",
  "observing",
  "thinking",
  "focus",
  "happy_wave",
  "worried_hold",
  "tired",
  "rest",
  "note_push",
];

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 8000;
const MAX_TOTAL_CHARS = 20000;
const MAX_REPLY_CHARS = 1000;
const MAX_MEMORIES = 8;
const MAX_MEMORY_CHARS = 220;
const MAX_CONTEXT_SUMMARY_CHARS = 600;
const MEMORY_CATEGORIES = ["preference", "learning", "project", "interaction", "task"];

/** 阶段八新增：意图白名单与 request_id 长度（与 Agent Core 保持一致）。 */
const INTENTS = ["chat", "study", "task", "timer", "knowledge", "emotion", "unknown"];
const REQUEST_ID_MAX_CHARS = 64;

/**
 * 本地会话标识：由 Service Worker 启动时生成，不跨浏览器重启复用。
 * 仅用于后端短时去重，不写入任何持久化存储，也不包含聊天内容。
 */
const AGENT_SESSION_ID = `bg-${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 8)}`;

/** 正在执行的请求：requestId -> { controller, cancelled }。 */
const activeRequests = new Map();

function failure(code, message, extra) {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(extra && typeof extra === "object" ? extra : {}),
    },
  };
}

function countChars(text) {
  return Array.from(text).length;
}

function httpMessage(status) {
  switch (status) {
    case 400:
      return "请求参数异常（HTTP 400）。";
    case 403:
      return "Agent Core 拒绝了扩展来源，请检查后端 ALLOWED_ORIGINS 或扩展来源配置。";
    case 404:
      return "Agent Core 接口不存在，请确认后端版本。";
    case 413:
      return "请求内容过长，请缩短后重试。";
    case 429:
      return "请求过于频繁，请稍后再试。";
    case 500:
      return "AI 服务暂时异常（HTTP 500）。";
    case 502:
    case 503:
    case 504:
      return "AI 服务暂时不可用，请稍后再试。";
    default:
      return `Agent Core 返回 HTTP ${status}。`;
  }
}

/** 校验前端传来的场景与消息，避免把非法结构转给后端。 */
function validateChatPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "请求参数必须是对象。";
  }
  const scene = typeof payload.scene === "string" ? payload.scene.trim() : "";
  if (!scene) return "scene 不能为空。";
  if (scene.length > 64) return "scene 过长。";

  const messages = payload.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    return "messages 必须是非空数组。";
  }
  if (messages.length > MAX_MESSAGES) {
    return `messages 不能超过 ${MAX_MESSAGES} 条。`;
  }

  let totalChars = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const item = messages[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return `第 ${index + 1} 条消息必须是对象。`;
    }
    if (!["system", "user", "assistant"].includes(item.role)) {
      return `第 ${index + 1} 条消息的 role 不合法。`;
    }
    if (typeof item.content !== "string" || item.content.trim() === "") {
      return `第 ${index + 1} 条消息内容为空。`;
    }
    const chars = countChars(item.content);
    if (chars > MAX_MESSAGE_CHARS) {
      return `第 ${index + 1} 条消息超过 ${MAX_MESSAGE_CHARS} 字符。`;
    }
    totalChars += chars;
    if (totalChars > MAX_TOTAL_CHARS) {
      return `消息内容合计不能超过 ${MAX_TOTAL_CHARS} 字符。`;
    }
  }

  return null;
}

/** 阶段十三：可选记忆/摘要字段。非法字段不阻断聊天，只丢弃。 */
function normalizeChatExtras(payload) {
  const extras = {};
  const memories = [];
  const seen = new Set();
  if (Array.isArray(payload.memories)) {
    for (const item of payload.memories) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      if (!MEMORY_CATEGORIES.includes(item.category)) continue;
      const content = typeof item.content === "string" ? item.content.trim() : "";
      if (content.length < 2) continue;
      const trimmed = countChars(content) > MAX_MEMORY_CHARS
        ? Array.from(content).slice(0, MAX_MEMORY_CHARS).join("")
        : content;
      const key = item.category + "\u0000" + trimmed;
      if (seen.has(key)) continue;
      seen.add(key);
      memories.push({ category: item.category, content: trimmed });
      if (memories.length >= MAX_MEMORIES) break;
    }
  }
  if (memories.length) extras.memories = memories;
  if (typeof payload.context_summary === "string") {
    const summary = payload.context_summary
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim();
    if (summary) {
      extras.context_summary = Array.from(summary)
        .slice(0, MAX_CONTEXT_SUMMARY_CHARS)
        .join("");
    }
  }
  if (
    typeof payload.conversation_id === "string" &&
    /^[A-Za-z0-9_-]{8,80}$/.test(payload.conversation_id.trim())
  ) {
    extras.conversation_id = payload.conversation_id.trim();
  }
  // 阶段三十：普通聊天只允许 chat；非法值交给后端按默认 chat 处理。
  if (payload.mode === "chat" || payload.mode === "agent") {
    extras.mode = payload.mode;
  }
  // 阶段二十六：模型模式/手动模型/是否允许降级。非法值不阻断聊天，交后端按默认模式处理。
  if (["manual", "default", "auto"].includes(payload.model_mode)) {
    extras.model_mode = payload.model_mode;
  }
  if (typeof payload.model_id === "string" && payload.model_id.trim()) {
    extras.model_id = payload.model_id.trim().slice(0, 80);
  }
  if (typeof payload.allow_model_fallback === "boolean") {
    extras.allow_model_fallback = payload.allow_model_fallback;
  }
  if (payload.memory_settings && typeof payload.memory_settings === "object" && !Array.isArray(payload.memory_settings)) {
    const settings = {};
    if (typeof payload.memory_settings.personalize === "boolean") {
      settings.personalize = payload.memory_settings.personalize;
    }
    if (["auto", "concise", "detailed", "teaching", "technical"].includes(payload.memory_settings.personalStyle)) {
      settings.personalStyle = payload.memory_settings.personalStyle;
    }
    if (Object.keys(settings).length) extras.memory_settings = settings;
  }
  return extras;
}

/** 阶段十：校验长文总结请求，正文只允许纯文本与少量章节结构。 */
function validateSummaryPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "请求参数必须是对象。";
  }
  const content = typeof payload.content === "string" ? payload.content : "";
  if (content.trim() === "") return "正文为空，无法进行长文总结。";
  if (countChars(content) > MAX_SUMMARY_CHARS) {
    return `正文超过 ${MAX_SUMMARY_CHARS} 字符，无法进行长文总结。`;
  }
  if (typeof payload.title !== "string" || countChars(payload.title) > 200) {
    return "标题不合法。";
  }
  if (SUMMARY_CONTENT_TYPES.indexOf(payload.content_type) === -1) {
    return "内容类型不合法。";
  }
  const sections = payload.sections;
  if (sections !== undefined) {
    if (!Array.isArray(sections) || sections.length > 40) {
      return "sections 必须是不超过 40 项的数组。";
    }
    for (let index = 0; index < sections.length; index += 1) {
      const item = sections[index];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return `第 ${index + 1} 个章节结构不合法。`;
      }
      if (typeof item.title !== "string" || item.title.trim() === "") {
        return `第 ${index + 1} 个章节缺少标题。`;
      }
      if (
        item.level !== undefined &&
        (!Number.isInteger(item.level) || item.level < 1 || item.level > 6)
      ) {
        return `第 ${index + 1} 个章节层级不合法。`;
      }
    }
  }
  return null;
}

/** 阶段十：校验长文总结响应，保证前端只拿到结构化摘要。 */
function validateSummaryResponse(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的结构不合法。");
  }
  const summary = data.summary;
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
    return failure("INVALID_RESPONSE", "Agent Core 没有返回长文总结。");
  }
  if (typeof summary.full_summary !== "string" || summary.full_summary.trim() === "") {
    return failure("INVALID_RESPONSE", "Agent Core 返回的长文总结为空。");
  }
  if (!summary.processing || typeof summary.processing !== "object") {
    return failure("INVALID_RESPONSE", "Agent Core 返回的处理状态缺失。");
  }
  if (typeof data.provider !== "string" || data.provider.trim() === "") {
    return failure("INVALID_RESPONSE", "Agent Core 返回的模型来源不合法。");
  }
  if (![1, 2, 3].includes(data.fallback_level)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的降级级别不合法。");
  }
  return { ok: true, data };
}

/** 校验后端响应，异常结构不返回给页面。 */
function validateChatResponse(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的结构不合法。");
  }
  if (typeof data.reply !== "string" || data.reply.trim() === "") {
    return failure("INVALID_RESPONSE", "Agent Core 返回了空回复。");
  }
  if (countChars(data.reply) > MAX_REPLY_CHARS) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的回复过长。");
  }
  if (!PET_STATES.includes(data.pet_state)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回了未知的桌宠姿态。");
  }
  if (typeof data.provider !== "string" || data.provider.trim() === "") {
    return failure("INVALID_RESPONSE", "Agent Core 返回的模型来源不合法。");
  }
  if (![1, 2, 3].includes(data.fallback_level)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的降级级别不合法。");
  }

  return {
    ok: true,
    data: withOptionalFields(data, {
      reply: data.reply.trim(),
      pet_state: data.pet_state,
      provider: data.provider.trim(),
      fallback_level: data.fallback_level,
    }),
  };
}

/**
 * 透传阶段八新增的可选字段（intent / metadata.request_id / usage）。
 * 旧后端只返回四个字段时保持原样，不补假数据。
 */
function withOptionalFields(data, payload) {
  if (INTENTS.includes(data.intent)) {
    payload.intent = data.intent;
  }

  if (
    typeof data.conversation_id === "string" &&
    /^[A-Za-z0-9_-]{8,80}$/.test(data.conversation_id)
  ) {
    payload.conversation_id = data.conversation_id;
  }
  if (data.context_info && typeof data.context_info === "object" && !Array.isArray(data.context_info)) {
    payload.context_info = data.context_info;
  }

  if (data.model_info && typeof data.model_info === "object" && !Array.isArray(data.model_info)) {
    const info = data.model_info;
    const modelInfo = {};
    if (["manual", "default", "auto"].includes(info.mode)) modelInfo.mode = info.mode;
    if (typeof info.task === "string") modelInfo.task = info.task.slice(0, 40);
    if (typeof info.task_label === "string") modelInfo.task_label = info.task_label.slice(0, 40);
    if (typeof info.selected_model_id === "string") modelInfo.selected_model_id = info.selected_model_id.slice(0, 80);
    if (typeof info.selected_model_label === "string") modelInfo.selected_model_label = info.selected_model_label.slice(0, 80);
    if (typeof info.reason === "string") modelInfo.reason = info.reason.slice(0, 300);
    if (typeof info.final_provider === "string") modelInfo.final_provider = info.final_provider.slice(0, 80);
    if (typeof info.fallback_used === "boolean") modelInfo.fallback_used = info.fallback_used;
    if (typeof info.fallback_allowed === "boolean") modelInfo.fallback_allowed = info.fallback_allowed;
    if (typeof info.requested_model_id === "string") modelInfo.requested_model_id = info.requested_model_id.slice(0, 80);
    if (Array.isArray(info.warnings)) {
      modelInfo.warnings = info.warnings.filter((item) => typeof item === "string").slice(0, 4).map((item) => item.slice(0, 160));
    }
    if (Object.keys(modelInfo).length) payload.model_info = modelInfo;
  }

  const requestId =
    data.metadata && typeof data.metadata.request_id === "string"
      ? data.metadata.request_id.trim()
      : "";
  if (requestId) {
    payload.metadata = { request_id: requestId.slice(0, REQUEST_ID_MAX_CHARS) };
  }

  if (data.usage && typeof data.usage === "object" && !Array.isArray(data.usage)) {
    payload.usage =
      data.usage.available === true
        ? {
            available: true,
            prompt_tokens: safeCount(data.usage.prompt_tokens),
            completion_tokens: safeCount(data.usage.completion_tokens),
            total_tokens: safeCount(data.usage.total_tokens),
          }
        : { available: false, reason: "unavailable" };
  }

  // 阶段十四：只透传结构化情绪/动作建议的标量字段；
  // 具体白名单仍由 emotion-controller 和 animation-controller 二次校验。
  if (data.emotion && typeof data.emotion === "object" && !Array.isArray(data.emotion)) {
    const emotion = {};
    if (typeof data.emotion.type === "string") emotion.type = data.emotion.type;
    if (Number.isFinite(Number(data.emotion.intensity))) {
      emotion.intensity = Number(data.emotion.intensity);
    }
    if (typeof data.emotion.reason === "string") emotion.reason = data.emotion.reason;
    if (typeof data.emotion.duration_ms !== "undefined") {
      emotion.duration_ms = Number(data.emotion.duration_ms);
    }
    payload.emotion = emotion;
  }
  if (data.action && typeof data.action === "object" && !Array.isArray(data.action)) {
    const action = {};
    if (typeof data.action.pose === "string") action.pose = data.action.pose;
    if (typeof data.action.animation === "string") action.animation = data.action.animation;
    if (Number.isFinite(Number(data.action.duration_ms))) {
      action.duration_ms = Number(data.action.duration_ms);
    }
    if (typeof data.action.interruptible === "boolean") {
      action.interruptible = data.action.interruptible;
    }
    payload.action = action;
  }

  return payload;
}

function safeCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * 请求 Agent Core。
 * 不在日志里输出 URL 参数、消息内容或错误堆栈。
 */
const LOCAL_TOKEN_KEY = "agentCorePairToken";

async function readLocalToken() {
  try {
    const stored = await chrome.storage.local.get(LOCAL_TOKEN_KEY);
    const token = stored?.[LOCAL_TOKEN_KEY];
    return typeof token === "string" && /^lks_[a-f0-9]{48,96}$/.test(token) ? token : "";
  } catch {
    return "";
  }
}

async function pairAgentCore() {
  try {
    const response = await fetch(`${API_BASE}/security/pair`, {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(5000),
    });
    const json = await response.json().catch(() => null);
    const token = json?.data?.token;
    if (!response.ok || typeof token !== "string" || !/^lks_[a-f0-9]{48,96}$/.test(token)) return "";
    await chrome.storage.local.set({ [LOCAL_TOKEN_KEY]: token });
    return token;
  } catch {
    return "";
  }
}

async function requestAgentCore({ requestId, path, method = "GET", body, timeoutMs }) {
  const controller = new AbortController();
  const entry = { controller, cancelled: false };
  activeRequests.set(requestId, entry);

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const makeInit = (token) => {
      const init = {
        method,
        signal: controller.signal,
        cache: "no-store",
        credentials: "omit",
      };
      const headers = {};
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      if (token) headers["X-LKS-Token"] = token;
      if (Object.keys(headers).length) init.headers = headers;
      return init;
    };

    let token = await readLocalToken();
    let response = null;
    const send = async (value) => {
      try {
        return { response: await fetch(`${API_BASE}${path}`, makeInit(value)), error: null };
      } catch (error) {
        return { response: null, error };
      }
    };
    let attempt = await send(token);
    response = attempt.response;
    // 网络层失败（含 CORS 拒绝：扩展尚未被本机服务信任时浏览器直接拦掉响应）与 401
    // 都重新配对一次再重试，避免“信任记录里只有别的扩展”导致永久 403。
    if (path !== "/security/pair" && (attempt.error || response?.status === 401)) {
      const fresh = await pairAgentCore();
      if (fresh) {
        token = fresh;
        attempt = await send(token);
        response = attempt.response;
      }
    }
    if (!response) {
      return failure("NETWORK_ERROR", "无法连接 Agent Core（可能未启动或来源未被允许）。", { cause: String(attempt.error && attempt.error.message || attempt.error) });
    }
    const raw = await response.text();

    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch (error) {
      json = null;
    }

    if (!response.ok) {
      const backendMessage =
        json && json.error && typeof json.error.message === "string"
          ? json.error.message
          : httpMessage(response.status);
      return failure("HTTP_ERROR", backendMessage, { status: response.status });
    }

    if (!json || typeof json !== "object") {
      return failure("INVALID_JSON", "Agent Core 返回了无法解析的内容。");
    }

    return { ok: true, data: json };
  } catch (error) {
    if (entry.cancelled) {
      return failure("REQUEST_CANCELLED", "请求已取消。");
    }
    if (timedOut) {
      return failure(
        "CLIENT_TIMEOUT",
        `请求超过 ${Math.round(timeoutMs / 1000)} 秒，AI 可能仍在处理，请不要立刻重复发送。`,
      );
    }
    return failure(
      "AGENT_CORE_OFFLINE",
      "刘看山暂时联系不上 AI 服务，请检查本地 Agent Core 是否已经启动。",
    );
  } finally {
    clearTimeout(timer);
    activeRequests.delete(requestId);
  }
}

/** 阶段二十三：模型管理接口统一解包；不把 apiKey 回传/写日志。 */
function normalizeModelResponse(result) {
  if (!result.ok) {
    return failure(result.error?.code || "MODEL_UNAVAILABLE", result.error?.message || "模型服务请求失败。");
  }
  const payload = result.data;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return failure("INVALID_RESPONSE", "模型服务返回结构不合法。");
  }
  if (payload.success === false) {
    return failure(
      payload.error?.code || "MODEL_UNAVAILABLE",
      payload.error?.message || "模型操作失败。",
    );
  }
  return { ok: true, data: payload.data ?? null };
}

async function handleModelList(requestId) {
  const result = await requestAgentCore({ requestId, path: "/models", method: "GET", timeoutMs: MODEL_LIST_TIMEOUT_MS });
  return normalizeModelResponse(result);
}

async function handleModelCreate(requestId, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const result = await requestAgentCore({
    requestId, path: "/models", method: "POST", timeoutMs: MODEL_MUTATE_TIMEOUT_MS, body,
  });
  return normalizeModelResponse(result);
}

async function handleModelUpdate(requestId, payload) {
  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  if (!/^[a-z][a-z0-9_-]{2,39}$/.test(id)) return failure("INVALID_PARAMS", "模型 ID 不合法。");
  const body = { ...(payload || {}) };
  delete body.id;
  const result = await requestAgentCore({
    requestId, path: `/models/${encodeURIComponent(id)}`, method: "PUT", timeoutMs: MODEL_MUTATE_TIMEOUT_MS, body,
  });
  return normalizeModelResponse(result);
}

async function handleModelDelete(requestId, payload) {
  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  if (!/^[a-z][a-z0-9_-]{2,39}$/.test(id)) return failure("INVALID_PARAMS", "模型 ID 不合法。");
  const result = await requestAgentCore({
    requestId,
    path: `/models/${encodeURIComponent(id)}`,
    method: "DELETE",
    timeoutMs: MODEL_MUTATE_TIMEOUT_MS,
    body: { fallbackDefault: typeof payload?.fallbackDefault === "string" ? payload.fallbackDefault : "glm" },
  });
  return normalizeModelResponse(result);
}

async function handleModelTest(requestId, payload) {
  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  if (!id) return failure("INVALID_PARAMS", "缺少模型 ID。");
  const result = await requestAgentCore({
    requestId, path: `/models/${encodeURIComponent(id)}/test`, method: "POST", timeoutMs: MODEL_TEST_TIMEOUT_MS, body: {},
  });
  return normalizeModelResponse(result);
}

async function handleModelTestDraft(requestId, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const result = await requestAgentCore({
    requestId, path: "/models/test", method: "POST", timeoutMs: MODEL_TEST_TIMEOUT_MS, body,
  });
  return normalizeModelResponse(result);
}

async function handleModelDefault(requestId, payload) {
  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  if (!id) return failure("INVALID_PARAMS", "缺少模型 ID。");
  const result = await requestAgentCore({
    requestId, path: `/models/${encodeURIComponent(id)}/default`, method: "POST", timeoutMs: MODEL_MUTATE_TIMEOUT_MS, body: {},
  });
  return normalizeModelResponse(result);
}

async function handleModelEnable(requestId, payload) {
  const id = typeof payload?.id === "string" ? payload.id.trim() : "";
  if (!id) return failure("INVALID_PARAMS", "缺少模型 ID。");
  const suffix = payload?.enabled === false ? "disable" : "enable";
  const result = await requestAgentCore({
    requestId, path: `/models/${encodeURIComponent(id)}/${suffix}`, method: "POST", timeoutMs: MODEL_MUTATE_TIMEOUT_MS, body: {},
  });
  return normalizeModelResponse(result);
}

async function handleWorkspaceStatus(requestId) {
  const result = await requestAgentCore({
    requestId, path: "/workspace/status", method: "GET", timeoutMs: MODEL_LIST_TIMEOUT_MS,
  });
  return normalizeModelResponse(result);
}

async function handleModelGlmKey(requestId, payload) {
  const key = typeof payload?.apiKey === "string" ? payload.apiKey.trim() : "";
  if (key.length < 8 || key.length > 4096) return failure("INVALID_API_KEY", "请填写有效的 GLM API Key。");
  const result = await requestAgentCore({
    requestId, path: "/models/glm-key", method: "POST", timeoutMs: MODEL_TEST_TIMEOUT_MS, body: { apiKey: key },
  });
  return normalizeModelResponse(result);
}

async function handleModelGlmKeyDelete(requestId) {
  const result = await requestAgentCore({
    requestId, path: "/models/glm-key", method: "DELETE", timeoutMs: MODEL_MUTATE_TIMEOUT_MS, body: {},
  });
  return normalizeModelResponse(result);
}

async function handleZhihuAssistantStatus(requestId) {
  const result = await requestAgentCore({
    requestId, path: "/zhihu/assistant", method: "GET", timeoutMs: MODEL_LIST_TIMEOUT_MS,
  });
  return normalizeModelResponse(result);
}

async function handleZhihuAssistantSave(requestId, payload) {
  const body = {};
  if (typeof payload?.accessSecret === "string" && payload.accessSecret.trim()) {
    const secret = payload.accessSecret.trim();
    if (secret.length < 8 || secret.length > 4096) return failure("INVALID_API_KEY", "请填写有效的知乎直答密钥。");
    body.accessSecret = secret;
  }
  if (typeof payload?.enabled === "boolean") body.enabled = payload.enabled;
  if (!body.accessSecret && body.enabled === undefined) return failure("INVALID_PARAMS", "没有需要保存的配置。");
  const result = await requestAgentCore({
    requestId, path: "/zhihu/assistant", method: "POST", timeoutMs: MODEL_TEST_TIMEOUT_MS, body,
  });
  return normalizeModelResponse(result);
}

async function handleZhihuAssistantTest(requestId) {
  const result = await requestAgentCore({
    requestId, path: "/zhihu/assistant/test", method: "POST", timeoutMs: MODEL_TEST_TIMEOUT_MS, body: {},
  });
  return normalizeModelResponse(result);
}

async function handleModelRoutingGet(requestId) {
  const result = await requestAgentCore({
    requestId, path: "/models/routing", method: "GET", timeoutMs: MODEL_LIST_TIMEOUT_MS,
  });
  return normalizeModelResponse(result);
}

async function handleModelRoutingSave(requestId, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  if (!["manual", "default", "auto"].includes(body.mode)) {
    return failure("INVALID_PARAMS", "调度模式必须是 manual/default/auto。");
  }
  if (body.mode === "manual" && !body.manualModelId) {
    return failure("INVALID_PARAMS", "手动模式需要选择模型。");
  }
  const result = await requestAgentCore({
    requestId, path: "/models/routing", method: "PUT", timeoutMs: MODEL_MUTATE_TIMEOUT_MS, body,
  });
  return normalizeModelResponse(result);
}

const SECURITY_TIMEOUT_MS = 30000;
const BACKUP_TIMEOUT_MS = 180000;

async function handleSecurityStatus(requestId) {
  const result = await requestAgentCore({ requestId, path: "/security/status", method: "GET", timeoutMs: SECURITY_TIMEOUT_MS });
  return normalizeModelResponse(result);
}

async function handleSecurityBackupList(requestId) {
  const result = await requestAgentCore({ requestId, path: "/security/backups", method: "GET", timeoutMs: SECURITY_TIMEOUT_MS });
  return normalizeModelResponse(result);
}

async function handleSecurityBackupCreate(requestId, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const result = await requestAgentCore({ requestId, path: "/security/backup", method: "POST", timeoutMs: BACKUP_TIMEOUT_MS, body });
  return normalizeModelResponse(result);
}

async function handleSecurityBackupInspect(requestId, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const id = encodeURIComponent(String(body.id || ""));
  const result = await requestAgentCore({
    requestId,
    path: `/security/backups/${id}/inspect`,
    method: "POST",
    timeoutMs: SECURITY_TIMEOUT_MS,
    body: { password: body.password },
  });
  return normalizeModelResponse(result);
}

async function handleSecurityBackupRestore(requestId, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const id = encodeURIComponent(String(body.id || ""));
  const result = await requestAgentCore({
    requestId,
    path: `/security/backups/${id}/restore`,
    method: "POST",
    timeoutMs: BACKUP_TIMEOUT_MS,
    body: { password: body.password },
  });
  return normalizeModelResponse(result);
}

async function handleSecurityBackupDelete(requestId, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const id = encodeURIComponent(String(body.id || ""));
  const result = await requestAgentCore({
    requestId,
    path: `/security/backups/${id}`,
    method: "DELETE",
    timeoutMs: SECURITY_TIMEOUT_MS,
  });
  return normalizeModelResponse(result);
}

async function handleHealth(requestId) {
  const result = await requestAgentCore({
    requestId,
    path: "/health",
    method: "GET",
    timeoutMs: HEALTH_TIMEOUT_MS,
  });
  if (!result.ok) return result;
  if (!result.data || result.data.ok !== true) {
    return failure("INVALID_RESPONSE", "Agent Core 健康检查返回异常。");
  }
  // 阶段四十二：保留分层健康字段（配置/Provider/连接测试），
  // 让前端能区分“已连接但模型未配置/冷却中”，而不是一律显示已连接。
  return { ok: true, data: result.data };
}

async function handleChat(requestId, payload) {
  const payloadError = validateChatPayload(payload);
  if (payloadError) {
    return failure("INVALID_PARAMS", payloadError);
  }

  const result = await requestAgentCore({
    requestId,
    path: "/chat",
    method: "POST",
    timeoutMs: CHAT_TIMEOUT_MS,
    body: {
      scene: payload.scene.trim(),
      messages: payload.messages.map((item) => ({
        role: item.role,
        content: item.content,
      })),
      ...normalizeChatExtras(payload),
      // 阶段八：带上请求标识与稳定的本地会话标识。
      // session_id 只用于后端短时去重，不包含任何聊天内容。
      request_id: requestId,
      session_id: AGENT_SESSION_ID,
    },
  });

  if (!result.ok) return result;
  return validateChatResponse(result.data);
}

function validateMemoryAnalyzePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "请求参数必须是对象。";
  }
  const text = typeof payload.text === "string" ? payload.text.trim() : "";
  if (!text) return "消息内容不能为空。";
  if (countChars(text) > MAX_MEMORY_ANALYZE_TEXT) return "消息内容过长。";
  if (payload.recent_messages !== undefined && !Array.isArray(payload.recent_messages)) {
    return "recent_messages 必须是数组。";
  }
  if (payload.memories !== undefined && !Array.isArray(payload.memories)) {
    return "memories 必须是数组。";
  }
  return null;
}

async function handleMemoryAnalyze(requestId, payload) {
  const payloadError = validateMemoryAnalyzePayload(payload);
  if (payloadError) return failure("INVALID_PARAMS", payloadError);

  const recentMessages = Array.isArray(payload.recent_messages)
    ? payload.recent_messages
        .filter((item) => item && (item.role === "user" || item.role === "assistant"))
        .slice(-6)
        .map((item) => ({
          role: item.role,
          content: String(item.content || "").trim().slice(0, 500),
        }))
        .filter((item) => item.content)
    : [];
  const memories = Array.isArray(payload.memories)
    ? payload.memories
        .filter(
          (item) =>
            item &&
            typeof item.id === "string" &&
            item.id &&
            MEMORY_ANALYZE_CATEGORIES.includes(item.category) &&
            typeof item.content === "string" &&
            item.content.trim()
        )
        .slice(0, 10)
        .map((item) => ({
          id: item.id.slice(0, 80),
          category: item.category,
          content: item.content.trim().slice(0, 220),
          summary: String(item.summary || "").trim().slice(0, 80),
        }))
    : [];

  const result = await requestAgentCore({
    requestId,
    path: "/memory/analyze",
    method: "POST",
    timeoutMs: MEMORY_ANALYZE_TIMEOUT_MS,
    body: {
      text: payload.text,
      recent_messages: recentMessages,
      memories,
      request_id: requestId,
      session_id: AGENT_SESSION_ID,
    },
  });

  if (!result.ok) return result;
  const data = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的结构不合法。");
  }
  if (data.ok === false) {
    return failure(
      data.code === "SEMANTIC_TIMEOUT" ? "SEMANTIC_TIMEOUT" : "SEMANTIC_UNAVAILABLE",
      data.message || "语义记忆服务暂时不可用。",
    );
  }
  return {
    ok: true,
    candidates: Array.isArray(data.candidates) ? data.candidates : [],
    updates: Array.isArray(data.updates) ? data.updates : [],
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
    source: data.source === "semantic_model" ? "semantic_model" : "fallback",
    usage: data.usage || null,
  };
}

function validateLearnPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "请求参数必须是对象。";
  }
  if (!LEARNING_ACTIONS.includes(payload.action)) return "未知的学习动作。";
  const question = typeof payload.question === "string" ? payload.question.trim() : "";
  const context = typeof payload.context === "string" ? payload.context.trim() : "";
  const topic = typeof payload.topic === "string" ? payload.topic.trim() : "";
  if (!question && !context && !topic) return "请先填写学习问题或材料。";
  if (countChars(question) > 1200) return "学习问题过长。";
  if (countChars(context) > 3000) return "学习材料过长。";
  if (payload.answer !== undefined && typeof payload.answer !== "string") {
    return "答案必须是文本。";
  }
  if (payload.evidence !== undefined && !Array.isArray(payload.evidence)) {
    return "证据必须是数组。";
  }
  return null;
}

async function handleLearn(requestId, payload) {
  const payloadError = validateLearnPayload(payload);
  if (payloadError) return failure("INVALID_PARAMS", payloadError);

  const clean = {
    action: payload.action,
    mode: String(payload.mode || "").slice(0, 20),
    subject: LEARNING_SUBJECTS.includes(payload.subject) ? payload.subject : "other",
    level: LEARNING_LEVELS.includes(payload.level) ? payload.level : "L2",
    topic: String(payload.topic || "").trim().slice(0, 120),
    question: String(payload.question || "").trim().slice(0, 1200),
    context: String(payload.context || "").trim().slice(0, 3000),
    answer: String(payload.answer || "").trim().slice(0, 1600),
    evidence: (Array.isArray(payload.evidence) ? payload.evidence : [])
      .map((item) => String(item || "").trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 8),
    history: (Array.isArray(payload.history) ? payload.history : [])
      .filter((item) => item && (item.role === "user" || item.role === "assistant"))
      .slice(-6)
      .map((item) => ({
        role: item.role,
        content: String(item.content || "").trim().slice(0, 600),
      }))
      .filter((item) => item.content),
    existing_tasks: (Array.isArray(payload.existing_tasks) ? payload.existing_tasks : [])
      .map((item) => ({ text: String((item && item.text) || item || "").trim().slice(0, 120) }))
      .filter((item) => item.text)
      .slice(0, 20),
  };

  const result = await requestAgentCore({
    requestId,
    path: "/learn",
    method: "POST",
    timeoutMs: LEARNING_TIMEOUT_MS,
    body: { ...clean, request_id: requestId, session_id: AGENT_SESSION_ID },
  });
  if (!result.ok) return result;
  const data = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的结构不合法。");
  }
  if (data.ok === false) {
    return failure(
      data.code === "LEARNING_TIMEOUT" ? "LEARNING_TIMEOUT" : "LEARNING_UNAVAILABLE",
      data.message || "学习助手暂时不可用。",
    );
  }
  if (!data.result || typeof data.result !== "object" || Array.isArray(data.result)) {
    return failure("INVALID_RESPONSE", "学习结果结构不合法。");
  }
  return {
    ok: true,
    action: data.action || clean.action,
    result: data.result,
    provider: ["glm", "zhihu", "local"].includes(data.provider) ? data.provider : "local",
    fallback_level: Number.isInteger(data.fallback_level) ? data.fallback_level : 3,
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
    duration_ms: Number.isFinite(data.duration_ms) ? data.duration_ms : null,
    usage: data.usage || null,
  };
}

function cleanAgentText(value, max) {
  if (typeof value !== "string") return "";
  return Array.from(value.replace(/[\u0000-\u001f\u007f]/g, " ").trim())
    .slice(0, max)
    .join("");
}

function validateAgentStartPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "请求参数必须是对象。";
  }
  const goal = typeof payload.goal === "string" ? payload.goal.trim() : "";
  if (!goal) return "goal 不能为空。";
  if (countChars(goal) > AGENT_MAX_GOAL_CHARS) {
    return `goal 不能超过 ${AGENT_MAX_GOAL_CHARS} 个字符。`;
  }
  if (payload.context !== undefined && (typeof payload.context !== "object" || payload.context === null || Array.isArray(payload.context))) {
    return "context 必须是对象。";
  }
  return null;
}

function normalizeAgentContext(raw) {
  const context = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const tasks = Array.isArray(context.tasks)
    ? context.tasks.slice(-20).map((task) => ({
        id: cleanAgentText(task?.id, 80),
        text: cleanAgentText(task?.text, 120),
        done: Boolean(task?.done),
        subject: cleanAgentText(task?.subject, 30),
        topic: cleanAgentText(task?.topic, 50),
        estimated_minutes: Number(task?.estimated_minutes) || 0,
      }))
    : [];
  const memories = Array.isArray(context.memories)
    ? context.memories.slice(0, 6).map((memory) => ({
        category: cleanAgentText(memory?.category, 30) || "preference",
        content: cleanAgentText(memory?.content, 220),
      })).filter((memory) => memory.content)
    : [];
  const history = Array.isArray(context.history)
    ? context.history.slice(-8).map((item) => ({
        role: item?.role === "assistant" ? "assistant" : "user",
        content: cleanAgentText(item?.content, 1200),
      })).filter((item) => item.content)
    : [];
  let page = null;
  if (context.page && typeof context.page === "object" && !Array.isArray(context.page)) {
    const content = cleanAgentText(context.page.content, 6000);
    if (content) {
      page = {
        title: cleanAgentText(context.page.title, 180),
        url: cleanAgentText(context.page.url, 500),
        content_type: cleanAgentText(context.page.content_type || context.page.contentType, 30),
        content,
      };
    }
  }
  return { tasks, memories, history, page };
}

function normalizeAgentTask(task) {
  if (!task || typeof task !== "object" || Array.isArray(task)) return null;
  if (typeof task.id !== "string" || !task.id) return null;
  if (typeof task.status !== "string" || !task.status) return null;
  return {
    id: task.id,
    goal: typeof task.goal === "string" ? task.goal : "",
    kind: typeof task.kind === "string" ? task.kind : "",
    status: task.status,
    created_at: task.created_at || "",
    updated_at: task.updated_at || "",
    finished_at: task.finished_at || "",
    current_step: task.current_step || "",
    plan_source: task.plan_source || "",
    plan: Array.isArray(task.plan) ? task.plan : [],
    steps: Array.isArray(task.steps)
      ? task.steps.map((step) => ({
          id: String(step?.id || ""),
          title: String(step?.title || ""),
          tool: step?.tool || null,
          status: String(step?.status || "pending"),
          depends_on: Array.isArray(step?.depends_on) ? step.depends_on.slice(0, 12).map(String) : [],
          blocked_reason: String(step?.blocked_reason || ""),
          summary: String(step?.summary || ""),
          error: String(step?.error || ""),
        }))
      : [],
    sources: Array.isArray(task.sources) ? task.sources.slice(0, 6) : [],
    evaluation: task.evaluation || null,
    reply: typeof task.reply === "string" ? task.reply : "",
    provider: typeof task.provider === "string" ? task.provider : "",
    fallback_level: Number.isInteger(task.fallback_level) ? task.fallback_level : 0,
    error: task.error && typeof task.error === "object" ? task.error : null,
  };
}

async function handleAgentRun(requestId, payload) {
  const payloadError = validateAgentStartPayload(payload);
  if (payloadError) return failure("INVALID_PARAMS", payloadError);
  const result = await requestAgentCore({
    requestId,
    path: "/agent/run",
    method: "POST",
    timeoutMs: AGENT_START_TIMEOUT_MS,
    body: {
      mode: payload.mode === "chat" ? "chat" : "agent",
      goal: payload.goal.trim(),
      context: normalizeAgentContext(payload.context),
      request_id: requestId,
      session_id: AGENT_SESSION_ID,
    },
  });
  if (!result.ok) return result;
  const data = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的结构不合法。");
  }
  if (data.ok === false) {
    return failure(
      typeof data.code === "string" ? data.code : "AGENT_UNAVAILABLE",
      data.message || "Agent 任务没有启动。",
    );
  }
  const task = normalizeAgentTask(data.task);
  if (!task) return failure("INVALID_RESPONSE", "Agent 任务结构不合法。");
  return { ok: true, task };
}

async function handleAgentTask(requestId, payload) {
  const taskId = typeof payload?.task_id === "string" ? payload.task_id.trim() : "";
  if (!taskId || taskId.length > 80) return failure("INVALID_PARAMS", "缺少任务 id。");
  const result = await requestAgentCore({
    requestId,
    path: `/agent/tasks/${encodeURIComponent(taskId)}`,
    method: "GET",
    timeoutMs: AGENT_STATUS_TIMEOUT_MS,
  });
  if (!result.ok) return result;
  const data = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的结构不合法。");
  }
  const task = normalizeAgentTask(data.task);
  if (!task) return failure("INVALID_RESPONSE", "Agent 任务结构不合法。");
  return { ok: true, task };
}

async function handleAgentList(requestId) {
  const result = await requestAgentCore({ requestId, path: "/agent/tasks", method: "GET", timeoutMs: AGENT_STATUS_TIMEOUT_MS });
  if (!result.ok) return result;
  const rows = Array.isArray(result.data?.tasks) ? result.data.tasks : [];
  return { ok: true, tasks: rows.slice(0, 100).map(normalizeAgentTask).filter(Boolean) };
}

async function handleAgentControl(requestId, payload, action) {
  const taskId = typeof payload?.task_id === "string" ? payload.task_id.trim() : "";
  if (!taskId || taskId.length > 80) return failure("INVALID_PARAMS", "缺少任务 id。");
  const result = await requestAgentCore({
    requestId,
    path: `/agent/tasks/${encodeURIComponent(taskId)}/${action}`,
    method: "POST",
    timeoutMs: AGENT_STATUS_TIMEOUT_MS,
  });
  if (!result.ok) return result;
  const task = normalizeAgentTask(result.data?.task);
  if (!task) return failure("INVALID_RESPONSE", "Agent 任务结构不合法。");
  return { ok: true, task };
}

async function handleAgentCancel(requestId, payload) {
  const taskId = typeof payload?.task_id === "string" ? payload.task_id.trim() : "";
  if (!taskId || taskId.length > 80) return failure("INVALID_PARAMS", "缺少任务 id。");
  const result = await requestAgentCore({
    requestId,
    path: `/agent/tasks/${encodeURIComponent(taskId)}/cancel`,
    method: "POST",
    timeoutMs: AGENT_STATUS_TIMEOUT_MS,
  });
  if (!result.ok) return result;
  const data = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return failure("INVALID_RESPONSE", "Agent Core 返回的结构不合法。");
  }
  const task = normalizeAgentTask(data.task);
  if (!task) return failure("INVALID_RESPONSE", "Agent 任务结构不合法。");
  return { ok: true, task };
}

async function handleSummary(requestId, payload) {
  const payloadError = validateSummaryPayload(payload);
  if (payloadError) {
    return failure("INVALID_PARAMS", payloadError);
  }

  const sections = Array.isArray(payload.sections)
    ? payload.sections.map((item) => ({
        title: item.title.trim().slice(0, 120),
        level: Number.isInteger(item.level) ? item.level : 1,
      }))
    : [];

  const result = await requestAgentCore({
    requestId,
    path: "/summary",
    method: "POST",
    timeoutMs: SUMMARY_TIMEOUT_MS,
    body: {
      title: payload.title.trim().slice(0, 200),
      content_type: payload.content_type,
      content: payload.content,
      sections,
      is_truncated: Boolean(payload.is_truncated),
      request_id: requestId,
      session_id: AGENT_SESSION_ID,
    },
  });

  if (!result.ok) return result;
  return validateSummaryResponse(result.data);
}


async function handleReading(requestId, payload) {
  if (!payload || typeof payload !== "object") return failure("INVALID_PARAMS", "缺少阅读请求内容。");
  const content = typeof payload.content === "string" ? payload.content : "";
  if (content.trim().length < 10) return failure("INVALID_PARAMS", "没有可分析的正文。");
  if (countChars(content) > MAX_READING_CHARS) return failure("INVALID_PARAMS", "正文过长，请缩小分析范围。");
  const sections = Array.isArray(payload.sections) ? payload.sections.slice(0, 60).map((item) => ({
    title: String(item?.title || "").slice(0, 160),
    level: Number.isInteger(item?.level) ? item.level : 1,
    char_start: Number.isInteger(item?.char_start) ? item.char_start : 0,
    char_end: Number.isInteger(item?.char_end) ? item.char_end : 0,
  })) : [];
  const body = {
    title: String(payload.title || "").slice(0, 240),
    url: String(payload.url || "").slice(0, 2000),
    site: String(payload.site || "").slice(0, 120),
    author: String(payload.author || "").slice(0, 120),
    publish_time: String(payload.publish_time || "").slice(0, 80),
    content,
    content_type: String(payload.content_type || "article").slice(0, 40),
    content_hash: String(payload.content_hash || "").slice(0, 40),
    sections,
    mode: String(payload.mode || "standard").slice(0, 30),
    action: String(payload.action || "analyze").slice(0, 20),
    question: String(payload.question || "").slice(0, 2000),
    study_kind: String(payload.study_kind || "").slice(0, 30),
    history: Array.isArray(payload.history) ? payload.history.slice(-6).map((item) => ({
      role: item?.role === "assistant" ? "assistant" : "user",
      content: String(item?.content || "").slice(0, 3000),
    })) : [],
    model_mode: String(payload.model_mode || "").slice(0, 20),
    model_id: String(payload.model_id || "").slice(0, 80),
    allow_model_fallback: payload.allow_model_fallback !== false,
  };
  const result = await requestAgentCore({ requestId, path: "/reading", method: "POST", timeoutMs: READING_TIMEOUT_MS, body });
  if (!result.ok) return result;
  const data = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return failure("INVALID_RESPONSE", "阅读分析返回结构不合法。");
  return { ok: true, data };
}


const RESEARCH_TIMEOUT_MS = 30000;

function unwrapResearchResult(result) {
  if (!result || result.ok !== true) return result || failure("RESEARCH_UNAVAILABLE", "研究任务暂时不可用。");
  const payload = result.data;
  if (payload && payload.success === true) return { ok: true, data: payload.data };
  if (payload && payload.success === false && payload.error) {
    return failure(payload.error.code || "RESEARCH_ERROR", payload.error.message || "研究任务失败。");
  }
  return failure("RESEARCH_BAD_RESPONSE", "研究任务返回结构不合法。");
}

async function handleResearch(requestId, payload = {}, action) {
  const taskId = String(payload.taskId || "").trim();
  if (action !== "research-create" && action !== "research-list" && action !== "research-changes" && !taskId) {
    return failure("INVALID_PARAMS", "缺少研究任务 ID。");
  }
  const routes = {
    "research-create": { path: "/research/tasks", method: "POST", body: { query: String(payload.query || "").slice(0, 2000), maxSources: Math.min(40, Math.max(3, Number(payload.maxSources) || 6)) } },
    "research-list": { path: "/research/tasks", method: "GET" },
    // 阶段四十七：增量事件（sequence 由前端带上）。
    "research-changes": {
      path: `/research/changes?since=${Math.max(0, Number(payload?.since) || 0)}&taskId=${encodeURIComponent(String(payload?.taskId || ""))}&limit=${Math.min(1000, Math.max(1, Number(payload?.limit) || 200))}`,
      method: "GET",
    },
    "research-get": { path: `/research/tasks/${encodeURIComponent(taskId)}`, method: "GET" },
    "research-decompose": { path: `/research/tasks/${encodeURIComponent(taskId)}/decompose`, method: "POST", body: {} },
    "research-plan": { path: `/research/tasks/${encodeURIComponent(taskId)}/plan`, method: "POST", body: { confirmationMode: payload.confirmationMode === "auto" ? "auto" : "confirm" } },
    "research-start": { path: `/research/tasks/${encodeURIComponent(taskId)}/start`, method: "POST", body: {} },
    "research-pause": { path: `/research/tasks/${encodeURIComponent(taskId)}/pause`, method: "POST", body: {} },
    "research-resume": { path: `/research/tasks/${encodeURIComponent(taskId)}/resume`, method: "POST", body: {} },
    "research-cancel": { path: `/research/tasks/${encodeURIComponent(taskId)}/cancel`, method: "POST", body: {} },
    "research-delete": { path: `/research/tasks/${encodeURIComponent(taskId)}`, method: "DELETE", body: {} },
    "research-report-meta": { path: `/research/tasks/${encodeURIComponent(taskId)}/report-meta`, method: "PATCH", body: payload.report && typeof payload.report === "object" ? payload.report : {} },
  };
  const route = routes[action];
  if (!route) return failure("UNKNOWN_ACTION", "未知研究操作。");
  const result = await requestAgentCore({
    requestId,
    path: route.path,
    method: route.method,
    body: route.body,
    timeoutMs: RESEARCH_TIMEOUT_MS,
  });
  return unwrapResearchResult(result);
}

const ZHIHU_TIMEOUT_MS = 35000;

function unwrapZhihuResult(result, fallbackMessage) {
  if (!result || result.ok !== true) {
    return result || failure("ZHIHU_UNAVAILABLE", fallbackMessage || "知乎能力暂时不可用。");
  }
  const payload = result.data;
  if (payload && payload.success === true && payload.data && typeof payload.data === "object") {
    return { ok: true, data: payload.data };
  }
  if (payload && payload.success === false && payload.error) {
    return failure(payload.error.code || "ZHIHU_ERROR", payload.error.message || "知乎能力调用失败。");
  }
  return failure("ZHIHU_BAD_RESPONSE", "知乎能力返回结构不合法。");
}

async function handleKBRequest(requestId, payload = {}) {
  const route = String(payload.path || "");
  const method = String(payload.method || "GET").toUpperCase();
  if (!/^\/(?:kb|research\/tasks\/[a-z0-9_-]+\/deposit)[a-z0-9/_?&=.%\[\]-]*$/i.test(route)) return failure("INVALID_PARAMS", "知识库请求路径不合法。");
  if (!["GET", "POST", "PUT", "DELETE"].includes(method)) return failure("INVALID_PARAMS", "知识库请求方法不合法。");
  const result = await requestAgentCore({
    requestId, path: route, method, timeoutMs: 20000,
    body: method === "GET" ? undefined : (payload.body && typeof payload.body === "object" ? payload.body : {}),
  });
  if (result && result.ok === true && result.data && result.data.success === true) return { ok: true, data: result.data.data };
  return failure(result?.data?.error?.code || "KB_UNAVAILABLE", result?.data?.error?.message || result?.error?.message || "个人知识库暂时不可用。");
}

async function handleLearningRequest(requestId, payload = {}) {
  const route = String(payload.path || "");
  const method = String(payload.method || "GET").toUpperCase();
  if (!/^\/learning[a-z0-9/_?&=.%\[\]-]*$/i.test(route)) return failure("INVALID_PARAMS", "学习请求路径不合法。");
  if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) return failure("INVALID_PARAMS", "学习请求方法不合法。");
  const result = await requestAgentCore({
    requestId, path: route, method, timeoutMs: 20000,
    body: method === "GET" ? undefined : (payload.body && typeof payload.body === "object" ? payload.body : {}),
  });
  if (result && result.ok === true && result.data && result.data.success === true) return { ok: true, data: result.data.data };
  return failure(result?.data?.error?.code || "LEARNING_UNAVAILABLE", result?.data?.error?.message || result?.error?.message || "学习服务暂时不可用。");
}

async function handleKnowledgeAnalyze(requestId, payload = {}) {
  const content = String(payload.content || "").trim();
  if (!content) return failure("INVALID_PARAMS", "缺少分析正文。");
  const result = await requestAgentCore({
    requestId, path: "/knowledge/analyze", method: "POST", timeoutMs: KNOWLEDGE_TIMEOUT_MS,
    body: {
      content: content.slice(0, 20000),
      content_id: String(payload.content_id || "").slice(0, 120),
      title: String(payload.title || "").slice(0, 240),
      author: String(payload.author || "").slice(0, 120),
      url: String(payload.url || "").slice(0, 2000),
      content_type: String(payload.content_type || "generic_text").slice(0, 40),
      sections: Array.isArray(payload.sections) ? payload.sections.slice(0, 40) : [],
      model_mode: payload.model_mode,
      model_id: payload.model_id,
    },
  });
  if (result && result.ok === true && result.data && result.data.success === true) return { ok: true, data: result.data.data };
  return failure(result?.data?.error?.code || "KNOWLEDGE_UNAVAILABLE", result?.data?.error?.message || result?.error?.message || "知识分析暂时不可用。");
}

async function handleKnowledgeMulti(requestId, payload = {}, mode) {
  const urls = Array.isArray(payload.urls) ? payload.urls.slice(0, 5) : [];
  const sources = Array.isArray(payload.sources) ? payload.sources.slice(0, 5) : [];
  if (!urls.length && !sources.length) return failure("INVALID_PARAMS", "请选择需要分析的内容。");
  const result = await requestAgentCore({
    requestId, path: `/knowledge/${mode}`, method: "POST", timeoutMs: KNOWLEDGE_TIMEOUT_MS,
    body: {
      urls, sources,
      title: String(payload.title || "").slice(0, 240),
      question: String(payload.question || "").slice(0, 500),
      model_mode: payload.model_mode, model_id: payload.model_id,
    },
  });
  if (result && result.ok === true && result.data && result.data.success === true) return { ok: true, data: result.data.data };
  return failure(result?.data?.error?.code || "KNOWLEDGE_UNAVAILABLE", result?.data?.error?.message || result?.error?.message || "知识比较暂时不可用。");
}

async function handleZhihuSearch(requestId, payload = {}) {
  const q = String(payload.query || "").trim();
  if (!q) return failure("INVALID_PARAMS", "请输入知乎搜索关键词。");
  const count = Math.max(1, Math.min(8, Number(payload.count) || 5));
  const result = await requestAgentCore({
    requestId,
    path: `/zhihu/search?q=${encodeURIComponent(q.slice(0, 200))}&count=${count}`,
    timeoutMs: ZHIHU_TIMEOUT_MS,
  });
  return unwrapZhihuResult(result, "知乎搜索暂时不可用。");
}

async function handleZhihuHot(requestId, payload = {}) {
  const limit = Math.max(1, Math.min(20, Number(payload.limit) || 10));
  const result = await requestAgentCore({
    requestId,
    path: `/zhihu/hot?limit=${limit}`,
    timeoutMs: ZHIHU_TIMEOUT_MS,
  });
  return unwrapZhihuResult(result, "知乎热榜暂时不可用。");
}

async function handleZhihuResolve(requestId, payload = {}) {
  const url = String(payload.url || "").trim();
  if (!url) return failure("INVALID_PARAMS", "缺少知乎链接。");
  const result = await requestAgentCore({
    requestId,
    path: `/zhihu/resolve?url=${encodeURIComponent(url.slice(0, 2000))}`,
    timeoutMs: 10000,
  });
  return unwrapZhihuResult(result, "无法解析知乎链接。");
}

async function handleZhihuContent(requestId, payload = {}) {
  const url = String(payload.url || "").trim();
  if (!url) return failure("INVALID_PARAMS", "缺少知乎链接。");
  const result = await requestAgentCore({
    requestId,
    path: `/zhihu/content?url=${encodeURIComponent(url.slice(0, 2000))}`,
    timeoutMs: 15000,
  });
  return unwrapZhihuResult(result, "知乎内容暂时不可用。");
}

async function handleZhihuCache(requestId, payload = {}) {
  if (!payload || typeof payload !== "object" || !payload.url || !payload.content) {
    return failure("INVALID_PARAMS", "缺少页面 URL 或正文。");
  }
  const result = await requestAgentCore({
    requestId,
    path: "/zhihu/cache",
    method: "POST",
    timeoutMs: 15000,
    body: {
      url: String(payload.url).slice(0, 2000),
      title: String(payload.title || "").slice(0, 240),
      author: String(payload.author || "").slice(0, 120),
      content: String(payload.content).slice(0, 200000),
      content_type: String(payload.content_type || payload.contentType || "unknown").slice(0, 40),
      selected_text: Boolean(payload.selected_text),
      sections: Array.isArray(payload.sections) ? payload.sections.slice(0, 60) : [],
    },
  });
  return unwrapZhihuResult(result, "页面内容缓存失败。");
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !Number.isInteger(tab.id) || !/^https?:/i.test(tab.url || "")) return;
  try {
    const manifest = chrome.runtime.getManifest();
    const script = manifest.content_scripts && manifest.content_scripts[0];
    if (!script) return;
    const already = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => Boolean(window.__lksPetInjected),
    });
    if (already && already[0] && already[0].result) return;
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: script.js });
    if (Array.isArray(script.css) && script.css.length) {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: script.css });
    }
  } catch (error) {
    console.warn("[刘看山] 当前页面无法注入桌宠：", error && error.message);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object" || typeof message.type !== "string") {
    return false;
  }

  // 只接受本扩展 content script 发来的消息；不开放 externally_connectable。
  if (message.type === CANCEL_TYPE) {
    const requestId = typeof message.requestId === "string" ? message.requestId : "";
    const entry = activeRequests.get(requestId);
    if (entry) {
      entry.cancelled = true;
      entry.controller.abort();
    }
    try {
      sendResponse({ ok: true, data: { cancelled: Boolean(entry) } });
    } catch (error) {
      /* 端口可能已关闭 */
    }
    return false;
  }

  if (message.type !== REQUEST_TYPE) {
    return false;
  }

  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  if (!requestId) {
    sendResponse(failure("INVALID_PARAMS", "缺少 requestId。"));
    return false;
  }

  const respond = (result) => {
    try {
      sendResponse(result);
    } catch (error) {
      /* content script 所在标签页可能已关闭 */
    }
  };

  if (message.action === "health") {
    handleHealth(requestId).then(respond);
    return true;
  }

  if (message.action === "chat") {
    handleChat(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "summary") {
    handleSummary(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "memory-analyze") {
    handleMemoryAnalyze(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "learn") {
    handleLearn(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "reading") {
    handleReading(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "zhihu-search") {
    handleZhihuSearch(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "zhihu-hot") {
    handleZhihuHot(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "zhihu-resolve") {
    handleZhihuResolve(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "zhihu-content") {
    handleZhihuContent(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "zhihu-cache") {
    handleZhihuCache(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "kb-request") {
    handleKBRequest(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "learning-request") {
    handleLearningRequest(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "knowledge-analyze") {
    handleKnowledgeAnalyze(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "knowledge-compare") {
    handleKnowledgeMulti(requestId, message.payload, "compare").then(respond);
    return true;
  }
  if (message.action === "knowledge-report") {
    handleKnowledgeMulti(requestId, message.payload, "report").then(respond);
    return true;
  }
  if (message.action === "knowledge-evidence") {
    handleKnowledgeMulti(requestId, message.payload, "evidence").then(respond);
    return true;
  }
  if (message.action === "research-create" || message.action === "research-list" || message.action === "research-changes" || message.action === "research-get" || message.action === "research-decompose" || message.action === "research-plan" || message.action === "research-start" || message.action === "research-pause" || message.action === "research-resume" || message.action === "research-cancel" || message.action === "research-delete" || message.action === "research-report-meta") {
    handleResearch(requestId, message.payload, message.action).then(respond);
    return true;
  }
  if (message.action === "agent-run") {
    handleAgentRun(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "models-list") {
    handleModelList(requestId).then(respond);
    return true;
  }
  if (message.action === "models-create") {
    handleModelCreate(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "models-update") {
    handleModelUpdate(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "models-delete") {
    handleModelDelete(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "models-test") {
    handleModelTest(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "models-test-draft") {
    handleModelTestDraft(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "models-default") {
    handleModelDefault(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "models-enable") {
    handleModelEnable(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "workspace-status") {
    handleWorkspaceStatus(requestId).then(respond);
    return true;
  }
  if (message.action === "models-glm-key") {
    handleModelGlmKey(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "models-glm-key-delete") {
    handleModelGlmKeyDelete(requestId).then(respond);
    return true;
  }
  if (message.action === "zhihu-assistant-status") {
    handleZhihuAssistantStatus(requestId).then(respond);
    return true;
  }
  if (message.action === "zhihu-assistant-save") {
    handleZhihuAssistantSave(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "zhihu-assistant-test") {
    handleZhihuAssistantTest(requestId).then(respond);
    return true;
  }
  if (message.action === "models-routing-get") {
    handleModelRoutingGet(requestId).then(respond);
    return true;
  }
  if (message.action === "models-routing-save") {
    handleModelRoutingSave(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "security-status") {
    handleSecurityStatus(requestId).then(respond);
    return true;
  }
  if (message.action === "security-backups") {
    handleSecurityBackupList(requestId).then(respond);
    return true;
  }
  if (message.action === "security-backup-create") {
    handleSecurityBackupCreate(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "security-backup-inspect") {
    handleSecurityBackupInspect(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "security-backup-restore") {
    handleSecurityBackupRestore(requestId, message.payload).then(respond);
    return true;
  }
  if (message.action === "security-backup-delete") {
    handleSecurityBackupDelete(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "agent-task") {
    handleAgentTask(requestId, message.payload).then(respond);
    return true;
  }

  if (message.action === "agent-list") {
    handleAgentList(requestId).then(respond);
    return true;
  }

  if (message.action === "agent-pause" || message.action === "agent-resume" || message.action === "agent-retry") {
    handleAgentControl(requestId, message.payload, message.action.slice("agent-".length)).then(respond);
    return true;
  }

  if (message.action === "agent-cancel") {
    handleAgentCancel(requestId, message.payload).then(respond);
    return true;
  }

  respond(failure("UNKNOWN_ACTION", "未知的 Agent Core 请求类型。"));
  return false;
});

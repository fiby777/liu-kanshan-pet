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
const HEALTH_TIMEOUT_MS = 5000;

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
    data: {
      reply: data.reply.trim(),
      pet_state: data.pet_state,
      provider: data.provider.trim(),
      fallback_level: data.fallback_level,
    },
  };
}

/**
 * 请求 Agent Core。
 * 不在日志里输出 URL 参数、消息内容或错误堆栈。
 */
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
    const init = {
      method,
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    };
    if (body !== undefined) {
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify(body);
    }

    const response = await fetch(`${API_BASE}${path}`, init);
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
  return { ok: true, data: { ok: true } };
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
    },
  });

  if (!result.ok) return result;
  return validateChatResponse(result.data);
}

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

  respond(failure("UNKNOWN_ACTION", "未知的 Agent Core 请求类型。"));
  return false;
});

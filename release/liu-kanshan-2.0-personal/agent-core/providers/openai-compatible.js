/**
 * 阶段二十二：OpenAI Chat Completions 兼容适配器。
 *
 * 支持：
 * - 文本 / 多轮 / system 消息
 * - temperature、max_tokens、response_format(json_object)
 * - tools / tool_choice（请求与响应）
 * - SSE 流式解码
 * - 超时与 AbortSignal 取消
 * - 401/403/404/429/5xx/非法 JSON 的统一错误映射
 *
 * 不负责：
 * - 模型选择/主备路由（ModelManager）
 * - 用户 API Key 存储/UI（后续阶段）
 * - 把模型 tool_call 直接执行（必须交 Tool Registry）
 */

import {
  AppError,
  ERROR_CODES,
  looksLikeQuotaMessage,
} from "./errors.js";
import { buildChatCompletionsUrl, validateModelBaseUrl } from "../model-url.js";
import { normalizeUsage } from "../response.js";

const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_TOKENS = 1200;
const ALLOWED_ROLES = new Set(["system", "user", "assistant", "tool"]);

function asString(value, max = 200000) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new AppError("模型请求需要非空 messages", ERROR_CODES.INVALID_REQUEST);
  }
  return messages.map((message) => {
    if (!message || typeof message !== "object" || !ALLOWED_ROLES.has(message.role)) {
      throw new AppError("模型消息 role 不合法", ERROR_CODES.INVALID_REQUEST);
    }
    const content = asString(message.content);
    if (content.trim() === "" && !message.tool_calls) {
      throw new AppError("模型消息 content 不能为空", ERROR_CODES.INVALID_REQUEST);
    }
    const normalized = { role: message.role, content };
    if (message.name) normalized.name = asString(message.name, 80);
    if (message.tool_call_id) normalized.tool_call_id = asString(message.tool_call_id, 120);
    if (Array.isArray(message.tool_calls)) normalized.tool_calls = message.tool_calls;
    return normalized;
  });
}

function normalizeToolDefinitions(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;
  return tools.slice(0, 20).map((tool) => {
    if (!tool || typeof tool !== "object" || typeof tool.name !== "string") {
      throw new AppError("工具定义不合法", ERROR_CODES.INVALID_REQUEST);
    }
    return {
      type: "function",
      function: {
        name: tool.name.slice(0, 80),
        description: asString(tool.description, 1000),
        parameters: tool.parameters && typeof tool.parameters === "object"
          ? tool.parameters
          : { type: "object", properties: {} },
      },
    };
  });
}

function normalizeToolCalls(rawCalls) {
  if (!Array.isArray(rawCalls)) return [];
  return rawCalls.slice(0, 10).map((call, index) => {
    const fn = call?.function || {};
    const argsText = asString(fn.arguments, 8000);
    let args = {};
    try {
      args = argsText ? JSON.parse(argsText) : {};
    } catch {
      args = { _raw: argsText.slice(0, 2000) };
    }
    return {
      id: asString(call?.id, 120) || `tool_${index + 1}`,
      name: asString(fn.name, 80),
      arguments: args,
    };
  }).filter((call) => call.name);
}

function mapHttpError(status, body) {
  const upstreamCode = body?.error?.code ?? body?.code ?? null;
  const upstreamMessage = asString(body?.error?.message ?? body?.message, 300);
  const safeDetails = {
    upstreamCode: upstreamCode === null ? null : String(upstreamCode).slice(0, 80),
  };
  if (status === 401 || status === 403) {
    return new AppError("模型 API Key 无效或没有权限", ERROR_CODES.INVALID_API_KEY, {
      status,
      details: safeDetails,
    });
  }
  if (status === 404) {
    return new AppError("模型或接口不存在", ERROR_CODES.MODEL_NOT_FOUND, {
      status,
      details: safeDetails,
    });
  }
  if (status === 429) {
    return new AppError("模型请求频率超限", ERROR_CODES.RATE_LIMITED, {
      status,
      details: { ...safeDetails, retryable: true },
    });
  }
  if (status === 402 || looksLikeQuotaMessage(upstreamMessage)) {
    return new AppError("模型额度不足", ERROR_CODES.QUOTA_EXCEEDED, {
      status,
      details: safeDetails,
    });
  }
  return new AppError(`模型服务返回 HTTP ${status}`, ERROR_CODES.PROVIDER_HTTP_ERROR, {
    status,
    details: { ...safeDetails, retryable: status >= 500 },
  });
}

async function readJsonResponse(response) {
  const raw = await response.text();
  if (!raw || raw.trim() === "") {
    throw new AppError("模型响应为空", ERROR_CODES.INVALID_RESPONSE, {
      status: response.status,
    });
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError("模型响应不是合法 JSON", ERROR_CODES.INVALID_RESPONSE, {
      status: response.status,
    });
  }
}

/**
 * @param {object} options
 * @param {string} options.baseUrl
 * @param {string} options.apiKey
 * @param {string} options.model
 * @param {string} [options.id]
 * @param {boolean} [options.allowLocalhost]
 * @param {Function} [options.fetchImpl]
 */
export function createOpenAiCompatibleProvider(options = {}) {
  const id = asString(options.id, 80) || "openai-compatible";
  const label = asString(options.label, 80) || id;
  const API_KEY = asString(options.apiKey, 500);
  const model = asString(options.model, 120);
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const maxTokensDefault = Number(options.maxTokens) > 0 ? Number(options.maxTokens) : DEFAULT_MAX_TOKENS;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const allowLocalhost = options.allowLocalhost === true;
  const allowNoAuth = options.allowNoAuth === true;
  const baseUrl = validateModelBaseUrl(options.baseUrl, { allowLocalhost });
  const url = buildChatCompletionsUrl(baseUrl, { allowLocalhost });
  const extraHeaders = options.headers && typeof options.headers === "object" ? options.headers : {};
  const declared = options.capabilities && typeof options.capabilities === "object"
    ? options.capabilities
    : {};
  const capabilities = {
    textChat: true,
    multiTurn: true,
    // OpenAI 兼容协议不等于模型一定支持工具/JSON/流式；未声明时标为 unknown。
    streaming: declared.streaming ?? "unknown",
    toolCalling: declared.toolCalling ?? "unknown",
    structuredOutput: declared.structuredOutput ?? "unknown",
    cancellation: true,
    multimodal: declared.multimodal ?? false,
    contextTokens: options.contextTokens ?? declared.contextTokens ?? "unknown",
    maxOutputTokens: options.maxOutputTokens ?? declared.maxOutputTokens ?? maxTokensDefault,
  };

  if (typeof fetchImpl !== "function") {
    throw new AppError("当前运行环境没有 fetch", ERROR_CODES.INTERNAL_ERROR);
  }
  if (!model) {
    throw new AppError("OpenAI 兼容适配器需要 model", ERROR_CODES.MODEL_NOT_FOUND);
  }
  if (!API_KEY && !allowNoAuth) {
    throw new AppError("OpenAI 兼容适配器需要 API Key", ERROR_CODES.INVALID_API_KEY);
  }

  function headers(stream = false) {
    const result = {
      "Content-Type": "application/json",
      Accept: stream ? "text/event-stream" : "application/json",
      ...extraHeaders,
    };
    if (API_KEY) result.Authorization = `Bearer ${API_KEY}`;
    return result;
  }

  function buildBody(messages, params = {}) {
    const body = {
      model,
      messages: normalizeMessages(messages),
      stream: Boolean(params.stream),
    };
    const maxTokens = Number(params.maxTokens) > 0 ? Number(params.maxTokens) : maxTokensDefault;
    body.max_tokens = maxTokens;
    if (Number.isFinite(Number(params.temperature))) {
      body.temperature = Math.max(0, Math.min(2, Number(params.temperature)));
    }
    if (params.responseFormat === "json" || params.responseFormat === "json_object") {
      body.response_format = { type: "json_object" };
    } else if (params.responseFormat && typeof params.responseFormat === "object") {
      body.response_format = params.responseFormat;
    }
    const tools = normalizeToolDefinitions(params.tools);
    if (tools) {
      body.tools = tools;
      body.tool_choice = params.toolChoice || "auto";
    }
    return body;
  }

  function requestSignal(signal, effectiveTimeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        throw new AppError("模型请求已取消", ERROR_CODES.CANCELLED);
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    return {
      signal: controller.signal,
      cleanup: () => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
      },
      externalSignal: signal,
    };
  }

  async function call(messages, params = {}) {
    const startedAt = Date.now();
    const effectiveTimeout = Number(params.timeoutMs) > 0 ? Number(params.timeoutMs) : timeoutMs;
    const { signal, cleanup, externalSignal } = requestSignal(params.signal, effectiveTimeout);
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: headers(false),
        body: JSON.stringify(buildBody(messages, params)),
        signal,
      });
      if (!response.ok) {
        let body = null;
        try {
          body = await readJsonResponse(response);
        } catch {
          body = null;
        }
        const error = mapHttpError(response.status, body);
        error.provider = id;
        throw error;
      }
      const json = await readJsonResponse(response);
      const choice = json?.choices?.[0];
      if (!choice) {
        throw new AppError("模型响应缺少 choices", ERROR_CODES.INVALID_RESPONSE, {
          provider: id,
          status: response.status,
        });
      }
      const message = choice.message || {};
      const text = asString(message.content, 500000);
      const toolCalls = normalizeToolCalls(message.tool_calls);
      if (text.trim() === "" && toolCalls.length === 0) {
        throw new AppError("模型返回空内容", ERROR_CODES.INVALID_RESPONSE, {
          provider: id,
          status: response.status,
        });
      }
      return {
        id: asString(json.id, 120) || null,
        providerId: id,
        modelId: asString(json.model, 120) || model,
        text,
        finishReason: asString(choice.finish_reason, 40) || null,
        usage: normalizeUsage(json.usage),
        toolCalls,
        latencyMs: Date.now() - startedAt,
        streamed: false,
      };
    } catch (error) {
      if (externalSignal?.aborted) {
        throw new AppError("模型请求已取消", ERROR_CODES.CANCELLED, { provider: id });
      }
      if (signal.aborted && !(error instanceof AppError)) {
        throw new AppError(`模型请求超过 ${effectiveTimeout}ms`, ERROR_CODES.TIMEOUT, {
          provider: id,
        });
      }
      if (error instanceof AppError) {
        if (!error.provider) error.provider = id;
        throw error;
      }
      throw new AppError("模型网络请求失败", ERROR_CODES.NETWORK_ERROR, { provider: id });
    } finally {
      cleanup();
    }
  }

  async function complete({ messages, ...params } = {}) {
    return call(messages, params);
  }

  async function chat({ messages, ...params } = {}) {
    const result = await complete({ messages, ...params });
    return {
      reply: result.text,
      pet_state: "idle",
      provider: id,
      usage: result.usage,
      model: result.modelId,
    };
  }

  /** SSE：只接受 data: 行；[DONE] 结束；tool_call 按 index 聚合。 */
  async function* stream({ messages, ...params } = {}) {
    const startedAt = Date.now();
    const effectiveTimeout = Number(params.timeoutMs) > 0 ? Number(params.timeoutMs) : timeoutMs;
    const { signal, cleanup, externalSignal } = requestSignal(params.signal, effectiveTimeout);
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify(buildBody(messages, { ...params, stream: true })),
        signal,
      });
      if (!response.ok) {
        let body = null;
        try {
          body = await readJsonResponse(response);
        } catch {
          body = null;
        }
        const error = mapHttpError(response.status, body);
        error.provider = id;
        throw error;
      }
      if (!response.body?.getReader) {
        throw new AppError("流式响应不可读取", ERROR_CODES.INVALID_RESPONSE, { provider: id });
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let text = "";
      let finishReason = null;
      const toolCalls = new Map();
      let done = false;
      while (!done) {
        const { value, done: readerDone } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !readerDone });
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          for (const line of block.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const data = trimmed.slice(5).trim();
            if (data === "[DONE]") {
              done = true;
              break;
            }
            let json;
            try {
              json = JSON.parse(data);
            } catch {
              continue;
            }
            const choice = json?.choices?.[0];
            if (!choice) continue;
            const delta = choice.delta || {};
            if (typeof delta.content === "string" && delta.content) {
              text += delta.content;
              yield { type: "delta", text: delta.content };
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const part of delta.tool_calls) {
                const index = Number.isInteger(part.index) ? part.index : toolCalls.size;
                const current = toolCalls.get(index) || {
                  id: "",
                  name: "",
                  arguments: "",
                };
                if (part.id) current.id = asString(part.id, 120);
                if (part.function?.name) current.name += asString(part.function.name, 80);
                if (part.function?.arguments) {
                  current.arguments += asString(part.function.arguments, 8000);
                }
                toolCalls.set(index, current);
              }
            }
            if (choice.finish_reason) finishReason = choice.finish_reason;
          }
          boundary = buffer.indexOf("\n\n");
          if (done) break;
        }
        if (readerDone) done = true;
      }
      try {
        reader.releaseLock();
      } catch {
        // 已释放时忽略。
      }
      const finalToolCalls = [...toolCalls.values()].map((call, index) => {
        let args = {};
        try {
          args = call.arguments ? JSON.parse(call.arguments) : {};
        } catch {
          args = { _raw: call.arguments.slice(0, 2000) };
        }
        return {
          id: call.id || `tool_${index + 1}`,
          name: call.name,
          arguments: args,
        };
      }).filter((call) => call.name);
      yield {
        type: "done",
        response: {
          id: null,
          providerId: id,
          modelId: model,
          text,
          finishReason: finishReason || "stop",
          usage: null,
          toolCalls: finalToolCalls,
          latencyMs: Date.now() - startedAt,
          streamed: true,
        },
      };
    } catch (error) {
      if (externalSignal?.aborted) {
        throw new AppError("模型请求已取消", ERROR_CODES.CANCELLED, { provider: id });
      }
      if (signal.aborted && !(error instanceof AppError)) {
        throw new AppError(`模型请求超过 ${effectiveTimeout}ms`, ERROR_CODES.TIMEOUT, {
          provider: id,
        });
      }
      if (error instanceof AppError) {
        if (!error.provider) error.provider = id;
        throw error;
      }
      throw new AppError("模型流式请求失败", ERROR_CODES.NETWORK_ERROR, { provider: id });
    } finally {
      cleanup();
    }
  }

  return {
    id,
    name: id,
    label,
    protocol: "openai-chat",
    version: "1",
    model,
    capabilities,
    isConfigured: () => Boolean(model && (API_KEY || allowNoAuth)),
    complete,
    chat,
    stream,
  };
}

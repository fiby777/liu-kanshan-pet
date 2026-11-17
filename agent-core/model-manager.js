/**
 * 阶段二十二：统一 Model Provider / Registry / Manager。
 *
 * 边界：
 * - 只管理“通用大模型”。知乎直答是独立辅助服务，不在通用 Provider 列表中。
 * - GLM 是当前默认主模型；适配器只包装现有 providers/glm.js，不改其 HTTP 行为。
 * - 不负责聊天 reply/pet_state 协议；聊天三级降级仍在 fallback.js。
 * - 不保存 API Key；descriptor 可安全展示。
 */

import { AppError, ERROR_CODES } from "./providers/errors.js";
import { GLM } from "./config.js";
import * as glmProvider from "./providers/glm.js";
import { normalizeModelError, toModelErrorJSON } from "./model-errors.js";

export const ADAPTER_KINDS = Object.freeze([
  "glm",
  "deepseek",
  "qwen",
  "openai-compatible",
  "custom",
]);

export const MODEL_PROTOCOLS = Object.freeze([
  "glm-chat",
  "openai-chat",
  "custom",
]);

export const CAPABILITY_KEYS = Object.freeze([
  "textChat",
  "multiTurn",
  "streaming",
  "toolCalling",
  "structuredOutput",
  "contextTokens",
  "maxOutputTokens",
  "cancellation",
  "multimodal",
  // 阶段二十六：只作为可选能力声明，默认 unknown，不按模型名推断。
  "code",
  "reasoning",
  "longContext",
  // 兼容阶段二十一命名。
  "chat",
  "complete",
]);

const UNKNOWN = "unknown";

function stringValue(value, max = 80) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function normalizeTriState(value, fallback = UNKNOWN) {
  if (value === true || value === false) return value;
  if (value === UNKNOWN) return UNKNOWN;
  return fallback;
}

function normalizeLimit(value) {
  if (value === undefined || value === null || value === UNKNOWN) return UNKNOWN;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : UNKNOWN;
}

/** 只保留安全、可展示的能力字段；未知能力明确标记为 unknown。 */
export function normalizeCapabilities(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return {
    textChat: normalizeTriState(source.textChat, true),
    multiTurn: normalizeTriState(source.multiTurn, true),
    streaming: normalizeTriState(source.streaming, UNKNOWN),
    toolCalling: normalizeTriState(source.toolCalling, UNKNOWN),
    structuredOutput: normalizeTriState(source.structuredOutput, UNKNOWN),
    cancellation: normalizeTriState(source.cancellation, true),
    multimodal: normalizeTriState(source.multimodal, UNKNOWN),
    code: normalizeTriState(source.code, UNKNOWN),
    reasoning: normalizeTriState(source.reasoning, UNKNOWN),
    longContext: normalizeTriState(source.longContext, UNKNOWN),
    contextTokens: normalizeLimit(source.contextTokens),
    maxOutputTokens: normalizeLimit(source.maxOutputTokens),
    chat: normalizeTriState(source.chat, true),
    complete: normalizeTriState(source.complete, true),
    notes: Array.isArray(source.notes)
      ? source.notes.map((item) => stringValue(item, 160)).filter(Boolean).slice(0, 5)
      : [],
  };
}

/** 把现有 Provider 包装成稳定 Adapter；descriptor 不含 Key/请求信息。 */
export function createProviderAdapter({
  id,
  label,
  kind = "custom",
  protocol = "custom",
  version = "1",
  model = "",
  models,
  provider,
  capabilities,
  enabled = true,
} = {}) {
  const providerId = stringValue(id, 40);
  if (!providerId) {
    throw new AppError("Provider adapter 需要 id", ERROR_CODES.INTERNAL_ERROR);
  }
  if (!ADAPTER_KINDS.includes(kind)) {
    throw new AppError(`未知 Provider kind: ${kind}`, ERROR_CODES.INTERNAL_ERROR, {
      provider: providerId,
    });
  }
  if (!MODEL_PROTOCOLS.includes(protocol)) {
    throw new AppError(`未知 Provider protocol: ${protocol}`, ERROR_CODES.INTERNAL_ERROR, {
      provider: providerId,
    });
  }
  if (!provider || typeof provider !== "object" || typeof provider.complete !== "function") {
    throw new AppError("Provider adapter 至少需要 complete()", ERROR_CODES.INTERNAL_ERROR, {
      provider: providerId,
    });
  }

  const modelId = stringValue(model || provider.model, 120);
  const modelList = Array.isArray(models)
    ? models.map((item) => stringValue(item, 120)).filter(Boolean).slice(0, 20)
    : modelId
      ? [modelId]
      : [];

  const normalizedCapabilities = normalizeCapabilities({
    ...capabilities,
    textChat: capabilities?.textChat !== false,
    complete: capabilities?.complete !== false,
    chat: typeof provider.chat === "function" && capabilities?.chat !== false,
  });

  const adapter = {
    id: providerId,
    label: stringValue(label, 80) || providerId,
    kind,
    protocol,
    version: stringValue(version, 40) || "1",
    model: modelId,
    models: modelList,
    enabled: enabled !== false,
    capabilities: normalizedCapabilities,
    isConfigured: () =>
      typeof provider.isConfigured === "function" ? Boolean(provider.isConfigured()) : true,
    complete: (params) => provider.complete(params),
    descriptor() {
      return {
        id: providerId,
        label: adapter.label,
        kind,
        protocol,
        version: adapter.version,
        enabled: adapter.enabled,
        model: modelId,
        models: [...modelList],
        capabilities: { ...normalizedCapabilities },
        configured: adapter.isConfigured(),
      };
    },
  };

  if (typeof provider.chat === "function") {
    adapter.chat = (params) => provider.chat(params);
  }
  if (typeof provider.stream === "function") {
    adapter.stream = (params) => provider.stream(params);
  }

  return adapter;
}

function adapterDescriptor(adapter) {
  return typeof adapter.descriptor === "function"
    ? adapter.descriptor()
    : {
        id: adapter.id,
        label: adapter.label || adapter.id,
        kind: adapter.kind || "custom",
        protocol: adapter.protocol || "custom",
        version: adapter.version || "1",
        enabled: adapter.enabled !== false,
        model: adapter.model || "",
        models: adapter.models || [],
        capabilities: normalizeCapabilities(adapter.capabilities),
        configured: typeof adapter.isConfigured === "function" ? adapter.isConfigured() : true,
      };
}

/** 注册表：稳定 id 到 adapter；可选按模型 ID 查找；支持启用/禁用。 */
export function createModelRegistry({ primary = "glm", fallback = "" } = {}) {
  const adapters = new Map();
  let primaryId = stringValue(primary, 40) || "glm";
  let fallbackId = stringValue(fallback, 40);

  function register(adapter) {
    if (!adapter || typeof adapter !== "object" || !adapter.id) {
      throw new AppError("注册模型需要 adapter.id", ERROR_CODES.INTERNAL_ERROR);
    }
    if (adapters.has(adapter.id)) {
      throw new AppError(`模型 ${adapter.id} 已注册`, ERROR_CODES.INTERNAL_ERROR);
    }
    adapters.set(adapter.id, adapter);
    return adapter;
  }

  function get(id) {
    return adapters.get(id) || null;
  }

  function findModel(modelId) {
    const target = stringValue(modelId, 120);
    if (!target) return null;
    for (const adapter of adapters.values()) {
      if (adapter.model === target || adapter.models?.includes(target)) return adapter;
    }
    return null;
  }

  function list({ includeDisabled = true } = {}) {
    return [...adapters.values()]
      .filter((adapter) => includeDisabled || adapter.enabled !== false)
      .map(adapterDescriptor);
  }

  function setEnabled(id, enabled) {
    const adapter = adapters.get(id);
    if (!adapter) return false;
    adapter.enabled = enabled !== false;
    return true;
  }

  function remove(id) {
    return adapters.delete(String(id || ""));
  }

  function setPrimary(id, { fallback: nextFallback } = {}) {
    const next = stringValue(id, 40);
    if (!next || !adapters.has(next)) {
      throw new AppError(`模型 ${next || "(空)"} 未注册`, ERROR_CODES.MODEL_NOT_FOUND);
    }
    primaryId = next;
    if (nextFallback !== undefined) fallbackId = stringValue(nextFallback, 40);
    return adapterDescriptor(adapters.get(next));
  }

  function setFallback(id) {
    const next = stringValue(id, 40);
    if (next && !adapters.has(next)) {
      throw new AppError(`模型 ${next} 未注册`, ERROR_CODES.MODEL_NOT_FOUND);
    }
    fallbackId = next;
  }

  function resolve(order, { modelId = "" } = {}) {
    const requested = Array.isArray(order) && order.length > 0
      ? order
      : primaryId
        ? [primaryId, fallbackId].filter(Boolean)
        : [];
    const result = [];
    const seen = new Set();
    for (const raw of requested) {
      const id = stringValue(raw, 40);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const adapter = adapters.get(id);
      if (adapter) result.push(adapter);
    }
    if (modelId) {
      const adapter = findModel(modelId);
      return adapter ? [adapter] : [];
    }
    return result;
  }

  return {
    register,
    get,
    findModel,
    list,
    setEnabled,
    remove,
    setPrimary,
    setFallback,
    resolve,
    get primaryId() {
      return primaryId;
    },
    get fallbackId() {
      return fallbackId;
    },
  };
}

function normalizeAttemptError(error) {
  return normalizeModelError(error).code || ERROR_CODES.PROVIDER_ERROR;
}

function normalizeProviderResult(result, adapter, index, latencyMs) {
  if (!result || typeof result !== "object") {
    throw new AppError("模型返回结果不是对象", ERROR_CODES.INVALID_RESPONSE, {
      provider: adapter.id,
    });
  }
  const text = typeof result.text === "string" ? result.text : "";
  const toolCalls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
  if (text.trim() === "" && toolCalls.length === 0) {
    throw new AppError("模型返回空内容", ERROR_CODES.INVALID_RESPONSE, {
      provider: adapter.id,
    });
  }
  return {
    id: stringValue(result.id, 120) || null,
    text,
    provider: adapter.id,
    providerId: adapter.id,
    modelId: stringValue(result.modelId, 120) || adapter.model || null,
    fallback_level: index + 1,
    usage: result.usage || null,
    finishReason: stringValue(result.finishReason, 60) || null,
    toolCalls,
    latencyMs: Number.isFinite(result.latencyMs) ? result.latencyMs : latencyMs,
    streamed: Boolean(result.streamed),
  };
}

/**
 * Manager：顺序调用、能力检查、统一结果/错误。
 * 默认只注册 GLM；知乎直答不进入通用模型列表。
 */
export function createModelManager({
  registry,
  providers,
  primary = "glm",
  fallback = "",
  logger = null,
} = {}) {
  let reg = registry;
  if (!reg) {
    reg = createModelRegistry({ primary, fallback });
    if (providers && typeof providers === "object") {
      for (const [id, provider] of Object.entries(providers)) {
        if (!provider) continue;
        if (id === "zhihu") continue; // 知乎直答必须独立，不能混入通用模型。
        reg.register(
          createProviderAdapter({
            id,
            label: id,
            kind: id === "glm" ? "glm" : "custom",
            protocol: id === "glm" ? "glm-chat" : "custom",
            model: provider.model || "",
            provider,
            capabilities: {
              textChat: true,
              complete: true,
              streaming: typeof provider.stream === "function",
              toolCalling: UNKNOWN,
              structuredOutput: UNKNOWN,
              cancellation: true,
              contextTokens: UNKNOWN,
            },
          }),
        );
      }
    }
  }

  if (!reg || typeof reg.resolve !== "function") {
    throw new AppError("ModelManager 需要有效 registry", ERROR_CODES.INTERNAL_ERROR);
  }

  function candidates({ order, modelId } = {}) {
    const resolved = reg.resolve(order, { modelId });
    if (modelId && resolved.length === 0) {
      throw new AppError(`模型 ${modelId} 不存在`, ERROR_CODES.MODEL_NOT_FOUND);
    }
    return resolved;
  }

  async function complete({
    messages,
    maxTokens,
    timeoutMs,
    signal,
    order,
    modelId,
    temperature,
  } = {}) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("模型请求需要非空 messages", ERROR_CODES.INVALID_REQUEST);
    }
    const list = candidates({ order, modelId });
    if (list.length === 0) {
      throw new AppError("没有可用模型", ERROR_CODES.MODEL_UNAVAILABLE);
    }
    const attempts = [];
    for (let index = 0; index < list.length; index += 1) {
      const adapter = list[index];
      if (signal?.aborted) {
        throw new AppError("模型请求已取消", ERROR_CODES.CANCELLED, { provider: adapter.id });
      }
      if (adapter.enabled === false) {
        attempts.push({ provider: adapter.id, code: "MODEL_DISABLED" });
        continue;
      }
      if (adapter.capabilities?.complete === false) {
        attempts.push({ provider: adapter.id, code: "CAPABILITY_UNSUPPORTED" });
        continue;
      }
      if (typeof adapter.isConfigured === "function" && !adapter.isConfigured()) {
        attempts.push({ provider: adapter.id, code: "INVALID_API_KEY" });
        continue;
      }
      const startedAt = Date.now();
      try {
        const result = await adapter.complete({
          messages,
          maxTokens,
          timeoutMs,
          temperature,
          signal,
        });
        return normalizeProviderResult(result, adapter, index, Date.now() - startedAt);
      } catch (error) {
        if (signal?.aborted || error?.code === ERROR_CODES.CANCELLED) {
          throw new AppError("模型请求已取消", ERROR_CODES.CANCELLED, {
            provider: adapter.id,
            cause: error,
          });
        }
        attempts.push({
          provider: adapter.id,
          code: normalizeAttemptError(error),
        });
        logger?.warn?.("模型调用失败", {
          provider: adapter.id,
          code: normalizeAttemptError(error),
        });
      }
    }

    throw new AppError("当前没有可用模型", ERROR_CODES.MODEL_UNAVAILABLE, {
      details: {
        attemptCount: attempts.length,
        failedProviders: attempts.map((item) => item.provider).join(","),
      },
    });
  }

  async function chat(params = {}) {
    const list = candidates(params);
    const attempts = [];
    for (const adapter of list) {
      if (adapter.enabled === false || typeof adapter.chat !== "function") {
        attempts.push({ provider: adapter.id, code: "CHAT_UNSUPPORTED" });
        continue;
      }
      try {
        return await adapter.chat(params);
      } catch (error) {
        if (params.signal?.aborted) throw error;
        attempts.push({ provider: adapter.id, code: normalizeAttemptError(error) });
      }
    }
    throw new AppError("当前没有可用聊天模型", ERROR_CODES.MODEL_UNAVAILABLE, {
      details: {
        attemptCount: attempts.length,
        failedProviders: attempts.map((item) => item.provider).join(","),
      },
    });
  }

  return {
    registry: reg,
    listModels: (options) => reg.list(options),
    getModel: (id) => reg.get(id),
    findModel: (modelId) => reg.findModel(modelId),
    setEnabled: (id, enabled) => reg.setEnabled(id, enabled),
    registerAdapter(adapter, { replace = false } = {}) {
      if (!adapter || !adapter.id) {
        throw new AppError("注册模型需要 adapter.id", ERROR_CODES.INTERNAL_ERROR);
      }
      if (replace) reg.remove(adapter.id);
      reg.register(adapter);
      return adapterDescriptor(adapter);
    },
    removeModel(id) {
      const adapter = reg.get(id);
      if (!adapter) return false;
      if (reg.primaryId === id) {
        throw new AppError("不能移除当前默认模型", ERROR_CODES.MODEL_UNAVAILABLE);
      }
      return reg.remove(id);
    },
    setDefault(id) {
      const adapter = reg.get(id);
      if (!adapter) throw new AppError(`模型 ${id} 不存在`, ERROR_CODES.MODEL_NOT_FOUND);
      if (adapter.enabled === false) {
        throw new AppError("模型已禁用，不能设为默认", ERROR_CODES.CAPABILITY_UNSUPPORTED);
      }
      reg.setPrimary(id, { fallback: id === "glm" ? "" : "glm" });
      return adapterDescriptor(adapter);
    },
    getDefault() {
      return reg.get(reg.primaryId);
    },
    supports(id, capability) {
      return this.capability(id, capability) === "supported";
    },
    capability(id, capability) {
      const adapter = reg.get(id);
      if (!adapter) return "unsupported";
      if (!CAPABILITY_KEYS.includes(capability)) return "unsupported";
      const value = adapter.capabilities?.[capability];
      if (value === true) return "supported";
      if (value === false) return "unsupported";
      return "unknown";
    },
    complete,
    chat,
    async invoke(params = {}) {
      try {
        const response = await complete(params);
        return { ok: true, response };
      } catch (error) {
        return { ok: false, error: toModelErrorJSON(error) };
      }
    },
    describe() {
      return {
        primary: reg.primaryId,
        fallback: reg.fallbackId || null,
        models: reg.list(),
      };
    },
  };
}

/** 生产默认组合：只注册 GLM；知乎直答保持独立，不混入通用模型。 */
export function createDefaultModelManager(options = {}) {
  const registry = createModelRegistry({ primary: "glm", fallback: "" });
  registry.register(
    createProviderAdapter({
      id: "glm",
      label: "智谱 GLM",
      kind: "glm",
      protocol: "glm-chat",
      model: GLM.model,
      provider: glmProvider,
      capabilities: {
        textChat: true,
        multiTurn: true,
        streaming: false,
        toolCalling: false,
        structuredOutput: UNKNOWN,
        cancellation: true,
        multimodal: false,
        contextTokens: UNKNOWN,
        maxOutputTokens: UNKNOWN,
      },
    }),
  );
  return createModelManager({
    registry,
    primary: "glm",
    fallback: "",
    logger: options.logger || null,
  });
}

/** 默认 GLM 的显示信息，供测试/文档确认默认模型未改变。 */
export const DEFAULT_MODEL_INFO = Object.freeze({
  provider: "glm",
  model: GLM.model,
});

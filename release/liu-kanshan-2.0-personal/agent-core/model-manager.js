/**
 * 阶段二十一补充：统一模型 Provider 接口与最小模型管理层。
 *
 * 设计目标：
 * 1. Agent Runtime 只依赖 { text, provider, fallback_level, usage }，不依赖 GLM 的 HTTP 细节。
 * 2. 现有 providers/glm.js、zhihu.js 不重写，只做适配器包装。
 * 3. 当前只注册 GLM（主）与知乎直答（备），不新增任何供应商。
 * 4. listModels()/错误日志不暴露 API Key。
 *
 * 未来接入 DeepSeek、通义千问、OpenAI 兼容 API 时，实现同样的 adapter 并注册即可；
 * 密钥存储与自定义地址校验属于阶段二十三/二十六，不在本文件实现。
 */

import { AppError, ERROR_CODES } from "./providers/errors.js";
import * as glmProvider from "./providers/glm.js";
import * as zhihuProvider from "./providers/zhihu.js";

export const ADAPTER_KINDS = Object.freeze([
  "glm",
  "zhihu",
  "deepseek",
  "qwen",
  "openai-compatible",
  "custom",
]);

export const CAPABILITY_KEYS = Object.freeze([
  "chat",
  "complete",
  "streaming",
  "toolCalling",
  "structuredOutput",
]);

const DEFAULT_CAPABILITIES = Object.freeze({
  chat: false,
  complete: true,
  streaming: false,
  toolCalling: false,
  structuredOutput: false,
  contextTokens: null,
  notes: [],
});

function stringValue(value, max = 80) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

/** 只允许安全、可展示的能力字段；不认识的字段直接丢弃。 */
export function normalizeCapabilities(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const result = { ...DEFAULT_CAPABILITIES };
  for (const key of ["chat", "complete", "streaming", "toolCalling", "structuredOutput"]) {
    if (typeof source[key] === "boolean") result[key] = source[key];
  }
  const contextTokens = Number(source.contextTokens);
  result.contextTokens = Number.isFinite(contextTokens) && contextTokens > 0
    ? Math.floor(contextTokens)
    : null;
  result.notes = Array.isArray(source.notes)
    ? source.notes.map((item) => stringValue(item, 160)).filter(Boolean).slice(0, 5)
    : [];
  return result;
}

/**
 * 把现有 Provider（glm/zhihu）包装成稳定适配器。
 * adapter 不复制 Key，只转发方法；descriptor 中的内容可以安全输出。
 */
export function createProviderAdapter({
  id,
  label,
  kind = "custom",
  model = "",
  provider,
  capabilities,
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
  if (!provider || typeof provider !== "object") {
    throw new AppError("Provider adapter 需要 provider 实例", ERROR_CODES.INTERNAL_ERROR, {
      provider: providerId,
    });
  }
  if (typeof provider.complete !== "function") {
    throw new AppError("Provider adapter 至少需要 complete()", ERROR_CODES.INTERNAL_ERROR, {
      provider: providerId,
    });
  }

  const normalizedCapabilities = normalizeCapabilities({
    ...capabilities,
    complete: capabilities?.complete !== false,
    chat: typeof provider.chat === "function" && capabilities?.chat !== false,
  });

  const adapter = {
    id: providerId,
    label: stringValue(label, 80) || providerId,
    kind,
    model: stringValue(model, 120),
    capabilities: normalizedCapabilities,
    isConfigured: () =>
      typeof provider.isConfigured === "function" ? Boolean(provider.isConfigured()) : true,
    complete: (params) => provider.complete(params),
    descriptor() {
      return {
        id: providerId,
        label: adapter.label,
        kind,
        model: adapter.model,
        capabilities: { ...normalizedCapabilities },
        configured: adapter.isConfigured(),
      };
    },
  };

  if (typeof provider.chat === "function") {
    adapter.chat = (params) => provider.chat(params);
  }

  return Object.freeze(adapter);
}

/** 注册表：稳定 id 到 adapter；保持主/备顺序。 */
export function createModelRegistry({ primary = "glm", fallback = "zhihu" } = {}) {
  const adapters = new Map();
  const primaryId = stringValue(primary, 40) || "glm";
  const fallbackId = stringValue(fallback, 40) || "zhihu";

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

  function list() {
    return [...adapters.values()].map((adapter) =>
      typeof adapter.descriptor === "function"
        ? adapter.descriptor()
        : {
            id: adapter.id,
            label: adapter.label || adapter.id,
            capabilities: normalizeCapabilities(adapter.capabilities),
            configured: typeof adapter.isConfigured === "function" ? adapter.isConfigured() : true,
          },
    );
  }

  function resolve(order) {
    const requested = Array.isArray(order) && order.length > 0
      ? order
      : [primaryId, fallbackId];
    const result = [];
    const seen = new Set();
    for (const raw of requested) {
      const id = stringValue(raw, 40);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const adapter = adapters.get(id);
      if (adapter) result.push(adapter);
    }
    return result;
  }

  return {
    register,
    get,
    list,
    resolve,
    get primaryId() {
      return primaryId;
    },
    get fallbackId() {
      return fallbackId;
    },
  };
}

/**
 * Manager：按顺序调用 complete，统一失败与结果结构。
 * 不负责聊天 JSON 协议；fallback.js 仍独立负责聊天三级降级。
 */
export function createModelManager({
  registry,
  providers,
  primary = "glm",
  fallback = "zhihu",
  logger = null,
} = {}) {
  let reg = registry;
  if (!reg) {
    reg = createModelRegistry({ primary, fallback });
    if (providers && typeof providers === "object") {
      for (const [id, provider] of Object.entries(providers)) {
        if (!provider) continue;
        reg.register(
          createProviderAdapter({
            id,
            label: id,
            kind: id === "glm" ? "glm" : id === "zhihu" ? "zhihu" : "custom",
            provider,
            capabilities: {
              chat: typeof provider.chat === "function",
              complete: typeof provider.complete === "function",
            },
          }),
        );
      }
    }
  }

  if (!reg || typeof reg.resolve !== "function") {
    throw new AppError("ModelManager 需要有效 registry", ERROR_CODES.INTERNAL_ERROR);
  }

  function attemptsToDetails(attempts) {
    return attempts.map((item) => ({
      provider: item.provider,
      code: item.code,
    }));
  }

  async function complete({
    messages,
    maxTokens,
    timeoutMs,
    signal,
    order,
  } = {}) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("模型请求需要非空 messages", ERROR_CODES.INVALID_REQUEST);
    }

    const candidates = reg.resolve(order);
    const attempts = [];
    for (let index = 0; index < candidates.length; index += 1) {
      const adapter = candidates[index];
      if (signal?.aborted) {
        throw new AppError("模型请求已被取消", ERROR_CODES.TIMEOUT, {
          provider: adapter.id,
        });
      }
      if (typeof adapter.isConfigured === "function" && !adapter.isConfigured()) {
        attempts.push({
          provider: adapter.id,
          code: ERROR_CODES.PROVIDER_NOT_CONFIGURED,
        });
        continue;
      }
      try {
        const result = await adapter.complete({
          messages,
          maxTokens,
          timeoutMs,
          signal,
        });
        if (!result || typeof result.text !== "string" || result.text.trim() === "") {
          throw new AppError("模型返回空文本", ERROR_CODES.INVALID_RESPONSE, {
            provider: adapter.id,
          });
        }
        return {
          text: result.text,
          provider: adapter.id,
          fallback_level: index + 1,
          usage: result.usage || null,
        };
      } catch (error) {
        if (signal?.aborted || error?.code === ERROR_CODES.TIMEOUT) throw error;
        attempts.push({
          provider: adapter.id,
          code: error?.code || "PROVIDER_ERROR",
        });
        logger?.warn?.("模型调用失败", {
          provider: adapter.id,
          code: error?.code || "PROVIDER_ERROR",
        });
      }
    }

    const attemptDetails = attemptsToDetails(attempts);
    throw new AppError("当前没有可用的模型 Provider", ERROR_CODES.INTERNAL_ERROR, {
      details: {
        attemptCount: attemptDetails.length,
        failedProviders: attemptDetails.map((item) => item.provider).join(","),
      },
    });
  }

  async function chat(params = {}) {
    const candidates = reg.resolve(params.order);
    const attempts = [];
    for (const adapter of candidates) {
      if (typeof adapter.chat !== "function") {
        attempts.push({ provider: adapter.id, code: "CHAT_UNSUPPORTED" });
        continue;
      }
      if (typeof adapter.isConfigured === "function" && !adapter.isConfigured()) {
        attempts.push({ provider: adapter.id, code: ERROR_CODES.PROVIDER_NOT_CONFIGURED });
        continue;
      }
      try {
        return await adapter.chat(params);
      } catch (error) {
        if (params.signal?.aborted || error?.code === ERROR_CODES.TIMEOUT) throw error;
        attempts.push({ provider: adapter.id, code: error?.code || "PROVIDER_ERROR" });
      }
    }
    const attemptDetails = attemptsToDetails(attempts);
    throw new AppError("当前没有可用的聊天模型", ERROR_CODES.INTERNAL_ERROR, {
      details: {
        attemptCount: attemptDetails.length,
        failedProviders: attemptDetails.map((item) => item.provider).join(","),
      },
    });
  }

  return {
    registry: reg,
    listModels: () => reg.list(),
    getModel: (id) => reg.get(id),
    supports(id, capability) {
      const adapter = reg.get(id);
      if (!adapter) return false;
      if (!CAPABILITY_KEYS.includes(capability) && capability !== "contextTokens") return false;
      return Boolean(adapter.capabilities?.[capability]);
    },
    complete,
    chat,
  };
}

/** 生产默认组合：仍是 GLM 主、知乎备；不新增供应商。 */
export function createDefaultModelManager(options = {}) {
  return createModelManager({
    providers: {
      glm: glmProvider,
      zhihu: zhihuProvider,
    },
    primary: "glm",
    fallback: "zhihu",
    logger: options.logger || null,
  });
}

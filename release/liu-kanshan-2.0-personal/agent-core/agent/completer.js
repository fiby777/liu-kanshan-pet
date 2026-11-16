/**
 * 阶段二十一：Agent 使用的「原始文本」模型调用。
 *
 * 阶段二十一补充：默认通过统一 ModelManager 调用，Agent 不再直接依赖
 * GLM/知乎的导入与 API 细节；旧的 providers 注入路径保留兼容测试。
 */

import { AppError, ERROR_CODES } from "../providers/errors.js";
import * as glm from "../providers/glm.js";
import * as zhihu from "../providers/zhihu.js";
import { createDefaultModelManager } from "../model-manager.js";

export function createAgentCompleter(options = {}) {
  const providers = options.providers || null;
  const order = options.order || null;
  const logger = options.logger || null;
  let manager = options.modelManager || null;
  let defaultManager = null;

  if (!manager && !providers) {
    // 延迟创建，保证 dotenv 已加载；不把 Provider 实例暴露给 Runtime。
    defaultManager = createDefaultModelManager({ logger });
    manager = defaultManager;
  }

  if (manager && typeof manager.complete !== "function") {
    throw new AppError("Agent completer 需要可用的 ModelManager", ERROR_CODES.INTERNAL_ERROR);
  }

  return async function complete({ messages, maxTokens, timeoutMs, signal } = {}) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("Agent 请求需要非空 messages", ERROR_CODES.INVALID_REQUEST);
    }

    // 统一路径：Manager 负责顺序、配置检查、错误归一。
    if (manager) {
      return manager.complete({
        messages,
        maxTokens,
        timeoutMs,
        signal,
        order: order || undefined,
      });
    }

    // 兼容路径：测试或调用方显式注入 providers。
    const fallbackProviders = providers || { glm, zhihu };
    const fallbackOrder = order || ["glm", "zhihu"];
    const attempts = [];
    for (const name of fallbackOrder) {
      const provider = fallbackProviders[name];
      if (!provider || typeof provider.complete !== "function") continue;
      if (typeof provider.isConfigured === "function" && !provider.isConfigured()) {
        attempts.push({ provider: name, code: "PROVIDER_NOT_CONFIGURED" });
        continue;
      }
      try {
        const result = await provider.complete({
          messages,
          maxTokens,
          timeoutMs,
          signal,
        });
        if (!result || typeof result.text !== "string" || result.text.trim() === "") {
          throw new AppError("模型返回空文本", ERROR_CODES.INVALID_RESPONSE, { provider: name });
        }
        return {
          text: result.text,
          provider: name,
          fallback_level: name === "glm" ? 1 : 2,
          usage: result.usage || null,
        };
      } catch (error) {
        if (signal?.aborted || error?.code === ERROR_CODES.TIMEOUT) throw error;
        attempts.push({
          provider: name,
          code: error?.code || "PROVIDER_ERROR",
          message: String(error?.message || error).slice(0, 180),
        });
        logger?.warn?.("Agent 模型调用失败", { provider: name, code: error?.code || "PROVIDER_ERROR" });
      }
    }
    throw new AppError("Agent 模型暂时不可用", ERROR_CODES.INTERNAL_ERROR, {
      details: { attempts },
    });
  };
}

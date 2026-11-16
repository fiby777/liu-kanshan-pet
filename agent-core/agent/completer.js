/**
 * 阶段二十一：Agent 使用的「原始文本」模型调用。
 *
 * 结构化的规划/整理需要原始文本，而不是聊天的 {reply,pet_state} 契约。
 * 这里只做 GLM → 知乎直答的单次降级；第三级由 Runtime 的本地模板负责。
 */

import { AppError, ERROR_CODES } from "../providers/errors.js";
import * as glm from "../providers/glm.js";
import * as zhihu from "../providers/zhihu.js";

export function createAgentCompleter(options = {}) {
  const providers = options.providers || { glm, zhihu };
  const order = options.order || ["glm", "zhihu"];
  const logger = options.logger || null;

  return async function complete({ messages, maxTokens, timeoutMs, signal } = {}) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("Agent 请求需要非空 messages", ERROR_CODES.INVALID_REQUEST);
    }
    const attempts = [];
    for (const name of order) {
      const provider = providers[name];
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

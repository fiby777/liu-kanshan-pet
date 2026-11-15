/**
 * 阶段十：长文总结的逐次模型调用。
 *
 * 只负责「GLM → 知乎直答」的单次降级，不决定分段或预算；
 * 第三级本地规则由 pipeline 在整体失败时处理，绝不把本地预设伪装成分块总结。
 */

import { AppError, ERROR_CODES } from "../providers/errors.js";
import * as glm from "../providers/glm.js";
import * as zhihu from "../providers/zhihu.js";

export function createSummaryCompleter(options = {}) {
  const providers = options.providers ?? { glm, zhihu };
  const logger = options.logger ?? null;
  const order = options.order ?? ["glm", "zhihu"];

  return async function complete({ messages, maxTokens, signal } = {}) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("总结请求需要非空 messages", ERROR_CODES.INVALID_REQUEST);
    }
    const errors = [];
    for (const name of order) {
      const provider = providers[name];
      if (!provider || typeof provider.complete !== "function") continue;
      if (typeof provider.isConfigured === "function" && !provider.isConfigured()) {
        errors.push({ provider: name, code: "PROVIDER_NOT_CONFIGURED" });
        continue;
      }
      try {
        const result = await provider.complete({ messages, maxTokens, signal });
        if (!result || typeof result.text !== "string" || result.text.trim() === "") {
          throw new AppError("模型返回空文本", ERROR_CODES.INVALID_RESPONSE, {
            provider: name,
          });
        }
        return {
          text: result.text,
          provider: name,
          fallback_level: name === "glm" ? 1 : 2,
          usage: result.usage ?? null,
        };
      } catch (error) {
        if (signal?.aborted || error?.code === ERROR_CODES.TIMEOUT) throw error;
        errors.push({
          provider: name,
          code: error?.code ?? "PROVIDER_ERROR",
          message: error?.message ?? String(error),
        });
        logger?.warn?.("长文总结模型调用失败", { provider: name, code: error?.code });
      }
    }
    throw new AppError("长文总结模型均不可用", ERROR_CODES.INTERNAL_ERROR, {
      details: { attempts: errors },
    });
  };
}

/**
 * 阶段二十二：模型层统一错误。
 *
 * 目标：
 * 1. 把不同供应商的错误收敛成稳定 code，不把原始错误对象丢给 Agent Runtime。
 * 2. 对外只暴露安全文案；内部原因放在 cause 里，不进入响应。
 * 3. 统一保留 provider/model/status/retryable，便于诊断和路由。
 */

import { AppError, ERROR_CODES, isAppError } from "./providers/errors.js";

export const MODEL_ERROR_CODES = Object.freeze({
  INVALID_API_KEY: "INVALID_API_KEY",
  INVALID_BASE_URL: "INVALID_BASE_URL",
  MODEL_NOT_FOUND: "MODEL_NOT_FOUND",
  CAPABILITY_UNSUPPORTED: "CAPABILITY_UNSUPPORTED",
  MODEL_UNAVAILABLE: "MODEL_UNAVAILABLE",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  RATE_LIMITED: "RATE_LIMITED",
  UNKNOWN_RATE_OR_QUOTA: "UNKNOWN_RATE_OR_QUOTA",
  NETWORK_ERROR: "NETWORK_ERROR",
  TIMEOUT: "TIMEOUT",
  CANCELLED: "CANCELLED",
  INVALID_RESPONSE: "INVALID_RESPONSE",
  PROVIDER_ERROR: "PROVIDER_ERROR",
});

const RETRYABLE = new Set([
  MODEL_ERROR_CODES.RATE_LIMITED,
  MODEL_ERROR_CODES.NETWORK_ERROR,
  MODEL_ERROR_CODES.TIMEOUT,
  MODEL_ERROR_CODES.PROVIDER_ERROR,
]);

/** 只保留安全字段；绝不把 Authorization、Key、完整响应体放进错误。 */
function safeDetails(details) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return null;
  const safe = {};
  for (const [key, value] of Object.entries(details)) {
    if (/key|secret|token|authorization|cookie|password/i.test(key)) continue;
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      safe[key] = typeof value === "string" ? value.slice(0, 180) : value;
    }
  }
  return Object.keys(safe).length > 0 ? safe : null;
}

export function createModelError(code, message, options = {}) {
  const normalized = Object.prototype.hasOwnProperty.call(MODEL_ERROR_CODES, code)
    ? code
    : MODEL_ERROR_CODES.PROVIDER_ERROR;
  return new AppError(message, normalized, {
    provider: options.providerId || options.provider || null,
    status: options.status,
    cause: options.cause,
    details: {
      ...safeDetails(options.details),
      model: options.modelId || options.model || null,
      retryable: options.retryable ?? RETRYABLE.has(normalized),
    },
  });
}

/** 把任意异常收敛成模型层统一错误，不泄露凭据。 */
export function normalizeModelError(error, context = {}) {
  if (isAppError(error) && Object.prototype.hasOwnProperty.call(MODEL_ERROR_CODES, error.code)) {
    return error;
  }
  const code = error?.code;
  // 保留上游 Provider 的诊断信息（provider/HTTP 状态/安全 details），
  // 否则错误分类只能看到 code，鉴权失败、限流、超时等会被折叠成同一种错误。
  const carry = {
    providerId: error?.provider,
    status: Number.isInteger(error?.status) ? error.status : undefined,
    details: error?.details,
    cause: error,
  };
  const withCarry = (extra = {}) => ({ ...carry, ...context, ...extra });
  if (code === ERROR_CODES.PROVIDER_NOT_CONFIGURED) {
    return createModelError(MODEL_ERROR_CODES.INVALID_API_KEY, "模型 API Key 未配置", withCarry());
  }
  if (code === ERROR_CODES.QUOTA_EXCEEDED) {
    return createModelError(MODEL_ERROR_CODES.QUOTA_EXCEEDED, "模型额度不足", withCarry());
  }
  if (code === ERROR_CODES.RATE_LIMITED) {
    return createModelError(MODEL_ERROR_CODES.RATE_LIMITED, "模型请求被限流", withCarry());
  }
  if (code === ERROR_CODES.UNKNOWN_RATE_OR_QUOTA) {
    return createModelError(
      MODEL_ERROR_CODES.UNKNOWN_RATE_OR_QUOTA,
      "模型返回限流或额度错误，但无法确定具体原因",
      withCarry(),
    );
  }
  if (code === ERROR_CODES.TIMEOUT) {
    return createModelError(MODEL_ERROR_CODES.TIMEOUT, "模型请求超时", withCarry());
  }
  if (code === ERROR_CODES.NETWORK_ERROR) {
    return createModelError(MODEL_ERROR_CODES.NETWORK_ERROR, "模型网络请求失败", withCarry());
  }
  if (code === ERROR_CODES.INVALID_RESPONSE) {
    return createModelError(MODEL_ERROR_CODES.INVALID_RESPONSE, "模型响应不符合协议", withCarry());
  }
  if (code === ERROR_CODES.PROVIDER_HTTP_ERROR) {
    return createModelError(MODEL_ERROR_CODES.PROVIDER_ERROR, "模型服务返回错误", withCarry());
  }
  return createModelError(MODEL_ERROR_CODES.PROVIDER_ERROR, "模型调用失败", withCarry());
}

/** 安全 JSON：只返回 code/message/provider/model/status/retryable。 */
export function toModelErrorJSON(error, fallback = {}) {
  const normalized = normalizeModelError(error, fallback);
  return {
    code: normalized.code,
    message: normalized.publicMessage || "模型调用失败",
    providerId: normalized.provider || fallback.providerId || null,
    modelId: normalized.details?.model || fallback.modelId || null,
    status: normalized.status || null,
    retryable: Boolean(normalized.details?.retryable),
  };
}

export function isRetryableModelError(error) {
  return Boolean(error?.details?.retryable);
}

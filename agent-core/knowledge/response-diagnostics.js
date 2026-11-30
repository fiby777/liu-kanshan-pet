/**
 * P1.7-C P1-5：模型响应诊断。
 *
 * 只根据真实可得的错误信息与 Provider 返回的 finishReason 分类，不推测、不伪造。
 * finishReason 缺失时一律标记 unavailable。
 */

export const RESPONSE_DIAGNOSTICS_VERSION = "response-diagnostics-1.0";

export const RESPONSE_ERROR_KINDS = [
  "json_format",
  "missing_field",
  "empty_content",
  "truncated",
  "provider_shape",
  "unknown",
];

const TRUNCATION_REASONS = new Set(["length", "max_tokens", "max_output_tokens", "token_limit", "truncated"]);
const FILTER_REASONS = new Set(["content_filter", "safety", "sensitive"]);

/** 不可恢复的错误码：鉴权、额度、模型不可用、用户取消。 */
export const NON_RETRYABLE_CODES = new Set([
  "AUTH_FAILED",
  "AUTH_INVALID",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "QUOTA_EXCEEDED",
  "QUOTA",
  "INSUFFICIENT_QUOTA",
  "RATE_LIMITED",
  "MODEL_UNAVAILABLE",
  "ABORTED",
  "CANCELLED",
  "TIMEOUT",
  "REQUEST_TIMEOUT",
]);

export function normalizeFinishReason(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return { reason: "unavailable", available: false };
  return { reason: raw, available: true };
}

export function isTruncatedFinish(finishReason) {
  return TRUNCATION_REASONS.has(String(finishReason || "").trim().toLowerCase());
}

export function isFilteredFinish(finishReason) {
  return FILTER_REASONS.has(String(finishReason || "").trim().toLowerCase());
}

function looksLikeJson(text) {
  const raw = String(text || "").trim();
  return raw.startsWith("{") || raw.startsWith("[");
}

/**
 * 分类一次解析失败。返回 { kind, recoverable, detail }。
 * detail 只记录可观察事实（长度、finishReason、首字符），不记录正文。
 */
export function classifyResponseFailure({ text = "", finishReason = "", error = null } = {}) {
  const raw = String(text || "");
  const finish = normalizeFinishReason(finishReason);
  const detail = {
    version: RESPONSE_DIAGNOSTICS_VERSION,
    finishReason: finish.reason,
    finishReasonAvailable: finish.available,
    textLength: raw.length,
    startsWithJson: looksLikeJson(raw),
    errorCode: String(error?.code || ""),
  };

  if (isFilteredFinish(finish.reason)) {
    return { kind: "provider_shape", recoverable: false, detail: { ...detail, note: "content_filter" } };
  }
  if (finish.available && !["stop", "eos", "end_turn", "stop_sequence", "unavailable"].includes(finish.reason) && isTruncatedFinish(finish.reason)) {
    return { kind: "truncated", recoverable: true, detail };
  }
  if (!raw.trim()) {
    return { kind: "empty_content", recoverable: true, detail };
  }
  if (looksLikeJson(raw)) {
    return { kind: "json_format", recoverable: true, detail };
  }
  // 非 JSON 且未标记截断：内容形态不符（例如只返回散文或错误页）。
  if (raw.length > 0) {
    return { kind: "provider_shape", recoverable: true, detail };
  }
  return { kind: "unknown", recoverable: false, detail };
}

/** 解析成功但缺少必需字段。 */
export function classifyMissingFields(parsed, requiredKeys = []) {
  if (!requiredKeys.length) return null;
  const value = parsed && typeof parsed === "object" ? parsed : {};
  const missing = requiredKeys.filter((key) => value[key] === undefined || value[key] === null || value[key] === "");
  if (!missing.length) return null;
  return {
    kind: "missing_field",
    recoverable: true,
    detail: { version: RESPONSE_DIAGNOSTICS_VERSION, missingKeys: missing.slice(0, 8) },
  };
}

/** 截断时降低输出预算（不提高），并保留可审计的取值。 */
export function nextRetryBudget(maxTokens, { truncated = false } = {}) {
  const value = Number(maxTokens);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (!truncated) return value;
  return Math.max(512, Math.floor(value * 0.6));
}

/**
 * 是否允许重试：最多一次；不可恢复错误码、已取消或已超时都不重试。
 */
export function shouldRetry({ kind, errorCode = "", signal = null, attempted = 0, finishReason = "" } = {}) {
  if (attempted >= 1) return { retry: false, reason: "retry_limit" };
  if (signal && signal.aborted) return { retry: false, reason: "cancelled" };
  if (NON_RETRYABLE_CODES.has(String(errorCode || ""))) return { retry: false, reason: `non_retryable:${errorCode}` };
  if (isFilteredFinish(finishReason)) return { retry: false, reason: "content_filtered" };
  const recoverableKinds = new Set(["json_format", "empty_content", "truncated", "provider_shape", "missing_field"]);
  if (!recoverableKinds.has(String(kind || ""))) return { retry: false, reason: `unrecoverable:${kind || "unknown"}` };
  return { retry: true, reason: String(kind) };
}
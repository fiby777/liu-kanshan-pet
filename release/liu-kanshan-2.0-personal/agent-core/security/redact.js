/**
 * 统一敏感信息脱敏。只用于日志/错误上下文，不改变业务响应。
 */
const SECRET_KEY_RE = /(api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|secret|password|pairing[_-]?token|cookie)/i;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const LKS_TOKEN_RE = /\blks_[a-f0-9]{32,}\b/gi;
const SK_RE = /\bsk-[A-Za-z0-9_-]{12,}\b/g;

export function redactString(value, maxLength = 300) {
  if (typeof value !== "string") return value;
  const text = value
    .replace(BEARER_RE, "Bearer [REDACTED]")
    .replace(LKS_TOKEN_RE, "lks_[REDACTED]")
    .replace(SK_RE, "sk-[REDACTED]");
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

export function redactSensitive(value, depth = 0) {
  if (depth > 4) return "[DEPTH_LIMIT]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactSensitive(item, depth + 1));
  if (typeof value === "object") {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY_RE.test(key)) result[key] = "[REDACTED]";
      else result[key] = redactSensitive(item, depth + 1);
    }
    return result;
  }
  return String(value);
}

export function safeErrorForLog(error) {
  return {
    name: error?.name || "Error",
    message: redactString(error?.message || ""),
    code: error?.code || null,
  };
}

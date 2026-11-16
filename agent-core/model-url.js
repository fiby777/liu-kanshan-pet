/**
 * 阶段二十二：模型 Base URL 校验。
 *
 * 本阶段不提供用户自定义 URL UI，但把校验边界先实现出来，供未来复用。
 * 默认只允许 https；localhost/127.0.0.1 需要显式 allowLocalhost，
 * 仅供本地测试或未来“本地模型服务”显式开启。
 */

import { AppError, ERROR_CODES } from "./providers/errors.js";

const BLOCKED_HOSTS = new Set([
  "metadata.google.internal",
  "169.254.169.254",
  "0.0.0.0",
]);

function isPrivateIpv4(hostname) {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function validateModelBaseUrl(raw, { allowLocalhost = false } = {}) {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError("模型 API 地址不能为空", ERROR_CODES.INVALID_BASE_URL);
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AppError("模型 API 地址格式不合法", ERROR_CODES.INVALID_BASE_URL);
  }

  if (url.username || url.password) {
    throw new AppError("模型 API 地址不能包含用户名或密码", ERROR_CODES.INVALID_BASE_URL);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AppError("模型 API 地址只允许 http/https", ERROR_CODES.INVALID_BASE_URL);
  }
  if (url.hash || url.search) {
    throw new AppError("模型 API 地址不能包含查询参数或片段", ERROR_CODES.INVALID_BASE_URL);
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTS.has(hostname)) {
    throw new AppError("模型 API 地址指向受限主机", ERROR_CODES.INVALID_BASE_URL);
  }

  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  if (url.protocol === "http:" && !local) {
    throw new AppError("远程模型 API 必须使用 https", ERROR_CODES.INVALID_BASE_URL);
  }
  if (local && !allowLocalhost) {
    throw new AppError("本地模型地址未在配置中允许", ERROR_CODES.INVALID_BASE_URL);
  }
  if (!local && isPrivateIpv4(hostname)) {
    throw new AppError("模型 API 地址指向私网地址", ERROR_CODES.INVALID_BASE_URL);
  }

  return url.toString().replace(/\/+$/, "");
}

/** OpenAI Chat Completions 端点；允许 baseUrl 已包含 /chat/completions。 */
export function buildChatCompletionsUrl(baseUrl, { allowLocalhost = false } = {}) {
  const normalized = validateModelBaseUrl(baseUrl, { allowLocalhost });
  return normalized.endsWith("/chat/completions")
    ? normalized
    : `${normalized}/chat/completions`;
}

/**
 * P1.6-E-C：来源身份双轨制（新轨）。
 *
 * 设计约束（见 docs/STAGE40_P1_6_E_B_IMPLEMENTATION_PLAN.md）：
 * - 只做“旁挂身份”，绝不参与 source.id / evidenceId / canonicalEvidenceId / KB 节点 key。
 * - 纯函数：不读时钟、不读磁盘、不发起网络、不修改入参。
 * - 宁可分裂，不可误合并：不剥离 www.、不合并 http/https、保留非默认端口。
 */
import { createHash } from "node:crypto";

export const SOURCE_IDENTITY_VERSION = 1;
export const SOURCE_IDENTITY_ALGORITHM = "source-identity-1.0";

export const IDENTITY_STATUSES = [
  "resolved",
  "missing_url",
  "invalid_url",
  "unsupported_scheme",
  "unresolved",
];

/**
 * 只剥离“明确的跟踪参数”。集中维护，改动必须同时补测试。
 * 注意：不做前缀模糊匹配（避免误删 from_page 这类业务参数以外的东西时过于激进）。
 */
export const TRACKING_PARAM_PATTERN =
  /^(utm_[a-z0-9_]*|spm|scm|from|ref|ref_src|ref_url|share|share_token|share_source|fbclid|gclid|dclid|yclid|msclkid|_ga|_gl|mc_cid|mc_eid|igshid)$/i;

const UNRESERVED_PATTERN = /[A-Za-z0-9\-._~]/;
const HEX_PATTERN = /^[0-9a-fA-F]{2}$/;

/**
 * 规范化百分号编码：保留字符不解码，只把十六进制统一为大写；
 * 非保留字符（RFC 3986 unreserved）解码回原字符。
 */
export function normalizePercentEncoding(value) {
  const text = String(value || "");
  let output = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char !== "%" || index + 2 >= text.length) {
      output += char;
      continue;
    }
    const hex = text.slice(index + 1, index + 3);
    if (!HEX_PATTERN.test(hex)) {
      output += char;
      continue;
    }
    const decoded = String.fromCharCode(Number.parseInt(hex, 16));
    output += UNRESERVED_PATTERN.test(decoded) ? decoded : `%${hex.toUpperCase()}`;
    index += 2;
  }
  return output;
}

function normalizePath(pathname) {
  const normalized = normalizePercentEncoding(pathname || "/") || "/";
  if (normalized.length > 1) return normalized.replace(/\/+$/, "");
  return normalized;
}

function normalizeQuery(search) {
  const params = [];
  const flags = new Set();
  const source = new URLSearchParams(search || "");
  for (const [key, value] of source.entries()) {
    if (TRACKING_PARAM_PATTERN.test(key)) {
      flags.add("tracking_params_removed");
      continue;
    }
    params.push([key, value]);
  }
  params.sort(([leftKey, leftValue], [rightKey, rightValue]) => {
    if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1;
    if (leftValue === rightValue) return 0;
    return leftValue < rightValue ? -1 : 1;
  });
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  return { query, flags: [...flags] };
}

/**
 * 生成身份键（identityKey）。失败时给出稳定状态，绝不返回伪造值。
 * @returns {{key: string, status: string, flags: string[], scheme: string, host: string, path: string}}
 */
export function identityKeyOf(rawUrl) {
  const text = String(rawUrl == null ? "" : rawUrl).trim();
  const empty = { key: "", status: "missing_url", flags: [], scheme: "", host: "", path: "" };
  if (!text) return empty;

  let url;
  try {
    url = new URL(text);
  } catch {
    return { ...empty, status: "invalid_url" };
  }

  const scheme = url.protocol.toLowerCase();
  if (scheme !== "http:" && scheme !== "https:") {
    return { ...empty, status: "unsupported_scheme", scheme };
  }

  const flags = [];
  if (scheme === "http:") flags.push("http_scheme");
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host) return { ...empty, status: "invalid_url", scheme };
  const port = url.port ? `:${url.port}` : "";
  const path = normalizePath(url.pathname);
  const query = normalizeQuery(url.search);
  flags.push(...query.flags);

  return {
    key: `${scheme}//${host}${port}${path}${query.query}`,
    status: "resolved",
    flags: [...new Set(flags)],
    scheme,
    host,
    port,
    path,
  };
}

export function canonicalSourceIdOf(rawUrl) {
  const identity = identityKeyOf(rawUrl);
  const canonicalSourceId =
    identity.status === "resolved"
      ? `src_${createHash("sha256").update(identity.key, "utf8").digest("hex").slice(0, 16)}`
      : null;
  return {
    canonicalSourceId,
    identityKey: identity.status === "resolved" ? identity.key : "",
    status: identity.status,
    flags: identity.flags,
    identityVersion: SOURCE_IDENTITY_VERSION,
  };
}

/**
 * 只读解析来源身份：不修改入参、不写文件。
 * URL 取 finalUrl（重定向后权威地址）优先，其次 url。
 */
export function resolveSourceIdentity(source = {}, options = {}) {
  const input = source && typeof source === "object" ? source : {};
  const url = String(input.finalUrl || input.url || "").trim();
  const identity = canonicalSourceIdOf(url);
  const status =
    identity.status === "resolved" && options.forceUnresolved === true
      ? "unresolved"
      : identity.status;
  return {
    sourceId: String(input.id == null ? "" : input.id),
    canonicalSourceId: status === "resolved" ? identity.canonicalSourceId : null,
    canonicalSourceIdStatus: status,
    identityVersion: SOURCE_IDENTITY_VERSION,
    identityFlags: identity.flags,
    identityUrl: status === "resolved" ? url : "",
    identityKey: status === "resolved" ? identity.identityKey : "",
  };
}

/**
 * 生成写入 schema 的身份字段集（新任务用）。
 * 字段名遵循 P1.6-E-C 任务书：canonicalSourceId / canonicalSourceIdStatus / identityVersion / identityFlags / deepLinkUrl。
 */
export function identityFieldsOf(source = {}) {
  const resolved = resolveSourceIdentity(source);
  return {
    canonicalSourceId: resolved.canonicalSourceId || "",
    canonicalSourceIdStatus: resolved.canonicalSourceIdStatus,
    identityVersion: resolved.identityVersion,
    identityFlags: resolved.identityFlags.slice(0, 6),
    deepLinkUrl: String(source && source.deepLinkUrl ? source.deepLinkUrl : "").slice(0, 500),
  };
}

/** 证据侧旁挂元数据：只做展示/关联，不参与任何哈希。 */
export function canonicalSourceIdsOfSources(sources = [], { limit = 8 } = {}) {
  const ids = new Set();
  for (const source of Array.isArray(sources) ? sources : []) {
    const resolved = resolveSourceIdentity(source);
    if (resolved.canonicalSourceId) ids.add(resolved.canonicalSourceId);
  }
  return [...ids].sort().slice(0, limit);
}
/**
 * P1.6-E-C：写入 KB 节点 metadata 的身份旁挂信息。
 * 只包含辅助字段，绝不参与任何节点 key、哈希或校验结论。
 */
export function sourceIdentityMetadata(source = {}) {
  const identity = resolveSourceIdentity(source);
  const metadata = {
    canonicalSourceId: identity.canonicalSourceId,
    canonicalSourceIdStatus: identity.canonicalSourceIdStatus,
    sourceIdentityVersion: identity.identityVersion,
  };
  if (Array.isArray(identity.identityFlags) && identity.identityFlags.length) {
    metadata.sourceIdentityFlags = identity.identityFlags;
  }
  if (source.deepLinkUrl) metadata.deepLinkUrl = String(source.deepLinkUrl).slice(0, 500);
  return metadata;
}

/**
 * 本地 Agent Core 配对 Token。
 *
 * - 只在 127.0.0.1 上提供，不替代 CORS/Host 校验。
 * - Token 随机 32 字节，保存到 .data/api-token（600）。
 * - 浏览器扩展通过 /security/pair 获取；网页 Origin 不能伪造 chrome-extension://。
 * - /health 与 /security/pair 不要求 Token，其余 API 必须带 X-LKS-Token。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const AUTH_HEADER = "x-lks-token";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function atomicWrite(file, text) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readToken(file) {
  try {
    const token = fs.readFileSync(file, "utf8").trim();
    return /^lks_[a-f0-9]{48,96}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

function extensionIdOf(origin) {
  if (typeof origin !== "string") return null;
  const match = /^chrome-extension:\/\/([a-p]{32})$/i.exec(origin.trim());
  return match ? match[1].toLowerCase() : null;
}

export function createLocalAuth(options = {}) {
  const dataDir = path.resolve(options.dataDir || path.join(process.cwd(), ".data"));
  const file = path.join(dataDir, "api-token");
  const now = options.now || Date.now;
  const logger = options.logger || null;
  const allowedExtensionIds = Array.isArray(options.allowedExtensionIds)
    ? options.allowedExtensionIds.map((item) => String(item).toLowerCase())
    : [];
  let token = options.token || readToken(file);

  function ensureToken() {
    if (token) return token;
    token = `lks_${crypto.randomBytes(32).toString("hex")}`;
    atomicWrite(file, token);
    return token;
  }

  function pair(origin) {
    const extensionId = extensionIdOf(origin);
    if (!extensionId) {
      const error = new Error("配对请求必须来自浏览器扩展");
      error.code = "PAIR_ORIGIN_REQUIRED";
      error.status = 403;
      throw error;
    }
    if (allowedExtensionIds.length > 0 && !allowedExtensionIds.includes(extensionId)) {
      const error = new Error("扩展 ID 不在配对白名单中");
      error.code = "PAIR_EXTENSION_NOT_ALLOWED";
      error.status = 403;
      throw error;
    }
    const value = ensureToken();
    logger?.info?.("本地扩展配对成功", { extensionId, at: now() });
    return { token: value, pairedAt: now() };
  }

  function middleware(req, res, next) {
    if (req.path === "/health" || req.path === "/version" || req.path === "/security/pair") return next();
    const provided = req.headers[AUTH_HEADER] || req.headers["x-lks-token"];
    if (typeof provided === "string" && provided === ensureToken()) return next();
    logger?.warn?.("安全事件：拒绝未配对请求", { method: req.method, path: req.path });
    res.status(401).json({
      success: false,
      error: { code: "AUTH_REQUIRED", message: "请先完成本地扩展配对", retryable: false },
    });
    return undefined;
  }

  function status() {
    return { enabled: true, paired: Boolean(token), tokenFile: "api-token" };
  }

  return { ensureToken, pair, middleware, status, file };
}

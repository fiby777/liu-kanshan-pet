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

import { IS_WINDOWS, restrictFileToCurrentUser, verifyAcl } from "./windows-acl.js";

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

/** 旧版本或迁移来的 Token 可能仍继承目录 ACL：幂等收紧一次，失败直接抛错。 */
function ensureTokenAcl(file) {
  if (!IS_WINDOWS) return;
  const verdict = verifyAcl(file);
  if (verdict.ok) return;
  restrictFileToCurrentUser(file);
}

function extensionIdOf(origin) {
  if (typeof origin !== "string") return null;
  const match = /^chrome-extension:\/\/([a-p]{32})$/i.exec(origin.trim());
  return match ? match[1].toLowerCase() : null;
}

function readTrustedIds(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const ids = Array.isArray(data?.ids) ? data.ids : [];
    return ids.filter((item) => /^[a-p]{32}$/i.test(String(item))).map((item) => String(item).toLowerCase()).slice(-10);
  } catch {
    return [];
  }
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
  // ACL 状态只在一个进程内校验一次：verifyAcl 需要启动 PowerShell（约 1.3s），
  // 放在每个请求的鉴权中间件里会把所有带鉴权接口拖慢到 2s 以上（聊天超时、按钮卡顿）。
  let aclVerified = false;
  function ensureTokenAclOnce() {
    if (aclVerified || !token) return;
    ensureTokenAcl(file);
    aclVerified = true;
  }
  // 启动时立即校验/收紧已有 Token 文件的 ACL（旧版本创建的文件可能仍继承目录权限）。
  ensureTokenAclOnce();
  // 阶段四十五 P1：扩展 Origin 采用“显式白名单优先，否则首次配对信任（TOFU）”。
  // 只信任真正完成过配对的扩展 ID，避免任意 chrome-extension:// 直接调用本机 API。
  const trustFile = path.join(dataDir, "extension-origins.json");
  let trustedIds = readTrustedIds(trustFile);
  function trust(extensionId) {
    if (!extensionId || trustedIds.includes(extensionId)) return;
    trustedIds = [...trustedIds, extensionId].slice(-10);
    try {
      atomicWrite(trustFile, JSON.stringify({ ids: trustedIds, updatedAt: now() }, null, 2));
    } catch (error) {
      logger?.warn?.("扩展信任记录写入失败", { message: error?.message ?? String(error) });
    }
  }
  /**
   * 返回 "allow"（可直接访问）、"bootstrap"（只允许配对接口）或 "deny"。
   * - 配置了 ALLOWED_EXTENSION_IDS：只认这份白名单；
   * - 未配置但有已配对记录：只认这些 ID，新扩展只能先走配对；
   * - 都没有（首次启动）：允许配对，其余请求一律拒绝。
   */
  function extensionOriginDecision(origin) {
    const extensionId = extensionIdOf(origin);
    if (!extensionId) return "deny";
    if (allowedExtensionIds.length > 0) return allowedExtensionIds.includes(extensionId) ? "allow" : "deny";
    if (trustedIds.length > 0) return trustedIds.includes(extensionId) ? "allow" : "bootstrap";
    return "bootstrap";
  }
  function trustedExtensionIds() {
    return [...trustedIds];
  }

  function ensureToken() {
    if (token) return token;
    token = `lks_${crypto.randomBytes(32).toString("hex")}`;
    atomicWrite(file, token);
    // 创建后立即收紧 ACL；失败直接抛错，绝不静默保留继承来的宽松权限。
    restrictFileToCurrentUser(file);
    aclVerified = true;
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
    if (allowedExtensionIds.length === 0) trust(extensionId);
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
    return {
      enabled: true,
      paired: Boolean(token),
      tokenFile: "api-token",
      trustedExtensionIds: [...trustedIds],
      extensionIdAllowlistConfigured: allowedExtensionIds.length > 0,
    };
  }

  return { ensureToken, pair, middleware, status, file, extensionOriginDecision, trustedExtensionIds };
}

/**
 * 阶段二十三：本机模型 API Key 安全存储。
 *
 * 设计边界：
 * - 普通模型配置与密钥分离；配置只保存 credentialId。
 * - Windows 使用 DPAPI(CurrentUser) 加密，密文落盘到 agent-core/.data/credentials.json。
 * - 非 Windows / DPAPI 不可用时不降级为明文，直接报错；界面必须显示“不可用”。
 * - 不向前端/日志/错误详情返回密钥。
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = process.env.LKS_DATA_DIR
  ? path.resolve(process.env.LKS_DATA_DIR)
  : path.resolve(__dirname, ".data");
const CREDENTIAL_FILE = path.join(DEFAULT_DATA_DIR, "credentials.json");
const DPAPI_SCRIPT = path.resolve(__dirname, "credentials", "dpapi.ps1");

export const CREDENTIAL_STORE_VERSION = 1;
export const CREDENTIAL_ID_PATTERN = /^cred_[a-f0-9]{16,32}$/;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function atomicWrite(file, text) {
  ensureDir(path.dirname(file));
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, text, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, file);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    return null;
  }
}

function makeCredentialId(modelId) {
  const digest = crypto
    .createHash("sha256")
    .update(String(modelId) + ":" + crypto.randomBytes(16).toString("hex"))
    .digest("hex")
    .slice(0, 24);
  return `cred_${digest}`;
}

/**
 * @param {{
 *   dataDir?: string,
 *   platform?: NodeJS.Platform,
 *   execFileImpl?: Function,
 *   scriptPath?: string,
 *   now?: () => number,
 *   logger?: {warn?: Function} | null
 * }} options
 */
export function createCredentialStore(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  const file = path.join(dataDir, "credentials.json");
  const platform = options.platform || process.platform;
  const scriptPath = options.scriptPath || DPAPI_SCRIPT;
  const now = options.now || Date.now;
  const logger = options.logger || null;
  const execFileImpl = options.execFileImpl || spawnSync;
  const cache = new Map();
  let loaded = null;

  function supported() {
    return platform === "win32";
  }

  function readState() {
    if (loaded) return loaded;
    const parsed = readJson(file);
    if (!parsed || typeof parsed !== "object" || !parsed.entries || typeof parsed.entries !== "object") {
      loaded = { version: CREDENTIAL_STORE_VERSION, entries: {} };
      return loaded;
    }
    const entries = {};
    for (const [id, entry] of Object.entries(parsed.entries)) {
      if (!CREDENTIAL_ID_PATTERN.test(id)) continue;
      if (!entry || typeof entry.cipher !== "string" || !entry.cipher) continue;
      entries[id] = {
        cipher: entry.cipher,
        modelId: typeof entry.modelId === "string" ? entry.modelId.slice(0, 80) : "",
        updatedAt: Number(entry.updatedAt) || 0,
      };
    }
    loaded = { version: CREDENTIAL_STORE_VERSION, entries };
    return loaded;
  }

  function writeState(state) {
    atomicWrite(file, JSON.stringify(state, null, 2));
    loaded = state;
  }

  function runPowerShell(mode, input) {
    if (!supported()) {
      const error = new Error("当前平台不支持 Windows DPAPI 凭证存储");
      error.code = "CREDENTIAL_STORE_UNAVAILABLE";
      throw error;
    }
    const result = execFileImpl(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        "-Mode",
        mode,
      ],
      {
        input: String(input ?? ""),
        encoding: "utf8",
        timeout: 15000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      },
    );
    if (result.error || result.status !== 0) {
      const error = new Error(
        mode === "Protect" ? "凭证加密失败" : "凭证解密失败",
      );
      error.code = "CREDENTIAL_STORE_UNAVAILABLE";
      error.detail = String(result.stderr || result.error?.message || "").slice(0, 200);
      throw error;
    }
    const output = String(result.stdout || "").trim();
    if (!output) {
      const error = new Error(mode === "Protect" ? "凭证加密结果为空" : "凭证解密结果为空");
      error.code = "CREDENTIAL_STORE_UNAVAILABLE";
      throw error;
    }
    return output;
  }

  function saveCredential({ modelId, secret, credentialId } = {}) {
    if (!supported()) {
      const error = new Error("当前平台不支持 Windows DPAPI 凭证存储");
      error.code = "CREDENTIAL_STORE_UNAVAILABLE";
      throw error;
    }
    if (typeof secret !== "string" || secret.length < 1 || secret.length > 4096) {
      const error = new Error("API Key 长度不合法");
      error.code = "INVALID_API_KEY";
      throw error;
    }
    const id = CREDENTIAL_ID_PATTERN.test(String(credentialId || ""))
      ? credentialId
      : makeCredentialId(modelId);
    const cipher = runPowerShell("Protect", secret);
    const state = readState();
    state.entries[id] = {
      cipher,
      modelId: String(modelId || "").slice(0, 80),
      updatedAt: now(),
    };
    writeState(state);
    cache.set(id, secret);
    return id;
  }

  function getCredential(credentialId) {
    const id = String(credentialId || "");
    if (!CREDENTIAL_ID_PATTERN.test(id)) return null;
    if (cache.has(id)) return cache.get(id);
    const state = readState();
    const entry = state.entries[id];
    if (!entry) return null;
    const secret = runPowerShell("Unprotect", entry.cipher);
    cache.set(id, secret);
    return secret;
  }

  function updateCredential(credentialId, secret) {
    const state = readState();
    const entry = state.entries[String(credentialId || "")];
    if (!entry) return null;
    return saveCredential({
      modelId: entry.modelId,
      secret,
      credentialId,
    });
  }

  function deleteCredential(credentialId) {
    const id = String(credentialId || "");
    if (!CREDENTIAL_ID_PATTERN.test(id)) return false;
    const state = readState();
    if (!state.entries[id]) return false;
    delete state.entries[id];
    writeState(state);
    cache.delete(id);
    return true;
  }

  function hasCredential(credentialId) {
    const id = String(credentialId || "");
    if (!CREDENTIAL_ID_PATTERN.test(id)) return false;
    return Boolean(readState().entries[id]);
  }

  function listCredentials() {
    return Object.entries(readState().entries).map(([id, entry]) => ({
      credentialId: id,
      modelId: entry.modelId,
      updatedAt: entry.updatedAt,
    }));
  }

  /** 按模型读取最新一份凭证；仅后端模型适配器使用，不向前端暴露。 */
  function findCredentialByModelId(modelId) {
    const wanted = String(modelId || "").slice(0, 80);
    if (!wanted) return null;
    const entries = Object.entries(readState().entries)
      .filter(([, entry]) => entry.modelId === wanted)
      .sort((a, b) => Number(b[1].updatedAt || 0) - Number(a[1].updatedAt || 0));
    if (!entries.length) return null;
    const [credentialId, entry] = entries[0];
    const secret = getCredential(credentialId);
    return secret ? { credentialId, secret, updatedAt: entry.updatedAt } : null;
  }

  return {
    dataDir,
    file,
    supported,
    isAvailable: supported,
    saveCredential,
    getCredential,
    updateCredential,
    deleteCredential,
    hasCredential,
    listCredentials,
    findCredentialByModelId,
  };
}

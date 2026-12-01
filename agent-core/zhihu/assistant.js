/**
 * 阶段四十六：知乎直答的可选辅助服务配置。
 *
 * 产品原则：
 * 1. 首次启动只要求 GLM-4-Flash；知乎直答不是必填项。
 * 2. 知乎直答独立于通用模型列表（不能进入 /chat 的主/备模型自动选择）。
 * 3. 未配置/停用时不阻塞 GLM 普通聊天；需要它的功能必须明确提示“辅助服务不可用”，
 *    不得伪造调用成功。
 * 4. 密钥只走 DPAPI 凭证库，接口只返回“是否已配置”，永不回显密钥。
 * 5. 保留 .env 的 ZHIHU_ACCESS_SECRET 兼容：迁移前配置继续生效，界面显示来源为 env。
 */

import fs from "node:fs";
import path from "node:path";
import { ZHIHU } from "../config.js";
import {
  hasRuntimeZhihuSecret,
  setRuntimeZhihuEnabled,
  setRuntimeZhihuSecret,
} from "../providers/zhihu.js";

export const ZHIHU_ASSISTANT_VERSION = 1;
export const ZHIHU_ASSISTANT_FILE = "zhihu-assistant.json";

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    return null;
  }
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, text, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, file);
}

function normalizeConfig(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    version: ZHIHU_ASSISTANT_VERSION,
    enabled: source.enabled !== false,
    credentialId: typeof source.credentialId === "string" ? source.credentialId : "",
    lastTest: source.lastTest && typeof source.lastTest === "object" ? source.lastTest : null,
  };
}

function errorCodeOf(error) {
  return String(error?.code || error?.details?.code || "UNKNOWN").toUpperCase();
}

export function createZhihuAssistant(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : path.resolve(process.cwd(), ".data");
  const file = path.join(dataDir, ZHIHU_ASSISTANT_FILE);
  const credentialStore = options.credentialStore || null;
  /** 测试注入：{ getQuota(), isConfigured() }；生产使用 providers/zhihu 默认实例。 */
  const provider = options.provider || null;
  const logger = options.logger || null;
  const now = options.now || Date.now;
  const envSecret = options.envSecret !== undefined
    ? String(options.envSecret || "")
    : String(process.env.ZHIHU_ACCESS_SECRET || "");
  let config = null;
  let warnedMissingCredential = false;

  function load() {
    if (config) return config;
    config = normalizeConfig(readJson(file));
    return config;
  }

  function persist() {
    atomicWrite(file, JSON.stringify(load(), null, 2));
  }

  /** 从凭证库读取密钥并注入 Provider 运行时；读不到就回落到环境变量。 */
  function applyCredential() {
    const current = load();
    if (!current.credentialId || !credentialStore) {
      setRuntimeZhihuSecret("");
      setRuntimeZhihuEnabled(current.enabled);
      return;
    }
    try {
      const secret = credentialStore.getCredential(current.credentialId);
      setRuntimeZhihuSecret(secret || "");
      setRuntimeZhihuEnabled(current.enabled);
    } catch (error) {
      setRuntimeZhihuSecret("");
      setRuntimeZhihuEnabled(current.enabled);
      if (!warnedMissingCredential) {
        warnedMissingCredential = true;
        logger?.warn?.("知乎直答凭证读取失败，回退环境变量", { code: errorCodeOf(error) });
      }
    }
  }

  function init() {
    load();
    applyCredential();
    return status();
  }

  function secretSource() {
    const current = load();
    if (current.credentialId && hasRuntimeZhihuSecret()) return "ui";
    if (envSecret) return "env";
    return "none";
  }

  function status() {
    const current = load();
    const source = secretSource();
    const configured = source !== "none";
    const enabled = current.enabled !== false;
    return {
      configured,
      enabled,
      /** 真正可用：已配置且未停用。 */
      available: configured && enabled,
      source,
      hasSecret: configured,
      envCompatible: Boolean(envSecret),
      credentialId: current.credentialId || "",
      credentialStoreAvailable: credentialStore ? Boolean(credentialStore.isAvailable?.() ?? true) : false,
      model: ZHIHU.model,
      lastTest: current.lastTest,
    };
  }

  function save({ accessSecret, enabled } = {}) {
    const current = load();
    let credentialChanged = false;
    if (typeof enabled === "boolean") {
      current.enabled = enabled;
    }
    if (typeof accessSecret === "string" && accessSecret.trim() !== "") {
      if (!credentialStore) {
        const error = new Error("本机凭证库不可用，无法保存知乎直答密钥");
        error.code = "CREDENTIAL_STORE_UNAVAILABLE";
        throw error;
      }
      if (!credentialStore.isAvailable?.()) {
        const error = new Error("本机凭证库不可用，无法保存知乎直答密钥");
        error.code = "CREDENTIAL_STORE_UNAVAILABLE";
        throw error;
      }
      const credentialId = credentialStore.saveCredential({
        modelId: "zhihu",
        secret: accessSecret.trim(),
        credentialId: current.credentialId || undefined,
      });
      current.credentialId = credentialId;
      credentialChanged = true;
    }
    persist();
    if (credentialChanged) applyCredential();
    else setRuntimeZhihuEnabled(current.enabled);
    return status();
  }

  function disable() {
    return save({ enabled: false });
  }

  function enable() {
    return save({ enabled: true });
  }

  async function test() {
    const state = status();
    if (!state.configured) {
      return {
        ok: false,
        status: "CONFIG_INCOMPLETE",
        configured: false,
        errorCode: "PROVIDER_NOT_CONFIGURED",
        message: "未配置知乎直答辅助服务，普通聊天不受影响。",
        remaining: null,
        latencyMs: null,
        testedAt: now(),
      };
    }
    if (!state.enabled) {
      return {
        ok: false,
        status: "DISABLED",
        configured: true,
        errorCode: "DISABLED",
        message: "知乎直答已停用；需要时可重新启用。",
        remaining: null,
        latencyMs: null,
        testedAt: now(),
      };
    }
    const started = now();
    let result;
    try {
      const value = provider
        ? await provider.getQuota()
        : await (await import("../providers/zhihu.js")).getQuota();
      result = {
        ok: true,
        status: "CONNECTED",
        configured: true,
        errorCode: null,
        message: "知乎直答连接成功",
        remaining: Number.isFinite(Number(value?.remaining)) ? Number(value.remaining) : null,
        latencyMs: Math.max(0, now() - started),
        testedAt: now(),
      };
    } catch (error) {
      result = {
        ok: false,
        status: "FAILED",
        configured: true,
        errorCode: errorCodeOf(error),
        message: String(error?.message || "知乎直答连接测试失败").slice(0, 200),
        remaining: null,
        latencyMs: Math.max(0, now() - started),
        testedAt: now(),
      };
    }
    const current = load();
    current.lastTest = {
      ok: result.ok,
      status: result.status,
      errorCode: result.errorCode,
      latencyMs: result.latencyMs,
      testedAt: result.testedAt,
    };
    persist();
    return result;
  }

  return { init, status, save, enable, disable, test };
}

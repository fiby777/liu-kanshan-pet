/**
 * 阶段二十三：模型普通配置持久化。
 *
 * 只保存非敏感信息；API Key 由 credential-store.js 单独保存。
 * 默认模型为 GLM（内置项），自定义模型存于 agent-core/.data/models.json。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateModelBaseUrl } from "./model-url.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = process.env.LKS_DATA_DIR
  ? path.resolve(process.env.LKS_DATA_DIR)
  : path.resolve(__dirname, ".data");
const DEFAULT_FILE = path.join(DEFAULT_DATA_DIR, "models.json");
const ID_PATTERN = /^[a-z][a-z0-9_-]{2,39}$/;
const RESERVED = new Set(["glm", "zhihu"]);
const PROTOCOLS = new Set(["openai-chat"]);
const MAX_MODELS = 20;
const TASK_TAGS = new Set(["chat", "knowledge", "math", "coding", "long_text", "reasoning", "creative", "tool"]);
const PUBLIC_STATUS = new Set([
  "NOT_TESTED",
  "CONNECTED",
  "FAILED",
  "DISABLED",
  "CONFIG_INCOMPLETE",
]);

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, text, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, file);
}

function text(value, max = 120) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function bool(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function publicStatus(value) {
  const status = String(value || "").toUpperCase();
  return PUBLIC_STATUS.has(status) ? status : "NOT_TESTED";
}

export function createModelConfigStore(options = {}) {
  const file = options.file ? path.resolve(options.file) : DEFAULT_FILE;
  const now = options.now || Date.now;
  const logger = options.logger || null;
  let state = { version: 1, defaultId: "glm", models: [] };

  function load() {
    try {
      const raw = fs.readFileSync(file, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") throw new Error("配置不是对象");
      const models = [];
      for (const item of Array.isArray(parsed.models) ? parsed.models : []) {
        try {
          const normalized = normalizeRecord(item);
          if (normalized && !models.some((m) => m.id === normalized.id)) models.push(normalized);
        } catch (error) {
          logger?.warn?.("跳过损坏的模型配置", { message: error.message });
        }
      }
      const defaultId = text(parsed.defaultId, 40) || "glm";
      state = {
        version: 1,
        defaultId,
        models: models.slice(0, MAX_MODELS),
      };
    } catch (error) {
      if (error?.code !== "ENOENT") {
        logger?.warn?.("模型配置读取失败，使用空配置", { message: error.message });
      }
      state = { version: 1, defaultId: "glm", models: [] };
    }
    return state;
  }

  function persist() {
    atomicWrite(file, JSON.stringify(state, null, 2));
  }

  function normalizeRecord(input) {
    if (!input || typeof input !== "object") throw new Error("模型配置无效");
    const id = text(input.id, 40);
    if (!ID_PATTERN.test(id) || RESERVED.has(id)) throw new Error("模型 ID 不合法");
    const baseUrl = text(input.baseUrl, 500);
    const allowLocalhost = bool(input.allowLocalhost, false);
    const validated = validateModelBaseUrl(baseUrl, { allowLocalhost });
    if (!PROTOCOLS.has(input.protocol || "openai-chat")) throw new Error("不支持的 API 协议");
    const model = text(input.model, 120);
    if (!model) throw new Error("Model ID 不能为空");
    const credentialId = text(input.credentialId, 64);
    return {
      id,
      label: text(input.label, 80) || id,
      provider: text(input.provider, 40) || "custom",
      kind: "openai-compatible",
      protocol: "openai-chat",
      baseUrl: validated,
      model,
      allowLocalhost,
      authType: text(input.authType, 20) || "bearer",
      credentialId: credentialId || null,
      enabled: bool(input.enabled, true),
      status: publicStatus(input.status),
      lastTestedAt: Number(input.lastTestedAt) || null,
      lastError: text(input.lastError, 200) || "",
      capabilities: input.capabilities && typeof input.capabilities === "object"
        ? { ...input.capabilities }
        : {},
      priority: Number.isFinite(Number(input.priority)) ? Math.max(0, Math.min(100, Math.round(Number(input.priority)))) : 50,
      tags: Array.isArray(input.tags)
        ? Array.from(new Set(input.tags.filter((item) => typeof item === "string" && TASK_TAGS.has(item)))).slice(0, 8)
        : [],
      createdAt: Number(input.createdAt) || now(),
      updatedAt: Number(input.updatedAt) || now(),
    };
  }

  function get(id) {
    return state.models.find((item) => item.id === id) || null;
  }

  function list() {
    return state.models.map((item) => ({ ...item }));
  }

  function create(input) {
    load();
    if (state.models.length >= MAX_MODELS) {
      const error = new Error(`最多只能添加 ${MAX_MODELS} 个模型`);
      error.code = "MODEL_LIMIT";
      throw error;
    }
    const record = normalizeRecord({ ...input, createdAt: now(), updatedAt: now() });
    if (get(record.id)) {
      const error = new Error("模型 ID 已存在");
      error.code = "MODEL_EXISTS";
      throw error;
    }
    state.models.push(record);
    persist();
    return { ...record };
  }

  function update(id, patch) {
    load();
    const index = state.models.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const current = state.models[index];
    const next = normalizeRecord({
      ...current,
      ...patch,
      id: current.id,
      createdAt: current.createdAt,
      updatedAt: now(),
    });
    state.models[index] = next;
    persist();
    return { ...next };
  }

  function remove(id) {
    load();
    const index = state.models.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const [removed] = state.models.splice(index, 1);
    if (state.defaultId === id) state.defaultId = "glm";
    persist();
    return { ...removed };
  }

  function setDefault(id) {
    load();
    if (id !== "glm" && !get(id)) {
      const error = new Error("模型不存在");
      error.code = "MODEL_NOT_FOUND";
      throw error;
    }
    state.defaultId = id;
    persist();
    return id;
  }

  function setStatus(id, status, extra = {}) {
    load();
    const item = get(id);
    if (!item) return null;
    item.status = publicStatus(status);
    item.lastTestedAt = extra.lastTestedAt ?? item.lastTestedAt;
    item.lastError = text(extra.lastError, 200) || "";
    if (extra.capabilities && typeof extra.capabilities === "object") {
      item.capabilities = { ...extra.capabilities };
    }
    item.updatedAt = now();
    persist();
    return { ...item };
  }

  function setEnabled(id, enabled) {
    return update(id, { enabled: bool(enabled, true) });
  }

  load();
  return {
    file,
    load,
    list,
    get,
    create,
    update,
    remove,
    setDefault,
    setStatus,
    setEnabled,
    getDefaultId: () => state.defaultId,
    getState: () => JSON.parse(JSON.stringify(state)),
  };
}

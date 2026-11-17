/**
 * 阶段二十六：模型调度设置。
 *
 * 只保存模式/手动模型/是否允许降级；不保存 Key、不保存聊天内容。
 * 文件损坏时回退 default + GLM，而不是阻塞聊天。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = process.env.LKS_DATA_DIR
  ? path.resolve(process.env.LKS_DATA_DIR)
  : path.resolve(__dirname, ".data");
const DEFAULT_FILE = path.join(DEFAULT_DATA_DIR, "model-routing.json");
const MODES = new Set(["manual", "default", "auto"]);

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, text, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, file);
}

export function createModelRoutingStore(options = {}) {
  const file = options.file ? path.resolve(options.file) : DEFAULT_FILE;
  const now = options.now || Date.now;
  const logger = options.logger || null;
  let state = { version: 1, mode: "default", manualModelId: "", allowFallback: true, updatedAt: null };

  function normalize(input, current = {}) {
    const source = input && typeof input === "object" ? input : {};
    const mode = MODES.has(source.mode) ? source.mode : current.mode || "default";
    const manualModelId =
      typeof source.manualModelId === "string"
        ? source.manualModelId.trim().slice(0, 80)
        : current.manualModelId || "";
    const allowFallback = typeof source.allowFallback === "boolean"
      ? source.allowFallback
      : current.allowFallback !== false;
    return {
      version: 1,
      mode,
      manualModelId,
      allowFallback,
      updatedAt: Number(source.updatedAt) || (input && Object.keys(source).length ? now() : current.updatedAt || null),
    };
  }

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      state = normalize(parsed, state);
    } catch (error) {
      if (error?.code !== "ENOENT") {
        logger?.warn?.("模型调度配置读取失败，回退默认", { message: error.message });
      }
      state = { version: 1, mode: "default", manualModelId: "", allowFallback: true, updatedAt: null };
    }
    return { ...state };
  }

  function save(patch) {
    const next = normalize({ ...state, ...(patch || {}) }, state);
    atomicWrite(file, JSON.stringify(next, null, 2));
    state = next;
    return { ...state };
  }

  load();
  return {
    file,
    load,
    get: () => ({ ...state }),
    save,
  };
}

export { MODES };

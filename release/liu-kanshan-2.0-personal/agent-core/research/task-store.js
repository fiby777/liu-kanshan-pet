/**
 * 研究任务持久化。任务只存 JSON 元数据与来源引用，不复制知乎全文。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { RESEARCH_ID_PATTERN, RESEARCH_LIMITS, RESEARCH_SCHEMA_VERSION } from "./config.js";
import { ResearchError } from "./errors.js";
import { normalizeResearchTask } from "./schema.js";

export const RESEARCH_STORE_VERSION = 1;

function safeId(id) {
  if (!RESEARCH_ID_PATTERN.test(String(id || ""))) {
    throw new ResearchError("INVALID_RESEARCH_ID", "研究任务 ID 非法", { status: 400 });
  }
  return String(id);
}

export function createResearchTaskStore({
  dir = path.resolve(process.cwd(), ".data", "research-tasks"),
  now = () => new Date(),
  logger = console,
  maxTasks = RESEARCH_LIMITS.maxStoredTasks,
} = {}) {
  let initialized = false;
  const root = path.resolve(dir);

  async function init() {
    if (initialized) return;
    await fs.mkdir(root, { recursive: true });
    initialized = true;
  }

  function fileFor(id) {
    return path.join(root, safeId(id) + ".json");
  }

  async function writeAtomic(task) {
    await init();
    const json = JSON.stringify(task, null, 2);
    if (Buffer.byteLength(json, "utf8") > RESEARCH_LIMITS.maxTaskBytes) {
      throw new ResearchError("RESEARCH_TASK_TOO_LARGE", "研究任务超过大小上限", { status: 413 });
    }
    const target = fileFor(task.taskId);
    const temp = target + ".tmp-" + process.pid + "-" + Math.random().toString(16).slice(2);
    await fs.writeFile(temp, json + "\n", "utf8");
    let lastError = null;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        await fs.rename(temp, target);
        return;
      } catch (error) {
        lastError = error;
        if (!["EPERM", "EACCES", "EBUSY"].includes(error?.code)) break;
        await new Promise((resolve) => setTimeout(resolve, 30 * (attempt + 1)));
      }
    }
    await fs.rm(temp, { force: true }).catch(() => {});
    throw lastError;
  }

  async function save(raw) {
    const task = normalizeResearchTask(raw);
    await writeAtomic(task);
    await prune();
    return task;
  }

  async function load(id) {
    await init();
    const target = fileFor(id);
    try {
      const raw = await fs.readFile(target, "utf8");
      try {
        return normalizeResearchTask(JSON.parse(raw));
      } catch (error) {
        const corrupt = target + ".corrupt-" + Date.now();
        await fs.rename(target, corrupt).catch(() => {});
        logger.warn?.("研究任务文件损坏，已隔离", { taskId: id, code: "RESEARCH_CORRUPT_TASK" });
        return null;
      }
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async function list() {
    await init();
    const names = await fs.readdir(root).catch(() => []);
    const tasks = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -5);
      if (!RESEARCH_ID_PATTERN.test(id)) continue;
      const task = await load(id).catch(() => null);
      if (task) tasks.push(task);
    }
    tasks.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return tasks;
  }

  async function remove(id) {
    await init();
    await fs.rm(fileFor(id), { force: true });
  }

  async function prune() {
    const tasks = await list();
    if (tasks.length <= maxTasks) return tasks;
    const removeList = tasks.slice(maxTasks);
    for (const task of removeList) await remove(task.taskId);
    return tasks.slice(0, maxTasks);
  }

  async function getMeta() {
    return {
      version: RESEARCH_STORE_VERSION,
      schemaVersion: RESEARCH_SCHEMA_VERSION,
      dir: root,
      maxTasks,
    };
  }

  return { init, save, load, list, remove, prune, getMeta, dir: root };
}

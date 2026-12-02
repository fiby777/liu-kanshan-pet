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

  /**
   * 列表路径的关键优化：此前 75 个任务文件逐个 await 读取，单次 list 约 2.3s（Windows 上每个
   * 文件约 30ms），而 Agent 页每 2.5s 轮询一次、每次 save 又会触发 prune→list，事件循环被反复占满。
   * 这里改为有限并发读取，语义（含损坏隔离、规范化、按 updatedAt 排序）保持不变。
   */
  const LIST_CONCURRENCY = 8;
  async function readTasks(names) {
    const tasks = new Array(names.length).fill(null);
    let cursor = 0;
    async function worker() {
      while (cursor < names.length) {
        const index = cursor;
        cursor += 1;
        tasks[index] = await load(names[index]).catch(() => null);
      }
    }
    const workers = Array.from({ length: Math.min(LIST_CONCURRENCY, names.length) }, () => worker());
    await Promise.all(workers);
    return tasks.filter(Boolean);
  }

  async function list() {
    await init();
    const names = await fs.readdir(root).catch(() => []);
    const ids = names
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .filter((id) => RESEARCH_ID_PATTERN.test(id));
    const tasks = await readTasks(ids);
    tasks.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return tasks;
  }

  async function count() {
    await init();
    const names = await fs.readdir(root).catch(() => []);
    return names.filter((name) => name.endsWith(".json") && RESEARCH_ID_PATTERN.test(name.slice(0, -5))).length;
  }

  async function remove(id) {
    await init();
    await fs.rm(fileFor(id), { force: true });
  }

  async function prune(limit = maxTasks) {
    const cap = Math.max(1, Math.round(Number(limit) || maxTasks));
    // 未超上限时只数文件，不再为每次 save 付一次全量 list 的代价。
    const total = await count();
    if (total <= cap) return [];
    const tasks = await list();
    if (tasks.length <= cap) return tasks;
    const removeList = tasks.slice(cap);
    for (const task of removeList) await remove(task.taskId);
    return tasks.slice(0, cap);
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

/**
 * 阶段三十六：学习数据持久化。
 *
 * 与知识库一样使用单文件本地状态：.data/learning/state.json。
 * 写入串行、临时文件 + rename，损坏文件隔离后回退空状态，不覆盖用户知识库。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { LEARNING_SCHEMA_VERSION, normalizeState } from "./schema.js";

const FILE_NAME = "state.json";

function emptyState(now) {
  return normalizeState({ version: LEARNING_SCHEMA_VERSION }, now());
}

export function createLearningStore({ dir, logger = console, now = Date.now } = {}) {
  if (!dir) throw new Error("createLearningStore 需要 dir");
  const root = path.resolve(dir);
  const file = path.join(root, FILE_NAME);
  let initialized = false;
  let chain = Promise.resolve();

  async function init() {
    if (initialized) return;
    await fs.mkdir(root, { recursive: true });
    initialized = true;
  }

  async function read() {
    await init();
    try {
      const raw = JSON.parse(await fs.readFile(file, "utf8"));
      return normalizeState(raw, now());
    } catch (error) {
      if (error?.code === "ENOENT") return emptyState(now);
      logger.warn?.("学习数据文件损坏，已隔离并使用空状态", { code: error?.code || "LEARNING_STATE_CORRUPT" });
      try {
        await fs.rename(file, `${file}.corrupt-${Date.now()}`);
      } catch (_) {}
      return emptyState(now);
    }
  }

  async function write(state) {
    await init();
    const normalized = normalizeState(state, now());
    normalized.updatedAt = new Date(now()).toISOString();
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(normalized, null, 2), { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, file);
    return normalized;
  }

  function update(mutator) {
    const run = chain.then(async () => {
      await init();
      const state = await read();
      const result = await mutator(state);
      await write(state);
      return result;
    });
    chain = run.catch(() => {});
    return run;
  }

  return { init, read, write, update, file, root };
}

/**
 * 阶段三十五：个人知识库持久化。
 *
 * 单个本地 JSON 文件（个人规模）。写操作串行 + 临时文件 + rename，避免并发覆盖。
 * 文件位于 .data/knowledge-base，因此会被阶段二十九的 .data 加密备份覆盖。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { createEmptyState, migrateState, normalizeState } from "./schema.js";

const FILE_NAME = "state.json";

export function createKBStore({ dir, logger = console, now = Date.now } = {}) {
  if (!dir) throw new Error("createKBStore 需要 dir");
  const root = path.resolve(dir);
  const file = path.join(root, FILE_NAME);
  let initialized = false;
  let migrated = false;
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
      if (Number(raw?.version || 1) < 2) {
        if (!migrated) {
          migrated = true;
          const backup = `${file}.v${Number(raw.version) || 1}-${Date.now()}.bak`;
          await fs.copyFile(file, backup).catch((error) => logger.warn?.("知识库迁移备份失败", { code: error?.code || "KB_BACKUP_FAILED" }));
        }
        return migrateState(raw, now);
      }
      return normalizeState(raw, now);
    } catch (error) {
      if (error?.code === "ENOENT") return createEmptyState(now);
      logger.warn?.("知识库文件损坏，已隔离并使用空状态", { code: error?.code || "KB_STATE_CORRUPT" });
      try {
        await fs.rename(file, `${file}.corrupt-${Date.now()}`);
      } catch (_) {}
      return createEmptyState(now);
    }
  }

  async function write(state) {
    await init();
    const normalized = normalizeState(state, now);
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

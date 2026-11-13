/**
 * Memory Manager 接口预留（阶段八新增）。
 *
 * 阶段八**不**开发长期记忆系统，也**不**把聊天内容自动写进记忆。
 * 这里只定义接口与一个空实现，保证阶段十接记忆时不用改模型调用链。
 *
 * 设计约束（与用户要求一致）：
 * 1. 不引入数据库；阶段十先在现有 chrome.storage.local 上做评估。
 * 2. 记忆读写必须是显式的：只有上层主动调用 write，才会产生记忆。
 * 3. 容量受控：超过 capacity 时由实现方决定淘汰策略，绝不无限增长。
 */

/** 记忆条目的类型（预留）。 */
export const MEMORY_KINDS = Object.freeze([
  "fact",
  "preference",
  "goal",
  "event",
]);

/** 单条记忆的最大字符数。 */
export const MEMORY_TEXT_LIMIT = 500;

/** 默认容量上限（条）。 */
export const DEFAULT_MEMORY_CAPACITY = 200;

/** 归一化一条记忆；非法输入返回 null。 */
export function normalizeMemory(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;

  const text =
    typeof entry.text === "string" ? entry.text.trim().slice(0, MEMORY_TEXT_LIMIT) : "";
  if (!text) return null;

  return {
    id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : null,
    kind: MEMORY_KINDS.includes(entry.kind) ? entry.kind : "fact",
    text,
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
  };
}

/**
 * 空记忆实现：读永远为空，写永远不落盘。
 * 阶段八的默认实现，用来明确「本阶段不记忆任何聊天内容」。
 */
export function createNoopMemory() {
  return {
    kind: "noop",
    async get() {
      return null;
    },
    async list() {
      return [];
    },
    async search() {
      return [];
    },
    async write() {
      return { stored: false, reason: "memory-disabled" };
    },
    async update() {
      return { updated: false, reason: "memory-disabled" };
    },
    async remove() {
      return false;
    },
    async clear() {
      return { cleared: false, reason: "memory-disabled" };
    },
    capacity() {
      return { used: 0, limit: DEFAULT_MEMORY_CAPACITY };
    },
  };
}

/**
 * 内存版记忆实现：仅用于测试与阶段十的本地原型。
 * 它不写 chrome.storage、不写文件，进程退出即消失。
 */
export function createInMemoryMemory(options = {}) {
  const capacity = options.capacity ?? DEFAULT_MEMORY_CAPACITY;
  const now = options.now ?? Date.now;
  let sequence = 0;
  /** @type {Map<string, object>} */
  const entries = new Map();

  function trim() {
    while (entries.size > capacity) {
      const oldest = [...entries.values()].sort(
        (a, b) => a.createdAt - b.createdAt,
      )[0];
      if (!oldest) break;
      entries.delete(oldest.id);
    }
  }

  return {
    kind: "memory",
    async get(id) {
      const entry = entries.get(id);
      return entry ? { ...entry } : null;
    },
    async list() {
      return [...entries.values()]
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((entry) => ({ ...entry }));
    },
    async search(keyword) {
      const needle = typeof keyword === "string" ? keyword.trim() : "";
      if (!needle) return [];
      return [...entries.values()]
        .filter((entry) => entry.text.includes(needle))
        .map((entry) => ({ ...entry }));
    },
    async write(entry) {
      const normalized = normalizeMemory(entry);
      if (!normalized) return { stored: false, reason: "invalid" };

      sequence += 1;
      const id = normalized.id || `mem-${now().toString(36)}-${sequence}`;
      entries.set(id, { ...normalized, id, createdAt: normalized.createdAt || now() });
      trim();
      return { stored: true, id };
    },
    async update(id, patch) {
      const current = entries.get(id);
      if (!current) return { updated: false, reason: "not-found" };
      const next = normalizeMemory({ ...current, ...patch, id });
      if (!next) return { updated: false, reason: "invalid" };
      entries.set(id, { ...next, createdAt: current.createdAt });
      return { updated: true, id };
    },
    async remove(id) {
      return entries.delete(id);
    },
    async clear() {
      const count = entries.size;
      entries.clear();
      return { cleared: true, removed: count };
    },
    capacity() {
      return { used: entries.size, limit: capacity };
    },
  };
}

/** 记忆管理器：把实现包一层，固定对外接口（阶段十替换实现即可）。 */
export function createMemoryManager(store = createNoopMemory()) {
  return {
    store,
    isEnabled: store.kind !== "noop",
    get: (id) => store.get(id),
    list: () => store.list(),
    search: (keyword) => store.search(keyword),
    write: (entry) => store.write(entry),
    update: (id, patch) => store.update(id, patch),
    remove: (id) => store.remove(id),
    clear: () => store.clear(),
    capacity: () => store.capacity(),
  };
}

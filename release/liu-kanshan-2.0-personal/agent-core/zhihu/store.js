import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { contentKey, dedupeZhihuContents, normalizeZhihuContent } from "./content.js";

export const ZHIHU_CACHE_VERSION = 1;
const DEFAULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_ITEMS = 200;

/** 轻量内容缓存：复用现有 .data 目录，不引入数据库。 */
export function createZhihuStore(options = {}) {
  const filePath = options.filePath || path.join(process.cwd(), ".data", "zhihu-cache.json");
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : DEFAULT_TTL_MS;
  const maxItems = Number(options.maxItems) > 0 ? Number(options.maxItems) : DEFAULT_MAX_ITEMS;
  const now = options.now || (() => Date.now());
  const logger = options.logger || null;
  let items = new Map();
  let loaded = false;

  function isFresh(item) {
    const at = Date.parse(item?.provenance?.fetchedAt || "");
    return Number.isFinite(at) && now() - at <= ttlMs;
  }

  async function persist() {
    const payload = {
      version: ZHIHU_CACHE_VERSION,
      savedAt: new Date(now()).toISOString(),
      items: [...items.values()],
    };
    await mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    await writeFile(tmp, JSON.stringify(payload), "utf8");
    await rename(tmp, filePath);
  }

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(await readFile(filePath, "utf8"));
      const list = Array.isArray(parsed?.items) ? parsed.items : [];
      items = new Map(list.filter(isFresh).map((item) => [contentKey(item), item]));
      prune();
    } catch (error) {
      if (error?.code !== "ENOENT") logger?.warn?.("知乎内容缓存读取失败", { code: error?.code || "READ_FAILED" });
      items = new Map();
    }
  }

  function prune() {
    for (const [key, item] of items) if (!isFresh(item)) items.delete(key);
    if (items.size <= maxItems) return;
    const ordered = [...items.entries()].sort((a, b) =>
      String(a[1].provenance?.fetchedAt || "").localeCompare(String(b[1].provenance?.fetchedAt || "")));
    for (const [key] of ordered.slice(0, items.size - maxItems)) items.delete(key);
  }

  async function upsertMany(list = []) {
    await load();
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const item = normalizeZhihuContent(raw, {
        sourceMethod: raw.provenance?.sourceMethod || "official_api",
        urlFallback: raw.url,
        now: new Date(now()),
      });
      const key = contentKey(item);
      const existing = items.get(key);
      // 页面 DOM/手动选区正文优先于官方搜索片段，不能被后续搜索摘要覆盖。
      items.set(key, existing ? dedupeZhihuContents([existing, item])[0] : item);
    }
    prune();
    try { await persist(); } catch (error) { logger?.warn?.("知乎内容缓存写入失败", { code: error?.code || "WRITE_FAILED" }); }
    return list.length;
  }

  async function findByUrl(url) {
    await load();
    const wanted = normalizeZhihuContent({ url }, { sourceMethod: "official_api" });
    return items.get(contentKey(wanted)) || null;
  }

  async function list(limit = 20) {
    await load();
    prune();
    return [...items.values()]
      .sort((a, b) => String(b.provenance?.fetchedAt || "").localeCompare(String(a.provenance?.fetchedAt || "")))
      .slice(0, Math.max(1, Math.min(100, Number(limit) || 20)));
  }

  async function clear() {
    items = new Map();
    loaded = true;
    try { await persist(); } catch { /* cache is best effort */ }
  }

  return { filePath, load, upsertMany, findByUrl, list, clear, size: () => items.size };
}

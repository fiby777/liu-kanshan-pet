/**
 * 阶段二十八：用户主动保存的阅读资料库。
 * 只使用 chrome.storage.local；默认不保存文章全文。
 */
(() => {
  "use strict";
  const KEY = "readingLibrary";
  const LIMIT = 100;
  const TEXT_LIMIT = 12000;

  function normalizeUrl(url) {
    try {
      const parsed = new URL(url);
      parsed.hash = "";
      ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "spm"].forEach((key) => parsed.searchParams.delete(key));
      return parsed.href.replace(/\/$/, "");
    } catch (_) { return String(url || ""); }
  }

  function normalizeItem(item, index = 0) {
    if (!item || typeof item !== "object") return null;
    const url = String(item.url || "");
    const title = String(item.title || "").trim().slice(0, 240);
    if (!url || !title) return null;
    return {
      id: String(item.id || `read_${(item.savedAt || Date.now())}_${index}`).slice(0, 80),
      title,
      url,
      normalizedUrl: String(item.normalizedUrl || normalizeUrl(url)).slice(0, 2000),
      site: String(item.site || "").slice(0, 160),
      author: String(item.author || "").slice(0, 120),
      publishTime: String(item.publishTime || "").slice(0, 80),
      contentHash: String(item.contentHash || "").slice(0, 40),
      summary: item.summary && typeof item.summary === "object" ? item.summary : null,
      analysis: item.analysis && typeof item.analysis === "object" ? item.analysis : null,
      note: String(item.note || "").slice(0, 2000),
      content: String(item.content || "").slice(0, TEXT_LIMIT),
      savedAt: Number.isFinite(item.savedAt) ? item.savedAt : Date.now(),
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
    };
  }

  function read() {
    return new Promise((resolve) => {
      if (!globalThis.chrome?.storage?.local) { resolve([]); return; }
      chrome.storage.local.get(KEY, (data) => {
        void chrome.runtime.lastError;
        resolve(Array.isArray(data?.[KEY]) ? data[KEY].map(normalizeItem).filter(Boolean) : []);
      });
    });
  }

  function write(items) {
    return new Promise((resolve, reject) => {
      if (!globalThis.chrome?.storage?.local) { reject(new Error("storage unavailable")); return; }
      chrome.storage.local.set({ [KEY]: items.slice(0, LIMIT) }, () => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(items);
      });
    });
  }

  async function list(query = {}) {
    let items = await read();
    const text = String(query.text || "").trim().toLowerCase();
    const site = String(query.site || "").trim().toLowerCase();
    if (text) items = items.filter((item) => `${item.title} ${item.note} ${item.site}`.toLowerCase().includes(text));
    if (site) items = items.filter((item) => item.site.toLowerCase() === site);
    return items.sort((a, b) => b.savedAt - a.savedAt);
  }

  async function save(payload) {
    const item = normalizeItem(payload, Date.now());
    if (!item) throw new Error("资料缺少标题或 URL");
    const items = await read();
    const duplicate = items.find((entry) => entry.normalizedUrl === item.normalizedUrl);
    if (duplicate && duplicate.contentHash === item.contentHash) {
      const merged = { ...duplicate, note: item.note || duplicate.note, summary: item.summary || duplicate.summary, analysis: item.analysis || duplicate.analysis, updatedAt: Date.now() };
      const next = items.map((entry) => entry.id === duplicate.id ? merged : entry);
      await write(next);
      return { item: merged, duplicate: true, updated: true };
    }
    const next = [item, ...items.filter((entry) => entry.normalizedUrl !== item.normalizedUrl)].slice(0, LIMIT);
    await write(next);
    return { item, duplicate: Boolean(duplicate), updated: Boolean(duplicate) };
  }

  async function update(id, patch) {
    const items = await read();
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) throw new Error("资料不存在");
    const next = items.slice();
    next[index] = normalizeItem({ ...items[index], ...patch, id, updatedAt: Date.now() }, index);
    await write(next);
    return next[index];
  }

  async function remove(id) {
    const items = await read();
    const next = items.filter((item) => item.id !== id);
    if (next.length === items.length) throw new Error("资料不存在");
    await write(next);
    return true;
  }

  window.LiuKanshanReadingLibrary = { KEY, LIMIT, normalizeUrl, list, save, update, remove };
})();

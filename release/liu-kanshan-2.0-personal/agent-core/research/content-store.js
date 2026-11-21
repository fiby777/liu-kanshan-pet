/**
 * 研究正文持久化：任务只保存 contentRef/hash，不把全文塞进任务 JSON。
 * 每个内容一个文件，按内容哈希去重；写入使用临时文件+rename。
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const RESEARCH_CONTENT_VERSION = 1;
const MAX_CONTENT = 200000;

function clean(value) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").trim().slice(0, MAX_CONTENT);
}

function hashContent({ url, title, content }) {
  return createHash("sha256").update(`${url || ""}\n${title || ""}\n${content || ""}`).digest("hex");
}

export function createResearchContentStore({ dir, logger = null, now = () => new Date() } = {}) {
  const root = dir || path.join(process.cwd(), ".data", "research-content");

  function fileFor(hash) {
    if (!/^[a-f0-9]{64}$/.test(String(hash || ""))) throw new Error("正文引用非法");
    return path.join(root, hash + ".json");
  }

  async function put({ url = "", title = "", content = "", origin = "", status = "", isTruncated = false } = {}) {
    const body = clean(content);
    if (!body) return null;
    const hash = hashContent({ url, title, content: body });
    await mkdir(root, { recursive: true });
    const file = fileFor(hash);
    const payload = {
      version: RESEARCH_CONTENT_VERSION,
      hash,
      url: String(url || "").slice(0, 500),
      title: String(title || "").slice(0, 300),
      origin: String(origin || "").slice(0, 40),
      status: String(status || "").slice(0, 20),
      isTruncated: isTruncated === true,
      length: body.length,
      content: body,
      savedAt: new Date(now()).toISOString(),
    };
    try {
      const existing = JSON.parse(await readFile(file, "utf8"));
      if (existing?.content === body) return { hash, length: body.length };
    } catch (_) { /* 首次写入或旧文件损坏，重建 */ }
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(payload), "utf8");
    await rename(tmp, file);
    return { hash, length: body.length };
  }

  async function get(hash) {
    try {
      const parsed = JSON.parse(await readFile(fileFor(hash), "utf8"));
      return parsed && typeof parsed.content === "string" ? parsed : null;
    } catch (error) {
      if (error?.code !== "ENOENT") logger?.warn?.("研究正文读取失败", { code: error?.code || "READ_FAILED" });
      return null;
    }
  }

  async function has(hash) {
    return Boolean(await get(hash));
  }

  return { root, put, get, has, version: RESEARCH_CONTENT_VERSION };
}

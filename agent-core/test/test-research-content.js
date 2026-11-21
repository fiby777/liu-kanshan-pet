import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { contentStatusOf, contentToSearchItem } from "../zhihu/content.js";
import { createResearchContentStore } from "../research/content-store.js";

test("内容状态区分全文、部分、摘要和失败", () => {
  assert.equal(contentStatusOf({ content: "正文", provenance: { sourceMethod: "page_dom", contentVerified: true } }), "FULL_TEXT");
  assert.equal(contentStatusOf({ content: "正文".repeat(100), provenance: { sourceMethod: "official_api" } }), "PARTIAL_TEXT");
  assert.equal(contentStatusOf({ snippet: "摘要", provenance: { sourceMethod: "official_api" } }), "SUMMARY_ONLY");
  assert.equal(contentStatusOf({}), "FAILED");
});

test("搜索项保留正文和来源状态，不冒充全文", () => {
  const item = contentToSearchItem({
    contentType: "answer",
    contentId: "1",
    title: "标题",
    content: "正文".repeat(1000),
    snippet: "摘要",
    author: { name: "作者" },
    url: "https://www.zhihu.com/answer/1",
    metadata: {},
    provenance: { sourceMethod: "official_api", contentVerified: false, fetchedAt: "2026-01-01T00:00:00.000Z" },
  });
  assert.equal(item.contentStatus, "PARTIAL_TEXT");
  assert.equal(item.isTruncated, true);
  assert.ok(item.content.length > 0);
  assert.equal(item.snippet.length <= 500, true);
});

test("研究正文按哈希持久化并可读取", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lks-research-content-"));
  try {
    const store = createResearchContentStore({ dir });
    const saved = await store.put({ url: "https://zhuanlan.zhihu.com/p/1", title: "文章", content: "正文内容", origin: "page_dom", status: "FULL_TEXT" });
    assert.match(saved.hash, /^[a-f0-9]{64}$/);
    const loaded = await store.get(saved.hash);
    assert.equal(loaded.content, "正文内容");
    assert.equal(loaded.origin, "page_dom");
    assert.equal(await store.has(saved.hash), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 阶段三十二 /zhihu HTTP 路由测试（Mock，不访问真实知乎）。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { createApp } from "../server.js";

const logger = { info() {}, warn() {}, error() {} };

const service = {
  calls: [],
  async search(input) {
    this.calls.push(["search", input]);
    if (!input.query) {
      const error = new Error("缺少搜索关键词");
      error.code = "ZHIHU_INVALID_QUERY";
      throw error;
    }
    return { query: input.query, items: [{ title: "结果", contentType: "answer", contentId: "1" }], total: 1 };
  },
  async hot() {
    return { items: [{ title: "热榜", rank: 1, url: "https://www.zhihu.com/question/1" }] };
  },
  resolve({ url }) {
    if (!url) {
      const error = new Error("缺少链接");
      error.code = "ZHIHU_INVALID_URL";
      throw error;
    }
    return { contentType: "answer", contentId: "1", canonicalUrl: url };
  },
  async getContent() {
    const error = new Error("需要用户打开页面读取");
    error.code = "ZHIHU_CONTENT_REQUIRES_PAGE";
    throw error;
  },
  async listCached() {
    return [];
  },
  async cachePage(page) {
    return { cached: true, url: page.url };
  },
};

async function withApp(fn) {
  const app = createApp({ logger, allowedOrigins: ["https://www.zhihu.com"], zhihuService: service });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("/zhihu/search 返回统一结果并传递参数", async () => {
  service.calls.length = 0;
  await withApp(async (base) => {
    const response = await fetch(`${base}/zhihu/search?q=${encodeURIComponent("AI Agent")}&count=3`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.items[0].title, "结果");
    assert.equal(service.calls[0][1].query, "AI Agent");
    assert.equal(service.calls[0][1].count, 3);
  });
});

test("/zhihu/search 缺少关键词返回 400", async () => {
  await withApp(async (base) => {
    const response = await fetch(`${base}/zhihu/search`);
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error.code, "ZHIHU_INVALID_QUERY");
  });
});

test("/zhihu/hot 与 /zhihu/resolve 返回成功结构", async () => {
  await withApp(async (base) => {
    const hot = await fetch(`${base}/zhihu/hot?limit=5`);
    assert.equal(hot.status, 200);
    assert.equal((await hot.json()).data.items[0].rank, 1);
    const resolved = await fetch(`${base}/zhihu/resolve?url=${encodeURIComponent("https://www.zhihu.com/question/1")}`);
    assert.equal(resolved.status, 200);
    assert.equal((await resolved.json()).data.contentId, "1");
  });
});

test("/zhihu/content 未缓存返回 409，/zhihu/cache 写入返回 201", async () => {
  await withApp(async (base) => {
    const missing = await fetch(`${base}/zhihu/content?url=${encodeURIComponent("https://www.zhihu.com/question/1")}`);
    assert.equal(missing.status, 409);
    assert.equal((await missing.json()).error.code, "ZHIHU_CONTENT_REQUIRES_PAGE");
    const cached = await fetch(`${base}/zhihu/cache`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://www.zhihu.com/question/1", content: "正文" }),
    });
    assert.equal(cached.status, 201);
    assert.equal((await cached.json()).data.cached, true);
  });
});

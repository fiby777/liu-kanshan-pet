/** 阶段三十五 /kb 路由测试（真实 KB service，临时目录）。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server.js";
import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";

const logger = { info() {}, warn() {}, error() {} };

async function withApp(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lks-kb-http-"));
  const store = createKBStore({ dir, logger });
  await store.init();
  const kbService = createKBService({ store, logger });
  const app = createApp({ logger, kbService, allowedOrigins: ["https://www.zhihu.com"] });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
}

const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

test("知识资产 HTTP 创建、读取、搜索与图谱", async () => {
  await withApp(async (base) => {
    const created = await fetch(`${base}/kb/assets`, json("POST", { type: "card", title: "RAG 卡片", summary: "检索增强", content: "RAG 是检索增强生成" }));
    assert.equal(created.status, 201);
    const body = await created.json();
    const id = body.data.asset.id;
    assert.ok(id);
    assert.equal((await fetch(`${base}/kb/assets/${id}`)).status, 200);
    const search = await (await fetch(`${base}/kb/search?q=检索`)).json();
    assert.equal(search.data.total, 1);
    const graph = await (await fetch(`${base}/kb/graph`)).json();
    assert.equal(graph.data.nodes.length, 1);
    const stats = await (await fetch(`${base}/kb/stats`)).json();
    assert.equal(stats.data.assets, 1);
  });
});

test("专题、标签与关系 HTTP 路由", async () => {
  await withApp(async (base) => {
    const asset = (await (await fetch(`${base}/kb/assets`, json("POST", { type: "note", title: "知识 A", content: "内容" }))).json()).data.asset;
    const assetB = (await (await fetch(`${base}/kb/assets`, json("POST", { type: "note", title: "知识 B", content: "内容" }))).json()).data.asset;
    const topic = (await (await fetch(`${base}/kb/topics`, json("POST", { name: "AI" }))).json()).data.topic;
    const tag = (await (await fetch(`${base}/kb/tags`, json("POST", { name: "Agent" }))).json()).data.tag;
    assert.equal((await fetch(`${base}/kb/assets/${asset.id}/topics/${topic.id}`, json("POST", {}))).status, 200);
    assert.equal((await fetch(`${base}/kb/assets/${asset.id}/tags/${tag.id}`, json("POST", {}))).status, 200);
    const relation = await fetch(`${base}/kb/relations`, json("POST", { fromId: asset.id, toId: assetB.id, type: "same_topic" }));
    assert.equal(relation.status, 201);
  });
});

test("知识库错误返回稳定结构", async () => {
  await withApp(async (base) => {
    const missing = await fetch(`${base}/kb/assets/kb_missing`);
    assert.equal(missing.status, 404);
    const body = await missing.json();
    assert.equal(body.success, false);
    assert.equal(body.error.code, "KB_ASSET_NOT_FOUND");
  });
});

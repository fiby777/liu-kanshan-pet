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
  try { await fn(`http://127.0.0.1:${server.address().port}`, kbService); }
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

test("证据链 HTTP 路由返回报告→观点→证据→来源并可 404", async () => {
  await withApp(async (base, kb) => {
    const task = {
      taskId: "research_http_graph_0001",
      status: "completed",
      title: "HTTP 证据链测试",
      report: {
        title: "HTTP 证据链测试",
        abstract: "用于验证证据链路由。",
        conclusion: "成本会持续下降。",
        viewpoints: [{ id: "v1", title: "成本会持续下降", summary: "成本下降" }],
        evidence: [
          {
            evidenceId: "e1",
            claim: "成本会持续下降",
            excerpt: "模型成本在两年内下降了一个数量级。",
            verificationStatus: "verified",
            supportingSourceIds: ["s1"],
            type: "support",
          },
          {
            evidenceId: "e2",
            claim: "成本会持续下降",
            excerpt: "",
            verificationStatus: "verified",
            supportingSourceIds: ["s1"],
            type: "support",
          },
        ],
        references: [{ sourceId: "s1", title: "来源样例", url: "https://example.com/cost" }],
      },
      sources: [{ sourceId: "s1", id: "s1", title: "来源样例", url: "https://example.com/cost", sourceType: "official", contentStatus: "PARTIAL_TEXT" }],
      quality: { overall: 50 },
    };
    const deposited = await kb.depositResearch(task, {});
    assert.equal(deposited.duplicate, false);
    const reportId = deposited.asset.id;

    const graphRes = await fetch(`${base}/kb/evidence-graph?reportId=${encodeURIComponent(reportId)}&depth=2`);
    assert.equal(graphRes.status, 200);
    const graph = (await graphRes.json()).data;
    assert.equal(graph.counts.claims, 1);
    assert.equal(graph.counts.evidence, 2);
    assert.equal(graph.counts.sources, 1);
    const evidence = graph.nodes.filter((node) => node.type === "evidence");
    const verified = evidence.filter((node) => node.metadata?.verificationStatus === "verified");
    assert.equal(verified.length, 1, "空摘录证据不得 verified");
    assert.ok(graph.edges.every((edge) => typeof edge.method === "string" && typeof edge.status === "string"));

    const missing = await fetch(`${base}/kb/evidence-graph?reportId=kb_missing`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, "KB_GRAPH_ROOT_MISSING");
  });
});

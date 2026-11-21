/** 阶段三十四 /research 执行路由测试（Mock 服务，不调用真实工具）。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "../server.js";
import { ResearchError } from "../research/errors.js";

const logger = { info() {}, warn() {}, error() {} };
const task = { taskId: "research_abcdefgh", status: "searching" };

function makeService() {
  return {
    calls: [],
    async init() {},
    async start(id) { this.calls.push(["start", id]); return { ...task, taskId: id }; },
    async pause(id) { this.calls.push(["pause", id]); return { ...task, taskId: id, status: "paused" }; },
    async resume(id) { this.calls.push(["resume", id]); return { ...task, taskId: id, status: "continuing" }; },
    async cancel(id) { this.calls.push(["cancel", id]); return { ...task, taskId: id, status: "cancelled" }; },
    async updateReportMeta(id, meta) { this.calls.push(["report-meta", id, meta]); return { ...task, taskId: id, reportMeta: meta }; },
  };
}

async function withApp(service, fn) {
  const app = createApp({ logger, allowedOrigins: ["https://www.zhihu.com"], researchService: service });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

function post(base, path) {
  return fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

test("研究执行状态路由全部可用", async () => {
  const service = makeService();
  await withApp(service, async (base) => {
    const start = await post(base, "/research/tasks/research_abcdefgh/start");
    assert.equal(start.status, 202);
    assert.equal((await start.json()).data.task.status, "searching");
    const pause = await post(base, "/research/tasks/research_abcdefgh/pause");
    assert.equal(pause.status, 200);
    assert.equal((await post(base, "/research/tasks/research_abcdefgh/resume")).status, 202);
    assert.equal((await post(base, "/research/tasks/research_abcdefgh/cancel")).status, 200);
    assert.deepEqual(service.calls.map((item) => item[0]), ["start", "pause", "resume", "cancel"]);
  });
});

test("研究执行冲突按 ResearchError 状态返回", async () => {
  const service = makeService();
  service.start = async () => { throw new ResearchError("RESEARCH_START_CONFLICT", "不能开始", { status: 409 }); };
  await withApp(service, async (base) => {
    const response = await post(base, "/research/tasks/research_abcdefgh/start");
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.error.code, "RESEARCH_START_CONFLICT");
  });
});

test("研究报告元数据可更新且校验入口", async () => {
  const service = makeService();
  await withApp(service, async (base) => {
    const response = await fetch(`${base}/research/tasks/research_abcdefgh/report-meta`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "新标题", favorite: true, topicId: "topic_abcdefgh" }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.task.reportMeta.favorite, true);
    assert.deepEqual(service.calls.at(-1), ["report-meta", "research_abcdefgh", { title: "新标题", favorite: true, topicId: "topic_abcdefgh" }]);
  });
});

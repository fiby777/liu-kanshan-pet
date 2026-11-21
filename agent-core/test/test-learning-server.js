/** 阶段三十六 /learning 路由测试（真实学习 service，临时目录）。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server.js";
import { createLearningStore } from "../learning/store.js";
import { createLearningService } from "../learning/service.js";

const logger = { info() {}, warn() {}, error() {} };
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

async function withApp(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lks-learning-http-"));
  const store = createLearningStore({ dir, logger });
  const learningService = createLearningService({ store, logger });
  const app = createApp({ logger, learningService, allowedOrigins: ["https://www.zhihu.com"] });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
}

test("学习任务 HTTP 创建、完成与快照", async () => {
  await withApp(async (base) => {
    const created = await fetch(`${base}/learning/tasks`, json("POST", { title: "复习 Agent 架构", estimatedMinutes: 20, clientRequestId: "http-1" }));
    assert.equal(created.status, 201);
    const task = (await created.json()).data.task;
    assert.ok(task.id);
    const again = await fetch(`${base}/learning/tasks`, json("POST", { title: "重复", clientRequestId: "http-1" }));
    assert.equal(again.status, 200);
    assert.equal((await again.json()).data.task.id, task.id);
    const done = await fetch(`${base}/learning/tasks/${task.id}/complete`, json("POST", { minutes: 15, summary: "已复习" }));
    assert.equal(done.status, 200);
    const snapshot = await (await fetch(`${base}/learning/snapshot`)).json();
    assert.equal(snapshot.data.tasks.length, 1);
    assert.equal(snapshot.data.records.length, 1);
    assert.equal(snapshot.data.stats.minutes, 15);
    const recordId = snapshot.data.records[0].id;
    const edited = await fetch(`${base}/learning/records/${recordId}`, json("PATCH", { summary: "编辑后的总结" }));
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).data.record.summary, "编辑后的总结");
    const removed = await fetch(`${base}/learning/records/${recordId}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    const after = await (await fetch(`${base}/learning/records`)).json();
    assert.equal(after.data.records.length, 0);
  });
});

test("学习计划 HTTP draft、确认与任务生成", async () => {
  await withApp(async (base) => {
    const plan = (await (await fetch(`${base}/learning/plans`, json("POST", {
      name: "测试计划",
      tasks: [{ title: "任务一" }, { title: "任务二" }],
    }))).json()).data.plan;
    assert.equal(plan.status, "draft");
    assert.equal((await (await fetch(`${base}/learning/tasks`)).json()).data.tasks.length, 0);
    const confirmed = await (await fetch(`${base}/learning/plans/${plan.id}/confirm`, json("POST", {}))).json();
    assert.equal(confirmed.data.tasks.length, 2);
    assert.equal((await (await fetch(`${base}/learning/tasks`)).json()).data.tasks.length, 2);
  });
});

test("专注命令 HTTP 与学习会话记录", async () => {
  await withApp(async (base) => {
    const task = (await (await fetch(`${base}/learning/tasks`, json("POST", { title: "专注任务" }))).json()).data.task;
    const start = await (await fetch(`${base}/learning/focus/start`, json("POST", { taskId: task.id, minutes: 25 }))).json();
    assert.equal(start.data.focus.status, "starting");
    const ack = await (await fetch(`${base}/learning/commands/${start.data.command.id}/ack`, json("POST", { focusStatus: "running" }))).json();
    assert.equal(ack.data.focus.status, "running");
    const completed = await (await fetch(`${base}/learning/focus/complete`, json("POST", { taskId: task.id, minutes: 12 }))).json();
    assert.equal(completed.data.record.minutes, 12);
    assert.equal(completed.data.focus.status, "idle");
  });
});

test("复习 HTTP 与错误结构", async () => {
  await withApp(async (base) => {
    const review = (await (await fetch(`${base}/learning/reviews`, json("POST", { assetId: "kb_1", title: "知识复习" }))).json()).data.review;
    assert.equal(review.status, "pending");
    const done = await (await fetch(`${base}/learning/reviews/${review.id}/complete`, json("POST", { feedback: "basic" }))).json();
    assert.equal(done.data.days, 7);
    const missing = await fetch(`${base}/learning/tasks/task_missing/complete`, json("POST", {}));
    assert.equal(missing.status, 404);
    const body = await missing.json();
    assert.equal(body.error.code, "LEARNING_TASK_NOT_FOUND");
  });
});

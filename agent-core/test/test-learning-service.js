import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLearningStore } from "../learning/store.js";
import { createLearningService } from "../learning/service.js";

const logger = { info() {}, warn() {}, error() {} };

async function setup(now = Date.now()) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lks-learning-"));
  const clock = () => now;
  const store = createLearningStore({ dir, logger, now: clock });
  const service = createLearningService({ store, logger, now: clock });
  await service.init();
  return { dir, store, service };
}

test("学习任务创建幂等、完成写入真实记录", async () => {
  const { dir, service } = await setup();
  try {
    const first = await service.createTask({ title: "理解 Agent 规划", estimatedMinutes: 25, clientRequestId: "req-1" });
    assert.equal(first.duplicate, false);
    const again = await service.createTask({ title: "重复请求", clientRequestId: "req-1" });
    assert.equal(again.duplicate, true);
    assert.equal(again.task.id, first.task.id);
    const done = await service.completeTask(first.task.id, { minutes: 18, summary: "完成规划章节" });
    assert.equal(done.task.status, "done");
    assert.equal(done.task.actualMinutes, 18);
    assert.equal(done.record.minutes, 18);
    assert.equal(done.record.summary, "完成规划章节");
    const snapshot = await service.snapshot({ date: first.task.date });
    assert.equal(snapshot.tasks.length, 1);
    assert.equal(snapshot.records.length, 1);
    assert.equal(snapshot.stats.done, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("计划草稿先确认再创建任务，并自动完成计划", async () => {
  const { dir, service } = await setup();
  try {
    const { plan, requiresConfirmation } = await service.createPlan({
      name: "AI Agent 一周计划",
      goal: "理解 Agent 架构",
      tasks: [{ title: "基础概念", estimatedMinutes: 20 }, { title: "工具调用", estimatedMinutes: 30 }],
    });
    assert.equal(requiresConfirmation, true);
    assert.equal(plan.status, "draft");
    assert.equal((await service.listTasks()).tasks.length, 0);
    const confirmed = await service.confirmPlan(plan.id);
    assert.equal(confirmed.tasks.length, 2);
    assert.equal((await service.listTasks()).tasks.length, 2);
    const duplicate = await service.confirmPlan(plan.id);
    assert.equal(duplicate.duplicate, true);
    for (const task of confirmed.tasks) await service.completeTask(task.id, { minutes: 10 });
    const plans = (await service.listPlans()).plans;
    assert.equal(plans.find((item) => item.id === plan.id).status, "completed");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("专注命令与真实会话记录", async () => {
  const { dir, service } = await setup();
  try {
    const { task } = await service.createTask({ title: "阅读上下文管理", estimatedMinutes: 25 });
    const start = await service.createFocusCommand("start", { taskId: task.id, minutes: 25 });
    assert.equal(start.focus.status, "starting");
    await service.ackCommand(start.command.id, { focusStatus: "running" });
    const completed = await service.completeFocus({ taskId: task.id, minutes: 17 });
    assert.equal(completed.session.focusMinutes, 17);
    assert.equal(completed.record.minutes, 17);
    assert.equal(completed.focus.status, "idle");
    const tasks = await service.listTasks();
    assert.equal(tasks.tasks[0].actualMinutes, 17);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("复习完成按反馈生成下一次复习，不重复建同资产任务", async () => {
  const { dir, service } = await setup();
  try {
    const first = await service.createReview({ assetId: "kb_asset_1", title: "Agent 记忆", dueAt: new Date().toISOString() });
    const again = await service.createReview({ assetId: "kb_asset_1", title: "Agent 记忆" });
    assert.equal(again.duplicate, true);
    assert.equal(again.review.id, first.review.id);
    const done = await service.completeReview(first.review.id, { feedback: "basic" });
    assert.equal(done.days, 7);
    assert.equal(done.review.status, "done");
    assert.equal(done.next.status, "pending");
    const pending = await service.listReviews({ due: false });
    assert.equal(pending.reviews.length, 1);
    assert.ok(pending.reviews[0].dueAt);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("学习状态持久化，重载后任务与统计不丢失", async () => {
  const { dir, store, service } = await setup();
  try {
    const { task } = await service.createTask({ title: "持久化任务", estimatedMinutes: 10 });
    await service.completeTask(task.id, { minutes: 10 });
    const reloaded = createLearningService({ store, logger });
    const snapshot = await reloaded.snapshot({ date: task.date });
    assert.equal(snapshot.tasks.length, 1);
    assert.equal(snapshot.stats.minutes, 10);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("任务可关联知识库资产和专题，不复制正文", async () => {
  const { dir, service } = await setup();
  try {
    const { task } = await service.createTask({
      title: "复习知识卡片",
      kbAssetIds: ["kb_a", "kb_b"],
      topicId: "topic_1",
      estimatedMinutes: 15,
      priority: "high",
    });
    assert.deepEqual(task.kbAssetIds, ["kb_a", "kb_b"]);
    assert.equal(task.topicId, "topic_1");
    assert.equal(task.priority, "high");
    assert.equal(task.content, undefined);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

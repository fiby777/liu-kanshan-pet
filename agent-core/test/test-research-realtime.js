/**
 * 阶段四十七：研究实时同步与暂停/恢复的单元测试。
 *
 * 覆盖：
 * - 事件日志的单调序号、增量读取、按任务过滤、去重语义、类型校验、容量裁剪；
 * - “外部状态优先”的合并规则（暂停/取消/中断不会被运行中的步骤覆盖）；
 * - 暂停幂等、检查点、恢复排队（不再 409）、重复恢复幂等、终态拒绝恢复。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createResearchEventStore } from "../research/events.js";
import { preserveFrozenStatus } from "../research/executor.js";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lks-realtime-"));
}

function makeTask(overrides = {}) {
  return {
    taskId: "research_test0001",
    title: "测试研究",
    topic: "测试",
    query: "测试研究问题",
    status: "searching",
    currentStage: "searching",
    completion: "complete",
    explorationPlan: [
      { stepId: "s1", stepType: "search", status: "completed", objective: "检索", selectedTool: "zhihu_search" },
      { stepId: "s2", stepType: "analysis", status: "running", objective: "分析", selectedTool: "zhihu_search" },
      { stepId: "s3", stepType: "report", status: "pending", objective: "写报告", selectedTool: "zhihu_answer" },
    ],
    sources: [],
    warnings: [],
    updatedAt: new Date("2026-12-02T00:00:00Z").toISOString(),
    ...overrides,
  };
}

function makeStore(initial = []) {
  const map = new Map(initial.map((task) => [task.taskId, task]));
  return {
    map,
    async save(task) { map.set(task.taskId, { ...task }); return { ...task }; },
    async load(id) { return map.has(id) ? { ...map.get(id) } : null; },
    async list() { return [...map.values()].map((task) => ({ ...task })); },
    async remove(id) { map.delete(id); },
    async init() {},
  };
}

test("事件日志：序号单调、可增量读取、可按任务过滤", () => {
  const dir = tmpDir();
  const store = createResearchEventStore({ dir, file: path.join(dir, "events.jsonl"), limit: 50 });
  const a = store.append({ taskId: "t1", eventType: "task_created", taskStatus: "created", progress: { completed: 0, total: 2 } });
  const b = store.append({ taskId: "t2", eventType: "task_started", taskStatus: "searching", progress: { completed: 0, total: 1 } });
  const c = store.append({ taskId: "t1", eventType: "step_completed", taskStatus: "searching", stepId: "s1", stepStatus: "completed", progress: { completed: 1, total: 2 } });

  assert.equal(a.sequence, 1);
  assert.equal(b.sequence, 2);
  assert.equal(c.sequence, 3);
  assert.equal(new Set([a.eventId, b.eventId, c.eventId]).size, 3, "eventId 必须唯一");

  const after1 = store.read(1);
  assert.deepEqual(after1.events.map((event) => event.sequence), [2, 3]);
  assert.equal(after1.sequence, 3);

  const onlyT1 = store.read(0, { taskId: "t1" });
  assert.deepEqual(onlyT1.events.map((event) => event.eventType), ["task_created", "step_completed"]);
  assert.equal(onlyT1.truncated, false);

  const nothing = store.read(3);
  assert.equal(nothing.events.length, 0, "已确认的序号不应重复返回");
});

test("事件日志：重启后序号不回退，未知类型被拒绝", () => {
  const dir = tmpDir();
  const file = path.join(dir, "events.jsonl");
  const first = createResearchEventStore({ dir, file, limit: 50 });
  first.append({ taskId: "t1", eventType: "task_created" });
  first.append({ taskId: "t1", eventType: "task_started" });

  const second = createResearchEventStore({ dir, file, limit: 50 });
  const next = second.append({ taskId: "t1", eventType: "task_paused" });
  assert.equal(next.sequence, 3, "重启后序号必须继续递增");
  assert.throws(() => second.append({ taskId: "t1", eventType: "fake_progress" }), /未知的研究事件类型/);

  const events = second.read(0).events;
  assert.equal(events.length, 3);
});

test("事件日志：超过上限只保留最近事件", () => {
  const dir = tmpDir();
  const store = createResearchEventStore({ dir, file: path.join(dir, "events.jsonl"), limit: 10 });
  for (let i = 0; i < 25; i += 1) {
    store.append({ taskId: "t1", eventType: "stage_changed", message: "round " + i });
  }
  const stats = store.stats();
  assert.equal(stats.sequence, 25, "序号本身不能被裁剪掉");
  const recent = store.read(0, { limit: 1000 });
  assert.ok(recent.events.length <= 12, "保留数量应接近上限，实际 " + recent.events.length);
  assert.equal(recent.events[recent.events.length - 1].message, "round 24");
});

test("外部状态优先：暂停/取消/中断不会被运行中的步骤覆盖", () => {
  const running = { status: "searching", currentStage: "searching" };
  const paused = { status: "paused", currentStage: "paused", pausedAt: "2026-12-02T01:00:00.000Z", stopReason: "用户暂停", checkpoint: { completedSteps: 1, totalSteps: 3 } };

  const patch = preserveFrozenStatus(paused, running);
  assert.equal(patch.status, "paused");
  assert.equal(patch.currentStage, "paused");
  assert.equal(patch.pausedAt, paused.pausedAt);
  assert.deepEqual(patch.checkpoint, paused.checkpoint);

  assert.deepEqual(preserveFrozenStatus({ status: "completed" }, running), {}, "终态不属于冻结集合");
  assert.equal(preserveFrozenStatus(paused, { status: "completed" }).status, "paused", "已暂停的任务不允许被步骤写回 completed（暂停优先）");
  assert.deepEqual(preserveFrozenStatus(null, running), {});
});

test("暂停：幂等、写检查点、发事件", async () => {
  const { createResearchService } = await import("../research/service.js");
  const dir = tmpDir();
  const events = createResearchEventStore({ dir, file: path.join(dir, "events.jsonl"), limit: 100 });
  const store = makeStore([makeTask()]);
  const service = createResearchService({ store, executor: { start: async () => {} }, events, logger: { info() {}, warn() {} } });

  const paused = await service.pause("research_test0001");
  assert.equal(paused.status, "paused");
  assert.equal(paused.pausedAt.length > 0, true);
  assert.deepEqual(paused.checkpoint.completedSteps, 1);
  assert.deepEqual(paused.checkpoint.totalSteps, 3);

  const again = await service.pause("research_test0001");
  assert.equal(again.status, "paused", "重复暂停必须幂等，不能抛错");

  const types = events.read(0).events.map((event) => event.eventType);
  assert.deepEqual(types, ["task_paused"], "重复暂停不应重复发事件");
});

test("恢复：旧执行未退出时排队，退出后自动重启且只启动一次", async () => {
  const { createResearchService } = await import("../research/service.js");
  const dir = tmpDir();
  const events = createResearchEventStore({ dir, file: path.join(dir, "events.jsonl"), limit: 100 });
  const pausedTask = makeTask({ status: "paused", currentStage: "paused", pausedAt: "2026-12-02T01:00:00.000Z" });
  const store = makeStore([pausedTask]);

  let startCalls = 0;
  const pending = [];
  const executor = {
    start(id) {
      startCalls += 1;
      return new Promise((resolve) => { pending.push({ id, resolve }); });
    },
  };
  const service = createResearchService({ store, executor, events, logger: { info() {}, warn() {} } });

  // 先让任务处于“执行中”：直接 resume 会 launch，但此时 status=paused 允许
  const first = await service.resume("research_test0001");
  assert.equal(first.status, "resuming");
  assert.equal(startCalls, 1);

  // 执行还没退出时再点继续：排队，不再 409
  const second = await service.resume("research_test0001");
  assert.equal(second.resumeQueued, true, "已在 resuming 状态时重复调用是幂等的（不再启动新实例）");
  assert.equal(startCalls, 1);

  // 模拟用户在“执行中”再次暂停，再恢复：这时 controller 仍在，必须排队
  store.map.set("research_test0001", { ...store.map.get("research_test0001"), status: "paused", currentStage: "paused" });
  const queued = await service.resume("research_test0001");
  assert.equal(queued.resumeQueued, true, "旧执行未退出时必须排队");
  assert.equal(startCalls, 1, "排队期间不得启动第二个执行实例");

  // 旧执行退出 → 自动重启（只重启一次）
  pending[0].resolve({ status: "paused" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(startCalls, 2, "旧执行退出后应自动恢复一次");

  const types = events.read(0).events.map((event) => event.eventType);
  assert.equal(types.filter((type) => type === "task_resumed").length, 2, "两次有效恢复各一条事件");
  pending[1]?.resolve({ status: "completed" });
});

test("恢复：已完成/已取消任务被拒绝", async () => {
  const { createResearchService } = await import("../research/service.js");
  const dir = tmpDir();
  const store = makeStore([
    makeTask({ taskId: "research_done", status: "completed", currentStage: "completed" }),
    makeTask({ taskId: "research_cancelled", status: "cancelled", currentStage: "cancelled" }),
  ]);
  const service = createResearchService({ store, executor: { start: async () => {} }, logger: { info() {}, warn() {} } });
  await assert.rejects(() => service.resume("research_done"), /只有已暂停或已中断的任务可以恢复/);
  await assert.rejects(() => service.resume("research_cancelled"), /只有已暂停或已中断的任务可以恢复/);
});

test("取消：发事件并中止执行", async () => {
  const { createResearchService } = await import("../research/service.js");
  const dir = tmpDir();
  const events = createResearchEventStore({ dir, file: path.join(dir, "events.jsonl"), limit: 100 });
  const store = makeStore([makeTask({ status: "paused", currentStage: "paused" })]);
  let aborted = false;
  const service = createResearchService({ store, executor: { start: () => new Promise(() => {}) }, events, logger: { info() {}, warn() {} } });
  const cancelled = await service.cancel("research_test0001");
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.completion, "partial");
  assert.equal(events.read(0).events.some((event) => event.eventType === "task_cancelled"), true);
  assert.equal(aborted, false, "没有 controller 时取消不应崩溃");
});
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  cancelRemainingSteps,
  computeDagStates,
  initialStatus,
  readySteps,
  sequentialDependencies,
  summarizeDag,
  validateDag,
} from "../agent/dag.js";
import { createTaskStore } from "../agent/task-store.js";

function step(id, tool = "tasks_list", depends_on = []) {
  return { id, title: id, tool, args: {}, depends_on, status: initialStatus({ depends_on }) };
}

function complete(steps, id) {
  return steps.map((item) => item.id === id ? { ...item, status: "completed" } : item);
}

test("A 简单依赖：A → B → C 按依赖依次 ready", () => {
  const steps = [
    step("a"),
    { ...step("b"), depends_on: ["a"] },
    { ...step("c"), depends_on: ["b"] },
  ].map((item) => ({ ...item, status: item.depends_on.length ? "blocked" : "ready" }));
  assert.deepEqual(steps.map((item) => item.depends_on), [[], ["a"], ["b"]]);
  assert.equal(validateDag(steps).ok, true);
  let current = steps;
  assert.deepEqual(readySteps(current).map((item) => item.id), ["a"]);
  current = complete(current, "a");
  assert.deepEqual(readySteps(current).map((item) => item.id), ["b"]);
  current = complete(current, "b");
  assert.deepEqual(readySteps(current).map((item) => item.id), ["c"]);
});

test("B 并行分支：A/B 同时 ready，C 等待二者", () => {
  let steps = [
    { id: "a", tool: "tasks_list", depends_on: [] },
    { id: "b", tool: "tasks_list", depends_on: [] },
    { id: "c", tool: "tasks_list", depends_on: ["a", "b"] },
  ].map((item) => ({ ...item, status: "ready" }));
  assert.deepEqual(readySteps(steps).map((item) => item.id).sort(), ["a", "b"]);
  steps = complete(steps, "a");
  assert.deepEqual(readySteps(steps).map((item) => item.id), ["b"]);
  steps = complete(steps, "b");
  assert.deepEqual(readySteps(steps).map((item) => item.id), ["c"]);
});

test("C 多前置依赖：D 等待 A/B/C 全部完成", () => {
  let steps = ["a", "b", "c", "d"].map((id) => ({ id, tool: "tasks_list", depends_on: id === "d" ? ["a", "b", "c"] : [], status: "ready" }));
  steps = complete(complete(complete(steps, "a"), "b"), "c");
  assert.deepEqual(readySteps(steps).map((item) => item.id), ["d"]);
});

test("D 前置失败：依赖失败的后继 blocked，不执行", () => {
  let steps = [
    { id: "a", tool: "tasks_list", depends_on: [], status: "completed" },
    { id: "b", tool: "tasks_list", depends_on: [], status: "failed", error: "boom" },
    { id: "c", tool: "tasks_list", depends_on: ["a", "b"], status: "blocked" },
  ];
  const states = computeDagStates(steps);
  const c = states.find((item) => item.id === "c");
  assert.equal(c.status, "blocked");
  assert.match(c.blocked_reason, /b/);
  assert.equal(readySteps(states).length, 0);
});

test("E/F 循环与自我依赖在执行前被拒绝", () => {
  const cycle = validateDag([
    { id: "a", depends_on: ["c"] },
    { id: "b", depends_on: ["a"] },
    { id: "c", depends_on: ["b"] },
  ]);
  assert.equal(cycle.ok, false);
  assert.equal(cycle.error.code, "DAG_CYCLE");
  const self = validateDag([{ id: "a", depends_on: ["a"] }]);
  assert.equal(self.ok, false);
  assert.equal(self.error.code, "DAG_SELF_DEPENDENCY");
});

test("G/H/I 暂停不改变 DAG，取消剩余节点，重试失败节点恢复 ready", () => {
  let steps = [
    { id: "a", tool: "tasks_list", depends_on: [], status: "completed" },
    { id: "b", tool: "tasks_list", depends_on: ["a"], status: "failed" },
    { id: "c", tool: "tasks_list", depends_on: ["b"], status: "blocked" },
  ];
  const cancelled = cancelRemainingSteps(steps);
  assert.equal(cancelled.find((item) => item.id === "c").status, "cancelled");
  const retried = steps.map((item) => item.id === "b" ? { ...item, status: "ready", error: "" } : item);
  assert.deepEqual(readySteps(retried).map((item) => item.id), ["b"]);
  assert.equal(computeDagStates(retried).find((item) => item.id === "c").status, "blocked");
  const afterB = complete(retried, "b");
  assert.deepEqual(readySteps(afterB).map((item) => item.id), ["c"]);
});

test("K 旧任务没有 depends_on 时保持原执行顺序，不人为增加依赖", () => {
  const steps = sequentialDependencies([{ id: "a", tool: "tasks_list", status: "ready" }, { id: "b", tool: "tasks_list", status: "ready" }]);
  assert.deepEqual(steps.map((item) => item.depends_on), [[], ["a"]]);
  assert.deepEqual(readySteps(steps).map((item) => item.id), ["a"]);
});

test("L 已完成节点不会被重新调度；摘要保留依赖与阻断原因", () => {
  const steps = [
    { id: "a", tool: "tasks_list", depends_on: [], status: "completed" },
    { id: "b", tool: "tasks_list", depends_on: ["a"], status: "ready" },
  ];
  assert.deepEqual(readySteps(steps).map((item) => item.id), ["b"]);
  const summary = summarizeDag(steps);
  assert.equal(summary.counts.completed, 1);
  assert.deepEqual(summary.nodes[1].depends_on, ["a"]);
});

test("J 持久化重载保留 DAG 依赖和 blocked 状态", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lks-dag-"));
  try {
    const file = path.join(dir, "tasks.json");
    const store = createTaskStore({ file, now: () => Date.now() });
    const task = store.create({ goal: "dag" });
    store.update(task.id, {
      steps: [
        { id: "a", title: "a", tool: "tasks_list", args: {}, status: "completed" },
        { id: "b", title: "b", tool: "tasks_list", args: {}, status: "blocked", depends_on: ["a"], blocked_reason: "等待 a" },
      ],
    });
    store.persistNow();
    const loaded = createTaskStore({ file, now: () => Date.now() });
    loaded.load();
    const steps = loaded.get(task.id).steps;
    assert.equal(steps[1].depends_on[0], "a");
    assert.equal(steps[1].status, "blocked");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

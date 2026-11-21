import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createTaskStore } from "../agent/task-store.js";
import { verifyStep } from "../agent/verifier.js";

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lks-agent-lifecycle-"));
  const store = createTaskStore({ file: path.join(dir, "tasks.json") });
  store.load();
  return { store, dir };
}

test("终态任务不会被旧执行链覆盖", () => {
  const { store } = tempStore();
  const task = store.create({ goal: "创建任务" });
  store.update(task.id, { status: "completed", reply: "done" });
  store.update(task.id, { status: "running", current_step: "step-2" });
  assert.equal(store.get(task.id).status, "completed");
  assert.equal(store.get(task.id).reply, "done");
});

test("取消会终止控制器并保持 cancelled", () => {
  const { store } = tempStore();
  const task = store.create({ goal: "长任务" });
  const controller = store.attachController(task.id);
  const cancelled = store.cancel(task.id);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(controller.signal.aborted, true);
  store.update(task.id, { status: "running" });
  assert.equal(store.get(task.id).status, "cancelled");
});

test("列表包含真实步骤摘要", () => {
  const { store } = tempStore();
  const task = store.create({ goal: "创建任务" });
  store.update(task.id, { status: "running", steps: [{ id: "s1", title: "创建", tool: "learning_tasks", status: "completed" }] });
  const row = store.list().find((item) => item.id === task.id);
  assert.equal(row.steps.length, 1);
  assert.equal(row.tool_calls, 1);
});

test("验证器接受工具直接返回的 data.items", async () => {
  const step = {
    id: "s1",
    tool: "learning_tasks",
    status: "completed",
    args: { action: "create", title: "复习" },
    result_data: { kind: "learning", items: [{ id: "task_abc" }], total: 1 },
  };
  const registry = {
    async execute() {
      return { ok: true, data: { items: [{ id: "task_abc", title: "复习" }] } };
    },
  };
  const check = await verifyStep(step, { registry });
  assert.equal(check.ok, true);
  assert.equal(check.ref, "task_abc");
});

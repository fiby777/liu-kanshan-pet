import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createTaskStore } from "../agent/task-store.js";

test("任务存储：持久化、重启中断、暂停恢复与列表", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lks-agent-store-"));
  const file = path.join(dir, "tasks.json");
  try {
    const first = createTaskStore({ file });
    const task = first.create({ goal: "持久化任务", kind: "research" });
    assert.equal(task.status, "queued");
    first.update(task.id, { status: "running", current_step: "搜索资料" });
    first.persistNow();

    const second = createTaskStore({ file });
    const loaded = second.load();
    assert.equal(loaded.loaded, 1);
    assert.equal(loaded.interrupted, 1);
    assert.equal(second.get(task.id).status, "interrupted");

    const queued = second.create({ goal: "暂停任务" });
    second.pause(queued.id);
    assert.equal(second.get(queued.id).status, "paused");
    second.resume(queued.id);
    assert.equal(second.get(queued.id).status, "queued");

    second.update(queued.id, { status: "completed" });
    const list = second.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].id, queued.id);
    assert.equal(list[0].status, "completed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

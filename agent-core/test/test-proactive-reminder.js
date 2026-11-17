import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createManager } = require("../../js/proactive.js");

function createStorage() {
  const writes = [];
  return {
    writes,
    fail: false,
    async saveProactiveState(state) {
      if (this.fail) {
        throw new Error("storage offline");
      }
      writes.push(JSON.parse(JSON.stringify(state)));
      return JSON.parse(JSON.stringify(state));
    },
  };
}

function createReminderManager(storage) {
  return createManager({
    storage,
    now: () => Date.now(),
  });
}

test("添加提醒成功后立即进入状态并落盘", async () => {
  const storage = createStorage();
  const manager = createReminderManager(storage);
  const result = await manager.addReminder({
    text: "阶段二十五单元提醒",
    at: Date.now() + 60_000,
    type: "study",
  });

  assert.equal(result.ok, true);
  assert.equal(result.persisted, true);
  assert.equal(manager.getSnapshot().state.reminders.length, 1);
  assert.equal(manager.getSnapshot().state.reminders[0].text, "阶段二十五单元提醒");
  assert.equal(storage.writes.length, 1);
  assert.equal(storage.writes[0].reminders.length, 1);
});

test("添加落盘失败时回滚，不伪造成功", async () => {
  const storage = createStorage();
  const manager = createReminderManager(storage);
  storage.fail = true;

  const result = await manager.addReminder({
    text: "不应保存",
    at: Date.now() + 60_000,
    type: "task",
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "storage_failed");
  assert.equal(manager.getSnapshot().state.reminders.length, 0);
  assert.equal(storage.writes.length, 0);
});

test("删除提醒成功后立即移除并落盘", async () => {
  const storage = createStorage();
  const manager = createReminderManager(storage);
  const added = await manager.addReminder({
    text: "待删除",
    at: Date.now() + 60_000,
    type: "task",
  });
  assert.equal(added.ok, true);

  const removed = await manager.removeReminder(added.reminder.id);

  assert.equal(removed.ok, true);
  assert.equal(removed.persisted, true);
  assert.equal(manager.getSnapshot().state.reminders.length, 0);
  assert.equal(storage.writes.at(-1).reminders.length, 0);
});

test("删除落盘失败时保留原提醒", async () => {
  const storage = createStorage();
  const manager = createReminderManager(storage);
  const added = await manager.addReminder({
    text: "保留我",
    at: Date.now() + 60_000,
    type: "task",
  });
  storage.fail = true;

  const removed = await manager.removeReminder(added.reminder.id);

  assert.equal(removed.ok, false);
  assert.equal(removed.reason, "storage_failed");
  assert.equal(manager.getSnapshot().state.reminders.length, 1);
  assert.equal(manager.getSnapshot().state.reminders[0].id, added.reminder.id);
});

test("删除不存在的提醒返回失败且不改状态", async () => {
  const storage = createStorage();
  const manager = createReminderManager(storage);

  const removed = await manager.removeReminder("rem_missing");

  assert.equal(removed.ok, false);
  assert.equal(removed.reason, "not_found");
  assert.equal(manager.getSnapshot().state.reminders.length, 0);
});

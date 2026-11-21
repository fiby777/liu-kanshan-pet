import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createBackupManager } from "../security/backup-manager.js";

test("加密备份：学习数据独立副本可恢复且错误密码安全失败", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lks-learning-backup-"));
  try {
    const learningDir = path.join(dir, "learning");
    fs.mkdirSync(learningDir, { recursive: true });
    const learningFile = path.join(learningDir, "state.json");
    fs.writeFileSync(learningFile, JSON.stringify({ version: 1, tasks: [{ id: "task_1", title: "备份任务" }], records: [{ id: "record_1", summary: "备份总结" }] }));
    const manager = createBackupManager({ dataDir: dir, appVersion: "0.38.0" });
    const created = manager.createBackup({
      password: "backup-pass-123",
      browserData: { learningRecords: [{ id: "record_1", summary: "备份总结" }] },
      categories: ["learning"],
    });
    assert.ok(created.id);
    assert.ok(fs.existsSync(path.join(dir, "backups", created.id)));

    fs.writeFileSync(learningFile, JSON.stringify({ version: 1, tasks: [], records: [] }));
    const restored = manager.restoreBackup(created.id, "backup-pass-123");
    assert.equal(restored.serverFileCount, 1);
    assert.equal(restored.browserKeys.includes("learningRecords"), true);
    const data = JSON.parse(fs.readFileSync(learningFile, "utf8"));
    assert.equal(data.tasks[0].title, "备份任务");
    assert.equal(data.records[0].summary, "备份总结");

    assert.throws(() => manager.restoreBackup(created.id, "wrong-pass-123"), /密码错误|损坏/);
    const still = JSON.parse(fs.readFileSync(learningFile, "utf8"));
    assert.equal(still.tasks[0].title, "备份任务");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

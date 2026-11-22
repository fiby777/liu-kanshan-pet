import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { runMigrations, migrationStatus, rollbackMigration } from "../migrations/manager.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lks-migration-"));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

test("首次迁移建立数据布局并记录状态", () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, "knowledge-base"), { recursive: true });
    fs.writeFileSync(path.join(dir, "knowledge-base", "state.json"), JSON.stringify({ assets: [] }));
    const result = runMigrations({ dataDir: dir, appVersion: "0.39.0" });
    assert.equal(result.migrated, true);
    assert.equal(result.from, 0);
    assert.equal(result.to, 1);
    assert.ok(fs.existsSync(path.join(dir, "agent")));
    const status = migrationStatus({ dataDir: dir });
    assert.equal(status.schemaVersion, 1);
    assert.equal(status.pending.length, 0);
    const state = readJson(path.join(dir, "data-schema.json"));
    assert.equal(state.appVersion, "0.39.0");
    assert.ok(state.history.length >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("同版本重复执行零改动且不新建备份", () => {
  const dir = tempDir();
  try {
    const first = runMigrations({ dataDir: dir, appVersion: "0.39.0" });
    const count = fs.readdirSync(path.join(dir, "migration-backups")).length;
    const second = runMigrations({ dataDir: dir, appVersion: "0.39.0" });
    assert.equal(second.migrated, false);
    assert.equal(first.backupId, second.backupId || first.backupId);
    assert.equal(fs.readdirSync(path.join(dir, "migration-backups")).length, count);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("迁移前排除凭证并保留业务数据副本", () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, "agent"), { recursive: true });
    fs.writeFileSync(path.join(dir, "agent", "tasks.json"), JSON.stringify({ tasks: [{ id: "task_1" }] }));
    fs.writeFileSync(path.join(dir, "credentials.json"), JSON.stringify({ secret: "do-not-copy" }));
    const result = runMigrations({ dataDir: dir, appVersion: "0.39.0" });
    const backup = path.join(dir, "migration-backups", result.backupId, "data");
    assert.ok(fs.existsSync(path.join(backup, "agent", "tasks.json")));
    assert.equal(fs.existsSync(path.join(backup, "credentials.json")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("迁移失败恢复原文件并返回备份 ID", () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, "agent", "tasks.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ tasks: [{ id: "original" }] }));
    const migrations = [
      { version: 1, id: "001-base", run() {} },
      {
        version: 2,
        id: "002-breaking",
        run({ dataDir }) {
          fs.writeFileSync(path.join(dataDir, "agent", "tasks.json"), "{broken");
          const error = new Error("模拟迁移失败");
          error.code = "TEST_MIGRATION_FAILED";
          throw error;
        },
      },
    ];
    assert.throws(
      () => runMigrations({ dataDir: dir, targetVersion: 2, migrations, appVersion: "0.39.0" }),
      (error) => error.code === "TEST_MIGRATION_FAILED" && Boolean(error.backupId),
    );
    assert.deepEqual(readJson(file), { tasks: [{ id: "original" }] });
    assert.equal(migrationStatus({ dataDir: dir }).schemaVersion, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("迁移后 JSON 损坏时回滚", () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, "agent", "tasks.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ tasks: [] }));
    const migrations = [
      { version: 1, id: "001-base", run() {} },
      { version: 2, id: "002-corrupt", run({ dataDir }) {
        fs.writeFileSync(path.join(dataDir, "agent", "tasks.json"), "{not-json");
      } },
    ];
    assert.throws(
      () => runMigrations({ dataDir: dir, targetVersion: 2, migrations, appVersion: "0.39.0" }),
      /无法解析/,
    );
    assert.deepEqual(readJson(file), { tasks: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("可按备份 ID 回滚迁移数据", () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, "learning"), { recursive: true });
    const file = path.join(dir, "learning", "state.json");
    fs.writeFileSync(file, JSON.stringify({ tasks: [{ id: "old" }] }));
    const migrations = [
      { version: 1, id: "001-mutate", run({ dataDir }) {
        fs.writeFileSync(path.join(dataDir, "learning", "state.json"), JSON.stringify({ tasks: [{ id: "new" }] }));
      } },
    ];
    const result = runMigrations({ dataDir: dir, targetVersion: 1, migrations, appVersion: "0.39.0" });
    assert.deepEqual(readJson(file), { tasks: [{ id: "new" }] });
    rollbackMigration({ dataDir: dir, backupId: result.backupId });
    assert.deepEqual(readJson(file), { tasks: [{ id: "old" }] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

#!/usr/bin/env node
/**
 * 数据迁移 CLI。
 *
 * 用法：
 *   node scripts/migrate-data.js --status
 *   node scripts/migrate-data.js --apply
 *   node scripts/migrate-data.js --rollback migration-...
 *
 * 数据目录：LKS_DATA_DIR，默认 <cwd>/.data。
 */
import path from "node:path";
import process from "node:process";
import {
  migrationStatus,
  rollbackMigration,
  runMigrations,
} from "../migrations/manager.js";
import { getVersionInfo } from "../version.js";

function dataDir() {
  return path.resolve(process.env.LKS_DATA_DIR || path.join(process.cwd(), ".data"));
}

function main(argv) {
  const args = new Set(argv);
  const status = migrationStatus({ dataDir: dataDir() });
  if (args.has("--status")) {
    console.log(JSON.stringify({ ok: true, ...status, softwareVersion: getVersionInfo().softwareVersion }, null, 2));
    return 0;
  }
  if (args.has("--apply")) {
    const result = runMigrations({
      dataDir: dataDir(),
      appVersion: getVersionInfo().softwareVersion,
    });
    console.log(JSON.stringify({ ok: true, ...result, status: migrationStatus({ dataDir: dataDir() }) }, null, 2));
    return 0;
  }
  const rollbackIndex = argv.indexOf("--rollback");
  if (rollbackIndex >= 0) {
    const backupId = argv[rollbackIndex + 1];
    const result = rollbackMigration({ dataDir: dataDir(), backupId });
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    return 0;
  }
  console.error("用法：--status | --apply | --rollback <backupId>");
  return 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(JSON.stringify({
    ok: false,
    code: error?.code || "MIGRATION_FAILED",
    message: error?.message || "数据迁移失败",
    backupId: error?.backupId || "",
  }, null, 2));
  process.exitCode = 1;
}

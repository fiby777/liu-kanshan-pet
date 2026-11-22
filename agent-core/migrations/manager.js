/**
 * 最小数据迁移管理器。
 *
 * - 迁移前复制整个 .data（排除凭证、token 和备份目录）
 * - 迁移失败自动恢复备份
 * - 迁移成功后写 data-schema.json
 * - 迁移只做必要的数据变换，不承担配置兼容的全部职责
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_SCHEMA_VERSION, DEFAULT_MIGRATIONS, migrationsAfter } from "./registry.js";

export const SCHEMA_STATE_FILE = "data-schema.json";
const BACKUP_DIR = "migration-backups";
const EXCLUDED_NAMES = new Set(["credentials.json", "api-token", ".env"]);
const EXCLUDED_DIRS = new Set(["backups", "migration-backups"]);
const MAX_BACKUP_BYTES = 200 * 1024 * 1024;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function readState(dataDir) {
  const file = path.join(dataDir, SCHEMA_STATE_FILE);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object") throw new Error("invalid");
    return {
      schemaVersion: Number.isInteger(parsed.schemaVersion) ? parsed.schemaVersion : 0,
      appVersion: typeof parsed.appVersion === "string" ? parsed.appVersion : "",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      history: Array.isArray(parsed.history) ? parsed.history.slice(-50) : [],
    };
  } catch {
    return { schemaVersion: 0, appVersion: "", updatedAt: "", history: [] };
  }
}

function writeState(dataDir, state) {
  ensureDir(dataDir);
  const file = path.join(dataDir, SCHEMA_STATE_FILE);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function walkFiles(root, rel = "") {
  const dir = path.join(root, rel);
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    if (EXCLUDED_DIRS.has(entry.name)) continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(root, nextRel);
    if (entry.isDirectory()) {
      files.push(...walkFiles(root, nextRel));
      continue;
    }
    if (!entry.isFile()) continue;
    if (EXCLUDED_NAMES.has(entry.name)) continue;
    if (entry.name.endsWith(".tmp") || entry.name.includes(".corrupt-")) continue;
    const stat = fs.statSync(full);
    files.push({ rel: nextRel, full, size: stat.size });
  }
  return files;
}

const DATA_JSON_ROOTS = new Set(["agent", "context", "knowledge-base", "learning", "research-tasks", "research-content"]);
const DATA_JSON_ROOT_FILES = new Set([SCHEMA_STATE_FILE, "models.json", "model-routing.json"]);

function isManagedJson(rel) {
  const normalized = rel;
  if (DATA_JSON_ROOT_FILES.has(normalized)) return true;
  const root = normalized.split("/")[0];
  return DATA_JSON_ROOTS.has(root) && normalized.endsWith(".json");
}

function validateJsonFiles(dataDir) {
  const failures = [];
  for (const item of walkFiles(dataDir)) {
    if (!isManagedJson(item.rel)) continue;
    try {
      JSON.parse(fs.readFileSync(item.full, "utf8"));
    } catch {
      failures.push(item.rel);
    }
  }
  if (failures.length) {
    const error = new Error(`迁移后存在无法解析的数据文件：${failures.slice(0, 5).join(", ")}`);
    error.code = "MIGRATION_VALIDATION_FAILED";
    throw error;
  }
}

function createBackup(dataDir, { now = Date.now } = {}) {
  const files = walkFiles(dataDir);
  const total = files.reduce((sum, item) => sum + item.size, 0);
  if (total > MAX_BACKUP_BYTES) {
    const error = new Error("数据超过迁移备份上限 200MB");
    error.code = "MIGRATION_BACKUP_TOO_LARGE";
    throw error;
  }
  const id = `migration-${new Date(now()).toISOString().replace(/[-:]/g, "").replace(/\..+/, "")}-${crypto
    .randomBytes(4)
    .toString("hex")}`;
  const dir = path.join(dataDir, BACKUP_DIR, id);
  ensureDir(dir);
  const manifest = [];
  for (const item of files) {
    const target = path.join(dir, "data", item.rel);
    ensureDir(path.dirname(target));
    fs.copyFileSync(item.full, target);
    manifest.push({ rel: item.rel, size: item.size });
  }
  const payload = {
    id,
    createdAt: new Date(now()).toISOString(),
    fileCount: manifest.length,
    files: manifest,
  };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(payload, null, 2), { mode: 0o600 });
  return payload;
}

function restoreBackup(dataDir, backup) {
  const dir = path.join(dataDir, BACKUP_DIR, backup.id);
  for (const item of backup.files || []) {
    const source = path.join(dir, "data", item.rel);
    const target = path.join(dataDir, item.rel);
    if (!fs.existsSync(source)) continue;
    ensureDir(path.dirname(target));
    fs.copyFileSync(source, target);
  }
}

/**
 * 执行迁移，返回 { migrated, from, to, applied, backupId }。
 * 已是最新版本时不复制、不改写任何数据。
 */
export function runMigrations(options = {}) {
  const dataDir = path.resolve(options.dataDir || path.join(process.cwd(), ".data"));
  const targetVersion = options.targetVersion || DATA_SCHEMA_VERSION;
  const migrations = options.migrations || DEFAULT_MIGRATIONS;
  const appVersion = String(options.appVersion || "");
  const now = options.now || Date.now;
  const dryRun = options.dryRun === true;
  ensureDir(dataDir);
  const state = readState(dataDir);
  const pending = migrationsAfter(state.schemaVersion, targetVersion, migrations);
  if (!pending.length) {
    return { migrated: false, from: state.schemaVersion, to: state.schemaVersion, applied: [], backupId: "" };
  }
  if (dryRun) {
    return {
      migrated: false,
      dryRun: true,
      from: state.schemaVersion,
      to: targetVersion,
      applied: pending.map((item) => item.id),
      backupId: "",
    };
  }
  const backup = createBackup(dataDir, { now });
  const applied = [];
  try {
    for (const migration of pending) {
      migration.run({
        dataDir,
        ensureDirs: (names) => {
          for (const name of names || []) ensureDir(path.join(dataDir, name));
        },
      });
      applied.push(migration.id);
    }
    validateJsonFiles(dataDir);
    const next = {
      schemaVersion: targetVersion,
      appVersion,
      updatedAt: new Date(now()).toISOString(),
      history: [
        ...state.history,
        {
          from: state.schemaVersion,
          to: targetVersion,
          appVersion,
          applied,
          backupId: backup.id,
          at: new Date(now()).toISOString(),
        },
      ].slice(-50),
    };
    writeState(dataDir, next);
    return { migrated: true, from: state.schemaVersion, to: targetVersion, applied, backupId: backup.id };
  } catch (error) {
    try {
      restoreBackup(dataDir, backup);
    } catch (restoreError) {
      error.restoreError = restoreError.message;
    }
    error.code = error.code || "MIGRATION_FAILED";
    error.backupId = backup.id;
    throw error;
  }
}

export function migrationStatus(options = {}) {
  const dataDir = path.resolve(options.dataDir || path.join(process.cwd(), ".data"));
  const state = readState(dataDir);
  const pending = migrationsAfter(state.schemaVersion, options.targetVersion || DATA_SCHEMA_VERSION);
  return {
    dataDir,
    schemaVersion: state.schemaVersion,
    targetVersion: options.targetVersion || DATA_SCHEMA_VERSION,
    appVersion: state.appVersion,
    updatedAt: state.updatedAt,
    pending: pending.map((item) => ({ version: item.version, id: item.id, description: item.description })),
    history: state.history.slice(-10),
  };
}

export function rollbackMigration({ dataDir = path.join(process.cwd(), ".data"), backupId } = {}) {
  if (!backupId || !/^migration-[0-9T-]+-[a-f0-9]{8}$/.test(backupId)) {
    const error = new Error("迁移备份 ID 不合法");
    error.code = "INVALID_BACKUP_ID";
    throw error;
  }
  const dir = path.join(path.resolve(dataDir), BACKUP_DIR, backupId);
  const manifestFile = path.join(dir, "manifest.json");
  if (!fs.existsSync(manifestFile)) {
    const error = new Error("迁移备份不存在");
    error.code = "BACKUP_NOT_FOUND";
    throw error;
  }
  const backup = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  restoreBackup(path.resolve(dataDir), backup);
  const previous = backup.files?.some((item) => item.rel === SCHEMA_STATE_FILE)
    ? readState(path.resolve(dataDir))
    : { schemaVersion: 0, appVersion: "", updatedAt: "", history: [] };
  writeState(path.resolve(dataDir), {
    ...previous,
    updatedAt: new Date().toISOString(),
    history: [
      ...(previous.history || []),
      { rollbackTo: backup.id, at: new Date().toISOString() },
    ].slice(-50),
  });
  return { rolledBack: true, backupId, fileCount: backup.fileCount };
}

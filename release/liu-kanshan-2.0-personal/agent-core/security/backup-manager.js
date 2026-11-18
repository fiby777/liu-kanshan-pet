/**
 * 阶段二十九：加密本地备份。
 *
 * 备份包含：
 * - Agent Core .data 下的非凭证文件（模型普通配置、会话、路由、统计）。
 * - 前端主动提交的浏览器数据快照。
 * 默认排除 credentials.json、api-token、backups、临时/损坏文件。
 *
 * 格式：scrypt(password, salt) -> AES-256-GCM。
 * 密码不落盘；错误密码/损坏密文必须失败，不能返回空成功。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const BACKUP_FORMAT = "lks-backup";
export const BACKUP_VERSION = 1;
const MAGIC = "LKSBAK1";
const MAX_BROWSER_BYTES = 6 * 1024 * 1024;
const MAX_SERVER_BYTES = 12 * 1024 * 1024;
const EXCLUDED = new Set(["credentials.json", "api-token"]);
const BACKUP_RE = /^lks-backup-[0-9T-]+-[a-f0-9]{8}\.lksbak$/;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function writeAtomic(file, buffer) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, buffer, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function isInside(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function collectServerFiles(dataDir) {
  const files = [];
  let total = 0;
  function walk(dir, rel = "") {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "backups" || entry.name.startsWith(".tmp")) continue;
      const full = path.join(dir, entry.name);
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, nextRel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (EXCLUDED.has(entry.name)) continue;
      if (entry.name.endsWith(".tmp") || entry.name.includes(".corrupt-")) continue;
      const stat = fs.statSync(full);
      total += stat.size;
      if (total > MAX_SERVER_BYTES) {
        const error = new Error("后端数据超过备份上限");
        error.code = "BACKUP_TOO_LARGE";
        error.status = 413;
        throw error;
      }
      files.push({ path: nextRel, data: fs.readFileSync(full).toString("base64") });
    }
  }
  if (fs.existsSync(dataDir)) walk(dataDir);
  return files;
}

function deriveKey(password, salt) {
  return crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
}

function encryptPayload(payload, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(password, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    magic: MAGIC,
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: payload.createdAt,
    appVersion: payload.appVersion,
    kdf: { name: "scrypt", N: 16384, r: 8, p: 1, salt: salt.toString("base64") },
    cipher: { name: "aes-256-gcm", iv: iv.toString("base64"), tag: tag.toString("base64") },
    categories: payload.categories,
    serverFileCount: payload.serverFiles.length,
    browserBytes: Buffer.byteLength(JSON.stringify(payload.browserData || {})),
    ciphertext: ciphertext.toString("base64"),
  };
}

function decryptArchive(archive, password) {
  if (!archive || archive.magic !== MAGIC || archive.format !== BACKUP_FORMAT) {
    const error = new Error("备份文件格式不合法");
    error.code = "INVALID_BACKUP";
    error.status = 400;
    throw error;
  }
  if (archive.version !== BACKUP_VERSION) {
    const error = new Error("备份版本不兼容");
    error.code = "BACKUP_VERSION_UNSUPPORTED";
    error.status = 409;
    throw error;
  }
  const salt = Buffer.from(archive.kdf?.salt || "", "base64");
  const iv = Buffer.from(archive.cipher?.iv || "", "base64");
  const tag = Buffer.from(archive.cipher?.tag || "", "base64");
  const ciphertext = Buffer.from(archive.ciphertext || "", "base64");
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || !ciphertext.length) {
    const error = new Error("备份密文结构损坏");
    error.code = "BACKUP_CORRUPTED";
    error.status = 400;
    throw error;
  }
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(password, salt), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const payload = JSON.parse(plaintext.toString("utf8"));
    if (!payload || payload.version !== BACKUP_VERSION || !Array.isArray(payload.serverFiles)) {
      throw new Error("payload invalid");
    }
    return payload;
  } catch {
    const error = new Error("备份密码错误或文件已损坏");
    error.code = "BACKUP_DECRYPT_FAILED";
    error.status = 400;
    throw error;
  }
}

export function createBackupManager(options = {}) {
  const dataDir = path.resolve(options.dataDir || path.join(process.cwd(), ".data"));
  const backupDir = path.join(dataDir, "backups");
  const now = options.now || Date.now;
  const logger = options.logger || null;
  const appVersion = options.appVersion || "0.29.0";

  function backupId() {
    return `lks-backup-${new Date(now()).toISOString().replace(/[-:]/g, "").replace(/\..+/, "")}-${crypto
      .randomBytes(4)
      .toString("hex")}.lksbak`;
  }

  function validatePassword(password) {
    if (typeof password !== "string" || password.length < 8 || password.length > 200) {
      const error = new Error("备份密码至少 8 位");
      error.code = "WEAK_BACKUP_PASSWORD";
      error.status = 400;
      throw error;
    }
  }

  function createBackup({ password, browserData = {}, categories = [] } = {}) {
    validatePassword(password);
    const browserJson = JSON.stringify(browserData || {});
    if (Buffer.byteLength(browserJson) > MAX_BROWSER_BYTES) {
      const error = new Error("浏览器数据超过备份上限");
      error.code = "BACKUP_TOO_LARGE";
      error.status = 413;
      throw error;
    }
    const serverFiles = collectServerFiles(dataDir);
    const createdAt = new Date(now()).toISOString();
    const payload = {
      version: BACKUP_VERSION,
      appVersion,
      createdAt,
      categories: Array.isArray(categories) ? categories.map(String).slice(0, 30) : [],
      serverFiles,
      browserData,
    };
    const archive = encryptPayload(payload, password);
    ensureDir(backupDir);
    const id = backupId();
    const text = JSON.stringify(archive, null, 2);
    writeAtomic(path.join(backupDir, id), text);
    logger?.info?.("创建加密备份", { id, serverFiles: serverFiles.length, browserBytes: archive.browserBytes });
    return {
      id,
      createdAt,
      appVersion,
      sizeBytes: Buffer.byteLength(text),
      version: BACKUP_VERSION,
      categories: payload.categories,
      serverFileCount: serverFiles.length,
      browserBytes: archive.browserBytes,
    };
  }

  function listBackups() {
    if (!fs.existsSync(backupDir)) return [];
    return fs
      .readdirSync(backupDir)
      .filter((name) => BACKUP_RE.test(name))
      .map((name) => {
        const full = path.join(backupDir, name);
        const stat = fs.statSync(full);
        const archive = readJson(full);
        return {
          id: name,
          createdAt: archive?.createdAt || stat.mtime.toISOString(),
          appVersion: archive?.appVersion || null,
          version: archive?.version || null,
          sizeBytes: stat.size,
          categories: Array.isArray(archive?.categories) ? archive.categories : [],
          serverFileCount: archive?.serverFileCount ?? 0,
        };
      })
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  function getArchive(id) {
    if (typeof id !== "string" || !BACKUP_RE.test(id)) {
      const error = new Error("备份 ID 不合法");
      error.code = "INVALID_BACKUP_ID";
      error.status = 400;
      throw error;
    }
    const full = path.join(backupDir, id);
    if (!isInside(backupDir, full) || !fs.existsSync(full)) {
      const error = new Error("备份不存在");
      error.code = "BACKUP_NOT_FOUND";
      error.status = 404;
      throw error;
    }
    return { full, archive: readJson(full) };
  }

  function inspectBackup(id, password) {
    const { archive } = getArchive(id);
    const payload = decryptArchive(archive, password);
    const browserData = payload.browserData && typeof payload.browserData === "object" ? payload.browserData : {};
    return {
      id,
      createdAt: payload.createdAt,
      appVersion: payload.appVersion,
      version: payload.version,
      categories: payload.categories,
      serverFileCount: payload.serverFiles.length,
      browserKeys: Object.keys(browserData),
      browserBytes: Buffer.byteLength(JSON.stringify(browserData)),
    };
  }

  function restoreBackup(id, password) {
    const { archive } = getArchive(id);
    const payload = decryptArchive(archive, password);
    const files = payload.serverFiles.map((item) => {
      if (!item || typeof item.path !== "string" || item.path.includes("..") || path.isAbsolute(item.path)) {
        const error = new Error("备份包含非法文件路径");
        error.code = "INVALID_BACKUP_PATH";
        error.status = 400;
        throw error;
      }
      const target = path.resolve(dataDir, item.path);
      if (!isInside(dataDir, target) && target !== dataDir) {
        const error = new Error("备份文件路径越界");
        error.code = "INVALID_BACKUP_PATH";
        error.status = 400;
        throw error;
      }
      return { target, data: Buffer.from(String(item.data || ""), "base64") };
    });
    const snapshot = new Map();
    for (const file of files) {
      try {
        snapshot.set(file.target, fs.readFileSync(file.target));
      } catch {
        snapshot.set(file.target, null);
      }
    }
    try {
      for (const file of files) {
        ensureDir(path.dirname(file.target));
        const tmp = `${file.target}.${process.pid}.restore.tmp`;
        fs.writeFileSync(tmp, file.data, { mode: 0o600 });
        fs.renameSync(tmp, file.target);
      }
    } catch (error) {
      for (const [target, data] of snapshot) {
        try {
          if (data === null) fs.rmSync(target, { force: true });
          else fs.writeFileSync(target, data, { mode: 0o600 });
        } catch {
          // 回滚尽力而为；错误继续向上抛，调用方会看到失败。
        }
      }
      const wrapped = new Error("恢复写入失败，已尝试回滚当前数据");
      wrapped.code = "BACKUP_RESTORE_FAILED";
      wrapped.status = 500;
      throw wrapped;
    }
    const browserData = payload.browserData && typeof payload.browserData === "object" ? payload.browserData : {};
    logger?.info?.("备份恢复完成", { id, files: files.length, browserKeys: Object.keys(browserData).length });
    return {
      id,
      serverFileCount: files.length,
      browserData,
      browserKeys: Object.keys(browserData),
      createdAt: payload.createdAt,
    };
  }

  function deleteBackup(id) {
    const { full } = getArchive(id);
    fs.rmSync(full, { force: true });
    logger?.info?.("删除备份", { id });
    return { id, deleted: true };
  }

  return { createBackup, listBackups, inspectBackup, restoreBackup, deleteBackup, backupDir };
}

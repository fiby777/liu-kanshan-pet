import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createLocalAuth } from "../security/local-auth.js";
import { createBackupManager } from "../security/backup-manager.js";
import { createApp } from "../server.js";

const silentLogger = { info() {}, warn() {}, error() {} };

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lks-security-"));
}

async function withApp(options, fn) {
  const app = createApp({ logger: silentLogger, allowedOrigins: ["https://www.zhihu.com"], ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn({ base: `http://127.0.0.1:${port}` });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function raw(port, { path: urlPath, method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: urlPath, method, headers }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("本地配对 Token：扩展可配对，未带 Token 被拒绝", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  assert.match(token, /^lks_[a-f0-9]{64}$/);
  await withApp({ securityAuth: auth }, async ({ base }) => {
    const port = new URL(base).port;
    const pair = await raw(port, {
      path: "/security/pair",
      method: "POST",
      headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
    });
    assert.equal(pair.status, 200);
    assert.equal(JSON.parse(pair.body).data.token, token);
    const denied = await fetch(`${base}/security/status`);
    assert.equal(denied.status, 401);
    const allowed = await fetch(`${base}/security/status`, { headers: { "X-LKS-Token": token } });
    assert.equal(allowed.status, 200);
  });
});

test("备份：加密写入、列表、错误密码失败、恢复浏览器数据", () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, "models.json"), '{"version":1}');
  const manager = createBackupManager({ dataDir: dir, logger: silentLogger, appVersion: "0.29.0" });
  const meta = manager.createBackup({
    password: "correct horse battery",
    browserData: { memories: [{ content: "喜欢表格" }], readingLibrary: [] },
    categories: ["memories", "readingLibrary"],
  });
  assert.equal(meta.serverFileCount, 1);
  assert.equal(manager.listBackups().length, 1);
  assert.throws(() => manager.inspectBackup(meta.id, "wrong-password"), /密码错误|损坏/);
  const preview = manager.inspectBackup(meta.id, "correct horse battery");
  assert.deepEqual(preview.browserKeys.sort(), ["memories", "readingLibrary"]);
  const restored = manager.restoreBackup(meta.id, "correct horse battery");
  assert.equal(restored.browserData.memories[0].content, "喜欢表格");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("备份：拒绝过短密码与非法备份 ID", () => {
  const dir = tempDir();
  const manager = createBackupManager({ dataDir: dir, logger: silentLogger });
  assert.throws(() => manager.createBackup({ password: "short" }), /至少 8 位/);
  assert.throws(() => manager.inspectBackup("../credentials.json", "12345678"), /备份 ID/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("HTTP：备份需要认证，恢复不把密码写入响应", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const manager = createBackupManager({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  await withApp({ securityAuth: auth, backupManager: manager }, async ({ base }) => {
    const denied = await fetch(`${base}/security/backups`);
    assert.equal(denied.status, 401);
    const created = await fetch(`${base}/security/backup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-LKS-Token": token },
      body: JSON.stringify({ password: "12345678", browserData: { memories: [] }, categories: ["memories"] }),
    });
    assert.equal(created.status, 201);
    const payload = await created.json();
    assert.equal(String(JSON.stringify(payload)).includes("12345678"), false);
    assert.equal(manager.listBackups().length, 1);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

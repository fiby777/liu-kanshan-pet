import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createLocalAuth } from "../security/local-auth.js";
import { createApp } from "../server.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const A = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const B = "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lks-cors-"));
}

async function withApp(auth, fn) {
  const app = createApp({ logger: silentLogger, allowedOrigins: ["https://www.zhihu.com"], securityAuth: auth });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn({ port, base: `http://127.0.0.1:${port}` });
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
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("首次启动：只有配对接口接受新扩展，配对后该扩展 ID 被信任", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  assert.deepEqual(auth.trustedExtensionIds(), []);
  await withApp(auth, async ({ port }) => {
    const before = await raw(port, { path: "/security/status", headers: { Origin: A, "X-LKS-Token": token } });
    assert.equal(before.status, 403, "未配对前不允许直接调用 API");

    const pair = await raw(port, { path: "/security/pair", method: "POST", headers: { Origin: A } });
    assert.equal(pair.status, 200);
    assert.equal(JSON.parse(pair.body).data.token, token);
    assert.deepEqual(auth.trustedExtensionIds(), ["abcdefghijklmnopabcdefghijklmnop"]);

    const after = await raw(port, { path: "/security/status", headers: { Origin: A, "X-LKS-Token": token } });
    assert.equal(after.status, 200);
  });
});

test("配对后其他扩展 Origin 仍被拒绝，且只能走配对接口", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  await withApp(auth, async ({ port }) => {
    await raw(port, { path: "/security/pair", method: "POST", headers: { Origin: A } });
    const denied = await raw(port, { path: "/security/status", headers: { Origin: B, "X-LKS-Token": token } });
    assert.equal(denied.status, 403);
    const deniedPair = await raw(port, { path: "/security/pair", method: "POST", headers: { Origin: B } });
    assert.equal(deniedPair.status, 200, "配对接口用于新安装/重装扩展重新配对");
    const nowTrusted = await raw(port, { path: "/security/status", headers: { Origin: B, "X-LKS-Token": token } });
    assert.equal(nowTrusted.status, 200);
  });
});

test("普通网页 Origin 一律拒绝，且响应头不出现通配符", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  await withApp(auth, async ({ port }) => {
    const evil = await raw(port, { path: "/security/status", headers: { Origin: "https://evil.example", "X-LKS-Token": token } });
    assert.equal(evil.status, 403);
    const ok = await raw(port, { path: "/health", headers: { Origin: A } });
    const acao = String(ok.headers["access-control-allow-origin"] || "");
    assert.notEqual(acao, "*");
  });
});

test("OPTIONS 预检：受信 Origin 204 并精确回显，陌生 Origin 403", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  await withApp(auth, async ({ port }) => {
    await raw(port, { path: "/security/pair", method: "POST", headers: { Origin: A } });
    const preflight = await raw(port, {
      path: "/kb/stats",
      method: "OPTIONS",
      headers: { Origin: A, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "x-lks-token" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], A);
    assert.match(String(preflight.headers["access-control-allow-headers"] || ""), /x-lks-token/i);

    const stranger = await raw(port, { path: "/kb/stats", method: "OPTIONS", headers: { Origin: B } });
    assert.equal(stranger.status, 403);
  });
});

test("无 Origin 的本机进程请求不被 CORS 拦截（仍需要 Token）", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  await withApp(auth, async ({ port }) => {
    const denied = await raw(port, { path: "/security/status" });
    assert.equal(denied.status, 401);
    const allowed = await raw(port, { path: "/security/status", headers: { "X-LKS-Token": token } });
    assert.equal(allowed.status, 200);
  });
});

test("重启后信任记录仍在（TOFU 持久化）", async () => {
  const dir = tempDir();
  const first = createLocalAuth({ dataDir: dir, logger: silentLogger });
  first.ensureToken();
  await withApp(first, async ({ port }) => {
    await raw(port, { path: "/security/pair", method: "POST", headers: { Origin: A } });
  });
  const second = createLocalAuth({ dataDir: dir, logger: silentLogger });
  assert.equal(second.extensionOriginDecision(A), "allow");
  assert.equal(second.extensionOriginDecision(B), "bootstrap");
});

test("配置 ALLOWED_EXTENSION_IDS 时只允许白名单扩展", async () => {
  const dir = tempDir();
  const auth = createLocalAuth({
    dataDir: dir,
    logger: silentLogger,
    allowedExtensionIds: ["abcdefghijklmnopabcdefghijklmnop"],
  });
  auth.ensureToken();
  assert.equal(auth.extensionOriginDecision(A), "allow");
  assert.equal(auth.extensionOriginDecision(B), "deny");
  await withApp(auth, async ({ port }) => {
    const denied = await raw(port, { path: "/security/pair", method: "POST", headers: { Origin: B } });
    assert.equal(denied.status, 403);
  });
});

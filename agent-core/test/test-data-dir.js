/**
 * 阶段四十五：数据目录统一性回归。
 *
 * 背景：阶段四十二声称“统一数据目录”，但 KB / 研究 / 学习 / Agent 任务
 * 仍使用 `process.cwd()/.data`，导致设置 LKS_DATA_DIR（安装包、多用户隔离）
 * 时模型数据与业务数据分裂。本测试锁定修复后行为：
 *   1. 子进程使用 LKS_DATA_DIR=<temp> 启动；
 *   2. 通过 API 写入 KB 资产；
 *   3. 断言文件落在 temp，而不是 cwd/.data；
 *   4. 断言 cwd/.data 未被写入（真实数据保护）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile, stat, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REAL_DATA = path.join(ROOT, ".data");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitHealth(base, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(base + "/health", { signal: AbortSignal.timeout(1200) });
      if (response.ok) return true;
    } catch {
      // 等待启动
    }
    await sleep(250);
  }
  return false;
}

async function snapshotBusiness(dir) {
  // 只对“本测试可能写入”的业务目录取快照：并行执行时其他用例可能改动 .data 根目录 mtime
  const out = {};
  for (const name of ["knowledge-base", "research-tasks"]) {
    const target = path.join(dir, name);
    try {
      const { readdir } = await import("node:fs/promises");
      const entries = await readdir(target);
      out[name] = entries.sort();
    } catch {
      out[name] = [];
    }
  }
  try {
    const stateFile = await stat(path.join(dir, "knowledge-base", "state.json"));
    out.stateMtimeMs = stateFile.mtimeMs;
  } catch {
    out.stateMtimeMs = 0;
  }
  return out;
}

async function snapshotDir(dir) {
  const out = { exists: false, entries: 0, mtimeMs: 0 };
  try {
    const info = await stat(dir);
    out.exists = info.isDirectory();
    out.mtimeMs = info.mtimeMs;
    const { readdir } = await import("node:fs/promises");
    out.entries = (await readdir(dir)).length;
  } catch {
    return out;
  }
  return out;
}

test("LKS_DATA_DIR 统一承载 KB 与研究数据，不写入 cwd/.data", async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "lks-data-dir-"));
  const dataDir = path.join(tempRoot, "隔离 数据", "data");
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  });

  const before = await snapshotBusiness(REAL_DATA);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, LKS_DATA_DIR: dataDir, GLM_API_KEY: "", PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill());

  assert.equal(await waitHealth(base), true, "隔离实例未启动");

  const pair = await fetch(base + "/security/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
    body: "{}",
  }).then((response) => response.json());
  const token = pair.data.token;
  assert.ok(token, "配对未返回 token");

  const created = await fetch(base + "/kb/assets", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-lks-token": token },
    body: JSON.stringify({ type: "note", title: "数据目录隔离验证", content: "仅用于测试隔离，不写入真实知识库。" }),
  }).then((response) => response.json());
  assert.equal(created.success, true, "KB 资产创建失败：" + JSON.stringify(created).slice(0, 160));

  const isolatedState = path.join(dataDir, "knowledge-base", "state.json");
  const state = JSON.parse(await readFile(isolatedState, "utf8"));
  assert.ok(
    (state.assets || []).some((item) => item.title === "数据目录隔离验证"),
    "KB 资产没有写入 LKS_DATA_DIR"
  );

  const status = await fetch(base + "/security/status", { headers: { "x-lks-token": token } }).then((response) =>
    response.json()
  );
  assert.equal(typeof status.data.dataDir, "string", "安全状态缺少数据目录");
  assert.ok(status.data.dataDir.includes("data"), "安全状态数据目录异常：" + status.data.dataDir);

  const after = await snapshotBusiness(REAL_DATA);
  assert.deepEqual(after["knowledge-base"], before["knowledge-base"], "真实知识库目录条目发生变化");
  assert.deepEqual(after["research-tasks"], before["research-tasks"], "真实研究任务目录条目发生变化");
  assert.equal(after.stateMtimeMs, before.stateMtimeMs, "真实知识库状态文件被写入");
});
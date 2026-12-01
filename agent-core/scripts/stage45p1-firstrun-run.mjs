/**
 * 阶段四十五 P1：在“干净数据目录”的真实 Agent Core 上跑一次真实浏览器首启验收。
 * 关键点：server 的 cwd 设在临时目录，dotenv 不会加载 agent-core/.env，从而得到真的“未配置”状态。
 * 用法：node agent-core/scripts/stage45p1-firstrun-run.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const coreRoot = path.resolve(here, "..");
const projectRoot = path.resolve(coreRoot, "..");
const dataDir = path.join(coreRoot, ".data-p1b");
const runDir = path.join(dataDir, "run");

fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(runDir, { recursive: true });

const server = spawn(process.execPath, [path.join(coreRoot, "server.js")], {
  cwd: runDir,
  env: { ...process.env, LKS_DATA_DIR: dataDir, PORT: "3210", LKS_LOG_LEVEL: "info" },
  stdio: ["ignore", "pipe", "pipe"],
});

const logs = [];
server.stdout.on("data", (chunk) => logs.push(String(chunk)));
server.stderr.on("data", (chunk) => logs.push(String(chunk)));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitHealth(deadlineMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    try {
      const res = await fetch("http://127.0.0.1:3210/health");
      if (res.ok) {
        const body = await res.json();
        if (body?.modelConfig?.apiKeyConfigured === false) return body;
      }
    } catch {
      /* 服务尚未就绪 */
    }
    await sleep(300);
  }
  throw new Error("Agent Core 未在时限内进入可测试状态");
}

function stopServer() {
  if (server.exitCode !== null) return;
  spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
}

try {
  const health = await waitHealth();
  console.log("干净实例就绪：apiKeyConfigured =", health.modelConfig.apiKeyConfigured);

  const test = spawnSync(process.execPath, [path.join(projectRoot, "tests", "browser", "stage45p1-real-firstrun.js")], {
    cwd: projectRoot,
    env: { ...process.env, LKS_CLEAN_CORE: "1" },
    stdio: "inherit",
  });

  fs.writeFileSync(
    path.join(projectRoot, "tests", "stage45p1-firstrun-core.log"),
    logs.join("")
  );
  process.exitCode = test.status ?? 1;
} finally {
  stopServer();
}

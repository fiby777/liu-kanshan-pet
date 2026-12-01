/**
 * Stage 42：隔离环境验证（LOCAL ISOLATED，不等于“另一台真实电脑”）。
 *
 * 做法：
 * 1. 在含中文与空格的临时目录下启动子进程，工作目录就是该临时目录；
 * 2. 子进程不继承 GLM_API_KEY 等模型环境变量，因而不会读开发者 `.env`；
 * 3. 通过 HTTP 检查：/health 分层、/chat 降级、错误配置提示、密钥不出现在响应；
 * 4. 用 DPAPI 凭证在隔离数据目录写入占位 Key，重启子进程后再查 /health，
 *    验证“保存后重启仍能恢复配置”。
 *
 * 注意：占位 Key 不会发起真实请求（无网络调用），因此这里只能标记
 * LOCAL ISOLATED PASS / REAL API NOT TESTED。
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const coreDir = path.resolve(here, "..");
const projectRoot = path.resolve(coreDir, "..");
const baseDir = path.join(projectRoot, ".tmp-stage42");
const workDir = path.join(baseDir, "隔离 目录 with spaces");
const dataDir = path.join(workDir, "data");

const mode = process.argv[2] || "parent";

function sanitizedEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of ["GLM_API_KEY", "GLM_BASE_URL", "GLM_MODEL", "ZHIPU_API_KEY", "DEEPSEEK_API_KEY", "OPENAI_API_KEY"]) {
    delete env[key];
  }
  env.LKS_DATA_DIR = dataDir;
  env.LKS_AUTH_DISABLED = "1";
  return { ...env, ...extra };
}

function runChild(script, extraEnv = {}) {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: workDir,
    env: sanitizedEnv(extraEnv),
    encoding: "utf8",
    timeout: 60000,
  });
  if (result.status !== 0) {
    throw new Error(`子进程失败：${result.stderr || result.stdout}`);
  }
  const line = String(result.stdout).trim().split("\n").filter(Boolean).pop();
  return JSON.parse(line);
}

const childBootstrap = `
import { createApp } from ${JSON.stringify(pathToFileURL(path.join(coreDir, "server.js")).href)};
`;

const checkScript = `${childBootstrap}
const app = createApp({});
const server = app.listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const port = server.address().port;
const base = "http://127.0.0.1:" + port;
const health = await (await fetch(base + "/health")).json();
const chat = await fetch(base + "/chat", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ scene: "panel_chat", messages: [{ role: "user", content: "你好" }] }),
});
const chatBody = await chat.json();
const badKey = await fetch(base + "/models/glm-key", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ apiKey: "sk-not-a-real-key-000" }),
});
const badKeyBody = await badKey.json();
const diag = await (await fetch(base + "/diagnostics")).json();
server.close();
console.log(JSON.stringify({ health, chatStatus: chat.status, chatBody, badKeyStatus: badKey.status, badKeyBody, diag }));
`;

const writeCredentialScript = `${childBootstrap}
import { createCredentialStore } from ${JSON.stringify(pathToFileURL(path.join(coreDir, "credential-store.js")).href)};
const store = createCredentialStore();
const id = store.saveCredential({ modelId: "glm", secret: "sk-isolated-restart-check-0123456789abcdef" });
console.log(JSON.stringify({ saved: Boolean(id), available: store.isAvailable() }));
`;

function assertNoSecrets(text) {
  const raw = String(text);
  for (const needle of ["sk-not-a-real-key-000", "sk-isolated-restart-check-0123456789abcdef", "Authorization", "Bearer ", "GLM_API_KEY"]) {
    assert.ok(!raw.includes(needle), `响应中出现敏感信息：${needle}`);
  }
}

if (mode === "child-check") {
  const result = runChild(checkScript);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} else {
  // 每次从头开始，避免上一次的隔离凭证影响“干净用户”判断。
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const first = runChild(checkScript);

  assert.equal(first.health.ok, true, "/health 应保留 ok 兼容字段");
  assert.equal(first.health.core?.ok, true, "core 应可用");
  assert.equal(first.health.modelConfig?.configured, false, "无 .env 且无凭证时应为未配置");
  assert.equal(first.health.provider?.initialized, true, "Provider 应已初始化");
  assert.equal(first.chatStatus, 200, "/chat 应可降级响应");
  assert.equal(first.chatBody.provider, "preset", "未配置时应降级到本地预设");
  assert.equal(first.chatBody.fallback_level, 3, "未配置时应标记 fallback_level=3");
  assert.ok(first.badKeyStatus >= 400, "无效 Key 应返回错误");
  assert.ok(String(first.badKeyBody?.error?.message || "").length > 0, "无效 Key 应有清晰提示");
  assert.equal(first.diag.dataDir?.path, dataDir, "/diagnostics 应反映隔离数据目录");
  assertNoSecrets(JSON.stringify(first));

  const written = runChild(writeCredentialScript);
  assert.equal(written.available, true, "DPAPI 应可用（否则重启恢复无法验证）");
  assert.equal(written.saved, true, "应写入凭证");

  const restarted = runChild(checkScript);
  assert.equal(restarted.health.modelConfig?.configured, true, "重启后应从凭证恢复配置");
  assert.equal(restarted.chatStatus, 200, "恢复配置后 /chat 仍应可服务");
  assertNoSecrets(JSON.stringify(restarted));

  const output = {
    label: "LOCAL ISOLATED",
    workDir,
    dataDir,
    environment: { node: process.version, platform: os.platform(), hasEnvFile: fs.existsSync(path.join(workDir, ".env")) },
    first: {
      health: {
        ok: first.health.ok,
        core: first.health.core?.ok,
        configured: first.health.modelConfig?.configured,
        providerInitialized: first.health.provider?.initialized,
        connectionTest: first.health.connectionTest?.status,
      },
      chat: { status: first.chatStatus, provider: first.chatBody.provider, fallbackLevel: first.chatBody.fallback_level },
      invalidKey: { status: first.badKeyStatus, message: first.badKeyBody?.error?.message || "" },
      diagnostics: { dataDir: first.diag.dataDir?.path, hasCooldown: Boolean(first.diag.cooldown) },
    },
    restart: { configured: restarted.health.modelConfig?.configured, chatStatus: restarted.chatStatus, provider: restarted.chatBody.provider, fallbackLevel: restarted.chatBody.fallback_level },
    realApi: "NOT TESTED",
    secondMachine: "NOT TESTED",
  };
  const outFile = path.join(projectRoot, "tests", "stage42-isolated.json");
  fs.writeFileSync(outFile, JSON.stringify(output, null, 2), "utf8");
  console.log(JSON.stringify(output, null, 2));
}
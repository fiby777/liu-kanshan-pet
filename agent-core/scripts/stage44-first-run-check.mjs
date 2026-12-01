/**
 * 阶段四十四：首次启动模型配置的真实链路检查（不依赖浏览器）。
 *
 * 验证：
 * 1. 全新数据目录 + 无 GLM 环境变量时，/models 判定为未配置（首启应进入引导）。
 * 2. 通过 /models/glm-key 保存真实 Key 后，/models 变为已配置且 CONNECTED（引导可完成）。
 * 3. /health 的分层状态同步反映配置结果。
 * 4. /chat 一次低成本真实请求可用（配置完成后可直接聊天）。
 *
 * 说明：Key 只从父进程环境读取，子进程不注入 GLM_API_KEY；
 * 输出只记录布尔与状态，不落 Key、不落响应正文。
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = 3321;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.join(ROOT, "..", "tests", "stage44-first-run-real.json");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadDevKey() {
  try {
    const text = await readFile(path.join(ROOT, ".env"), "utf8");
    const match = text.match(/^GLM_API_KEY\s*=\s*(\S+)/m);
    return match ? match[1].replace(/^["']|["']$/g, "") : "";
  } catch {
    return "";
  }
}

async function waitHealth(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(BASE + "/health", { signal: AbortSignal.timeout(1500) });
      if (response.ok) return await response.json();
    } catch {
      // 继续等待
    }
    await sleep(300);
  }
  throw new Error("Agent Core 未在预期时间内启动");
}

let localToken = "";

async function loadToken(dataDir) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const text = await readFile(path.join(dataDir, "api-token"), "utf8");
      const token = text.trim();
      if (token) return token;
    } catch {
      // 等 Agent Core 生成 token
    }
    await sleep(150);
  }
  return "";
}

async function getJson(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (localToken) headers["x-lks-token"] = localToken;
  const response = await fetch(BASE + url, { ...options, headers });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

const report = {
  generatedAt: new Date().toISOString(),
  steps: [],
  checks: {},
};

function record(step, detail) {
  report.steps.push({ step, at: new Date().toISOString(), ...detail });
}

let child = null;
let tempDir = "";

try {
  const key = await loadDevKey();
  report.checks.devKeyAvailable = Boolean(key);
  if (!key) {
    report.checks.realSetup = "BLOCKED";
    throw new Error("未找到开发机 GLM_API_KEY，无法执行真实保存验证");
  }

  tempDir = await mkdtemp(path.join(tmpdir(), "lks-stage44-"));
  const env = { ...process.env, LKS_DATA_DIR: path.join(tempDir, ".data"), GLM_API_KEY: "", PORT: String(PORT) };
  child = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });

  report.checks.isolatedDataDir = tempDir;
  await waitHealth();
  const paired = await fetch(BASE + "/security/pair", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
    },
    body: "{}",
  })
    .then((response) => response.json().catch(() => null))
    .catch(() => null);
  localToken = String(paired?.data?.token || paired?.token || "");
  report.checks.localTokenAvailable = Boolean(localToken);
  report.checks.pairStatus = paired?.success === true ? "PASS" : "FAIL";
  record("server-start", { ok: true });

  // 1. 全新环境：未配置
  const before = await getJson("/models");
  const beforeGlm = before.body?.data?.models?.find((item) => item.id === "glm") || null;
  report.checks.beforeConfigured = beforeGlm?.apiKeyConfigured === true;
  report.checks.beforeStatus = beforeGlm?.status || "";
  report.checks.beforeDecision = beforeGlm && beforeGlm.apiKeyConfigured ? "ready-or-untested" : "unconfigured";
  record("models-before", { httpStatus: before.status, configured: report.checks.beforeConfigured });

  const healthBefore = await getJson("/health");
  report.checks.healthBeforeConfigured = healthBefore.body?.modelConfig?.configured === true;

  // 2. 保存真实 Key（后端会真实调用 GLM 校验）
  const saved = await getJson("/models/glm-key", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey: key }),
    signal: AbortSignal.timeout(30000),
  });
  report.checks.saveHttpStatus = saved.status;
  report.checks.saveOk = saved.body?.success === true;
  report.checks.saveMessage = String(saved.body?.data?.message || saved.body?.error?.message || "").slice(0, 120);
  record("models-glm-key", { httpStatus: saved.status, ok: report.checks.saveOk });

  if (!report.checks.saveOk) {
    report.checks.realSetup = "FAIL";
    throw new Error("真实 Key 保存失败：" + report.checks.saveMessage);
  }

  // 3. 保存后：已配置 + 已连接
  const after = await getJson("/models");
  const afterGlm = after.body?.data?.models?.find((item) => item.id === "glm") || null;
  report.checks.afterConfigured = afterGlm?.apiKeyConfigured === true;
  report.checks.afterStatus = afterGlm?.status || "";
  report.checks.afterConnectionTested = afterGlm?.status === "CONNECTED";
  report.checks.decisionAfterSetup = afterGlm?.apiKeyConfigured && afterGlm?.status === "CONNECTED" ? "ready" : "not-ready";
  const healthAfter = await getJson("/health");
  report.checks.healthAfterConfigured = healthAfter.body?.modelConfig?.configured === true;
  report.checks.healthAfterConnection = healthAfter.body?.connectionTest?.status || "";
  report.checks.healthLeaksKey = JSON.stringify(healthAfter.body || {}).includes(key.slice(0, 12));
  record("models-after", {
    httpStatus: after.status,
    configured: report.checks.afterConfigured,
    status: report.checks.afterStatus,
  });

  // 4. 配置完成后可直接聊天（一次低成本真实请求）
  const chat = await getJson("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scene: "stage44-first-run-check",
      messages: [{ role: "user", content: "只回复两个字：可以" }],
      mode: "chat",
    }),
    signal: AbortSignal.timeout(45000),
  });
  const chatBody = chat.body || {};
  report.checks.chatHttpStatus = chat.status;
  report.checks.chatProvider = String(chatBody.provider || chatBody.data?.provider || "");
  report.checks.chatReplyLength = String(chatBody.reply || chatBody.data?.reply || "").length;
  report.checks.chatUsedPreset = report.checks.chatProvider === "preset";
  record("chat", { httpStatus: chat.status, provider: report.checks.chatProvider });

  report.checks.realSetup = report.checks.decisionAfterSetup === "ready" && chat.status === 200 ? "PASS" : "PARTIAL";
} catch (error) {
  report.checks.error = String(error?.message || error).slice(0, 200);
  if (!report.checks.realSetup) report.checks.realSetup = "FAIL";
} finally {
  if (child) {
    child.kill();
    await sleep(300);
  }
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
  const { writeFile } = await import("node:fs/promises");
  await writeFile(OUT, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify(report.checks, null, 2));
  console.log("written:", OUT);
  process.exit(report.checks.realSetup === "PASS" ? 0 : 1);
}
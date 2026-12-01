/**
 * 阶段四十六：知乎直答“可选辅助服务”真实链路检查。
 *
 * 用法（隔离数据目录，避免污染真实用户数据）：
 *   LKS_DATA_DIR=<绝对路径> PORT=3213 node agent-core/server.js
 *   LKS_BASE=http://127.0.0.1:3213 node agent-core/scripts/stage46-zhihu-assistant-check.mjs
 *
 * 检查项：读取状态 → 保存一个明显无效的密钥 → 真实连接测试必须失败（不得伪造成功）
 *        → 校验磁盘上没有明文密钥 → 停用后普通聊天仍走 GLM。
 */
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.LKS_BASE || "http://127.0.0.1:3210";
const OUT = path.resolve(process.env.LKS_OUT || "tests/stage46-zhihu-assistant.json");

async function pair() {
  const origin = "chrome-extension://" + "a".repeat(32);
  const res = await fetch(BASE + "/security/pair", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{}",
  });
  const json = await res.json().catch(() => ({}));
  return json?.data?.token || json?.token || null;
}

const token = await pair();
if (!token) throw new Error("无法取得本机 Token");

async function call(route, method = "GET", body) {
  const res = await fetch(BASE + route, {
    method,
    headers: { "X-LKS-Token": token, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const report = { base: BASE, startedAt: new Date().toISOString(), steps: [] };
function step(name, data, ok) {
  report.steps.push({ name, ok: Boolean(ok), data });
}

const initial = await call("/zhihu/assistant");
step("initial-status", initial.body?.data || initial.body, initial.status === 200);

const badSecret = "zhida-invalid-" + Date.now();
const saved = await call("/zhihu/assistant", "POST", { accessSecret: badSecret });
const savedData = saved.body?.data || {};
step("save-invalid-secret", { status: saved.status, source: savedData.source, configured: savedData.configured }, saved.status === 200);
report.savedSecretLeaked = JSON.stringify(saved.body).includes(badSecret);

const tested = await call("/zhihu/assistant/test", "POST", {});
const testData = tested.body?.data || {};
step("test-with-invalid-secret", {
  ok: testData.ok,
  status: testData.status,
  errorCode: testData.errorCode,
  message: testData.message,
  latencyMs: testData.latencyMs,
}, tested.status === 200 && testData.ok === false);
report.noFakeSuccess = testData.ok === false;

const disabled = await call("/zhihu/assistant", "POST", { enabled: false });
step("disable", { enabled: disabled.body?.data?.enabled, available: disabled.body?.data?.available }, disabled.body?.data?.enabled === false);

const chat = await call("/chat", "POST", {
  mode: "chat",
  scene: "chat",
  messages: [{ role: "user", content: "你好" }],
});
step("chat-while-zhihu-disabled", { provider: chat.body?.provider, fallback_level: chat.body?.fallback_level }, chat.status === 200 && chat.body?.provider === "glm");

const enabled = await call("/zhihu/assistant", "POST", { enabled: true });
step("re-enable", { enabled: enabled.body?.data?.enabled }, enabled.body?.data?.enabled === true);

// 磁盘检查：只有密文，没有明文密钥。
const dataDir = process.env.LKS_DATA_DIR ? path.resolve(process.env.LKS_DATA_DIR) : "";
report.disk = { dataDir, checked: false };
if (dataDir) {
  const configFile = path.join(dataDir, "zhihu-assistant.json");
  const credentialFile = path.join(dataDir, "credentials.json");
  const rawConfig = fs.existsSync(configFile) ? fs.readFileSync(configFile, "utf8") : "";
  const rawCred = fs.existsSync(credentialFile) ? fs.readFileSync(credentialFile, "utf8") : "";
  report.disk = {
    dataDir,
    checked: true,
    configExists: Boolean(rawConfig),
    credentialExists: Boolean(rawCred),
    plaintextSecretOnDisk: rawConfig.includes(badSecret) || rawCred.includes(badSecret),
    credentialId: (() => { try { return JSON.parse(rawConfig).credentialId || ""; } catch { return ""; } })(),
  };
}

report.finishedAt = new Date().toISOString();
report.ok = report.steps.every((item) => item.ok) && report.noFakeSuccess && report.savedSecretLeaked === false && report.disk.plaintextSecretOnDisk === false;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

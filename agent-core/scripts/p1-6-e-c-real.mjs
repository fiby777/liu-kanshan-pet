/**
 * P1.6-E-C 新任务真实验证：确认 canonicalSourceId / deepLinkUrl 在新任务中生成并持久化，
 * 且旧字段（source.id、evidenceId、canonicalEvidenceId）不受影响。
 * 只读校验磁盘任务文件，不改写任何历史数据。
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const goal = process.argv[2] || "Node.js 的模块解析机制（CommonJS 与 ESM）官方说明";
const maxSources = Number(process.argv[3] || 3);

async function call(pathname, options = {}) {
  const response = await fetch(base + pathname, {
    ...options,
    headers: { "content-type": "application/json", "x-lks-token": token, ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${pathname} ${response.status} ${JSON.stringify(body).slice(0, 200)}`);
  return body.data;
}

const created = await call("/research/tasks", { method: "POST", body: JSON.stringify({ query: goal, maxSources }) });
const taskId = created.task.taskId || created.task.id;
await call(`/research/tasks/${taskId}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${taskId}/plan`, { method: "POST", body: "{}" });
await call(`/research/tasks/${taskId}/start`, { method: "POST", body: "{}" });

const startedAt = Date.now();
let task = null;
while (Date.now() - startedAt < 20 * 60 * 1000) {
  const data = await call(`/research/tasks/${taskId}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

const sources = task?.sources || [];
const evidence = task?.report?.evidence || [];
const summary = {
  taskId,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  sourceCount: sources.length,
  sources: sources.map((source) => ({
    id: String(source.id || ""),
    url: source.url,
    originalUrl: source.originalUrl || "",
    finalUrl: source.finalUrl || "",
    deepLinkUrl: source.deepLinkUrl || "",
    canonicalSourceId: source.canonicalSourceId || "",
    canonicalSourceIdStatus: source.canonicalSourceIdStatus || "",
    identityVersion: source.identityVersion ?? null,
    identityFlags: source.identityFlags || [],
  })),
  identity: {
    withCanonical: sources.filter((source) => source.canonicalSourceId).length,
    resolved: sources.filter((source) => source.canonicalSourceIdStatus === "resolved").length,
    withDeepLink: sources.filter((source) => source.deepLinkUrl).length,
    idPreserved: sources.every((source) => String(source.id || "").length > 0),
  },
  evidence: {
    count: evidence.length,
    canonicalFormat: evidence.filter((item) => /^ev_[0-9a-f]{16}$/.test(String(item.evidenceId || ""))).length,
    withCanonicalSourceIds: evidence.filter((item) => Array.isArray(item.canonicalSourceIds) && item.canonicalSourceIds.length).length,
    verified: evidence.filter((item) => item.verificationStatus === "verified").length,
  },
};

fs.mkdirSync("../tests", { recursive: true });
fs.writeFileSync("../tests/p1-6-e-c-real.json", JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
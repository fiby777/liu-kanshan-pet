/**
 * 阶段四十七：真实 Agent Core 的实时事件、暂停/继续与恢复验证。
 *
 * 用隔离数据目录启动（不碰 .data），真实模型与真实搜索。
 * 用法：LKS_BASE=http://127.0.0.1:3215 node scripts/stage47-realtime-check.mjs
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.LKS_BASE || "http://127.0.0.1:3210";
const OUT = path.join(__dirname, "..", "..", "tests", "stage47-realtime-check.json");

async function pair() {
  const res = await fetch(BASE + "/security/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "chrome-extension://" + "a".repeat(32) },
    body: JSON.stringify({ clientName: "stage47-check" }),
  });
  const body = await res.json().catch(() => ({}));
  return body?.data?.token || body?.token || "";
}

function client(token) {
  const call = async (method, urlPath, payload) => {
    const res = await fetch(BASE + urlPath, {
      method,
      headers: { "Content-Type": "application/json", "X-LKS-Token": token },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };
  return call;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const token = await pair();
  if (!token) throw new Error("无法配对本地服务");
  const call = client(token);
  const result = { base: BASE, startedAt: new Date().toISOString(), steps: [] };

  const created = await call("POST", "/research/tasks", { query: "阶段四十七 实时状态验证：桌面 AI 助手的暂停恢复机制", maxSources: 3 });
  const taskId = created.body?.data?.task?.taskId;
  if (!taskId) throw new Error("创建任务失败：" + JSON.stringify(created.body));
  result.taskId = taskId;

  await call("POST", `/research/tasks/${taskId}/decompose`, {});
  await call("POST", `/research/tasks/${taskId}/plan`, {});
  const started = await call("POST", `/research/tasks/${taskId}/start`, {});
  result.steps.push({ name: "start", status: started.status, taskStatus: started.body?.data?.task?.status });

  // 等事件流至少出现 step_started
  let sawStep = false;
  for (let i = 0; i < 40; i += 1) {
    const changes = await call("GET", "/research/changes?since=0&limit=200");
    const events = changes.body?.data?.events || [];
    if (events.some((event) => event.taskId === taskId && event.eventType === "step_started")) { sawStep = true; break; }
    await sleep(1000);
  }
  result.steps.push({ name: "event_step_started", ok: sawStep });

  const pauseStart = Date.now();
  const paused = await call("POST", `/research/tasks/${taskId}/pause`, {});
  const pausedTask = paused.body?.data?.task || {};
  result.steps.push({
    name: "pause",
    status: paused.status,
    taskStatus: pausedTask.status,
    hasCheckpoint: Boolean(pausedTask.checkpoint),
    checkpoint: pausedTask.checkpoint || null,
    latencyMs: Date.now() - pauseStart,
  });

  const pauseAgain = await call("POST", `/research/tasks/${taskId}/pause`, {});
  result.steps.push({ name: "pause_twice", status: pauseAgain.status, taskStatus: pauseAgain.body?.data?.task?.status });

  await sleep(2000);
  const detail = await call("GET", `/research/tasks/${taskId}`);
  result.steps.push({ name: "paused_stays_paused", taskStatus: detail.body?.data?.task?.status, hasReport: Boolean(detail.body?.data?.task?.report) });

  const resumed = await call("POST", `/research/tasks/${taskId}/resume`, {});
  const resumeBody = resumed.body?.data || {};
  result.steps.push({ name: "resume", status: resumed.status, taskStatus: resumeBody.task?.status, resumeQueued: Boolean(resumeBody.resumeQueued) });

  const resumedAgain = await call("POST", `/research/tasks/${taskId}/resume`, {});
  result.steps.push({ name: "resume_twice", status: resumedAgain.status, resumeQueued: Boolean(resumedAgain.body?.data?.resumeQueued) });

  const cancel = await call("POST", `/research/tasks/${taskId}/cancel`, {});
  result.steps.push({ name: "cancel", status: cancel.status, taskStatus: cancel.body?.data?.task?.status });

  const resumeAfterCancel = await call("POST", `/research/tasks/${taskId}/resume`, {});
  result.steps.push({ name: "resume_after_cancel", status: resumeAfterCancel.status, code: resumeAfterCancel.body?.error?.code });

  const changes = await call("GET", "/research/changes?since=0&limit=500");
  const events = (changes.body?.data?.events || []).filter((event) => event.taskId === taskId);
  const sequences = events.map((event) => event.sequence);
  result.eventSequenceMonotonic = sequences.every((value, index) => index === 0 || value > sequences[index - 1]);
  result.eventTypes = [...new Set(events.map((event) => event.eventType))];
  result.eventCount = events.length;
  result.sequence = changes.body?.data?.sequence;
  result.pauseEventCount = events.filter((event) => event.eventType === "task_paused").length;

  await fs.writeFile(OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("FAILED: " + error.message);
  process.exitCode = 1;
});
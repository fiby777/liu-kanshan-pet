/**
 * 阶段四十七：一条真实研究任务的实时事件与“报告先落盘、再发完成事件”验证。
 * 用法：node scripts/stage47-real-research-check.mjs
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.LKS_BASE || "http://127.0.0.1:3210";
const OUT = path.join(__dirname, "..", "..", "tests", "stage47-real-research.json");
const QUERY = process.env.LKS_QUERY || "桌面 AI 助手的实时进度与任务暂停恢复，用户最在意什么";

async function pair() {
  const res = await fetch(BASE + "/security/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "chrome-extension://" + "a".repeat(32) },
    body: JSON.stringify({ clientName: "stage47-real" }),
  });
  const body = await res.json().catch(() => ({}));
  return body?.data?.token || body?.token || "";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const token = await pair();
  if (!token) throw new Error("无法配对");
  const call = async (method, urlPath, payload) => {
    const res = await fetch(BASE + urlPath, {
      method,
      headers: { "Content-Type": "application/json", "X-LKS-Token": token },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const text = await res.text();
    return { status: res.status, bytes: Buffer.byteLength(text), body: JSON.parse(text || "{}") };
  };

  const created = await call("POST", "/research/tasks", { query: QUERY, maxSources: 4 });
  const taskId = created.body?.data?.task?.taskId;
  if (!taskId) throw new Error("创建失败：" + JSON.stringify(created.body));
  await call("POST", `/research/tasks/${taskId}/decompose`, {});
  await call("POST", `/research/tasks/${taskId}/plan`, {});
  await call("POST", `/research/tasks/${taskId}/start`, {});

  const startedAt = Date.now();
  let since = 0;
  const events = [];
  let eventBytes = 0;
  let terminal = null;
  let reportAtCompletion = null;
  let reportBeforeCompletedEvent = null;
  for (let i = 0; i < 720; i += 1) {
    const changes = await call("GET", `/research/changes?since=${since}&limit=500`);
    eventBytes += changes.bytes;
    for (const event of changes.body?.data?.events || []) {
      if (event.taskId !== taskId) continue;
      events.push({ sequence: event.sequence, type: event.eventType, status: event.taskStatus, at: event.timestamp, stepId: event.stepId || "" });
      since = Math.max(since, event.sequence);
    }
    if (!terminal && ["task_completed", "task_partial", "task_failed", "task_cancelled"].includes(events.at(-1)?.type)) {
      terminal = events.at(-1).type;
      const detail = await call("GET", `/research/tasks/${taskId}`);
      const task = detail.body?.data?.task || {};
      reportAtCompletion = Boolean(task.report);
      const completedIndex = events.findIndex((event) => event.type.startsWith("task_"));
      const reportIndex = events.findIndex((event) => event.type === "report_ready");
      reportBeforeCompletedEvent = reportIndex >= 0 && reportIndex < completedIndex ? true : reportIndex < 0 ? null : false;
      break;
    }
    await sleep(2000);
  }

  const detail = await call("GET", `/research/tasks/${taskId}`);
  const task = detail.body?.data?.task || {};
  const result = {
    base: BASE,
    taskId,
    query: QUERY,
    status: task.status,
    completion: task.completion || "",
    elapsedMs: Date.now() - startedAt,
    elapsedMinutes: Math.round((Date.now() - startedAt) / 6000) / 10,
    sources: (task.sources || []).length,
    analyses: Array.isArray(task.sourceAnalyses) ? task.sourceAnalyses.length : Object.keys(task.sourceAnalyses || {}).length,
    report: Boolean(task.report),
    reportAtCompletion,
    reportBeforeCompletedEvent,
    events,
    eventCount: events.length,
    eventBytesPolled: eventBytes,
    avgBytesPerPoll: events.length ? Math.round(eventBytes / Math.max(1, events.length)) : 0,
    timings: (task.explorationPlan || []).map((step) => ({ stepId: step.stepId, type: step.stepType, status: step.status, timings: step.timings || null })),
    eventSequenceMonotonic: events.every((event, index) => index === 0 || event.sequence > events[index - 1].sequence),
    eventTypes: [...new Set(events.map((event) => event.type))],
  };
  await fs.writeFile(OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ taskId, status: result.status, completion: result.completion, sources: result.sources, report: result.report, reportAtCompletion, reportBeforeCompletedEvent, eventCount: result.eventCount, elapsedMinutes: result.elapsedMinutes }, null, 2));
}

main().catch((error) => {
  console.error("FAILED: " + error.message);
  process.exitCode = 1;
});
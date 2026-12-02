/**
 * 阶段四十七：性能基线测量（只读，不改数据）。
 *
 * 用法：node agent-core/scripts/stage47-baseline.mjs
 * 输出：tests/stage47-perf-baseline.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const BASE = process.env.LKS_BASE || "http://127.0.0.1:3210";
const OUT = path.join(ROOT, "tests", "stage47-perf-baseline.json");
const SAMPLES = Number(process.env.LKS_SAMPLES || 5);

async function pair() {
  const origin = "chrome-extension://" + "a".repeat(32);
  const response = await fetch(BASE + "/security/pair", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ extensionId: "a".repeat(32) }),
  });
  const body = await response.json().catch(() => ({}));
  const token = body.token || body.data?.token;
  if (!token) throw new Error("配对失败：" + JSON.stringify(body).slice(0, 200));
  return token;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))];
  const avg = values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
  return {
    samples: values.length,
    min: Math.round(sorted[0] || 0),
    p50: Math.round(pick(0.5)),
    p95: Math.round(pick(0.95)),
    max: Math.round(sorted[sorted.length - 1] || 0),
    avg: Math.round(avg),
  };
}

async function timed(token, url) {
  const started = performance.now();
  const response = await fetch(BASE + url, { headers: { "x-lks-token": token } });
  const text = await response.text();
  return { ms: performance.now() - started, status: response.status, bytes: Buffer.byteLength(text), text };
}

const token = await pair();

// 端点耗时（重复采样，避免一次抖动当成结论）
const endpoints = ["/health", "/research/tasks", "/kb/stats", "/workspace/status", "/agent/tasks"];
const timings = {};
for (const url of endpoints) {
  const values = [];
  let last = null;
  for (let i = 0; i < SAMPLES; i += 1) {
    last = await timed(token, url);
    values.push(last.ms);
  }
  timings[url] = { ...stats(values), bytes: last.bytes, status: last.status };
}

// 任务详情：列表里挑一个带报告的最新任务
const listText = (await timed(token, "/research/tasks")).text;
const list = JSON.parse(listText);
const tasks = Array.isArray(list?.tasks) ? list.tasks : (Array.isArray(list?.data?.tasks) ? list.data.tasks : []);
const withReport = tasks.find((task) => task.hasReport || task.report) || tasks[0];
let detail = { taskId: "", ms: 0, bytes: 0, planSteps: 0, stepsWithTiming: 0, reportSections: 0 };
if (withReport) {
  const values = [];
  let last = null;
  for (let i = 0; i < SAMPLES; i += 1) {
    last = await timed(token, "/research/tasks/" + encodeURIComponent(withReport.taskId));
    values.push(last.ms);
  }
  const task = JSON.parse(last.text)?.task || JSON.parse(last.text)?.data?.task || {};
  const plan = Array.isArray(task.explorationPlan) ? task.explorationPlan : [];
  detail = {
    taskId: withReport.taskId,
    ...stats(values),
    bytes: last.bytes,
    planSteps: plan.length,
    stepsWithTiming: plan.filter((step) => step.timings || step.startedAt || step.durationMs).length,
    reportSections: Array.isArray(task.report?.sections) ? task.report.sections.length
      : Array.isArray(task.report?.sections?.sections) ? task.report.sections.sections.length : 0,
  };
}

// 数据规模：历史任务文件与整体大小（只读）
const dataDir = path.resolve(ROOT, "agent-core", ".data");
const tasksDir = path.join(dataDir, "research-tasks");
let taskFiles = 0;
let taskBytes = 0;
let statuses = {};
if (fs.existsSync(tasksDir)) {
  for (const file of fs.readdirSync(tasksDir)) {
    if (!file.endsWith(".json")) continue;
    taskFiles += 1;
    const full = path.join(tasksDir, file);
    taskBytes += fs.statSync(full).size;
    try {
      const task = JSON.parse(fs.readFileSync(full, "utf8"));
      statuses[task.status] = (statuses[task.status] || 0) + 1;
    } catch (_) {}
  }
}

const result = {
  measuredAt: new Date().toISOString(),
  base: BASE,
  samples: SAMPLES,
  endpoints: timings,
  detail,
  data: { taskFiles, taskBytes, avgTaskBytes: taskFiles ? Math.round(taskBytes / taskFiles) : 0, statuses },
  notes: [
    "端点耗时含 HTTP 与 JSON 序列化；不含前端解析与渲染。",
    "本研究全部历史步骤都缺少 timings 字段，无法据实给出排队/执行耗时，只能给出端到端总耗时。",
    "基线只读：未创建、未修改、未删除任何研究任务。",
  ],
};

fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
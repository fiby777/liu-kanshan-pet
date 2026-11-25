import fs from "node:fs";
import path from "node:path";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(path.resolve("agent-core/.data/api-token"), "utf8").trim();
const query = "AI Agent 技术路线的主要争议与官方技术规格对比";
const call = async (pathname, options = {}) => {
  const response = await fetch(base + pathname, {
    ...options,
    headers: { "content-type": "application/json", "x-lks-token": token, ...(options.headers || {}) },
  });
  const json = await response.json();
  if (!response.ok || json.error) throw new Error(json.error?.message || `HTTP ${response.status}`);
  return json.data;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const created = await call("/research/tasks", {
  method: "POST",
  body: JSON.stringify({ query, maxSources: 6, adaptive: true }),
});
const id = created.task.taskId;
console.log("TASK", id);
await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/plan`, { method: "POST", body: JSON.stringify({ confirmationMode: "auto" }) });
await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });

let task;
for (let i = 0; i < 700; i += 1) {
  await sleep(2000);
  task = (await call(`/research/tasks/${id}`)).task;
  if (i % 10 === 0) {
    console.log(JSON.stringify({
      status: task.status,
      stage: task.currentStage,
      sources: task.sources?.length || 0,
      analyses: Object.keys(task.sourceAnalyses || {}).length,
      rounds: task.adaptiveRound || 0,
      toolCalls: task.toolCalls,
      report: Boolean(task.report),
      stop: task.adaptiveStopReason || "",
    }));
  }
  if (["completed", "failed", "cancelled"].includes(task.status)) break;
}

const output = {
  taskId: id,
  status: task.status,
  completion: task.completion,
  sourceCount: task.sources?.length || 0,
  providers: (task.sources || []).reduce((acc, source) => {
    const key = source.sourceProvider || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  sourceTypes: (task.sources || []).reduce((acc, source) => {
    const key = source.sourceType || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  contentStatuses: (task.sources || []).reduce((acc, source) => {
    const key = source.contentStatus || "UNKNOWN";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  analyses: Object.keys(task.sourceAnalyses || {}).length,
  adaptiveRounds: task.adaptiveRounds || [],
  adaptiveStopReason: task.adaptiveStopReason || "",
  gaps: task.gaps || [],
  quality: task.quality,
  report: task.report ? {
    title: task.report.title,
    references: task.report.references?.length || 0,
    citationChecks: task.report.citationChecks,
  } : null,
  warnings: task.warnings || [],
};
fs.writeFileSync("tests/p0-3-cross-source.json", JSON.stringify({ output, task }, null, 2));
console.log(JSON.stringify(output, null, 2));

import fs from "node:fs";
import path from "node:path";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(path.resolve("agent-core/.data/api-token"), "utf8").trim();
const query = "对比 2025 年主流乒乓球拍的底板结构与适合人群：狂飙龙5、蝴蝶张继科、斯帝卡碳素，并给出价格缺口与证据";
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

const created = await call("/research/tasks", { method: "POST", body: JSON.stringify({ query, maxSources: 6, researchType: "product" }) });
const id = created.task.taskId;
console.log("TASK", id);
await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/plan`, { method: "POST", body: JSON.stringify({ confirmationMode: "auto" }) });
await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });

let task;
for (let i = 0; i < 600; i += 1) {
  await sleep(2000);
  task = (await call(`/research/tasks/${id}`)).task;
  if (i % 10 === 0) console.log(JSON.stringify({ status: task.status, stage: task.currentStage, sources: task.sources?.length || 0, analyses: Object.keys(task.sourceAnalyses || {}).length, toolCalls: task.toolCalls, report: Boolean(task.report), rounds: task.adaptiveRound || 0, warnings: (task.warnings || []).slice(-1) }));
  if (["completed", "failed", "cancelled"].includes(task.status)) break;
}
const output = {
  taskId: id,
  status: task.status,
  completion: task.completion,
  researchType: task.researchType,
  sourceCount: task.sources?.length || 0,
  contentStatuses: (task.sources || []).reduce((acc, source) => { acc[source.contentStatus] = (acc[source.contentStatus] || 0) + 1; return acc; }, {}),
  analyses: Object.keys(task.sourceAnalyses || {}).length,
  viewpoints: task.viewpoints?.length || 0,
  viewpointRelations: task.viewpointRelations?.length || 0,
  evidenceChain: task.evidenceChain?.length || 0,
  gaps: task.gaps || [],
  adaptiveRounds: task.adaptiveRounds || [],
  adaptiveStopReason: task.adaptiveStopReason || "",
  quality: task.quality,
  report: task.report ? { title: task.report.title, abstract: task.report.abstract, references: task.report.references?.length || 0, citationRate: task.report.citationChecks } : null,
  warnings: task.warnings || [],
};
fs.writeFileSync("tests/stage40-pingpong.json", JSON.stringify({ output, task }, null, 2));
console.log(JSON.stringify(output, null, 2));

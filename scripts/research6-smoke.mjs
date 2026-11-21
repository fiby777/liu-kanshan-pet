import fs from "node:fs";
import path from "node:path";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(path.resolve("agent-core/.data/api-token"), "utf8").trim();
const query = "Research the current AI Agent architecture and major debates with at least 6 sources";

async function call(pathname, options = {}) {
  const response = await fetch(base + pathname, {
    ...options,
    headers: {
      "content-type": "application/json",
      "x-lks-token": token,
      ...(options.headers || {}),
    },
  });
  const json = await response.json();
  if (!response.ok || json.error) throw new Error(json.error?.message || `HTTP ${response.status}`);
  return json.data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const created = await call("/research/tasks", {
  method: "POST",
  body: JSON.stringify({ query, maxSources: 6 }),
});
const id = created.task.taskId;
console.log("TASK", id);
await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/plan`, { method: "POST", body: JSON.stringify({ confirmationMode: "auto" }) });
await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });

let task;
for (let i = 0; i < 450; i += 1) {
  await sleep(2000);
  task = (await call(`/research/tasks/${id}`)).task;
  if (i % 10 === 0) {
    console.log(JSON.stringify({
      status: task.status,
      stage: task.currentStage,
      sources: task.sources?.length || 0,
      analyses: Object.keys(task.sourceAnalyses || {}).length,
      toolCalls: task.toolCalls,
      report: Boolean(task.report),
      warnings: (task.warnings || []).slice(-2),
    }));
  }
  if (["completed", "failed", "cancelled"].includes(task.status)) break;
}

const output = {
  taskId: id,
  status: task.status,
  completion: task.completion,
  sourceCount: task.sources?.length || 0,
  statuses: (task.sources || []).reduce((acc, source) => {
    acc[source.contentStatus] = (acc[source.contentStatus] || 0) + 1;
    return acc;
  }, {}),
  analyses: Object.keys(task.sourceAnalyses || {}).length,
  toolCalls: task.toolCalls,
  quality: task.quality,
  report: task.report ? {
    title: task.report.title,
    abstract: task.report.abstract,
    sections: Object.keys(task.report),
    references: task.report.references?.length || 0,
    citationChecks: task.report.citationChecks,
  } : null,
  warnings: task.warnings || [],
};
fs.writeFileSync("tests/research6-real.json", JSON.stringify({ output, task }, null, 2));
console.log(JSON.stringify(output, null, 2));

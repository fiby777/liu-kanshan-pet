/**
 * P1.6-D-B 真实模型验证：跑一个小型真实研究，检查报告层逐字闸门在真实数据上的行为。
 * 只读输出，不修改历史任务。
 * 用法：node scripts/p1-6-db-model-check.mjs "<goal>" [maxSources] [已有 taskId]
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const goal = process.argv[2] || "Node.js 24 的官方发布说明与性能基准数据";
const maxSources = Number(process.argv[3] || 4);
const resumeId = /^research_[a-z0-9]{8,40}$/.test(String(process.argv[4] || "")) ? process.argv[4] : "";

async function call(pathname, options = {}) {
  const response = await fetch(base + pathname, {
    ...options,
    headers: { "content-type": "application/json", "x-lks-token": token, ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${pathname} ${response.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body.data;
}

let id = resumeId;
if (!id) {
  const created = await call("/research/tasks", { method: "POST", body: JSON.stringify({ query: goal, maxSources }) });
  id = created.task.taskId || created.task.id;
  await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
  await call(`/research/tasks/${id}/plan`, { method: "POST", body: "{}" });
  await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });
}

const startedAt = Date.now();
let task = null;
while (Date.now() - startedAt < 15 * 60 * 1000) {
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length}\n`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

const report = task?.report || {};
const references = (report.references || []).map((row) => ({
  sourceId: row.sourceId,
  status: row.verificationStatus,
  reason: row.verificationReason,
  excerptLength: (row.excerpt || "").length,
  excerptOrigin: row.excerptOrigin || null,
  extractionStatus: row.extractionStatus || null,
  hasExcerptRaw: Boolean(row.excerptRaw),
  excerptRawLength: (row.excerptRaw || "").length,
  matchMode: row.matchMode || null,
}));
const evidence = (report.evidence || []).map((row) => ({
  evidenceId: row.evidenceId,
  status: row.verificationStatus,
  reason: row.verificationReason,
  excerptLength: (row.excerpt || "").length,
  supportingSourceIds: row.supportingSourceIds,
  invalidSourceIds: row.invalidSourceIds || [],
}));

const summary = {
  id,
  goal,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  generationMethod: report.generationMethod,
  provider: report.modelInfo?.provider || null,
  sources: (task?.sources || []).map((source) => ({
    url: source.url,
    provider: source.sourceProvider,
    type: source.sourceType,
    contentStatus: source.contentStatus,
    eligible: source.evidenceEligible,
    kind: source.contentKind,
  })),
  citationChecks: report.citationChecks || null,
  references,
  hiddenReferences: references.filter((row) => row.status && row.status !== "verified").length,
  verifiedReferences: references.filter((row) => row.status === "verified").length,
  evidence,
  reportInvalidSourceIds: report.invalidSourceIds || [],
  evidenceInvalidSourceCount: report.evidenceInvalidSourceCount ?? null,
};

fs.writeFileSync("../tests/p1-6-db-model.json", JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
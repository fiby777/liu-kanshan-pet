/**
 * P1.5-A 真实验证：来源获取可观测性（配额/Web 是否真正进入主分析）。
 * 用法：node scripts/p1-5-a-real-check.mjs <label> "<goal>" [maxSources]
 * 输出：tests/p1-5-a-<label>.json
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const label = process.argv[2] || "tech";
const goal = process.argv[3] || "AI Agent 的主要技术架构及其局限性";
const maxSources = Number(process.argv[4] || 5);

async function call(pathname, options = {}) {
  const response = await fetch(base + pathname, {
    ...options,
    headers: { "content-type": "application/json", "x-lks-token": token, ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${pathname} ${response.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body.data;
}

const created = await call("/research/tasks", { method: "POST", body: JSON.stringify({ query: goal, maxSources }) });
const id = created.task.taskId || created.task.id;
await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/plan`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });

const startedAt = Date.now();
let task = null;
while (Date.now() - startedAt < 25 * 60 * 1000) {
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`${label} status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length}\n`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

const sources = task?.sources || [];
const report = task?.report || {};
const summary = {
  label,
  id,
  goal,
  maxSources,
  sourceLimit: task?.sourceLimit ?? null,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  sourceCount: sources.length,
  sources: sources.map((source) => ({
    url: source.url,
    provider: source.sourceProvider,
    sourceType: source.sourceType,
    contentType: source.contentType,
    contentStatus: source.contentStatus,
    contentLength: source.contentLength,
    isTruncated: source.isTruncated ?? null,
    analysisStatus: source.analysisStatus,
  })),
  sourceStats: task?.sourceStats || null,
  searchAttempts: (task?.searchAttempts || []).map((attempt) => ({
    provider: attempt.provider,
    query: attempt.query,
    returned: attempt.returned,
    added: attempt.added,
    failed: attempt.failed,
    error: attempt.error,
    reason: attempt.reason,
  })),
  analyses: {
    total: Object.keys(task?.sourceAnalyses || {}).length,
    done: Object.values(task?.sourceAnalyses || {}).filter((row) => row?.status === "done").length,
    failed: Object.values(task?.sourceAnalyses || {}).filter((row) => row?.status === "failed").map((row) => row.error),
  },
  adaptiveRounds: (task?.adaptiveRounds || []).map((round) => ({
    round: round.round,
    queries: round.queryPlan,
    zhihuSearches: round.zhihuSearches,
    webSearches: round.webSearches,
    rejectedByQuota: round.rejectedByQuota,
    newSources: round.newSources,
    newEvidence: round.newEvidence,
    stopReason: round.stopReason,
  })),
  adaptiveStopReason: task?.adaptiveStopReason || null,
  citationChecks: report.citationChecks || null,
  quality: report.quality ? { v2: report.quality.score ?? null, v3: report.quality.v3?.score ?? null, grade: report.quality.v3?.grade ?? null } : null,
  warnings: (task?.warnings || []).slice(-12),
};

fs.writeFileSync(`../tests/p1-5-a-${label}.json`, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify({ label, id, status: summary.status, sourceCount: summary.sourceCount, providers: sources.map((source) => source.sourceProvider), web: sources.filter((source) => source.sourceProvider === "web").length, stats: summary.sourceStats }, null, 2) + "\n");
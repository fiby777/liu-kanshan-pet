/**
 * P1.6-B5 真实验证：真实搜索 + 真实模型，检查
 * 相关性三级判定、内容形态、来源去向、检索统计、证据与质量是否一致落盘。
 * 用法：node scripts/p1-6-b5-real.mjs <label> "<goal>" [maxSources]
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const label = process.argv[2] || "case";
const goal = process.argv[3] || "Node.js 24 的官方发布说明与性能基准数据";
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
  process.stderr.write(`${label} ${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length}\n`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

const report = task?.report || {};
const analyses = Object.entries(task?.sourceAnalyses || {});
const counts = { done: 0, failed: 0, skipped: 0 };
for (const [, row] of analyses) counts[row?.status === "skipped" ? "skipped" : row?.status === "failed" ? "failed" : "done"] += 1;
const evidence = Array.isArray(report.evidence) ? report.evidence : [];

const summary = {
  label,
  id,
  goal,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  sourceStats: task?.sourceStats || null,
  sources: (task?.sources || []).map((source) => ({
    url: source.url,
    provider: source.sourceProvider,
    sourceType: source.sourceType,
    contentKind: source.contentKind || null,
    contentStatus: source.contentStatus,
    contentLength: source.contentLength,
    relevance: source.relevance ? { verdict: source.relevance.verdict, score: source.relevance.score, reason: source.relevance.reason } : null,
    evidenceEligible: source.evidenceEligible,
    ineligibilityReason: source.ineligibilityReason || null,
    analysisStatus: source.analysisStatus || null,
  })),
  analyses: counts,
  viewpoints: (task?.viewpoints || []).length,
  evidence: {
    total: evidence.length,
    verified: evidence.filter((row) => row.verificationStatus === "verified").length,
    unverified: evidence.filter((row) => row.verificationStatus && row.verificationStatus !== "verified").length,
  },
  citationChecks: report.citationChecks || null,
  quality: {
    v2: report.quality?.score ?? null,
    v3: report.quality?.v3?.score ?? null,
    grade: report.quality?.v3?.grade ?? null,
    completeness: report.quality?.v3?.completeness?.score ?? null,
    evidenceReliability: report.quality?.v3?.evidenceReliability?.score ?? null,
  },
  partialReasons: (report.partialReasons?.reasons || []).map((row) => `${row.code}:${row.severity}`),
  adaptive: {
    stopReason: task?.adaptiveStopReason || null,
    rounds: (task?.adaptiveRounds || []).map((round) => ({
      round: round.round,
      queries: (round.queryPlan || []).map((row) => `${row.provider}:${row.query}`),
      newSources: round.newSources,
      newEvidence: round.newEvidence,
      searchCount: round.searchCount ?? null,
      quotaBlocked: Boolean(round.quotaBlocked),
      effect: round.effect || null,
      qualityBefore: round.qualityBefore,
      qualityAfter: round.qualityAfter,
    })),
  },
  searchAttempts: (task?.searchAttempts || []).map((row) => `${row.provider}|${row.query}|added=${row.added}|quota=${row.quotaRejected ?? 0}|rel=${row.relevanceRejected ?? 0}|failed=${row.failed}`),
  warnings: (task?.warnings || []).slice(-8),
};

fs.writeFileSync(`../tests/p1-6-b5-${label}.json`, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
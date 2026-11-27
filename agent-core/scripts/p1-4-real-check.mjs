/**
 * P1-4 真实验证脚本：观察缺口驱动轮次、轮次账本、质量变化与停止原因。
 * 用法：node scripts/p1-4-real-check.mjs <goal> [maxSources] [outFile]
 * 额外动作（可选，由第二个参数 mode 控制）：cancel / budget / timeout
 */
import fs from "node:fs";

const base = process.env.LKS_BASE || "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const goal = process.argv[2] || "中小企业如何在客服场景落地 AI Agent，成本结构与适用边界是什么";
const maxSources = Number(process.argv[3] || 6);
const mode = process.argv[4] || "full";
const outFile = process.argv[5] || "../tests/p1-4-real.json";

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
let id = created.task.taskId || created.task.id;
await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/plan`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });

const startedAt = Date.now();
let task = null;
let cancelledAt = 0;
while (Date.now() - startedAt < 25 * 60 * 1000) {
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  const rounds = (task.adaptiveRounds || []).length;
  process.stderr.write(`[${Math.round((Date.now() - startedAt) / 1000)}s] ${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length} rounds=${rounds}\n`);
  const analyses = Object.keys(task.sourceAnalyses || {}).length;
  const inAdaptiveRound = task.status === "analyzing" && analyses >= 1;
  if (mode === "cancel" && !cancelledAt && (inAdaptiveRound || rounds >= 1)) {
    await call(`/research/tasks/${id}/cancel`, { method: "POST", body: "{}" });
    cancelledAt = Date.now();
    process.stderr.write(`已请求取消（${task.status}）\n`);
  }
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  await new Promise((resolve) => setTimeout(resolve, 6000));
}

const rounds = (task.adaptiveRounds || []).map((round) => ({
  round: round.round,
  queries: round.queries,
  queryPlan: round.queryPlan,
  zhihuSearches: round.zhihuSearches,
  webSearches: round.webSearches,
  failedSearches: round.failedSearches,
  newSources: round.newSources,
  newIndependentSources: round.newIndependentSources,
  newEvidence: round.newEvidence,
  newAnalyses: round.newAnalyses,
  qualityBefore: round.qualityBefore,
  qualityAfter: round.qualityAfter,
  qualityDelta: round.qualityDelta,
  marginalBenefit: round.marginalBenefit,
  resolvedGapIds: round.resolvedGapIds,
  unresolvedGapIds: round.unresolvedGapIds,
  failureReasons: round.failureReasons,
  decision: round.decision,
}));

const summary = {
  id,
  mode,
  goal,
  status: task.status,
  completion: task.completion,
  elapsedMs: Date.now() - startedAt,
  cancelledAfterMs: cancelledAt ? cancelledAt - startedAt : 0,
  adaptiveStopReason: task.adaptiveStopReason || "",
  rounds,
  sources: (task.sources || []).map((source) => ({
    url: source.url,
    provider: source.sourceProvider,
    type: source.sourceType,
    contentStatus: source.contentStatus,
    contentLength: source.contentLength,
  })),
  gaps: (task.gaps || []).map((gap) => ({
    id: gap.id,
    type: gap.type,
    description: gap.description,
    priority: gap.priority,
    status: gap.status,
    confidence: gap.confidence,
    observed: gap.provenance?.observed ?? null,
    basis: gap.provenance?.basis || [],
  })),
  partialReasons: task.report?.partialReasons || null,
  quality: task.quality ? { score: task.quality.overall?.score ?? task.quality.score ?? null, v3: task.quality.v3 ? { score: task.quality.v3.score, grade: task.quality.v3.grade } : null } : null,
};

fs.writeFileSync(outFile, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
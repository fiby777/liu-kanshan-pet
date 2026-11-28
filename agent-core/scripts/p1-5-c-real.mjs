/**
 * P1.5-C 真实缺口任务验证：观察缺口检测、轮次查询、新来源/独立性、
 * 缺口消解与正向收益判定是否如实记录。
 * 用法：node scripts/p1-5-c-real.mjs <label> "<goal>" [maxSources] [已有 taskId]
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const label = process.argv[2] || "c1";
const goalArg = process.argv[3] || "";
// Windows 命令行可能把中文转成系统代码页；用 @file 传入 UTF-8 目标更可靠。
const goal = goalArg.startsWith("@")
  ? fs.readFileSync(goalArg.slice(1), "utf8").trim()
  : (goalArg || "Node.js 24 的官方发布说明与性能基准数据");
const maxSources = Number(process.argv[4] || 5);
const resumeId = /^research_[a-z0-9]{8,40}$/.test(String(process.argv[5] || "")) ? process.argv[5] : "";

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
while (Date.now() - startedAt < 25 * 60 * 1000) {
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length}\n`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

const rounds = (task.adaptiveRounds || []).map((round) => ({
  round: round.round,
  queries: round.queries,
  queryPlan: (round.queryPlan || []).map((item) => ({ query: item.query, provider: item.provider, gapId: item.gapId })),
  searchCount: round.searchCount,
  zhihuSearches: round.zhihuSearches,
  webSearches: round.webSearches,
  failedSearches: round.failedSearches,
  newSources: round.newSources,
  newIndependentSources: round.newIndependentSources,
  newEvidence: round.newEvidence,
  resolvedGapIds: round.resolvedGapIds,
  unresolvedGapIds: round.unresolvedGapIds,
  qualityBefore: round.qualityBefore,
  qualityAfter: round.qualityAfter,
  qualityDelta: round.qualityDelta,
  marginalBenefit: round.marginalBenefit,
  quotaBlocked: round.quotaBlocked,
  effect: round.effect,
  failureReasons: round.failureReasons,
}));

const summary = {
  label,
  id,
  goal,
  status: task.status,
  completion: task.completion,
  elapsedMs: Date.now() - startedAt,
  researchType: task.researchType?.type || null,
  sources: (task.sources || []).map((source) => ({
    url: source.url,
    provider: source.sourceProvider,
    sourceType: source.sourceType,
    contentStatus: source.contentStatus,
    contentLength: source.contentLength,
    pageKind: source.pageKind,
  })),
  sourceStats: task.sourceStats || null,
  gaps: (task.gaps || []).map((gap) => ({
    id: gap.id,
    type: gap.type,
    status: gap.status,
    confidence: gap.confidence,
    preferredSource: gap.preferredSource,
    observed: gap.provenance?.observed ?? null,
    basis: gap.provenance?.basis || [],
    blockedReason: gap.blockedReason || null,
    queryCandidates: gap.queryCandidates,
  })),
  rounds,
  adaptiveStopReason: task.adaptiveStopReason || null,
  qualityV2: task.quality?.score ?? null,
  qualityV3: task.quality?.v3?.score ?? null,
  qualityGrade: task.quality?.v3?.grade ?? null,
  partialReasons: task.partialReasons || task.report?.partialReasons || null,
};

fs.writeFileSync(`../tests/p1-5-c-${label}.json`, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
/**
 * P1.7-C P0-1 离线回放（只读）：对 P1.7-B 的 14 条任务，用“初始查询进入去重集合”的新逻辑
 * 重算第 1 轮规划，回答两个问题：
 *   1) 旧逻辑里第 1 轮实际执行的查询，在新逻辑下是否会被判为近似重复（会被拦）；
 *   2) 新逻辑下是否还有“真正不同”的查询可执行（避免误杀）。
 * 不写任务、不联网、不调用模型。
 */
import fs from "node:fs";
import path from "node:path";
import { planAdaptiveRound, isNearDuplicateQuery, querySimilarity } from "../exploration/adaptive.js";

const root = path.resolve("..", "docs", "stage40-p1-7-b");
const runsDir = path.join(root, "runs");
const outPath = path.resolve("..", "tests", "p1-7-c-p01-replay.json");

const runs = fs.readdirSync(runsDir).filter((name) => name.endsWith(".json")).sort();
const rows = [];

for (const file of runs) {
  const record = JSON.parse(fs.readFileSync(path.join(runsDir, file), "utf8"));
  const arm = record.arm;
  const taskPath = path.join(root, "data", "tasks", arm, `${record.taskId}.json`);
  if (!fs.existsSync(taskPath)) continue;
  const task = JSON.parse(fs.readFileSync(taskPath, "utf8"));

  const initialQueries = [...new Set((task.searchAttempts || []).map((item) => String(item?.query || "").trim()).filter(Boolean))];
  const executedRoundQueries = (task.adaptiveRounds || []).flatMap((round) => round.queries || []);
  const gaps = (task.gaps || []).filter((gap) => gap && gap.status !== "resolved");

  const plan = planAdaptiveRound({
    round: 0,
    gaps,
    history: [],
    initialQueries,
    researchType: task.researchType || { type: "topic" },
    limits: {},
    budget: { toolCalls: 0, maxToolCalls: 32 },
    elapsedMs: 0,
    maxElapsedMs: 600000,
  });

  const blockedBefore = executedRoundQueries.map((query) => ({
    query,
    nearDuplicateOfInitial: isNearDuplicateQuery(query, initialQueries),
    maxSimilarityToInitial: initialQueries.length
      ? Math.max(...initialQueries.map((initial) => querySimilarity(query, initial)))
      : null,
  }));

  rows.push({
    experimentId: record.experimentId,
    benchmarkId: record.benchmarkId,
    arm,
    initialQueries,
    executedRoundQueries,
    blockedBefore,
    newPlanAction: plan.action,
    newPlanReason: plan.reason,
    newPlanQueries: plan.queries || [],
    duplicates: (plan.duplicates || []).length,
  });
}

const summary = {
  generatedAt: new Date().toISOString(),
  runs: rows.length,
  armsWithRounds: rows.filter((row) => row.executedRoundQueries.length > 0).length,
  oldRoundQueriesBlocked: rows.flatMap((row) => row.blockedBefore).filter((item) => item.nearDuplicateOfInitial).length,
  oldRoundQueriesTotal: rows.flatMap((row) => row.blockedBefore).length,
  newPlanStops: rows.filter((row) => row.newPlanAction !== "search").length,
  newPlanSearches: rows.filter((row) => row.newPlanAction === "search").length,
  rows,
};

fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify({
  runs: summary.runs,
  armsWithRounds: summary.armsWithRounds,
  oldRoundQueriesTotal: summary.oldRoundQueriesTotal,
  oldRoundQueriesBlocked: summary.oldRoundQueriesBlocked,
  newPlanStops: summary.newPlanStops,
  newPlanSearches: summary.newPlanSearches,
  perRow: rows.map((row) => ({
    id: row.experimentId,
    bench: row.benchmarkId,
    arm: row.arm,
    oldQueries: row.executedRoundQueries,
    blocked: row.blockedBefore.map((item) => `${item.query} → ${item.nearDuplicateOfInitial ? "blocked" : "pass"} (${item.maxSimilarityToInitial})`),
    newAction: `${row.newPlanAction}/${row.newPlanReason}`,
    newQueries: row.newPlanQueries,
  })),
}, null, 2));
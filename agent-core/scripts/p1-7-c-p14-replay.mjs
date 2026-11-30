/**
 * P1.7-C P1-4：B5/B6 冲突识别只读回放。
 * 读取 P1.7-B 冻结任务的 viewpoints / evidenceChain，用新规则重算关系，对比旧关系。
 */
import fs from "node:fs";
import path from "node:path";

import { attachRelationEvidence, classifyViewpointRelations, summarizeConflicts } from "../exploration/relations.js";

const root = path.resolve("..", "docs", "stage40-p1-7-b");
const runsDir = path.join(root, "runs");

const targets = ["B5", "B6"];
const rows = [];

for (const file of fs.readdirSync(runsDir).filter((name) => name.endsWith(".json")).sort()) {
  const run = JSON.parse(fs.readFileSync(path.join(runsDir, file), "utf8"));
  if (!targets.includes(String(run.benchmarkId || ""))) continue;
  const arm = String(run.arm || "A").toUpperCase() === "B" ? "B" : "A";
  const taskFile = path.join(root, "data", "tasks", arm, `${run.taskId}.json`);
  if (!fs.existsSync(taskFile)) continue;
  const stored = JSON.parse(fs.readFileSync(taskFile, "utf8"));
  const task = stored.task || stored;
  const viewpoints = Array.isArray(task.viewpoints) ? task.viewpoints : [];
  const evidence = Array.isArray(task.evidenceChain) ? task.evidenceChain : [];
  const before = Array.isArray(task.viewpointRelations) ? task.viewpointRelations : [];
  const fresh = attachRelationEvidence(classifyViewpointRelations(viewpoints), viewpoints, evidence);

  const beforeSummary = summarizeConflicts(before);
  const afterSummary = summarizeConflicts(fresh);
  const newPairs = afterSummary.pairs.filter((pair) => !beforeSummary.pairs.some(
    (old) => [old.from, old.to].sort().join("|") === [pair.from, pair.to].sort().join("|"),
  ));
  const byId = new Map(viewpoints.map((vp) => [vp.id, vp]));

  rows.push({
    run: file.replace(/\.json$/, ""),
    benchmarkId: run.benchmarkId,
    arm,
    taskId: run.taskId,
    viewpointCount: viewpoints.length,
    relationCountBefore: before.length,
    relationCountAfter: fresh.length,
    conflictsBefore: beforeSummary.total,
    conflictsAfter: afterSummary.total,
    verifiedBefore: beforeSummary.verified,
    verifiedAfter: afterSummary.verified,
    newConflictPairs: newPairs.map((pair) => ({
      pair: `${pair.from}|${pair.to}`,
      from: byId.get(pair.from)?.claim || "",
      to: byId.get(pair.to)?.claim || "",
      types: pair.types,
      verified: pair.verified,
    })),
    relationTypesAfter: fresh.reduce((acc, row) => {
      acc[row.type] = (acc[row.type] || 0) + 1;
      return acc;
    }, {}),
  });
}

// 补充：全量 14 条运行扫描（仅统计，用于确认新增冲突的整体规模）。
const allRuns = [];
for (const file of fs.readdirSync(runsDir).filter((name) => name.endsWith(".json")).sort()) {
  const run = JSON.parse(fs.readFileSync(path.join(runsDir, file), "utf8"));
  const arm = String(run.arm || "A").toUpperCase() === "B" ? "B" : "A";
  const taskFile = path.join(root, "data", "tasks", arm, `${run.taskId}.json`);
  if (!fs.existsSync(taskFile)) continue;
  const stored = JSON.parse(fs.readFileSync(taskFile, "utf8"));
  const task = stored.task || stored;
  const viewpoints = Array.isArray(task.viewpoints) ? task.viewpoints : [];
  const evidence = Array.isArray(task.evidenceChain) ? task.evidenceChain : [];
  const fresh = attachRelationEvidence(classifyViewpointRelations(viewpoints), viewpoints, evidence);
  const afterSummary = summarizeConflicts(fresh);
  allRuns.push({
    run: file.replace(/\.json$/, ""),
    benchmarkId: run.benchmarkId,
    arm,
    conflictsBefore: summarizeConflicts(Array.isArray(task.viewpointRelations) ? task.viewpointRelations : []).total,
    conflictsAfter: afterSummary.total,
    verifiedAfter: afterSummary.verified,
    candidateAfter: afterSummary.candidate,
  });
}

const summary = {
  generatedAt: new Date().toISOString(),
  runs: rows.length,
  conflictsBefore: rows.reduce((sum, row) => sum + row.conflictsBefore, 0),
  conflictsAfter: rows.reduce((sum, row) => sum + row.conflictsAfter, 0),
  verifiedBefore: rows.reduce((sum, row) => sum + row.verifiedBefore, 0),
  verifiedAfter: rows.reduce((sum, row) => sum + row.verifiedAfter, 0),
  newConflictPairs: rows.reduce((sum, row) => sum + row.newConflictPairs.length, 0),
  rows,
  allRuns,
  allRunsConflictsAfter: allRuns.reduce((sum, row) => sum + row.conflictsAfter, 0),
};

fs.writeFileSync(path.resolve("..", "tests", "p1-7-c-p14-replay.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, rows: rows.map((row) => ({ run: row.run, before: row.conflictsBefore, after: row.conflictsAfter, added: row.newConflictPairs.length })) }, null, 2));
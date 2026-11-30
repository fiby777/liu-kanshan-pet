/**
 * P1.7-C P0-3：P1.7-B 14 条运行的只读离线回放。
 *
 * 只读 runs/<id>.json，用同一份纯函数重新计算 references / sections / partialReasons，
 * 与记录里的历史值对比，不写任何任务、不调用模型、不访问网络。
 */
import fs from "node:fs";
import path from "node:path";

import { buildDeterministicReferences } from "../research/report-references.js";
import { buildPartialReasons, buildReportSections } from "../research/report-sections.js";

const root = path.resolve("..", "docs", "stage40-p1-7-b");
const runsDir = path.join(root, "runs");
const files = fs.existsSync(runsDir) ? fs.readdirSync(runsDir).filter((name) => name.endsWith(".json")) : [];

function countBy(list, pick) {
  const out = {};
  for (const item of list) {
    const key = pick(item);
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

const rows = [];
for (const file of files.sort()) {
  const run = JSON.parse(fs.readFileSync(path.join(runsDir, file), "utf8"));
  const arm = String(run?.arm || "A").toLowerCase() === "b" ? "B" : "A";
  const taskFile = path.join(root, "data", "tasks", arm, `${run?.taskId}.json`);
  const stored = fs.existsSync(taskFile) ? JSON.parse(fs.readFileSync(taskFile, "utf8")) : {};
  const task = stored?.task || stored || {};
  const report = task?.report || {};
  const sources = Array.isArray(task.sources) ? task.sources : [];
  const evidenceChain = Array.isArray(task.evidenceChain) ? task.evidenceChain : [];

  const before = {
    references: Array.isArray(report.references) ? report.references.length : null,
    referenceExcerpts: Array.isArray(report.references) ? report.references.filter((row) => String(row?.excerpt || "")).length : null,
    sectionsPresent: Number(report.sections?.presentCount ?? NaN) || null,
    partial: Boolean(report.partial),
    partialReasons: Array.isArray(report.partialReasons?.reasons) ? report.partialReasons.reasons.map((row) => row.code) : [],
  };

  const built = buildDeterministicReferences({
    sources,
    evidenceChain,
    modelReferences: Array.isArray(report.references) ? report.references : [],
    limit: 30,
  });
  const replayReport = { ...report, references: built.references };
  const sections = buildReportSections(replayReport, { task: { ...task, sources } });
  const partial = buildPartialReasons({ ...task, sources, report: replayReport }, { ...replayReport, sections });

  rows.push({
    run: file.replace(/\.json$/, ""),
    taskFound: Boolean(taskFile && fs.existsSync(taskFile)),
    before,
    after: {
      references: built.references.length,
      referenceExcerpts: built.references.filter((row) => String(row?.excerpt || "")).length,
      droppedSources: built.diagnostics.dropped.length,
      duplicateSources: built.diagnostics.duplicates.length,
      droppedModelRefs: built.diagnostics.modelRefs.dropped.length,
      sectionsPresent: sections.presentCount,
      coreMissing: sections.coreMissingKeys,
      optionalMissing: sections.optionalMissingKeys,
      partial: partial.partial,
      partialReasons: partial.reasons.map((row) => row.code),
    },
  });
}

const summary = {
  generatedAt: new Date().toISOString(),
  runCount: rows.length,
  referencesBefore: rows.reduce((sum, row) => sum + (row.before.references || 0), 0),
  referencesAfter: rows.reduce((sum, row) => sum + row.after.references, 0),
  referencesWithExcerptBefore: rows.reduce((sum, row) => sum + (row.before.referenceExcerpts || 0), 0),
  referencesWithExcerptAfter: rows.reduce((sum, row) => sum + row.after.referenceExcerpts, 0),
  partialBefore: rows.filter((row) => row.before.partial).length,
  partialAfter: rows.filter((row) => row.after.partial).length,
  reasonCountsBefore: countBy(rows.flatMap((row) => row.before.partialReasons), (code) => code),
  reasonCountsAfter: countBy(rows.flatMap((row) => row.after.partialReasons), (code) => code),
  runsWithCoreMissing: rows.filter((row) => row.after.coreMissing.length).map((row) => row.run),
  runs: rows,
};

fs.writeFileSync(path.resolve("..", "tests", "p1-7-c-p03-replay.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, runs: rows.length }, null, 2));
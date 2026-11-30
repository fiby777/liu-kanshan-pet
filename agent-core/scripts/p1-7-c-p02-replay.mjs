/**
 * P1.7-C P0-2 离线回放（只读）：对 P1.7-B 的 14 条实验记录重算观点-证据绑定，
 * 对比旧指标（viewpointsWithEvidence 恒 0 / relationEvidenceIds 不存在）与新绑定结果。
 * 不写回任何任务文件，不触网、不调用模型。
 */
import fs from "node:fs";
import path from "node:path";

import { bindViewpointEvidence } from "../exploration/evidence-binding.js";

const root = path.resolve("..", "docs", "stage40-p1-7-b");
const runsDir = path.join(root, "runs");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function listFiles(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith(".json")) : [];
}

const rows = [];
for (const name of listFiles(runsDir).sort()) {
  const run = readJson(path.join(runsDir, name));
  const arm = run.arm || run.params?.arm || "";
  const topic = run.topic || run.params?.topic || "";
  const taskId = run.taskId || run.experimentId || "";
  const taskPath = path.join(root, "data", "tasks", arm, `${taskId}.json`);
  if (!fs.existsSync(taskPath)) {
    rows.push({ file: name, topic, arm, taskId, status: "task_missing" });
    continue;
  }
  const task = readJson(taskPath);
  const viewpoints = Array.isArray(task.viewpoints) ? task.viewpoints : [];
  const chain = Array.isArray(task.evidenceChain) ? task.evidenceChain : [];
  const sources = Array.isArray(task.sources) ? task.sources : [];
  const binding = bindViewpointEvidence({ viewpoints, evidenceChain: chain, sources });
  const strict = bindViewpointEvidence({ viewpoints, evidenceChain: chain, sources, requireVerified: true });
  const oldMetric = run.metrics?.D_viewpointQuality?.viewpointsWithEvidence ?? null;
  rows.push({
    file: name,
    topic,
    arm,
    taskId,
    oldMetric,
    viewpoints: viewpoints.length,
    chain: chain.length,
    withEvidence: binding.stats.viewpointsWithEvidence,
    withVerifiedEvidence: binding.stats.viewpointsWithVerifiedEvidence,
    withEvidenceStrict: strict.stats.viewpointsWithEvidence,
    links: binding.stats.evidenceLinksTotal,
    verifiedLinks: binding.stats.verifiedEvidenceLinks,
    unverifiedLinks: binding.stats.unverifiedEvidenceLinks,
    invalidLinks: binding.stats.invalidEvidenceLinks,
    traceability: binding.stats.evidenceTraceabilityRate,
    rejected: binding.diagnostics.rejectedLinks.slice(0, 5),
    invalidViewpointIds: binding.diagnostics.invalidViewpointIds.length,
  });
}

const valid = rows.filter((row) => row.status !== "task_missing");
const summary = {
  generatedAt: new Date().toISOString(),
  version: "evidence-binding-1.0",
  runs: rows.length,
  validRuns: valid.length,
  oldWithEvidenceTotal: valid.reduce((sum, row) => sum + (Number(row.oldMetric) || 0), 0),
  withEvidenceTotal: valid.reduce((sum, row) => sum + row.withEvidence, 0),
  withVerifiedEvidenceTotal: valid.reduce((sum, row) => sum + row.withVerifiedEvidence, 0),
  strictWithEvidenceTotal: valid.reduce((sum, row) => sum + row.withEvidenceStrict, 0),
  linksTotal: valid.reduce((sum, row) => sum + row.links, 0),
  verifiedLinksTotal: valid.reduce((sum, row) => sum + row.verifiedLinks, 0),
  unverifiedLinksTotal: valid.reduce((sum, row) => sum + row.unverifiedLinks, 0),
  invalidLinksTotal: valid.reduce((sum, row) => sum + row.invalidLinks, 0),
  viewpointsTotal: valid.reduce((sum, row) => sum + row.viewpoints, 0),
  evidenceChainTotal: valid.reduce((sum, row) => sum + row.chain, 0),
  rows,
};

const out = path.resolve("..", "tests", "p1-7-c-p02-replay.json");
fs.writeFileSync(out, JSON.stringify(summary, null, 2));
process.stdout.write(`${JSON.stringify({ ...summary, rows: rows.map((row) => ({ topic: row.topic, arm: row.arm, vp: row.viewpoints, chain: row.chain, withEvidence: row.withEvidence, withVerified: row.withVerifiedEvidence, strict: row.withEvidenceStrict, verifiedLinks: row.verifiedLinks, rejected: row.rejected.length })) }, null, 2)}\n`);
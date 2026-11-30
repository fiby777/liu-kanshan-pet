/**
 * Stage 41 只读审计脚本。
 *
 * 只读取 agent-core/.data/research-tasks 与 docs/stage40-p1-7-b（P1.7-B 14 次试运行），
 * 不写任何历史数据，不调用模型或网络。
 *
 * 输出 tests/stage41-audit.json，并在 stdout 打印摘要。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { judgePositiveEffect } from "../exploration/adaptive.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(here, "..");
const root = path.resolve(core, "..");
const tasksDir = path.join(core, ".data", "research-tasks");
const pilotDir = path.join(root, "docs", "stage40-p1-7-b");
const outFile = path.join(root, "tests", "stage41-audit.json");

const PRIMARY_TYPES = new Set(["primary", "official", "documentation", "academic"]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function bump(map, key) {
  const name = key || "unknown";
  map[name] = (map[name] || 0) + 1;
  return map;
}

function pct(part, total) {
  return total ? Number(((part / total) * 100).toFixed(1)) : null;
}

/* ---------------- 68 个历史任务 ---------------- */

const taskFiles = fs.readdirSync(tasksDir).filter((name) => name.endsWith(".json")).sort();
const tasks = taskFiles.map((name) => ({ file: name, task: readJson(path.join(tasksDir, name)) })).filter((row) => row.task);

const sources = [];
for (const { task } of tasks) {
  for (const source of task.sources || []) {
    sources.push({ taskId: task.taskId, createdAt: task.createdAt, source });
  }
}

const sourceTypes = new Map();
const sourceTypeByProvider = new Map();
const contentStatuses = new Map();
const contentKinds = new Map();
const relevanceDecisions = new Map();
const eligibility = new Map();
const excerptOrigins = new Map();
const evidenceStatuses = new Map();
const verificationReasons = new Map();
const citationStatuses = new Map();

let typedSources = 0;
let primarySources = 0;
let eligibleSources = 0;
let fullText = 0;

for (const { source } of sources) {
  const type = source.sourceType || "";
  if (type) {
    typedSources += 1;
    bump(sourceTypes, type);
    bump(sourceTypeByProvider, `${source.sourceProvider || source.provider || "unknown"}:${type}`);
    if (PRIMARY_TYPES.has(type)) primarySources += 1;
  } else {
    bump(sourceTypes, "(missing)");
  }
  const status = source.contentStatus || source.content_status || "";
  if (status) {
    bump(contentStatuses, status);
    if (status === "FULL_TEXT") fullText += 1;
  }
  if (source.contentKind) bump(contentKinds, source.contentKind);
  if (source.relevance?.decision) bump(relevanceDecisions, source.relevance.decision);
  if (typeof source.evidenceEligible === "boolean") bump(eligibility, source.evidenceEligible ? "eligible" : "ineligible");
  if (source.evidenceEligible === true) eligibleSources += 1;
}

for (const { task } of tasks) {
  for (const item of task.evidenceChain || []) {
    bump(evidenceStatuses, item.verificationStatus || "unset");
    bump(excerptOrigins, item.excerptOrigin || "none");
    bump(verificationReasons, item.verificationReason || "none");
  }
  const checks = task.report?.citationChecks;
  if (checks) {
    bump(citationStatuses, "checked");
    for (const key of ["verified", "missing_excerpt", "excerpt_mismatch", "source_missing", "content_unavailable", "unsupported_content_type", "summary_only_source", "invalid_source_id"]) {
      if (Number(checks[key]) > 0) bump(citationStatuses, key);
    }
  }
  for (const reference of task.report?.references || []) {
    bump(citationStatuses, `ref:${reference.verificationStatus || "unset"}`);
  }
}

const citationTotals = tasks.reduce((acc, { task }) => {
  const checks = task.report?.citationChecks;
  if (!checks) return acc;
  for (const key of ["checked", "verified", "missing_excerpt", "excerpt_mismatch", "source_missing", "content_unavailable", "unsupported_content_type", "summary_only_source", "invalid_source_id", "excerpt_hidden", "evidence_hidden"]) {
    acc[key] = (acc[key] || 0) + (Number(checks[key]) || 0);
  }
  acc.tasks += 1;
  return acc;
}, { tasks: 0 });

const evidenceTotals = (() => {
  const totals = { total: 0 };
  for (const { task } of tasks) {
    for (const item of task.evidenceChain || []) {
      totals.total += 1;
      const status = item.verificationStatus || "unset";
      totals[status] = (totals[status] || 0) + 1;
    }
  }
  return totals;
})();

/* ---------------- 自适应轮次 ---------------- */

const adaptive = {
  tasksWithRounds: 0,
  rounds: 0,
  stopReasons: {},
  decisionReasons: {},
  newSources: 0,
  newIndependentSources: 0,
  newEvidence: 0,
  resolvedGaps: 0,
  quotaBlockedRounds: 0,
  duplicateRounds: 0,
  positive: 0,
  judged: 0,
  unmet: {},
  qualityDelta: { positive: 0, zero: 0, negative: 0, missing: 0 },
};

for (const { task } of tasks) {
  const rounds = Array.isArray(task.adaptiveRounds) ? task.adaptiveRounds : [];
  if (!rounds.length) continue;
  adaptive.tasksWithRounds += 1;
  for (const round of rounds) {
    adaptive.rounds += 1;
    bump(adaptive.stopReasons, task.adaptiveStopReason || "(none)");
    bump(adaptive.decisionReasons, round.decision || "(none)");
    adaptive.newSources += Number(round.newSources) || 0;
    adaptive.newIndependentSources += Number(round.newIndependentSources) || 0;
    adaptive.newEvidence += Number(round.newEvidence) || 0;
    adaptive.resolvedGaps += Array.isArray(round.resolvedGapIds) ? round.resolvedGapIds.length : 0;
    if (round.quotaBlocked) adaptive.quotaBlockedRounds += 1;
    if (Array.isArray(round.duplicates) && round.duplicates.length) adaptive.duplicateRounds += 1;
    const delta = round.effect?.qualityDelta ?? round.qualityDelta;
    if (Number.isFinite(delta)) {
      adaptive.judged += 1;
      if (delta > 0) adaptive.qualityDelta.positive += 1;
      else if (delta < 0) adaptive.qualityDelta.negative += 1;
      else adaptive.qualityDelta.zero += 1;
      const verdict = judgePositiveEffect(round);
      if (verdict.positive) adaptive.positive += 1;
      for (const reason of verdict.unmet) bump(adaptive.unmet, reason);
    } else {
      adaptive.qualityDelta.missing += 1;
    }
  }
}

/* ---------------- P1.7-B 14 次试运行（为什么 0/14） ---------------- */

const runsDir = path.join(pilotDir, "runs");
const runs = [];
if (fs.existsSync(runsDir)) {
  for (const file of fs.readdirSync(runsDir).filter((name) => name.endsWith(".json")).sort()) {
    const record = readJson(path.join(runsDir, file));
    if (record) runs.push({ file, record });
  }
}

const pilot = { runs: runs.length, byTopic: {}, quotaBlocked: 0, duplicates: 0, newSources: 0, newEvidence: 0, resolved: 0, unmet: {}, rounds: 0 };

for (const { record } of runs) {
  const topic = record.topicId || record.topic || "unknown";
  const arm = record.arm || "?";
  const metrics = record.metrics || {};
  const adaptivePart = metrics.E_adaptive || {};
  const rounds = Array.isArray(adaptivePart.rounds) ? adaptivePart.rounds : [];
  pilot.rounds += rounds.length;
  pilot.newSources += Number(adaptivePart.newSources) || 0;
  pilot.newEvidence += Number(adaptivePart.newEvidence) || 0;
  pilot.resolved += Number(adaptivePart.resolvedGapCount) || 0;
  for (const round of rounds) {
    if (round.quotaBlocked) pilot.quotaBlocked += 1;
    if (Array.isArray(round.duplicates) && round.duplicates.length) pilot.duplicates += 1;
    const verdict = judgePositiveEffect(round);
    for (const reason of verdict.unmet) bump(pilot.unmet, reason);
  }
  const key = `${topic}-${arm}`;
  pilot.byTopic[key] = {
    status: record.status || record.task?.status || null,
    completion: record.completion || record.task?.completion || null,
    sources: (record.metrics?.A_sourceQuality?.total) ?? (record.task?.sources?.length ?? null),
    rounds: rounds.length,
    newSources: Number(adaptivePart.newSources) || 0,
    newEvidence: Number(adaptivePart.newEvidence) || 0,
    resolvedGaps: Number(adaptivePart.resolvedGapCount) || 0,
    stopReason: record.task?.adaptiveStopReason || null,
    fallback: record.metrics?.F_reportQuality?.fallback ?? null,
  };
}

const report = {
  generatedAt: new Date().toISOString(),
  tasks: {
    total: tasks.length,
    completed: tasks.filter(({ task }) => task.status === "completed").length,
    partial: tasks.filter(({ task }) => task.completion === "partial").length,
    localFallback: tasks.filter(({ task }) => task.analysisMode === "local_analysis_fallback" || task.fallbackUsed).length,
  },
  sources: {
    total: sources.length,
    typed: typedSources,
    typeCoverage: pct(typedSources, sources.length),
    primaries: primarySources,
    primaryRatioOfAll: pct(primarySources, sources.length),
    primaryRatioOfTyped: pct(primarySources, typedSources),
    fullText,
    fullTextRatio: pct(fullText, sources.length),
    eligible: eligibleSources,
    eligibleRatio: pct(eligibleSources, sources.length),
    types: sourceTypes,
    typeByProvider: sourceTypeByProvider,
    contentStatuses,
    contentKinds,
    relevanceDecisions,
    eligibility,
  },
  evidence: {
    ...evidenceTotals,
    verifiedRatio: pct(evidenceTotals.verified || 0, evidenceTotals.total),
    excerptOrigins,
    verificationReasons,
  },
  citations: {
    ...citationTotals,
    verifiedRatio: pct(citationTotals.verified || 0, citationTotals.checked || 0),
    statuses: citationStatuses,
  },
  adaptive,
  pilot,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(report, null, 2), "utf8");

const summary = {
  tasks: report.tasks,
  sources: {
    total: report.sources.total,
    typed: report.sources.typed,
    typeCoverage: report.sources.typeCoverage,
    primaries: report.sources.primaries,
    primaryRatioOfAll: report.sources.primaryRatioOfAll,
    primaryRatioOfTyped: report.sources.primaryRatioOfTyped,
    fullTextRatio: report.sources.fullTextRatio,
    eligibleRatio: report.sources.eligibleRatio,
    types: report.sources.types,
  },
  evidence: {
    total: report.evidence.total,
    verified: report.evidence.verified,
    verifiedRatio: report.evidence.verifiedRatio,
    origins: report.evidence.excerptOrigins,
    reasons: report.evidence.verificationReasons,
  },
  citations: {
    checked: report.citations.checked,
    verified: report.citations.verified,
    verifiedRatio: report.citations.verifiedRatio,
    breakdown: { ...report.citations, statuses: undefined },
  },
  adaptive: report.adaptive,
  pilot: report.pilot,
};
console.log(JSON.stringify(summary, null, 2));
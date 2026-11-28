/**
 * P1.7-A：研究质量基准集只读审计。
 * 仅读取 .data 下的真实任务/KB/内容缓存并统计；不写任务、不调用模型、不联网。
 * 输出 tests/p1-7-a-baseline.json
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const TASK_DIR = path.join(ROOT, ".data", "research-tasks");
const KB_FILE = path.join(ROOT, ".data", "knowledge-base", "state.json");
const CONTENT_DIR = path.join(ROOT, ".data", "research-content");
const OUT = path.join(ROOT, "..", "tests", "p1-7-a-baseline.json");

const PRIMARY_TYPES = new Set(["official", "documentation", "academic", "primary"]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function median(values) {
  const list = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : Number(((list[mid - 1] + list[mid]) / 2).toFixed(2));
}

function mean(values) {
  const list = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  if (!list.length) return null;
  return Number((list.reduce((sum, value) => sum + value, 0) / list.length).toFixed(2));
}

function countBy(list, pick) {
  const out = {};
  for (const item of list) {
    const key = pick(item);
    if (key == null || key === "") continue;
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

const taskFiles = fs.existsSync(TASK_DIR) ? fs.readdirSync(TASK_DIR).filter((name) => name.endsWith(".json")) : [];
const tasks = [];
const unreadable = [];
for (const name of taskFiles) {
  const task = readJson(path.join(TASK_DIR, name));
  if (!task) {
    unreadable.push(name);
    continue;
  }
  tasks.push({ name, task });
}

const perTask = [];
const allSources = [];
const allEvidence = [];

for (const { name, task } of tasks) {
  const sources = Array.isArray(task.sources) ? task.sources : [];
  const evidence = Array.isArray(task.report?.evidence) ? task.report.evidence : Array.isArray(task.evidence) ? task.evidence : [];
  const viewpoints = Array.isArray(task.viewpoints) ? task.viewpoints : Array.isArray(task.report?.viewpoints) ? task.report.viewpoints : [];
  const relations = Array.isArray(task.viewpointRelations) ? task.viewpointRelations : [];
  const rounds = Array.isArray(task.adaptiveRounds) ? task.adaptiveRounds : [];
  const checks = task.report?.citationChecks || task.citationChecks || null;
  const quality = task.quality || task.report?.quality || null;
  const v3 = quality?.v3 || task.report?.quality?.v3 || null;
  const traces = task.report?.traceability || task.traceability || null;
  const sections = task.report?.sections || task.reportSections || null;
  const stats = task.sourceStats || null;

  const sourceRows = sources.map((source) => ({
    taskId: task.taskId || task.task_id || name,
    id: String(source.id || ""),
    url: source.url || "",
    provider: source.sourceProvider || "",
    type: source.sourceType || "",
    status: source.contentStatus || "",
    relevance: source.relevance?.verdict || "",
    eligible: source.evidenceEligible === true ? "yes" : source.evidenceEligible === false ? "no" : "unknown",
    canonical: Boolean(source.canonicalSourceId),
    deepLink: Boolean(source.deepLinkUrl),
    length: Number(source.contentLength) || 0,
  }));

  const evidenceRows = evidence.map((item) => ({
    taskId: task.taskId || task.task_id || name,
    evidenceId: String(item.evidenceId || ""),
    status: item.verificationStatus || "",
    reason: item.verificationReason || "",
    extraction: item.extractionStatus || "",
    excerptLength: Number(item.excerptLength) || String(item.excerpt || "").length,
    hasDigest: Boolean(item.verdictDigest),
  }));

  allSources.push(...sourceRows);
  allEvidence.push(...evidenceRows);

  perTask.push({
    name,
    taskId: task.taskId || task.task_id || name,
    status: task.status || "unknown",
    completion: task.completion || null,
    researchType: task.researchType?.type || task.researchType?.id || null,
    generationMethod: task.report?.generationMethod || null,
    sourceCount: sources.length,
    evidenceCount: evidence.length,
    viewpointCount: viewpoints.length,
    relationCount: relations.length,
    adaptiveRoundCount: rounds.length,
    adaptiveStopReason: task.adaptiveStopReason || null,
    rounds: rounds.map((round) => ({
      qualityBefore: round.qualityBefore ?? null,
      qualityAfter: round.qualityAfter ?? null,
      qualityDelta: round.qualityDelta ?? null,
      newSources: round.newSources ?? null,
      newIndependentSources: round.newIndependentSources ?? null,
      newEvidence: round.newEvidence ?? null,
      resolvedGaps: Array.isArray(round.resolvedGapIds) ? round.resolvedGapIds.length : null,
      unresolvedGaps: Array.isArray(round.unresolvedGapIds) ? round.unresolvedGapIds.length : null,
      marginalBenefit: round.marginalBenefit ?? null,
      effect: round.effect?.positive ?? null,
    })),
    qualityV2: typeof quality?.overall?.score === "number" ? quality.overall.score : typeof quality?.score === "number" ? quality.score : null,
    qualityV3: typeof v3?.score === "number" ? v3.score : null,
    qualityGrade: quality?.grade || v3?.grade || null,
    citation: checks ? {
      checked: checks.checked ?? null,
      verified: checks.verified ?? null,
      missingExcerpt: checks.missing_excerpt ?? null,
      mismatch: checks.excerpt_mismatch ?? null,
      contentUnavailable: checks.content_unavailable ?? null,
      hidden: checks.excerpt_hidden ?? null,
      borrowed: checks.excerpt_borrowed ?? null,
    } : null,
    traces: traces?.counts || null,
    sections: sections ? { present: sections.presentCount, missing: sections.missingCount, coverage: sections.coverage } : null,
    sourceStats: stats,
    partialReasons: task.report?.partialReasons?.reasons?.length ?? null,
  });
}

const usableTasks = perTask.filter((row) => row.sourceCount > 0);
const rounds = perTask.flatMap((row) => row.rounds);
const withQualityDelta = rounds.filter((round) => typeof round.qualityDelta === "number");
const positiveRounds = withQualityDelta.filter((round) => round.qualityDelta > 0);

const kb = readJson(KB_FILE);

const summary = {
  generatedAt: new Date().toISOString(),
  scanned: {
    taskFiles: taskFiles.length,
    parsed: tasks.length,
    unreadable,
    contentCacheFiles: fs.existsSync(CONTENT_DIR) ? fs.readdirSync(CONTENT_DIR).filter((name) => name.endsWith(".json")).length : 0,
    kbPresent: Boolean(kb),
  },
  tasks: {
    byStatus: countBy(perTask, (row) => row.status),
    byCompletion: countBy(perTask, (row) => row.completion),
    byGeneration: countBy(perTask, (row) => row.generationMethod),
    byResearchType: countBy(perTask, (row) => row.researchType),
    total: perTask.length,
    withSources: usableTasks.length,
    withEvidence: perTask.filter((row) => row.evidenceCount > 0).length,
    withQualityV2: perTask.filter((row) => typeof row.qualityV2 === "number").length,
    withQualityV3: perTask.filter((row) => typeof row.qualityV3 === "number").length,
    sourcesMedian: median(perTask.map((row) => row.sourceCount)),
    sourcesMean: mean(perTask.map((row) => row.sourceCount)),
    evidenceMedian: median(perTask.map((row) => row.evidenceCount)),
    qualityV2Median: median(perTask.map((row) => row.qualityV2)),
    qualityV3Median: median(perTask.map((row) => row.qualityV3)),
    qualityGrade: countBy(perTask, (row) => row.qualityGrade),
  },
  sources: {
    total: allSources.length,
    byProvider: countBy(allSources, (row) => row.provider),
    byType: countBy(allSources, (row) => row.type),
    byContentStatus: countBy(allSources, (row) => row.status),
    byRelevance: countBy(allSources, (row) => row.relevance),
    byEligible: countBy(allSources, (row) => row.eligible),
    primaryTotal: allSources.filter((row) => PRIMARY_TYPES.has(row.type)).length,
    primaryRatio: allSources.length ? Number((allSources.filter((row) => PRIMARY_TYPES.has(row.type)).length / allSources.length).toFixed(3)) : null,
    canonicalCoverage: allSources.length ? Number((allSources.filter((row) => row.canonical).length / allSources.length).toFixed(3)) : null,
    deepLinkCoverage: allSources.length ? Number((allSources.filter((row) => row.deepLink).length / allSources.length).toFixed(3)) : null,
    medianContentLength: median(allSources.map((row) => row.length)),
  },
  evidence: {
    total: allEvidence.length,
    byStatus: countBy(allEvidence, (row) => row.status),
    byReason: countBy(allEvidence, (row) => row.reason),
    byExtraction: countBy(allEvidence, (row) => row.extraction),
    verifiedRatio: allEvidence.length ? Number((allEvidence.filter((row) => row.status === "verified").length / allEvidence.length).toFixed(3)) : null,
    medianExcerptLength: median(allEvidence.map((row) => row.excerptLength)),
  },
  citation: (() => {
    const checks = perTask.map((row) => row.citation).filter(Boolean);
    const sum = (key) => checks.reduce((total, item) => total + (typeof item[key] === "number" ? item[key] : 0), 0);
    return {
      tasksWithChecks: checks.length,
      checked: sum("checked"),
      verified: sum("verified"),
      missingExcerpt: sum("missingExcerpt"),
      mismatch: sum("mismatch"),
      contentUnavailable: sum("contentUnavailable"),
      hidden: sum("hidden"),
      verifiedRatio: sum("checked") ? Number((sum("verified") / sum("checked")).toFixed(3)) : null,
    };
  })(),
  viewpoints: {
    total: perTask.reduce((sum, row) => sum + row.viewpointCount, 0),
    relations: perTask.reduce((sum, row) => sum + row.relationCount, 0),
  },
  adaptive: {
    tasksWithRounds: perTask.filter((row) => row.adaptiveRoundCount > 0).length,
    totalRounds: rounds.length,
    stopReasons: countBy(perTask, (row) => row.adaptiveStopReason),
    roundsWithQualityDelta: withQualityDelta.length,
    positiveQualityRounds: positiveRounds.length,
    positiveRatio: withQualityDelta.length ? Number((positiveRounds.length / withQualityDelta.length).toFixed(3)) : null,
    newSourcesSum: rounds.reduce((sum, round) => sum + (typeof round.newSources === "number" ? round.newSources : 0), 0),
    newIndependentSum: rounds.reduce((sum, round) => sum + (typeof round.newIndependentSources === "number" ? round.newIndependentSources : 0), 0),
    newEvidenceSum: rounds.reduce((sum, round) => sum + (typeof round.newEvidence === "number" ? round.newEvidence : 0), 0),
    resolvedGapsSum: rounds.reduce((sum, round) => sum + (typeof round.resolvedGaps === "number" ? round.resolvedGaps : 0), 0),
    medianQualityDelta: median(rounds.map((round) => round.qualityDelta)),
    effectPositive: rounds.filter((round) => round.effect === true).length,
  },
  kb: kb ? {
    version: kb.version ?? null,
    assets: Array.isArray(kb.assets) ? kb.assets.length : null,
    relations: Array.isArray(kb.relations) ? kb.relations.length : null,
    byType: countBy(kb.assets || [], (asset) => asset.type),
    evidenceNodes: (kb.assets || []).filter((asset) => asset.type === "evidence").length,
    sourceNodes: (kb.assets || []).filter((asset) => asset.type === "source").length,
  } : null,
  perTask,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({
  scanned: summary.scanned,
  tasks: summary.tasks,
  sources: summary.sources,
  evidence: summary.evidence,
  citation: summary.citation,
  viewpoints: summary.viewpoints,
  adaptive: summary.adaptive,
  kb: summary.kb,
}, null, 2));
/**
 * 阶段四十五：只读汇总真实研究任务（不触发新的模型调用）。
 *
 * 用法：node agent-core/scripts/stage45-research-summary.mjs <taskId...>
 * 输出：tests/stage45-research-acceptance.json
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TASKS_DIR = path.join(ROOT, ".data", "research-tasks");
const OUT = path.resolve(ROOT, "..", "tests", "stage45-research-acceptance.json");

const LABELS = {
  research_81b154c73dbe4964962c9210: { key: "basic", label: "基础研究" },
  research_2405f742e1664d6c8d16346d: { key: "viewpoints", label: "多观点研究" },
  research_0a25924a385447f589336e57: { key: "deep", label: "深度知识探索" },
};

const ids = process.argv.slice(2);
const targetIds = ids.length ? ids : Object.keys(LABELS);

function asArray(value) {
  return Array.isArray(value) ? value : Object.values(value || {});
}

function textLength(report) {
  const sections = report.sections;
  if (Array.isArray(sections)) return sections.reduce((sum, item) => sum + String(item?.content || "").length, 0);
  if (sections && typeof sections === "object") {
    return Object.values(sections).reduce((sum, item) => {
      if (typeof item === "string") return sum + item.length;
      return sum + String(item?.content || "").length;
    }, 0);
  }
  return 0;
}

const results = [];
for (const id of targetIds) {
  const file = path.join(TASKS_DIR, `${id}.json`);
  const task = JSON.parse(await fsp.readFile(file, "utf8"));
  const report = task.report || {};
  const sources = asArray(task.sources);
  const evidence = asArray(report.evidenceIndex);
  const checks = report.citationChecks || {};
  const quality = report.quality || {};
  const viewpoints = asArray(report.viewpoints);
  const relations = asArray(report.viewpointRelations);
  const gaps = asArray(report.gaps || task.gaps);
  const steps = asArray(task.steps);
  const start = Date.parse(task.createdAt);
  const end = Date.parse(task.updatedAt);
  const sourceTypeCount = {};
  const sourceStatusCount = {};
  for (const source of sources) {
    const type = source.sourceType || "unknown";
    sourceTypeCount[type] = (sourceTypeCount[type] || 0) + 1;
    const status = source.acquisitionStatus || source.fetchStatus || source.status || "unknown";
    sourceStatusCount[status] = (sourceStatusCount[status] || 0) + 1;
  }
  results.push({
    key: LABELS[id]?.key || id,
    label: LABELS[id]?.label || "",
    taskId: id,
    status: task.status,
    completion: task.completion || task.status,
    elapsedMs: Number.isFinite(start) && Number.isFinite(end) ? end - start : null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    stepCount: steps.length,
    failedSteps: steps.filter((step) => step.status === "failed").length,
    sources: sources.length,
    sourcesWithUrl: sources.filter((item) => /^https?:\/\//i.test(item.url || "")).length,
    sourceTypeCount,
    sourceStatusCount,
    references: asArray(report.references).length,
    referencesVerified: checks.verified ?? null,
    referencesChecked: checks.checked ?? null,
    evidence: evidence.length,
    evidenceVerified: evidence.filter((item) => item.verificationStatus === "verified").length,
    citationChecks: {
      checked: checks.checked ?? null,
      verified: checks.verified ?? null,
      missingExcerpt: checks.missing_excerpt ?? null,
      excerptMismatch: checks.excerpt_mismatch ?? null,
      contentUnavailable: checks.content_unavailable ?? null,
    },
    qualityScore: quality.v3?.score ?? quality.overall ?? quality.score ?? null,
    qualityStatus: quality.v3?.status ?? quality.status ?? null,
    qualityGrade: quality.v3?.gradeLabel ?? quality.grade ?? null,
    viewpoints: viewpoints.length,
    relations: relations.length,
    conflicts: relations.filter((item) => item.type === "contrast" || item.type === "conflict").length,
    gaps: gaps.length,
    reportTextLength: textLength(report),
    partialReasons: asArray(task.partialReasons || report.partialReasons),
    adaptiveRounds: asArray(report.adaptiveRounds || task.adaptiveRounds).length,
    stopReason: report.adaptiveStopReason || task.adaptiveStopReason || null,
  });
}

const summary = {
  testedAt: new Date().toISOString(),
  source: "只读汇总（任务由 /research 真实执行生成，未触发新模型调用）",
  model: "glm-4-flash",
  total: results.length,
  completed: results.filter((item) => item.status === "completed").length,
  partial: results.filter((item) => item.completion === "partial").length,
  avgElapsedMs: Math.round(results.reduce((sum, item) => sum + (item.elapsedMs || 0), 0) / results.length),
  results,
};
await fsp.mkdir(path.dirname(OUT), { recursive: true });
await fsp.writeFile(OUT, JSON.stringify(summary, null, 2), "utf8");
console.log(JSON.stringify(summary, null, 2));
/**
 * P1-2 全文来源补充验证：用真实 Web 正文跑完整 Research Pipeline，
 * 检查正文落盘、sourceAnalysis、论据/风险/证据强度/冲突解释与 claimId 对齐。
 * 用法：node scripts/p1-2-fulltext-check.mjs "<研究目标>" [maxSources]
 */
import fs from "node:fs";
import path from "node:path";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const goal = process.argv[2] || "对比 Node.js 官方文档与浏览器规范在事件循环与微任务调度上的差异，给出依据与常见误解";
const maxSources = Number(process.argv[3] || 6);

async function call(pathname, options = {}) {
  const response = await fetch(base + pathname, {
    ...options,
    headers: {
      "content-type": "application/json",
      "x-lks-token": token,
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${pathname} ${response.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body.data;
}

function readSavedBody(contentRef) {
  if (!/^[a-f0-9]{64}$/.test(String(contentRef || ""))) return null;
  const file = path.join(".data", "research-content", `${contentRef}.json`);
  try {
    const payload = JSON.parse(fs.readFileSync(file, "utf8"));
    const body = String(payload.content || "");
    return { file, origin: payload.origin || "", status: payload.status || "", chars: body.length, head: body.slice(0, 160) };
  } catch {
    return null;
  }
}

const resumeId = /^research_[a-z0-9]{8,40}$/.test(String(process.argv[4] || "")) ? process.argv[4] : "";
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
if (resumeId) {
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  process.stderr.write(`resume ${id} status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length}\n`);
}
while (!resumeId && Date.now() - startedAt < 20 * 60 * 1000) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length} views=${(task.viewpoints || []).length}\n`);
}

const sources = (task?.sources || []).map((source) => {
  const saved = readSavedBody(source.contentRef);
  return {
    url: source.url,
    title: source.title,
    provider: source.sourceProvider,
    sourceType: source.sourceType,
    contentStatus: source.contentStatus,
    availability: source.availability,
    textScope: source.textScope || "",
    contentLength: source.contentLength,
    isTruncated: source.isTruncated,
    contentRef: source.contentRef,
    savedBodyChars: saved?.chars ?? null,
    savedBodyOrigin: saved?.origin ?? "",
    savedBodyStatus: saved?.status ?? "",
    savedBodyHead: saved?.head ?? "",
    analysisStatus: source.analysisStatus,
    analysisError: source.analysisError,
  };
});

const analyses = task?.sourceAnalyses || {};
const viewpoints = task?.viewpoints || [];
const argumentAnalysis = task?.argumentAnalysis || null;
const risks = Object.values(argumentAnalysis?.claims || {}).flatMap((item) => item.risks || []);
const args = Object.values(argumentAnalysis?.claims || {}).flatMap((item) => item.arguments || []);
const strengthItems = Object.values(argumentAnalysis?.claims || {}).flatMap((item) => Array.isArray(item.evidenceStrength) ? item.evidenceStrength : []);
const strengths = strengthItems.map((item) => item?.score ?? null).filter((value) => typeof value === "number");

const summary = {
  id,
  goal,
  maxSources,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  generationMethod: task?.report?.generationMethod || "",
  modelInfo: task?.report?.modelInfo ? { provider: task.report.modelInfo.final_provider, model: task.report.modelInfo.selected_model_id, latencyMs: task.report.modelInfo.latency_ms, degraded: task.report.modelInfo.degraded } : null,
  sources,
  sourceCounts: {
    total: sources.length,
    web: sources.filter((item) => item.provider === "web").length,
    fullText: sources.filter((item) => item.contentStatus === "FULL_TEXT").length,
    partialText: sources.filter((item) => item.contentStatus === "PARTIAL_TEXT").length,
    summaryOnly: sources.filter((item) => item.contentStatus === "SUMMARY_ONLY").length,
    failed: sources.filter((item) => item.contentStatus === "FAILED").length,
    savedBodies: sources.filter((item) => item.savedBodyChars > 0).length,
  },
  analyses: {
    count: Object.keys(analyses).length,
    failed: Object.values(analyses).filter((record) => record?.status === "failed" || record?.analysis?.error).length,
  },
  viewpoints: {
    count: viewpoints.length,
    withClaimId: viewpoints.filter((item) => /^clm_[0-9a-f]{12}$/.test(item.claimId || "")).length,
    claimIds: viewpoints.map((item) => item.claimId),
    multiSource: viewpoints.filter((item) => (item.sourceIds || []).length > 1).length,
  },
  argumentAnalysis: argumentAnalysis
    ? {
        version: argumentAnalysis.version,
        claims: Object.keys(argumentAnalysis.claims || {}).length,
        conflicts: (argumentAnalysis.conflicts || []).length,
        counts: argumentAnalysis.counts || null,
        risks: risks.length,
        riskKinds: risks.reduce((acc, risk) => { acc[risk.kind] = (acc[risk.kind] || 0) + 1; return acc; }, {}),
        riskStatuses: risks.reduce((acc, risk) => { acc[risk.status] = (acc[risk.status] || 0) + 1; return acc; }, {}),
        argumentTypes: args.reduce((acc, item) => { acc[item.type] = (acc[item.type] || 0) + 1; return acc; }, {}),
        argumentsWithExcerpt: args.filter((item) => item.excerpt && item.excerpt.length >= 20).length,
        argumentCount: args.length,
        strengthScores: strengths,
        strengthCount: strengthItems.length,
        conflictDims: (argumentAnalysis.conflicts || []).flatMap((item) => item.dimensions || []),
      }
    : null,
  relations: {
    count: (task?.viewpointRelations || []).length,
    withEvidence: (task?.viewpointRelations || []).filter((item) => (item.evidenceIds || []).length > 0).length,
    nuances: (task?.viewpointRelations || []).reduce((acc, item) => { const key = item.nuance || "none"; acc[key] = (acc[key] || 0) + 1; return acc; }, {}),
  },
  citations: task?.report?.citationChecks || task?.citationChecks || null,
  report: task?.report
    ? {
        hasReport: true,
        references: (task.report.references || []).length,
        evidence: (task.report.evidence || []).length,
        withExcerpt: (task.report.references || []).filter((item) => String(item.excerpt || "").trim()).length,
        quality: task.report.quality ? { overall: task.report.quality.overall, scoreVersion: task.report.quality.scoreVersion } : null,
      }
    : { hasReport: false },
  sourceAssessment: task?.sourceAssessment
    ? { version: task.sourceAssessment.version, summary: task.sourceAssessment.summary, coverage: task.sourceAssessment.coverage?.score ?? null }
    : null,
};

fs.writeFileSync(path.join("..", "tests", "p1-2-fulltext-real.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
/**
 * P1 最终真实研究：跑完整研究流水线并输出可核验的指标。
 * 用法：node scripts/p1-final-real.mjs <label> "<goal>" [maxSources]
 * 输出：../tests/p1-final-<label>.json
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const label = String(process.argv[2] || "case").replace(/[^a-z0-9_-]/gi, "");
const goal = process.argv[3] || "AI Agent 的主要技术架构及其局限性";
const maxSources = Number(process.argv[4] || 5);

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
const id = created.task.taskId || created.task.id;
await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/plan`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });

const startedAt = Date.now();
let task = null;
while (Date.now() - startedAt < 30 * 60 * 1000) {
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`[${label}] ${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length} views=${(task.viewpoints || []).length}\n`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

const report = task?.report || {};
const sourceTypes = {};
for (const source of task?.sources || []) {
  const key = source.sourceType || "unknown";
  sourceTypes[key] = (sourceTypes[key] || 0) + 1;
}
const analyses = Object.values(task?.sourceAnalyses || {});
const analysesOk = analyses.filter((row) => row?.status === "done").length;
const argumentsTotal = Object.values(report.argumentAnalysis?.claims || {}).reduce((sum, item) => sum + (item.arguments?.length || 0), 0);
const risks = Object.values(report.argumentAnalysis?.claims || {}).flatMap((item) => item.risks || []);

const summary = {
  label,
  taskId: id,
  goal,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  elapsedHuman: `${Math.round((Date.now() - startedAt) / 1000)}s`,
  toolCalls: task?.toolCalls ?? null,
  timings: task?.timings || null,
  sources: {
    total: (task?.sources || []).length,
    byType: sourceTypes,
    byProvider: (task?.sources || []).reduce((acc, source) => { const key = source.sourceProvider || "unknown"; acc[key] = (acc[key] || 0) + 1; return acc; }, {}),
    contentStatus: (task?.sources || []).reduce((acc, source) => { const key = source.contentStatus || "unknown"; acc[key] = (acc[key] || 0) + 1; return acc; }, {}),
    list: (task?.sources || []).map((source) => ({ title: source.title, url: source.url, type: source.sourceType, provider: source.sourceProvider, contentStatus: source.contentStatus, length: source.contentLength || 0, author: source.author || "", publishedAt: source.publishedAt || "" })),
  },
  analyses: { total: analyses.length, ok: analysesOk, failed: analyses.length - analysesOk, failureReasons: analyses.map((row) => row?.error || "").filter(Boolean) },
  viewpoints: (task?.viewpoints || []).length,
  viewpointRelations: (task?.viewpointRelations || []).length,
  claims: Object.keys(report.traceability?.claims ? Object.fromEntries(report.traceability.claims.map((claim) => [claim.claimId, claim])) : {}).length,
  argumentAnalysis: {
    version: report.argumentAnalysis?.version || null,
    arguments: argumentsTotal,
    risks: risks.length,
    riskStatus: risks.reduce((acc, risk) => { acc[risk.status || "unknown"] = (acc[risk.status || "unknown"] || 0) + 1; return acc; }, {}),
    conflicts: (report.argumentAnalysis?.conflicts || []).length,
  },
  evidence: {
    total: (report.evidence || []).length,
    verified: (report.evidence || []).filter((item) => item.verificationStatus === "verified").length,
    unverified: (report.evidence || []).filter((item) => item.verificationStatus !== "verified").length,
  },
  citationChecks: report.citationChecks || null,
  traceability: report.traceability ? { counts: report.traceability.counts } : null,
  sections: report.sections ? { presentCount: report.sections.presentCount, missingKeys: report.sections.missingKeys } : null,
  quality: {
    v2Score: task?.quality?.score ?? null,
    v3: report.quality?.v3 ? { score: report.quality.v3.score, grade: report.quality.v3.grade, completeness: report.quality.v3.completeness?.score ?? null, evidenceReliability: report.quality.v3.evidenceReliability?.score ?? null, analysisDepth: report.quality.v3.analysisDepth?.score ?? null, sourceCoverage: report.quality.v3.sourceCoverage?.score ?? null, warnings: report.quality.v3.warnings || [] } : null,
  },
  partialReasons: report.partialReasons || null,
  sourceAssessment: task?.sourceAssessment ? { summary: task.sourceAssessment.summary, coverage: task.sourceAssessment.coverage, gaps: task.sourceAssessment.gaps } : null,
  adaptive: task?.adaptiveRounds ? {
    stopReason: task.adaptiveStopReason || null,
    rounds: task.adaptiveRounds.map((round) => ({ round: round.round, newSources: round.newSources, newIndependentSources: round.newIndependentSources, newEvidence: round.newEvidence, qualityBefore: round.qualityBefore, qualityAfter: round.qualityAfter, qualityDelta: round.qualityDelta, marginalBenefit: round.marginalBenefit, resolvedGapIds: (round.resolvedGapIds || []).length, unresolvedGapIds: (round.unresolvedGapIds || []).length, stopReason: round.stopReason || null, failureReasons: round.failureReasons || [] })),
  } : null,
  gaps: (task?.explorationGaps || []).map((gap) => ({ type: gap.type, description: gap.description, confidence: gap.confidence, observed: gap.provenance?.observed })),
  modelInfo: report.modelInfo || null,
  reportTitle: report.title || null,
};

fs.writeFileSync(`../tests/p1-final-${label}.json`, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
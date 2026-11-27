/**
 * P1-3 真实研究报告抽查：跑完整 Research Pipeline，检查
 * 结论-证据追溯、章节完整性、质量 V3、部分完成原因是否落盘且一致。
 * 用法：node scripts/p1-3-real-check.mjs "<研究目标>" [maxSources] [已有 taskId]
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const goal = process.argv[2] || "比较 Node.js 与 Deno 在模块解析和权限模型上的差异，并说明各自适用场景";
const maxSources = Number(process.argv[3] || 4);
const resumeId = /^research_[a-z0-9]{8,40}$/.test(String(process.argv[4] || "")) ? process.argv[4] : "";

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
while (Date.now() - startedAt < 20 * 60 * 1000) {
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length} views=${(task.viewpoints || []).length}\n`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

const report = task?.report || {};
const traces = report.traceability || null;
const sections = report.sections || null;
const v3 = report.quality?.v3 || null;
const partial = report.partialReasons || null;

const summary = {
  id,
  goal,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  sources: (task?.sources || []).map((source) => ({
    url: source.url,
    provider: source.sourceProvider,
    sourceType: source.sourceType,
    contentStatus: source.contentStatus,
    contentLength: source.contentLength,
  })),
  analyses: {
    count: Object.keys(task?.sourceAnalyses || {}).length,
    failed: Object.values(task?.sourceAnalyses || {}).filter((row) => row?.status === "failed").length,
  },
  citationChecks: report.citationChecks || null,
  traceability: traces
    ? {
      version: traces.version,
      counts: traces.counts,
      claims: traces.claims.map((claim) => ({
        claimId: claim.claimId,
        text: claim.text,
        kind: claim.kind,
        status: claim.status,
        evidenceIds: claim.evidenceIds,
        sourceIds: claim.sourceIds,
        excerptLength: claim.excerptLength,
        reason: claim.reason,
      })),
      warnings: traces.warnings,
    }
    : null,
  sections: sections
    ? { presentCount: sections.presentCount, missingCount: sections.missingCount, missingKeys: sections.missingKeys, coverage: sections.coverage }
    : null,
  qualityV3: v3
    ? {
      version: v3.version,
      score: v3.score,
      grade: v3.grade,
      completeness: v3.completeness?.score ?? null,
      evidenceReliability: v3.evidenceReliability?.score ?? null,
      analysisDepth: v3.analysisDepth?.score ?? null,
      sourceCoverage: v3.sourceCoverage?.score ?? null,
      warnings: v3.warnings,
    }
    : null,
  partialReasons: partial,
  qualityV2Kept: Boolean(report.quality?.scoreVersion || task?.quality?.scoreVersion),
};

fs.writeFileSync("../tests/p1-3-real.json", JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
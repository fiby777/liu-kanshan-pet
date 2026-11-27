/**
 * P1-1 真实混合来源验证：创建一项研究并跑完，检查 sourceAssessment 落盘。
 * 用法：node scripts/p1-1-real-check.mjs "研究目标"
 * 需要 3210 上的 Agent Core（真实模型）。
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const goal = process.argv[2] || "对比 AI Agent 框架在真实团队中的成本与适用场景，至少使用 3 个来源";

async function call(path, options = {}) {
  const response = await fetch(base + path, {
    ...options,
    headers: {
      "content-type": "application/json",
      "x-lks-token": token,
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} ${response.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body.data;
}

const created = await call("/research/tasks", { method: "POST", body: JSON.stringify({ query: goal, maxSources: 3 }) });
const id = created.task.taskId || created.task.id;
await call(`/research/tasks/${id}/decompose`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/plan`, { method: "POST", body: "{}" });
await call(`/research/tasks/${id}/start`, { method: "POST", body: "{}" });

const startedAt = Date.now();
let task = null;
while (Date.now() - startedAt < 9 * 60 * 1000) {
  await new Promise((resolve) => setTimeout(resolve, 4000));
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length}\n`);
}

const assessment = task?.sourceAssessment || {};
const sources = task?.sources || [];
const badAuthors = sources.filter((source) => /\[object \w+\]/i.test(String(source.author || "")));
const missingAuthors = sources.filter((source) => !source.author).length;
const missingDates = sources.filter((source) => !source.publishedAt).length;

console.log(JSON.stringify({
  id,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  sourceCount: sources.length,
  sourceTypes: sources.map((source) => source.sourceType),
  authors: sources.map((source) => source.author || null),
  publishedAt: sources.map((source) => source.publishedAt || null),
  badAuthors: badAuthors.length,
  missingAuthors,
  missingDates,
  assessmentVersion: assessment.version || null,
  assessmentError: assessment.error || null,
  summary: assessment.summary || null,
  coverage: assessment.coverage
    ? { score: assessment.coverage.score, subQuestionCoverage: assessment.coverage.subQuestionCoverage, verifiableRatio: assessment.coverage.verifiableRatio, requiredMissing: assessment.coverage.requiredMissing, reasons: assessment.coverage.reasons }
    : null,
  independence: assessment.independence
    ? { independentCount: assessment.independence.independentCount, uncertain: assessment.independence.uncertain?.length ?? 0, clusters: assessment.independence.clusters?.length ?? 0 }
    : null,
  gaps: (assessment.gaps || []).map((gap) => ({ type: gap.type, preferredSource: gap.preferredSource })),
  explorationGapTypes: [...new Set((task?.gaps || []).map((gap) => gap.type))],
  citationChecks: task?.citationChecks || null,
}, null, 2));
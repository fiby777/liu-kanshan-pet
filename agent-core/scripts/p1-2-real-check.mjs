/**
 * P1-2 真实多观点/论据验证：创建一项研究并跑完，检查 claimId、argumentAnalysis、关系 nuance 与冲突解释落盘。
 * 用法：node scripts/p1-2-real-check.mjs "研究目标"
 * 需要 3210 上的 Agent Core（真实模型）。
 */
import fs from "node:fs";

const base = "http://127.0.0.1:3210";
const token = fs.readFileSync(".data/api-token", "utf8").trim();
const goal = process.argv[2] || "AI Agent 框架在企业落地中是否值得投入，成本与收益的主要分歧是什么，至少使用 3 个来源";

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
while (Date.now() - startedAt < 12 * 60 * 1000) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const data = await call(`/research/tasks/${id}`);
  task = data.task;
  if (["completed", "failed", "cancelled", "interrupted"].includes(task.status)) break;
  process.stderr.write(`status=${task.status} sources=${(task.sources || []).length} analyses=${Object.keys(task.sourceAnalyses || {}).length} views=${(task.viewpoints || []).length}\n`);
}

const viewpoints = task?.viewpoints || [];
const analysis = task?.argumentAnalysis || null;
const relations = task?.viewpointRelations || [];
const claimsInAnalysis = analysis?.claims ? Object.keys(analysis.claims) : [];
const withClaimId = viewpoints.filter((item) => /^clm_[0-9a-f]{12}$/.test(item.claimId || ""));
const risks = analysis ? Object.values(analysis.claims || {}).flatMap((item) => item.risks || []) : [];
const confirmedRisks = risks.filter((risk) => risk.status === "confirmed");
const suspectedRisks = risks.filter((risk) => risk.status === "suspected");
const nuances = relations.filter((relation) => relation.nuance);
const conflicts = analysis?.conflicts || [];

console.log(JSON.stringify({
  id,
  status: task?.status,
  completion: task?.completion,
  elapsedMs: Date.now() - startedAt,
  sources: (task?.sources || []).length,
  analyses: Object.keys(task?.sourceAnalyses || {}).length,
  viewpoints: viewpoints.length,
  withClaimId: withClaimId.length,
  claimIds: withClaimId.map((item) => item.claimId),
  analysisVersion: analysis?.version || null,
  analysisClaims: claimsInAnalysis.length,
  riskCount: risks.length,
  confirmedRisks: confirmedRisks.length,
  suspectedRisks: suspectedRisks.length,
  riskKinds: [...new Set(risks.map((risk) => risk.kind))],
  averageStrengthValues: claimsInAnalysis.map((key) => analysis.claims[key].averageStrength ?? null),
  conflicts: conflicts.length,
  conflictDimensions: conflicts.map((conflict) => (conflict.dimensions || []).filter((dim) => dim.status !== "unknown").map((dim) => `${dim.key}:${dim.status}`)),
  resolutions: conflicts.map((conflict) => conflict.resolution),
  relations: relations.length,
  relationsWithNuance: nuances.length,
  nuances: [...new Set(nuances.map((relation) => relation.nuance))],
  reportHasArgumentSection: /论证风险|冲突/.test(String(task?.report?.conclusion || task?.report?.discussion || "")),
}, null, 2));

/**
 * P1-2 真实数据重放：只读已保存的研究任务，用当前代码重算观点关系与论证分析，
 * 验证规则改动在真实数据上的表现（不修改任务文件）。
 * 用法：node scripts/p1-2-replay.mjs <taskId>
 */
import fs from "node:fs";
import path from "node:path";
import { classifyViewpointRelations, attachRelationEvidence } from "../exploration/relations.js";
import { buildArgumentAnalysis } from "../exploration/arguments.js";

const id = process.argv[2];
if (!id) {
  console.error("usage: node scripts/p1-2-replay.mjs <taskId>");
  process.exit(1);
}
const file = path.join(".data", "research-tasks", `${id}.json`);
const before = fs.readFileSync(file);
const task = JSON.parse(before.toString("utf8"));

const viewpoints = task.viewpoints || [];
const evidence = task.evidenceChain || task.evidenceMatrix || [];
const rawRelations = classifyViewpointRelations(viewpoints);
const relations = attachRelationEvidence(rawRelations, viewpoints, evidence);
const analysis = buildArgumentAnalysis({ viewpoints, analyses: task.sourceAnalyses || {}, evidence, relations });

const typeCounts = {};
for (const relation of relations) typeCounts[relation.type] = (typeCounts[relation.type] || 0) + 1;
const nuanceCounts = {};
for (const relation of relations) nuanceCounts[relation.nuance || "-"] = (nuanceCounts[relation.nuance || "-"] || 0) + 1;

console.log(JSON.stringify({
  id,
  fileUnchanged: before.equals(fs.readFileSync(file)),
  viewpoints: viewpoints.length,
  claims: Object.keys(analysis.claims || {}).length,
  relationTypes: typeCounts,
  relationNuances: nuanceCounts,
  relationsWithEvidence: relations.filter((relation) => relation.evidenceIds?.length).length,
  conflicts: analysis.conflicts?.length || 0,
  risks: Object.values(analysis.claims || {}).flatMap((item) => item.risks || []).length,
  arguments: Object.values(analysis.claims || {}).flatMap((item) => item.arguments || []).length,
}, null, 2));

import { readFileSync, readdirSync } from "node:fs";
import { classifySource } from "../exploration/sources.js";

// 只读复盘：用 source-classification-2.0 重放 P1.7-B 的 78 条真实来源，
// 统计有多少条从 unknown 变为可判定类型，并列出明细（不写任何历史数据）。
const root = new URL("../../docs/stage40-p1-7-b/data/tasks/", import.meta.url);
const rows = [];
let total = 0;
let changed = 0;
let toTyped = 0;
const byType = new Map();
const byEvidence = new Map();

for (const arm of ["A", "B"]) {
  for (const file of readdirSync(new URL(`${arm}/`, root))) {
    const task = JSON.parse(readFileSync(new URL(`${arm}/${file}`, root), "utf8"));
    for (const source of task.sources || []) {
      total += 1;
      const before = String(source.sourceType || "unknown");
      const result = classifySource({
        url: source.url || source.finalUrl || "",
        provider: source.sourceProvider || "",
        contentType: source.contentType || "",
        contentKind: source.contentKind || "",
      });
      if (result.sourceType !== before) {
        changed += 1;
        if (before === "unknown") toTyped += 1;
        rows.push(`${source.url || source.finalUrl} :: ${before} -> ${result.sourceType} (${result.sourceTypeEvidence})`);
      }
      byType.set(result.sourceType, (byType.get(result.sourceType) || 0) + 1);
      byEvidence.set(result.sourceTypeEvidence, (byEvidence.get(result.sourceTypeEvidence) || 0) + 1);
    }
  }
}

console.log(JSON.stringify({ total, changed, toTyped, byType: Object.fromEntries(byType), byEvidence: Object.fromEntries(byEvidence), rows }, null, 2));
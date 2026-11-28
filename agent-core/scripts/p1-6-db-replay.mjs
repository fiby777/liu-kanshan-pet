/**
 * 只读重放：用当前闸门重算一个真实任务的报告校验结果，不写回任务文件。
 * 用法：node scripts/p1-6-db-replay.mjs research_xxx
 */
import fs from "node:fs";
import path from "node:path";
import { createResearchContentStore } from "../research/content-store.js";
import { unifyReportEvidence } from "../research/evidence-verify.js";

const taskId = process.argv[2];
if (!/^research_[a-z0-9]{8,40}$/.test(String(taskId || ""))) {
  console.error("need task id");
  process.exit(1);
}
const file = path.join(".data", "research-tasks", `${taskId}.json`);
const raw = fs.readFileSync(file, "utf8");
const hash = (await import("node:crypto")).createHash("sha256").update(raw).digest("hex");

const task = JSON.parse(raw);
const report = JSON.parse(JSON.stringify(task.report || {}));
const contentStore = createResearchContentStore({ dir: path.join(".data", "research-content") });

const result = await unifyReportEvidence({ report, sources: task.sources || [], contentStore });
const after = (await import("node:crypto")).createHash("sha256").update(fs.readFileSync(file, "utf8")).digest("hex");

const summary = {
  taskId,
  fileUnchanged: hash === after,
  checks: result.checks,
  references: (report.references || []).map((row) => ({
    sourceId: String(row.sourceId || "").slice(0, 60),
    status: row.verificationStatus,
    reason: row.verificationReason,
    excerptLength: (row.excerpt || "").length,
    hasExcerptRaw: Boolean(row.excerptRaw),
    extractionStatus: row.extractionStatus || null,
  })),
  evidence: (report.evidence || []).map((row) => ({
    evidenceId: row.evidenceId,
    status: row.verificationStatus,
    reason: row.verificationReason,
    excerptLength: (row.excerpt || "").length,
    hasExcerptRaw: Boolean(row.excerptRaw),
  })),
};

fs.writeFileSync(`../tests/p1-6-db-replay-${taskId.slice(-6)}.json`, JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
/**
 * P1.5-B：只读重放——用当前验证/覆盖逻辑重算历史任务的引用与证据，
 * 对比“复用同来源已验证摘录”前后的差异。绝不写回任务文件。
 * 用法：node scripts/p1-5-b-replay.mjs research_xxxxxxxx [更多 taskId...]
 */
import fs from "node:fs";
import path from "node:path";

import { unifyReportEvidence } from "../research/evidence-verify.js";
import { summarizeEvidenceCoverage } from "../research/evidence-coverage.js";
import { createResearchContentStore } from "../research/content-store.js";

const dir = path.resolve(process.cwd(), ".data", "research-tasks");
const contentStore = createResearchContentStore({
  dir: path.resolve(process.cwd(), ".data", "research-content"),
});
if (typeof contentStore.init === "function") await contentStore.init();

const ids = process.argv.slice(2).filter((id) => /^research_[a-z0-9]{8,40}$/.test(id));
if (!ids.length) {
  console.error("用法：node scripts/p1-5-b-replay.mjs research_xxxxxxxx [...]");
  process.exit(1);
}

const rows = [];
for (const id of ids) {
  const file = path.join(dir, `${id}.json`);
  if (!fs.existsSync(file)) {
    rows.push({ id, error: "TASK_NOT_FOUND" });
    continue;
  }
  const before = fs.readFileSync(file, "utf8");
  const task = JSON.parse(before);
  const report = structuredClone(task.report || {});
  const beforeCoverage = summarizeEvidenceCoverage({ task, report });
  const beforeChecks = report.citationChecks || null;

  const { checks } = await unifyReportEvidence({
    report,
    sources: task.sources || [],
    contentStore,
  });

  const afterCoverage = summarizeEvidenceCoverage({ task, report });
  const unverifiedCitations = (report.references || []).filter((ref) => ref.verificationStatus !== "verified");
  const borrowed = (report.references || []).filter((ref) => ref.excerptOrigin === "verified_evidence");

  rows.push({
    id,
    title: task.title || "",
    original: {
      citationChecks: beforeChecks,
      coverage: beforeCoverage,
    },
    replay: {
      citationChecks: checks,
      coverage: afterCoverage,
      borrowedExcerpts: borrowed.length,
      borrowedSamples: borrowed.slice(0, 3).map((ref) => ({
        sourceId: ref.sourceId,
        excerptLength: ref.excerptLength,
        evidenceId: ref.evidenceId,
      })),
      stillUnverified: unverifiedCitations.length,
      unverifiedReasons: [...new Set(unverifiedCitations.map((ref) => ref.verificationReason || "unknown"))],
    },
    fileUnchanged: fs.readFileSync(file, "utf8") === before,
  });
}

const out = { generatedAt: new Date().toISOString(), tasks: rows };
fs.writeFileSync(path.resolve(process.cwd(), "..", "tests", "p1-5-b-replay.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
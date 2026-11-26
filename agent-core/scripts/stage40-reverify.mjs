/**
 * 阶段四十最终收尾：真实研究任务只读重验。
 *
 * 安全约束：
 * - 原始任务文件只读，脚本前后校验 sha256，若被改动直接失败；
 * - 不写入线上知识库；KB 对比使用临时目录，结束后删除；
 * - 结果写入 tests/stage40-reverify-aa792.json，供报告引用。
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createResearchContentStore } from "../research/content-store.js";
import { canonicalEvidenceId, EVIDENCE_ALGORITHM_VERSION, unifyReportEvidence } from "../research/evidence-verify.js";
import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TASK_ID = process.argv[2] || "research_aa792b9471b04bd9b4375fc5";
const taskFile = path.join(ROOT, ".data", "research-tasks", `${TASK_ID}.json`);
const outName = `stage40-reverify-${TASK_ID.replace(/^research_/, "").slice(0, 8)}.json`;
const outFile = path.join(ROOT, "..", "tests", outName);

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function statusCount(rows, field = "verificationStatus") {
  const out = {};
  for (const row of rows) {
    const key = `${row[field] || "none"}/${row.verificationReason || "none"}`;
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

async function main() {
  const original = await readFile(taskFile);
  const beforeHash = sha256(original);
  const task = JSON.parse(original.toString("utf8"));
  const report = JSON.parse(JSON.stringify(task.report || {}));

  const before = {
    references: statusCount(report.references || []),
    evidence: statusCount(report.evidence || []),
    citationChecks: report.citationChecks || null,
    referenceIds: (report.references || []).map((row) => row.evidenceId || null),
    evidenceIds: (report.evidence || []).map((row) => row.evidenceId || null),
    evidenceChainIds: (task.evidenceChain || []).map((row) => row.id || null),
    relationEvidenceIds: [...new Set((task.viewpointRelations || []).flatMap((row) => row.evidenceIds || []))],
  };

  const contentStore = createResearchContentStore({ dir: path.join(ROOT, ".data", "research-content") });
  const { index, checks } = await unifyReportEvidence({
    report,
    sources: task.sources || [],
    contentStore,
  });

  // 统一 ID 一致性：引用与证据指向同一记录时必须得到同一结论。
  const evidenceById = new Map((report.evidence || []).map((row) => [row.evidenceId, row]));
  const consistency = [];
  for (const reference of report.references || []) {
    if (!reference.evidenceId) {
      consistency.push({ ok: true, note: "引用无摘录，未绑定证据", sourceId: reference.sourceId, status: reference.verificationStatus });
      continue;
    }
    const record = evidenceById.get(reference.evidenceId) || index[reference.evidenceId];
    const ok = Boolean(record) && record.verificationStatus === reference.verificationStatus && record.verificationReason === reference.verificationReason;
    consistency.push({ ok, evidenceId: reference.evidenceId, reference: reference.verificationStatus, record: record?.verificationStatus || null });
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "lks-reverify-kb-"));
  let kbComparison = null;
  try {
    const store = createKBStore({ dir: tempDir, logger: { warn() {} } });
    await store.init();
    const service = createKBService({ store, logger: { warn() {} } });
    await service.depositResearch({ ...task, report });
    const { state } = await service.getState();
    const nodes = state.assets.filter((asset) => asset.type === "evidence").map((asset) => ({
      evidenceId: asset.metadata?.evidenceId || "",
      legacyEvidenceId: asset.metadata?.legacyEvidenceId || "",
      verificationStatus: asset.metadata?.verificationStatus || "",
      reason: asset.metadata?.reason || "",
      algorithmVersion: asset.metadata?.algorithmVersion || "",
      verifiedAt: asset.metadata?.verifiedAt || "",
      verificationSource: asset.metadata?.verificationSource || "",
    }));
    const byId = new Map(nodes.map((node) => [node.evidenceId, node]));
    const rows = (report.evidence || []).map((row) => {
      const node = byId.get(row.evidenceId) || null;
      return {
        evidenceId: row.evidenceId,
        report: { status: row.verificationStatus, reason: row.verificationReason },
        kb: node ? { status: node.verificationStatus, reason: node.reason, algorithmVersion: node.algorithmVersion, verifiedAt: node.verifiedAt } : null,
        ok: Boolean(node) && node.verificationStatus === row.verificationStatus && node.reason === row.verificationReason,
      };
    });
    kbComparison = { nodeCount: nodes.length, rows, allConsistent: rows.every((row) => row.ok) };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  const after = {
    references: statusCount(report.references || []),
    evidence: statusCount(report.evidence || []),
    checks,
    referenceIds: (report.references || []).map((row) => row.evidenceId || null),
    evidenceIds: (report.evidence || []).map((row) => row.evidenceId || null),
    algorithmVersion: report.verificationAlgorithm,
    verifiedAt: report.verifiedAt,
    indexSize: Object.keys(index).length,
  };

  const afterHash = sha256(await readFile(taskFile));
  const payload = {
    taskId: TASK_ID,
    algorithmVersion: EVIDENCE_ALGORITHM_VERSION,
    originalUnchanged: beforeHash === afterHash,
    taskFileHash: beforeHash,
    before,
    after,
    consistency,
    consistencyAllOk: consistency.every((row) => row.ok),
    kbComparison,
    note: "原始任务文件只读；本文件为重新验证结果，不覆盖 reports。/ 不写入线上知识库。",
  };
  await writeFile(outFile, JSON.stringify(payload, null, 2), "utf8");
  console.log(JSON.stringify({
    taskId: payload.taskId,
    originalUnchanged: payload.originalUnchanged,
    before: { refs: before.references, evidence: before.evidence },
    after: { refs: after.references, evidence: after.evidence, checks },
    consistencyAllOk: payload.consistencyAllOk,
    kb: { nodeCount: kbComparison?.nodeCount, allConsistent: kbComparison?.allConsistent },
    outFile,
  }, null, 2));
  if (!payload.originalUnchanged || !payload.consistencyAllOk || !kbComparison?.allConsistent) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
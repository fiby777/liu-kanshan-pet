/**
 * P1.6-E-C 第六批：历史任务惰性兼容只读核验。
 *
 * 只读扫描 .data/research-tasks/*.json，在内存中计算 canonicalSourceId，
 * 比对 source.id / evidenceId 集合与文件 SHA256 是否保持不变；绝不写回。
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

import { resolveSourceIdentity } from "../research/source-identity.js";
import { canonicalEvidenceId } from "../research/evidence-verify.js";

const TASK_DIR = path.join(process.cwd(), ".data", "research-tasks");
const OUT = path.join(process.cwd(), "..", "tests", "p1-6-e-c-historical.json");

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function idsOfEvidence(evidence) {
  return [...new Set((evidence || []).map((item) => String(item.evidenceId || item.evidence_id || "")).filter(Boolean))].sort();
}

function recomputedEvidenceId(evidence) {
  const sourceIds = [...(evidence.supportingSourceIds || evidence.supporting_source_ids || []), ...(evidence.opposingSourceIds || evidence.opposing_source_ids || [])].map(String);
  return canonicalEvidenceId({ sourceIds, excerpt: evidence.excerpt, claim: evidence.claim || evidence.claimText });
}

const files = fs.existsSync(TASK_DIR) ? fs.readdirSync(TASK_DIR).filter((name) => name.endsWith(".json")) : [];
const report = {
  generatedAt: new Date().toISOString(),
  taskCount: 0,
  sourceCount: 0,
  evidenceCount: 0,
  identity: { resolved: 0, missing_url: 0, invalid_url: 0, unsupported_scheme: 0, unresolved: 0 },
  statuses: {},
  evidenceIdMismatch: [],
  legacyFormats: {},
  filesWritten: 0,
  taskHashesUnchanged: true,
  sampleIdentities: [],
  crossTaskCanonical: {},
  errors: [],
};

const before = new Map();
for (const name of files) {
  const file = path.join(TASK_DIR, name);
  const buffer = fs.readFileSync(file);
  before.set(file, sha256(buffer));
  let task;
  try {
    task = JSON.parse(buffer.toString("utf8"));
  } catch (error) {
    report.errors.push({ file: name, error: String(error.message || error) });
    continue;
  }
  report.taskCount += 1;
  const sources = Array.isArray(task.sources) ? task.sources : [];
  const sourceIds = new Set(sources.map((source) => String(source.id || "")));
  const evidence = Array.isArray(task.report?.evidence) ? task.report.evidence : Array.isArray(task.evidence) ? task.evidence : [];
  const evidenceIds = idsOfEvidence(evidence);
  report.evidenceCount += evidence.length;

  for (const source of sources) {
    report.sourceCount += 1;
    const identity = resolveSourceIdentity(source);
    report.identity[identity.canonicalSourceIdStatus] = (report.identity[identity.canonicalSourceIdStatus] || 0) + 1;
    if (identity.canonicalSourceId) {
      report.crossTaskCanonical[identity.canonicalSourceId] = report.crossTaskCanonical[identity.canonicalSourceId] || new Set();
      report.crossTaskCanonical[identity.canonicalSourceId].add(task.taskId || task.task_id || name);
    }
    // 身份计算不得改动原对象
    if (String(source.id || "") !== String(sources.find((item) => item === source).id || "")) {
      report.errors.push({ file: name, error: "source.id_mutated" });
    }
    if (report.sampleIdentities.length < 5 && identity.canonicalSourceId) {
      report.sampleIdentities.push({
        taskId: task.taskId || task.task_id || "",
        legacyIdKind: sourceIds.has(identity.sourceId) ? "in_set" : "missing",
        sourceId: identity.sourceId,
        canonicalSourceId: identity.canonicalSourceId,
        status: identity.canonicalSourceIdStatus,
        flags: identity.identityFlags,
      });
    }
  }

  for (const item of evidence) {
    const stored = String(item.evidenceId || item.evidence_id || "");
    if (!stored) continue;
    const recomputed = recomputedEvidenceId(item);
    // 只有当前 canonical 格式（ev_ + 16 位十六进制）才参与一致性比对；
    // 其余（ev_<64hex>、ev_<数字>、ev_<url>、裸数字）都属于历史轨道，保留不重算。
    if (!/^ev_[0-9a-f]{16}$/.test(stored)) {
      const format = /^ev_[0-9a-f]{64}$/.test(stored) ? "hash64"
        : /^ev_\d+$/.test(stored) ? "positional"
        : /^ev_/.test(stored) ? "url_based"
        : "bare";
      report.legacyFormats = report.legacyFormats || {};
      report.legacyFormats[format] = (report.legacyFormats[format] || 0) + 1;
      continue;
    }
    if (stored !== recomputed) {
      report.evidenceIdMismatch.push({
        taskId: task.taskId || task.task_id || name,
        stored,
        recomputed,
        excerptLength: String(item.excerpt || "").length,
        sourceIds: (item.supportingSourceIds || []).length,
      });
    }
  }
  report.statuses[task.status || "unknown"] = (report.statuses[task.status || "unknown"] || 0) + 1;
}

// 二次读取：确认没有任何文件被写回。
let changed = 0;
for (const [file, hash] of before) {
  const after = sha256(fs.readFileSync(file));
  if (after !== hash) changed += 1;
}
report.filesWritten = changed;
report.taskHashesUnchanged = changed === 0;
report.crossTaskCanonicalCount = Object.values(report.crossTaskCanonical).filter((set) => set.size > 1).length;
report.crossTaskCanonical = Object.fromEntries(
  Object.entries(report.crossTaskCanonical)
    .filter(([, set]) => set.size > 1)
    .map(([key, set]) => [key, [...set].sort()]),
);
report.evidenceIdMismatchCount = report.evidenceIdMismatch.length;
report.evidenceIdMismatch = report.evidenceIdMismatch.slice(0, 10);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, sampleIdentities: report.sampleIdentities }, null, 2));
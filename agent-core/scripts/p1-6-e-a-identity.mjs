/**
 * P1.6-E-A 来源身份只读审计：输出指定任务的来源/证据/KB 身份字段，不写回任何数据。
 * 用法：node scripts/p1-6-e-a-identity.mjs research_a research_b ...
 */
import fs from "node:fs";
import path from "node:path";
import { canonicalEvidenceId } from "../research/evidence-verify.js";

const ids = process.argv.slice(2).filter((id) => /^research_[a-z0-9]{8,40}$/.test(id));
const kbPath = path.join(".data", "knowledge-base", "state.json");
const kb = fs.existsSync(kbPath) ? JSON.parse(fs.readFileSync(kbPath, "utf8")) : { assets: [], relations: [] };
const kbEvidence = (kb.assets || []).filter((asset) => asset.type === "evidence");
const kbSource = (kb.assets || []).filter((asset) => asset.type === "source");

const report = [];
for (const id of ids) {
  const file = path.join(".data", "research-tasks", `${id}.json`);
  if (!fs.existsSync(file)) {
    report.push({ taskId: id, missing: true });
    continue;
  }
  const task = JSON.parse(fs.readFileSync(file, "utf8"));
  const sources = (task.sources || []).map((source) => ({
    id: source.id,
    idLooksLikeHash: /^[a-f0-9]{64}$/.test(String(source.id || "")),
    url: source.url,
    originalUrl: source.originalUrl || null,
    finalUrl: source.finalUrl || null,
    redirectChain: source.redirectChain || null,
    homepageUrl: source.homepage?.url || null,
    discovery: source.discovery || null,
    pageKind: source.pageKind || null,
    contentStatus: source.contentStatus,
    contentRef: source.contentRef || null,
    sourceProvider: source.sourceProvider,
  }));
  const reportRefs = (task.report?.references || []).map((row) => ({
    sourceId: row.sourceId,
    sourceIdMatchesSomeSource: (task.sources || []).some((source) => source.id === row.sourceId),
    evidenceId: row.evidenceId || null,
    recomputedEvidenceId: canonicalEvidenceId({ sourceIds: [row.sourceId], excerpt: row.excerpt || "" }),
    excerptLength: (row.excerpt || "").length,
    status: row.verificationStatus,
  }));
  const reportEvidence = (task.report?.evidence || []).map((row) => ({
    evidenceId: row.evidenceId || null,
    supportingSourceIds: row.supportingSourceIds || [],
    recomputed: canonicalEvidenceId({
      sourceIds: [...(row.supportingSourceIds || []), ...(row.opposingSourceIds || [])],
      excerpt: row.excerpt || "",
      claim: row.claim || "",
    }),
    excerptLength: (row.excerpt || "").length,
    status: row.verificationStatus,
  }));
  report.push({
    taskId: id,
    status: task.status,
    completion: task.completion,
    generationMethod: task.report?.generationMethod || null,
    sourceCount: sources.length,
    sources,
    references: reportRefs,
    evidence: reportEvidence,
    kb: {
      sourceNodes: kbSource.filter((asset) => asset.metadata?.researchTaskId === id).map((asset) => ({
        id: asset.id,
        url: asset.source?.url || null,
        storedSourceId: asset.metadata?.sourceId || null,
      })),
      evidenceNodes: kbEvidence.filter((asset) => asset.metadata?.researchTaskId === id).map((asset) => ({
        id: asset.id,
        evidenceId: asset.metadata?.evidenceId || null,
        sourceIds: asset.metadata?.sourceIds || [],
        status: asset.metadata?.verificationStatus || null,
      })),
    },
  });
}

const out = { kbVersion: kb.version, kbAssetCount: (kb.assets || []).length, kbSourceNodes: kbSource.length, kbEvidenceNodes: kbEvidence.length, tasks: report };
fs.writeFileSync("../tests/p1-6-e-a-identity.json", JSON.stringify(out, null, 2));
process.stdout.write(JSON.stringify(out, null, 2) + "\n");
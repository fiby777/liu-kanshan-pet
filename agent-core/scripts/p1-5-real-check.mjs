/**
 * P1-5 真实数据冒烟：用线上知识库 state 的副本（不写线上）验证
 * - findCrossReportLinks 能对真实报告给出关联与依据；
 * - linkReports 可建立关系且幂等（重复调用不新增关系）；
 * - 不会把未验证证据升级为 verified，也不会改写历史 freshness。
 * 用法：node scripts/p1-5-real-check.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";

const liveDir = path.resolve(".data/knowledge-base");
const liveFile = path.join(liveDir, "state.json");
if (!fs.existsSync(liveFile)) {
  console.error(JSON.stringify({ ok: false, error: "线上知识库不存在" }));
  process.exit(1);
}
const raw = JSON.parse(fs.readFileSync(liveFile, "utf8"));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "p1-5-kb-"));
fs.copyFileSync(liveFile, path.join(tempDir, "state.json"));

const store = createKBStore({ dir: tempDir });
const service = createKBService({ store });

const before = await service.read();
const reports = before.assets.filter((asset) => !asset.deletedAt && asset.type === "research_report");
const links = await service.findCrossReportLinks({ limit: 200 });
const evidenceBefore = before.assets.filter((asset) => asset.type === "evidence").map((asset) => ({ id: asset.id, status: asset.metadata?.verificationStatus || null }));
const freshnessBefore = before.assets.filter((asset) => asset.metadata?.freshness).map((asset) => ({ id: asset.id, status: asset.metadata.freshness.status }));

let linkResult = null;
let idempotent = null;
let error = null;
try {
  const relationCountBefore = (await service.read()).relations.length;
  if (links.length) {
    linkResult = await service.linkReports({ reportIdA: links[0].fromId, reportIdB: links[0].toId });
  } else if (reports.length >= 2) {
    linkResult = await service.linkReports({ reportIdA: reports[0].id, reportIdB: reports[1].id });
  }
  const relationCountAfterFirst = (await service.read()).relations.length;
  if (linkResult) {
    await service.linkReports({ reportIdA: links[0]?.fromId || reports[0].id, reportIdB: links[0]?.toId || reports[1].id });
  }
  const relationCountAfterSecond = (await service.read()).relations.length;
  idempotent = { relationCountBefore, relationCountAfterFirst, relationCountAfterSecond, stable: relationCountAfterFirst === relationCountAfterSecond };
} catch (issue) {
  error = { code: issue?.code || "ERROR", message: issue?.message || String(issue) };
}

const after = await service.read();
const evidenceAfter = after.assets.filter((asset) => asset.type === "evidence").map((asset) => ({ id: asset.id, status: asset.metadata?.verificationStatus || null }));
const freshnessAfter = after.assets.filter((asset) => asset.metadata?.freshness).map((asset) => ({ id: asset.id, status: asset.metadata.freshness.status }));

const evidenceUnchanged = JSON.stringify(evidenceBefore) === JSON.stringify(evidenceAfter);
const freshnessUnchanged = JSON.stringify(freshnessBefore) === JSON.stringify(freshnessAfter);

const summary = {
  ok: !error && evidenceUnchanged && freshnessUnchanged && (idempotent?.stable ?? true),
  liveFile: "agent-core/.data/knowledge-base/state.json",
  liveFileTouched: false,
  tempDirUsed: true,
  reportCount: reports.length,
  reports: reports.map((asset) => ({ id: asset.id, title: asset.title, hasFreshness: Boolean(asset.metadata?.freshness) })),
  linksFound: links.length,
  links: links.slice(0, 10).map((link) => ({
    fromId: link.fromId, toId: link.toId, type: link.type, status: link.status,
    confidenceScore: link.confidenceScore, evidenceIds: link.evidenceIds, explanation: link.explanation,
  })),
  linkResult: linkResult ? { type: linkResult.link?.type, status: linkResult.link?.status, relationId: linkResult.relation?.id } : null,
  idempotent,
  evidenceUnchanged,
  freshnessUnchanged,
  error,
};

fs.writeFileSync("../tests/p1-5-real.json", JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
fs.rmSync(tempDir, { recursive: true, force: true });
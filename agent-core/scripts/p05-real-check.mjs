import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";

const task = JSON.parse(fs.readFileSync(".data/research-tasks/research_aa792b9471b04bd9b4375fc5.json", "utf8"));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p05-kb-"));
const store = createKBStore({ dir });
await store.init();
const kb = createKBService({ store });
const first = await kb.depositResearch(task, {});
const reportAsset = first.asset;
const chain = await kb.evidenceGraph({ reportId: reportAsset.id, depth: 4 });
const notes = [];
for (const edge of chain.edges) {
  const item = chain.nodes.find((node) => node.id === edge.toId);
  if (!edge.fromId) notes.push("edge missing from");
}
const claims = chain.nodes.filter((n) => n.type === "viewpoint");
const evidence = chain.nodes.filter((n) => n.type === "evidence");
const sources = chain.nodes.filter((n) => n.type === "source");
const verified = evidence.filter((n) => n.metadata?.verificationStatus === "verified");
const badVerified = verified.filter((n) => !String(n.content || "").trim());
const second = await kb.depositResearch(task, {});
const chain2 = await kb.evidenceGraph({ reportId: reportAsset.id, depth: 4 });
const fullTextLeak = evidence.filter((n) => String(n.content || "").length > 2000);
console.log(JSON.stringify({
  dir,
  duplicate: first.duplicate,
  secondDuplicate: second.duplicate,
  counts: chain.counts,
  countsAfterSecond: chain2.counts,
  claimTitles: claims.map((n) => n.title).slice(0, 6),
  evidence: evidence.map((n) => ({ status: n.metadata?.verificationStatus, reason: n.metadata?.reason, excerptLength: n.metadata?.excerptLength })),
  verifiedWithoutExcerpt: badVerified.length,
  evidenceOver2000: fullTextLeak.length,
  relationKinds: [...new Set(chain.edges.map((e) => e.type))],
  methods: [...new Set(chain.edges.map((e) => e.method))],
  statuses: [...new Set(chain.edges.map((e) => e.status))],
  sourceTitles: sources.map((n) => n.title).slice(0, 8),
}, null, 2));

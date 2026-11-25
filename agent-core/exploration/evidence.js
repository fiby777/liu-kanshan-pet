/**
 * 可追溯证据链：把逐篇分析中的证据绑定到来源，再关联观点。
 * 没有真实来源的内容只能标 unverified，不能算已验证事实。
 */
import { normalizeEvidence, normalizeViewpointRelation } from "./schema.js";

function groupKey(source) {
  return String(source.url || source.id || source.title || "").trim();
}

function sourceExcerpt(source) {
  return String(source.snippet || source.excerpt || "").trim().slice(0, 500);
}

function matchesEvidence(viewpoint, item) {
  const claim = String(item.claim || "").replace(/\s+/g, "");
  const text = `${viewpoint.claim} ${viewpoint.arguments.join(" ")}`.replace(/\s+/g, "");
  if (!claim || !text) return false;
  return text.includes(claim.slice(0, 24)) || claim.includes(text.slice(0, 24));
}

export function buildEvidenceChain({ sources = [], analyses = {}, viewpoints = [], relations = [] } = {}) {
  const sourceList = sources.filter(Boolean);
  const groups = new Map();
  for (const source of sourceList) {
    const key = groupKey(source) || `source_${groups.size + 1}`;
    const list = groups.get(key) || [];
    list.push(source);
    groups.set(key, list);
  }

  const evidence = [];
  for (const [key, group] of groups) {
    const source = group[0];
    const distinctSources = new Set(group.map((item) => item.id || item.url)).size;
    for (const viewpoint of viewpoints) {
      if (!(viewpoint.sourceIds || []).includes(source.id) && viewpoint.sourceUrl !== source.url) continue;
      const analysis = analyses[source.id]?.analysis || {};
      const classifications = Array.isArray(analysis.classifications) ? analysis.classifications : [];
      const matching = classifications.filter((item) => matchesEvidence(viewpoint, item));
      const evidenceItems = matching.length ? matching : [{
        claim: viewpoint.claim,
        type: viewpoint.viewpointType,
        excerpt: sourceExcerpt(source),
        status: source.contentStatus === "FAILED" ? "source_unavailable" : "unverified",
      }];
      for (const item of evidenceItems.slice(0, 3)) {
        const supports = [viewpoint.id];
        const opposes = relations
          .filter((relation) => (relation.type === "conflicts" || relation.type === "opposes") && relation.from === viewpoint.id)
          .map((relation) => relation.to);
        const excerpt = String(item.excerpt || "").trim();
        let status = "single_source";
        if (distinctSources > 1) status = "multiple_sources";
        if (opposes.length) status = "contested";
        if (!excerpt) status = "insufficient";
        if (!source.url) status = "unverified";
        if (["FAILED", "PENDING"].includes(source.contentStatus)) status = "source_unavailable";
        if (!source.id) status = "source_missing";
        evidence.push(normalizeEvidence({
          claim: item.claim || viewpoint.claim,
          sourceId: source.id,
          sourceTitle: source.title,
          sourceUrl: source.url,
          sourceType: source.contentType,
          author: source.author,
          excerpt,
          supportsViewpoints: supports,
          opposesViewpoints: opposes,
          limitations: viewpoint.limitations,
          status,
          type: item.type || viewpoint.viewpointType,
        }, source));
      }
    }
  }

  const orphanViewpoints = viewpoints.filter((viewpoint) => !evidence.some((item) => item.supportsViewpoints.includes(viewpoint.id)));
  for (const viewpoint of orphanViewpoints) {
    evidence.push(normalizeEvidence({
      claim: viewpoint.claim,
      supportsViewpoints: [viewpoint.id],
      excerpt: "",
      status: "unverified",
      type: viewpoint.viewpointType,
      limitations: [...viewpoint.limitations, "没有可核实来源"],
    }));
  }

  const relationOutput = relations.map((relation) => normalizeViewpointRelation(relation));
  return {
    evidence: evidence.slice(0, 80),
    relations: relationOutput,
    sourceGroups: [...groups.entries()].map(([key, group]) => ({
      key,
      sourceIds: group.map((item) => item.id).filter(Boolean),
      count: group.length,
    })),
    stats: {
      evidenceCount: evidence.length,
      verifiedCount: evidence.filter((item) => ["multiple_sources", "single_source"].includes(item.status)).length,
      unverifiedCount: evidence.filter((item) => item.status === "unverified").length,
      contestedCount: evidence.filter((item) => item.status === "contested").length,
      sourceMissingCount: evidence.filter((item) => item.status === "source_missing").length,
      sourceGroups: groups.size,
    },
  };
}

/**
 * 知识缺口识别：只报告可观察的缺口，不猜测用户偏好。
 */
import { normalizeGap } from "./schema.js";

function queryFor(viewpoint, suffix) {
  const claim = String(viewpoint?.claim || "").slice(0, 80);
  return claim ? `${claim} ${suffix}`.trim() : "";
}

export function detectGaps({ viewpoints = [], relations = [], evidence = [], researchType = {} } = {}) {
  const gaps = [];
  const evidenceByView = new Map();
  for (const item of evidence) {
    for (const id of item.supportsViewpoints || []) {
      evidenceByView.set(id, [...(evidenceByView.get(id) || []), item]);
    }
  }
  for (const viewpoint of viewpoints) {
    const bound = (evidenceByView.get(viewpoint.id) || []).filter((item) => item.sourceId && item.sourceUrl);
    const sourceCount = new Set(bound.map((item) => item.sourceId).filter(Boolean)).size ||
      new Set(viewpoint.sourceIds || []).size;
    if (!bound.length && !viewpoint.evidenceIds?.length) {
      gaps.push(normalizeGap({
        type: "missing_evidence",
        description: `观点缺少可追溯证据：${viewpoint.claim.slice(0, 80)}`,
        relatedViewpointIds: [viewpoint.id],
        queryCandidates: [queryFor(viewpoint, "证据")].filter(Boolean),
        priority: "high",
      }));
    } else if (sourceCount <= 1) {
      gaps.push(normalizeGap({
        type: "single_source",
        description: `观点只有单一来源支持：${viewpoint.claim.slice(0, 80)}`,
        relatedViewpointIds: [viewpoint.id],
        queryCandidates: [queryFor(viewpoint, "不同观点")].filter(Boolean),
        priority: "medium",
      }));
    }
  }

  const conflicts = relations.filter((item) => item.type === "conflicts" || item.type === "opposes");
  if (conflicts.length) {
    gaps.push(normalizeGap({
      type: "unresolved_conflict",
      description: `存在 ${conflicts.length} 组未解决的相反观点，需要核对前提和证据。`,
      relatedViewpointIds: [...new Set(conflicts.flatMap((item) => [item.from, item.to]))],
      queryCandidates: [conflicts[0].rationale, "争议 证据 前提"].filter(Boolean),
      priority: "high",
    }));
  }

  if (researchType.type === "product" || researchType.type === "commodity") {
    {
      const missingPrice = !evidence.some((item) => /价|price|￥|元/.test(`${item.claim} ${item.excerpt}`));
      if (missingPrice) {
        gaps.push(normalizeGap({
          type: "missing_price",
          description: "尚未获得可核实的公开价格；商品研究不能据此判断性价比。",
          queryCandidates: ["产品 型号 官方 价格", "配置 价格 评测"],
          priority: "medium",
          blockedReason: "没有电商/价格 API，只能查询公开网页；不可伪造价格。",
        }));
      }
    }
  }

  const unique = new Map();
  for (const gap of gaps) {
    if (!gap.description) continue;
    const key = `${gap.type}|${gap.description}`;
    if (!unique.has(key)) unique.set(key, gap);
  }
  return [...unique.values()].slice(0, 20);
}

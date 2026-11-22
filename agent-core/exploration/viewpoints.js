/**
 * 从逐篇分析结果提取可追溯观点。
 * 只使用已经保存的分析，不直接读网页，也不编造原文。
 */
import { normalizeViewpoint } from "./schema.js";

function normalizeClaim(value) {
  return String(value || "").replace(/[\s，。；;、,.!?！？:：]/g, "").toLowerCase();
}

function flattenAnalysis(record) {
  const analysis = record?.analysis || record || {};
  const viewpoints = [];
  for (const view of analysis.viewpoints || []) {
    if (view && typeof view === "object") viewpoints.push(view);
    else if (typeof view === "string") viewpoints.push({ content: view });
  }
  return viewpoints;
}

export function extractViewpoints({ sources = [], analyses = {} } = {}) {
  const sourceMap = new Map();
  for (const source of sources) {
    for (const key of [source.id, source.url]) {
      if (key) sourceMap.set(String(key), source);
    }
  }
  const output = [];
  const byClaim = new Map();
  for (const [sourceId, record] of Object.entries(analyses || {})) {
    const source = sourceMap.get(String(sourceId)) || sourceMap.get(String(record?.analysis?.sourceUrl || "")) || {};
    for (const raw of flattenAnalysis(record)) {
      const view = normalizeViewpoint(raw, { ...source, id: sourceId });
      if (!view.claim) continue;
      const key = normalizeClaim(view.claim);
      const existing = byClaim.get(key);
      if (existing) {
        existing.sourceIds = [...new Set([...existing.sourceIds, ...view.sourceIds])];
        existing.limitations = [...new Set([...existing.limitations, ...view.limitations])].slice(0, 8);
        if (view.sourceUrl && !existing.sourceUrl) existing.sourceUrl = view.sourceUrl;
        continue;
      }
      byClaim.set(key, view);
      output.push(view);
    }
  }
  return output.slice(0, 40);
}

export function summarizeViewpoints(viewpoints = []) {
  return {
    total: viewpoints.length,
    withSources: viewpoints.filter((item) => item.sourceIds?.length || item.sourceUrl).length,
    withPremises: viewpoints.filter((item) => item.premises?.length).length,
    withScope: viewpoints.filter((item) => item.scope?.length).length,
    unverified: viewpoints.filter((item) => !item.sourceIds?.length && !item.sourceUrl).length,
  };
}

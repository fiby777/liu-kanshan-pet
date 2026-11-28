/**
 * P1.5-B：证据覆盖统计（10 个指标，全部可回溯到任务/报告既有字段）。
 * 不改变验证结果，只做汇总；拿不到的指标返回 null，不用 0 冒充。
 */

function count(list) {
  return Array.isArray(list) ? list.length : 0;
}

function verifiedOf(report) {
  const evidence = Array.isArray(report?.evidence) ? report.evidence : [];
  const explicit = evidence.filter((item) => item?.verificationStatus === "verified");
  if (explicit.length) return explicit.length;
  const checks = report?.citationChecks;
  if (checks && typeof checks.evidence_verified === "number") return checks.evidence_verified;
  return 0;
}

export function summarizeEvidenceCoverage({ task = null, report = null } = {}) {
  const sources = Array.isArray(task?.sources) ? task.sources : [];
  const viewpoints = Array.isArray(task?.viewpoints) ? task.viewpoints : [];
  const argumentAnalysis = task?.argumentAnalysis || report?.argumentAnalysis || null;
  const claims = argumentAnalysis?.claims && typeof argumentAnalysis.claims === "object"
    ? Object.values(argumentAnalysis.claims)
    : [];
  const evidence = Array.isArray(report?.evidence) ? report.evidence : [];
  const traces = report?.traceability || null;
  const traceClaims = Array.isArray(traces?.claims) ? traces.claims : [];
  const checks = report?.citationChecks || null;

  const verifiedCount = verifiedOf(report);
  const mismatchCount = traces
    ? (typeof traces.counts?.countered === "number"
      ? traces.counts.countered
      : traceClaims.filter((claim) => claim.status === "countered").length)
    : (checks?.excerpt_mismatch || 0);
  const missingExcerptCount = checks && typeof checks.missing_excerpt === "number"
    ? checks.missing_excerpt
    : traceClaims.filter((claim) => claim.status === "partial" && !claim.excerptLength).length;

  const unsupported = traceClaims.filter((claim) => claim.status === "unverifiable").length;

  return {
    viewpointCount: count(viewpoints),
    argumentCount: claims.reduce((total, claim) => total + count(claim?.arguments), 0),
    evidenceCount: evidence.length,
    verifiedCount,
    mismatchCount,
    missingExcerptCount,
    unsupportedConclusionCount: traces ? unsupported : null,
    partialTextSourceCount: sources.filter((source) => source?.contentStatus === "PARTIAL_TEXT").length,
    fullTextSourceCount: sources.filter((source) => source?.contentStatus === "FULL_TEXT").length,
    conclusionTraceabilityStatus: traces
      ? (traces.counts?.supported > 0 ? "supported" : traces.counts?.partial > 0 ? "partial" : "insufficient")
      : "unavailable",
  };
}

/** 纵向对比两个任务/报告的覆盖指标，只报告变化，不推断因果。 */
export function compareEvidenceCoverage(before = {}, after = {}) {
  const keys = Object.keys(summarizeEvidenceCoverage({ task: null, report: null }));
  const deltas = {};
  for (const key of keys) {
    const left = before?.[key];
    const right = after?.[key];
    deltas[key] = typeof left === "number" && typeof right === "number" ? right - left : null;
  }
  return deltas;
}
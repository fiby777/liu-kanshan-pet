/**
 * Phase 40 P0-2: split research quality into independent dimensions.
 *
 * This module is intentionally deterministic and heuristic. It never presents
 * its outputs as calibrated probabilities. Historical reports keep their flat
 * legacy fields; new reports also receive completeness/evidence/coverage.
 */

function pct(value, total) {
  return total ? Math.round((value / total) * 100) : 0;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function statusOf(score, { unavailable = false, good = 80, partial = 45 } = {}) {
  if (unavailable || score == null) return "unavailable";
  if (score >= good) return "good";
  if (score >= partial) return "partial";
  return "low";
}

const LABELS = Object.freeze({
  good: "良好",
  partial: "部分完成",
  low: "证据不足",
  unavailable: "无法评估",
  insufficient_evidence: "证据不足，无法综合评估",
});

function labelOf(status) {
  return LABELS[status] || "无法评估";
}

function contentStatus(source) {
  return source?.contentStatus
    || (source?.availability === "full" ? "FULL_TEXT"
      : source?.availability === "summary" ? "SUMMARY_ONLY" : "FAILED");
}

function subQuestionId(value, index) {
  if (value && typeof value === "object") return String(value.id || value.questionId || value.qid || `q${index + 1}`);
  return `q${index + 1}`;
}

function subQuestionText(value) {
  if (value && typeof value === "object") return String(value.question || value.title || value.text || "").trim();
  return String(value || "").trim();
}

function sourceHasAnalysis(source, analyses) {
  const record = analyses[source.id];
  return Boolean(record && record.status === "done" && record.analysis);
}

function sourceInEvidence(source, evidence) {
  return evidence.some((row) => row && (
    row.sourceId === source.id
    || (Array.isArray(row.supportingSourceIds) && row.supportingSourceIds.includes(source.id))
    || (Array.isArray(row.opposingSourceIds) && row.opposingSourceIds.includes(source.id))
  ) && (row.verificationStatus === "verified" || ["multiple_sources", "single_source"].includes(row.status)));
}

function buildCompleteness(task, counts) {
  const total = counts.total;
  if (!total) {
    return {
      score: null, status: "unavailable", label: labelOf("unavailable"), heuristic: false,
      fullSources: 0, partialSources: 0, summarySources: 0, failedSources: 0,
      truncatedSources: 0, failedAnalyses: 0, reasons: ["没有来源，无法评估内容完整度。"],
    };
  }
  const weighted = counts.full + counts.partial * 0.6 + counts.summary * 0.25;
  const base = (weighted / total) * 100;
  const penalties = (counts.failed / total) * 25
    + (counts.truncated / total) * 12
    + (counts.failedAnalyses / total) * 12;
  let score = clamp(base - penalties);
  if (counts.full === 0) score = Math.min(score, 64);
  if (counts.full === 0 && counts.partial === 0 && counts.summary > 0) score = Math.min(score, 30);
  const reasons = [];
  if (counts.full === 0) reasons.push("没有获取到完整正文，内容完整度不能评为良好。");
  if (counts.summary) reasons.push(`${counts.summary} 条来源只有摘要/标题级内容。`);
  if (counts.failed) reasons.push(`${counts.failed} 条来源获取失败。`);
  if (counts.truncated) reasons.push(`${counts.truncated} 条来源存在正文截断。`);
  if (counts.failedAnalyses) reasons.push(`${counts.failedAnalyses} 条来源未完成结构化分析。`);
  const status = statusOf(score, { partial: 45 });
  return {
    score, status, label: labelOf(status), heuristic: true,
    fullSources: counts.full, partialSources: counts.partial, summarySources: counts.summary,
    failedSources: counts.failed, truncatedSources: counts.truncated, failedAnalyses: counts.failedAnalyses,
    reasons,
  };
}

function buildEvidenceReliability(task, references, evidence) {
  const refVerified = references.filter((row) => row.verificationStatus === "verified").length;
  const verifiedReferences = refVerified;
  const legacyReferences = references.filter((row) => row && row.verificationStatus === undefined).length;
  const refMissingExcerpt = references.filter((row) => row.verificationStatus === "unverified" && row.verificationReason === "missing_excerpt").length;
  const refMissingSource = references.filter((row) => row.verificationStatus === "missing_source").length;
  const refUnavailable = references.filter((row) => row.verificationStatus === "unverified" && ["content_unavailable", "excerpt_mismatch", "url_mismatch"].includes(row.verificationReason)).length;

  // 只认统一验证服务的结论；旧数据（无 verificationStatus 且带 status 词表）一律按未验证处理，
  // 不允许 single_source/multiple_sources 这类“数量标签”冒充已验证。
  const isVerified = (row) => row && row.verificationStatus === "verified";
  const evidenceVerified = evidence.filter(isVerified).length;
  const legacyEvidence = evidence.filter((row) => row && row.verificationStatus === undefined && row.status).length;
  const evidenceUnverified = evidence.length - evidenceVerified;
  const refChecked = references.length;
  const evidenceChecked = evidence.length;
  const checked = refChecked + evidenceChecked;

  if (!checked) {
    return {
      score: null, status: "unavailable", label: labelOf("unavailable"), heuristic: true,
      checked: 0, verified: 0, verifiedReferences, totalReferences: refChecked,
      verifiedEvidence: 0, totalEvidence: evidenceChecked, missingExcerpt: 0, missingSource: 0,
      unavailableContent: 0, unverified: 0, reasons: ["没有引用或证据，无法评估证据可信度。"],
    };
  }
  const referencePart = refChecked ? refVerified / refChecked : null;
  const evidencePart = evidenceChecked ? evidenceVerified / evidenceChecked : null;
  let score;
  if (referencePart == null) score = Math.round(evidencePart * 100);
  else if (evidencePart == null) score = Math.round(referencePart * 100);
  else score = Math.round(referencePart * 65 + evidencePart * 35);
  // Empty or unverifiable references must never masquerade as reliable evidence.
  if (refVerified === 0 && refChecked > 0) score = Math.min(score, 25);
  if (evidenceChecked > 0 && evidenceVerified === 0) score = Math.min(score, 20);
  const status = statusOf(score, { good: 80, partial: 45 });
  const reasons = [];
  if (!refChecked) reasons.push("报告没有引用，无法证明结论与原文对应。");
  if (refMissingExcerpt) reasons.push(`${refMissingExcerpt} 条引用缺少可核验摘录。`);
  if (refMissingSource) reasons.push(`${refMissingSource} 条引用缺少有效来源。`);
  if (refUnavailable) reasons.push(`${refUnavailable} 条引用因原文不可用或不匹配而无法验证。`);
  if (!evidenceChecked) reasons.push("没有可评估的证据行。");
  if (evidenceChecked && evidenceVerified === 0) reasons.push("所有证据行均未通过真实性核验。");
  if (legacyEvidence) reasons.push(`${legacyEvidence} 条历史证据缺少统一验证记录，按未验证处理。`);
  return {
    score, status, label: labelOf(status), heuristic: true,
    checked, verified: refVerified + evidenceVerified,
    verifiedReferences, totalReferences: refChecked, verifiedEvidence: evidenceVerified, totalEvidence: evidenceChecked,
    legacyReferences, legacyEvidence, algorithmVersion: "ev-verify-1.0",
    missingExcerpt: refMissingExcerpt, missingSource: refMissingSource, unavailableContent: refUnavailable,
    unverified: Math.max(0, checked - refVerified - evidenceVerified), reasons,
  };
}

function buildTopicCoverage(task, sources, analyses, evidence) {
  const questions = Array.isArray(task.subQuestions) ? task.subQuestions : [];
  if (!questions.length) {
    return {
      score: null, status: "unavailable", label: labelOf("unavailable"), heuristic: true,
      questionCount: 0, coveredCount: 0, fullCount: 0, reasons: ["没有研究子问题，无法评估主题覆盖度。"],
    };
  }
  const rows = questions.map((question, index) => {
    const id = subQuestionId(question, index);
    const linkedSources = sources.filter((source) => Array.isArray(source.subQuestionIds) && source.subQuestionIds.includes(id));
    const hasSources = linkedSources.length > 0;
    const hasContent = linkedSources.some((source) => !["FAILED", "PENDING"].includes(contentStatus(source)));
    const hasAnalysis = linkedSources.some((source) => sourceHasAnalysis(source, analyses));
    const hasEvidence = linkedSources.some((source) => sourceInEvidence(source, evidence));
    const stageScore = (hasSources ? 0.25 : 0) + (hasContent ? 0.25 : 0) + (hasAnalysis ? 0.25 : 0) + (hasEvidence ? 0.25 : 0);
    return {
      id, question: subQuestionText(question), hasSources, hasContent, hasAnalysis, hasEvidence,
      score: Math.round(stageScore * 100),
    };
  });
  const score = Math.round(rows.reduce((sum, row) => sum + row.score, 0) / rows.length);
  const coveredCount = rows.filter((row) => row.score >= 75).length;
  const status = statusOf(score, { good: 80, partial: 40 });
  const reasons = [];
  if (coveredCount < rows.length) reasons.push(`${rows.length - coveredCount} 个子问题没有完成“来源→正文→分析→证据”全链路。`);
  if (!rows.some((row) => row.hasSources)) reasons.push("没有子问题获得来源。");
  return {
    score, status, label: labelOf(status), heuristic: true,
    questionCount: rows.length, coveredCount, fullCount: coveredCount,
    questions: rows, reasons,
  };
}

function legacyQuality(task, counts, references, evidence) {
  const total = counts.total;
  const verified = references.filter((row) => row.verificationStatus === "verified").length;
  const citationRate = total ? pct(verified, total) : 0;
  const fullTextRate = pct(counts.full, total);
  const effectiveTextRate = pct(counts.full + counts.partial, total);
  const analysisRate = pct(counts.analyzed, total);
  const scoreBase = total
    ? 20 + fullTextRate * 0.3 + effectiveTextRate * 0.15 + analysisRate * 0.25 + citationRate * 0.1
    : 0;
  const score = Math.max(0, Math.min(100, Math.round(scoreBase)));
  return {
    sourceCount: total, fullSources: counts.full, partialSources: counts.partial,
    summarySources: counts.summary, failedSources: counts.failed,
    fullTextRate, effectiveTextRate, analysisRate, citationRate,
    evidenceCount: evidence.length,
    summaryOnly: counts.full === 0 && counts.partial === 0 && counts.summary > 0,
    partial: counts.failed > 0 || counts.full < total,
    legacyScore: score,
  };
}

export function buildQuality(task = {}) {
  const sources = Array.isArray(task.sources) ? task.sources : [];
  const analyses = task.sourceAnalyses && typeof task.sourceAnalyses === "object" ? task.sourceAnalyses : {};
  const report = task.report && typeof task.report === "object" ? task.report : {};
  const references = Array.isArray(report.references) ? report.references : [];
  const evidence = Array.isArray(report.evidence) && report.evidence.length
    ? report.evidence
    : (Array.isArray(task.evidenceChain) ? task.evidenceChain : []);

  const counts = {
    total: sources.length,
    full: sources.filter((source) => contentStatus(source) === "FULL_TEXT").length,
    partial: sources.filter((source) => contentStatus(source) === "PARTIAL_TEXT").length,
    summary: sources.filter((source) => contentStatus(source) === "SUMMARY_ONLY").length,
    failed: sources.filter((source) => ["FAILED", "PENDING"].includes(contentStatus(source))).length,
    truncated: sources.filter((source) => source.isTruncated === true).length,
    analyzed: Object.values(analyses).filter((row) => row && row.status === "done").length,
    failedAnalyses: Object.values(analyses).filter((row) => row && row.status === "failed").length,
  };

  const completeness = buildCompleteness(task, counts);
  const evidenceReliability = buildEvidenceReliability(task, references, evidence);
  const topicCoverage = buildTopicCoverage(task, sources, analyses, evidence);
  const legacy = legacyQuality(task, counts, references, evidence);

  const dimensions = [completeness, evidenceReliability, topicCoverage].filter((item) => item.score != null);
  const overall = {
    score: null, status: "unavailable", label: labelOf("unavailable"), heuristic: true,
    algorithm: "stage40-quality-v2", warnings: [],
  };
  if (!dimensions.length) {
    overall.warnings.push("没有足够数据计算综合质量。");
  } else if (evidenceReliability.score == null) {
    overall.status = "insufficient_evidence";
    overall.label = labelOf("insufficient_evidence");
    overall.score = null;
    overall.warnings.push("证据可信度无法评估，不提供可能误导的综合分。");
  } else {
    const weights = { completeness: 0.35, evidenceReliability: 0.45, topicCoverage: 0.2 };
    let sum = 0;
    let weight = 0;
    for (const [key, value] of Object.entries(weights)) {
      const dimension = { completeness, evidenceReliability, topicCoverage }[key];
      if (dimension.score == null) continue;
      sum += dimension.score * value;
      weight += value;
    }
    let score = clamp(sum / weight);
    if (evidenceReliability.score < 30) {
      score = Math.min(score, 40);
      overall.warnings.push("证据可信度很低，综合分被限制。");
    }
    if (completeness.fullSources === 0) overall.warnings.push("没有完整正文，综合结论应视为部分完成。");
    overall.score = score;
    overall.status = score >= 80 && evidenceReliability.score >= 60 ? "good" : score >= 45 ? "partial" : "low";
    if (overall.status === "good" && completeness.fullSources === 0) overall.status = "partial";
    overall.label = labelOf(overall.status);
  }

  return {
    ...legacy,
    scoreVersion: "2.0",
    scoreHeuristic: true,
    completeness,
    evidenceReliability,
    topicCoverage,
    overall,
    score: overall.score,
    qualityLabel: overall.label,
    warnings: [...completeness.reasons, ...evidenceReliability.reasons, ...topicCoverage.reasons, ...overall.warnings],
  };
}

export { LABELS as QUALITY_LABELS, labelOf as qualityLabel };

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

  // 阶段四十五 P1：把“全文/部分/仅摘要”的缺口直接写进 warnings，
  // 避免报告读者把“来源数还行”误读成“证据充分”。
  const sourceNotes = [];
  if (counts.total === 0) {
    sourceNotes.push("没有采集到任何来源。");
  } else if (counts.full === 0) {
    sourceNotes.push(`没有获取到完整正文（全文 ${counts.full}、部分 ${counts.partial}、仅摘要 ${counts.summary}）。`);
  }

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
    warnings: [...completeness.reasons, ...evidenceReliability.reasons, ...topicCoverage.reasons, ...overall.warnings, ...sourceNotes],
  };
}

export { LABELS as QUALITY_LABELS, labelOf as qualityLabel };

// ---------------------------------------------------------------------------
// P1-3: quality v3 — four dimensions, explainable sub-metrics, explicit grades.
// v2 fields above stay untouched; v3 lives under quality.v3.
// ---------------------------------------------------------------------------

export const QUALITY_V3_VERSION = "quality-v3.0";

const GRADE_LABELS = Object.freeze({
  high: "高质量",
  moderate: "基本可用",
  low: "质量偏低",
  insufficient: "证据不足",
});

function metric(value, basis) {
  if (value == null || !Number.isFinite(Number(value))) {
    return { value: null, status: "unavailable", basis: basis || "缺少计算所需数据。" };
  }
  return { value: clamp(Number(value)), status: "available", basis: basis || "" };
}

function weightedMetrics(metrics, weights) {
  let sum = 0;
  let total = 0;
  const used = [];
  for (const [key, weight] of Object.entries(weights)) {
    const item = metrics[key];
    if (!item || item.status !== "available") continue;
    sum += item.value * weight;
    total += weight;
    used.push(key);
  }
  if (!total) return { score: null, status: "unavailable", used, reason: "该维度没有任何可计算的指标。" };
  const score = clamp(sum / total);
  return { score, status: statusOf(score, { partial: 40 }), used, reason: "" };
}

function dimension(name, label, metrics, weights) {
  const result = weightedMetrics(metrics, weights);
  return {
    name,
    label,
    score: result.score,
    status: result.status,
    statusLabel: result.status === "unavailable" ? "无法评估" : labelOf(result.status),
    metrics,
    usedMetrics: result.used,
    reason: result.reason,
  };
}

export function buildQualityV3({ task = {}, report = {}, traces = null, sections = null } = {}) {
  const sources = Array.isArray(task.sources) ? task.sources : [];
  const analyses = task.sourceAnalyses && typeof task.sourceAnalyses === "object" ? task.sourceAnalyses : {};
  const safeReport = report && typeof report === "object" ? report : (task.report || {});
  const references = Array.isArray(safeReport.references) ? safeReport.references : [];
  const evidence = Array.isArray(safeReport.evidence) ? safeReport.evidence : [];
  const viewpoints = Array.isArray(task.viewpoints) ? task.viewpoints : [];
  const relations = Array.isArray(task.viewpointRelations) ? task.viewpointRelations : [];
  const assessment = task.sourceAssessment && typeof task.sourceAssessment === "object" ? task.sourceAssessment : null;
  const checks = safeReport.citationChecks || task.citationChecks || null;
  const argumentsAnalysis = task.argumentAnalysis && typeof task.argumentAnalysis === "object" ? task.argumentAnalysis : null;

  const questions = Array.isArray(task.subQuestions) ? task.subQuestions : [];
  const coveredQuestions = questions.filter((question) => {
    const id = question && typeof question === "object" ? String(question.id || "") : "";
    if (!id) return false;
    return sources.some((source) => Array.isArray(source.subQuestionIds) && source.subQuestionIds.includes(id) && !["FAILED", "PENDING"].includes(contentStatus(source)));
  }).length;

  const completenessMetrics = {
    questionCoverage: metric(
      questions.length ? (coveredQuestions / questions.length) * 100 : null,
      questions.length ? `${coveredQuestions}/${questions.length} 个子问题获得可用来源。` : "没有子问题，无法计算问题覆盖。",
    ),
    sourceTypeCoverage: metric(
      assessment?.coverage?.score ?? null,
      assessment ? "来自 P1-1 来源评估的来源类型与必需类型覆盖。" : "没有来源评估数据。",
    ),
    subQuestionCoverage: metric(
      assessment?.coverage?.subQuestionCoverage != null
        ? Number(assessment.coverage.subQuestionCoverage) * 100
        : null,
      assessment ? "来源评估中的子问题覆盖率。" : "没有来源评估数据。",
    ),
    sectionCoverage: metric(sections ? sections.coverage : null, sections ? `报告 ${sections.presentCount}/${sections.sections.length} 个章节有实质内容。` : "没有章节完整性数据。"),
  };
  const completeness = dimension("completeness", "研究完整度", completenessMetrics, {
    questionCoverage: 0.3,
    sourceTypeCoverage: 0.25,
    subQuestionCoverage: 0.2,
    sectionCoverage: 0.25,
  });

  const verifiedCitations = checks && Number(checks.checked) > 0 ? pct(Number(checks.verified) || 0, Number(checks.checked)) : null;
  const independent = assessment?.independence?.independentCount;
  const opposingEvidence = evidence.filter((row) => Array.isArray(row.opposingSourceIds) && row.opposingSourceIds.length > 0);
  const opposingHandled = opposingEvidence.length
    ? pct(opposingEvidence.filter((row) => row.verificationStatus === "verified" || row.verificationReason).length, opposingEvidence.length)
    : null;
  const evidenceMetrics = {
    verifiedCitationRatio: metric(
      verifiedCitations != null ? verifiedCitations : (traces ? traces.counts.supported : null),
      checks && Number(checks.checked) > 0
        ? `${checks.verified}/${checks.checked} 条引用通过逐字校验。`
        : (traces ? `${traces.counts.supported}/${traces.counts.total} 条结论有已验证证据。` : "没有引用校验记录。"),
    ),
    excerptQuality: metric(traces ? traces.counts.excerptRatio : null, traces ? `${traces.counts.withExcerpt}/${traces.counts.total} 条结论带有可定位摘录。` : "没有结论追溯记录。"),
    independentSources: metric(
      independent != null && sources.length ? (independent / sources.length) * 100 : null,
      assessment ? `${independent}/${sources.length} 条来源判定为独立来源。` : "没有来源评估数据。",
    ),
    counterEvidenceHandled: metric(opposingHandled, opposingHandled != null ? `${opposingEvidence.length} 条反向证据的验证状态已记录。` : "没有反向证据，无法评估处理情况。"),
    claimEvidenceAlignment: metric(traces ? traces.counts.evidenceRatio : null, traces ? `${traces.counts.withEvidence}/${traces.counts.total} 条结论能对应到具体证据。` : "没有结论追溯记录。"),
  };
  const evidenceReliability = dimension("evidenceReliability", "证据可信度", evidenceMetrics, {
    verifiedCitationRatio: 0.3,
    excerptQuality: 0.2,
    independentSources: 0.15,
    counterEvidenceHandled: 0.1,
    claimEvidenceAlignment: 0.25,
  });

  const totalArguments = argumentsAnalysis
    ? Object.values(argumentsAnalysis.claims || {}).reduce((sum, row) => sum + (Array.isArray(row?.arguments) ? row.arguments.length : 0), 0)
    : null;
  const conflicts = argumentsAnalysis && Array.isArray(argumentsAnalysis.conflicts) ? argumentsAnalysis.conflicts : [];
  const resolvedConflicts = conflicts.filter((row) => row && row.resolution && row.resolution !== "unknown").length;
  const limitations = Array.isArray(safeReport.limitations) ? safeReport.limitations.filter(Boolean) : [];
  const depthMetrics = {
    viewpointQuality: metric(
      viewpoints.length ? pct(viewpoints.filter((row) => row && row.claimId).length, viewpoints.length) : null,
      viewpoints.length ? `${viewpoints.filter((row) => row && row.claimId).length}/${viewpoints.length} 条观点带稳定 claimId。` : "没有观点数据。",
    ),
    argumentQuality: metric(
      argumentsAnalysis && viewpoints.length
        ? Math.min(100, (Number(totalArguments) || 0) * 20 + pct(Object.values(argumentsAnalysis.claims || {}).filter((row) => Array.isArray(row?.arguments) && row.arguments.length).length, Math.max(1, viewpoints.length)) * 0.5)
        : null,
      argumentsAnalysis ? `共 ${totalArguments || 0} 条论据。` : "没有论证分析数据。",
    ),
    conflictExplanation: metric(
      conflicts.length ? pct(resolvedConflicts, conflicts.length) : null,
      conflicts.length ? `${resolvedConflicts}/${conflicts.length} 个冲突给出了解释。` : "没有识别到观点冲突，无法评估冲突解释。",
    ),
    conclusionSynthesis: metric(
      safeReport.conclusion && Array.isArray(safeReport.keyFindings) && safeReport.keyFindings.length
        ? 100
        : safeReport.conclusion ? 60 : null,
      safeReport.conclusion ? "报告给出了综合结论。" : "没有综合结论。",
    ),
    limitationAwareness: metric(
      limitations.length ? Math.min(100, 40 + limitations.length * 15) : null,
      limitations.length ? `报告声明了 ${limitations.length} 条局限性。` : "报告没有声明局限性。",
    ),
  };
  const analysisDepth = dimension("analysisDepth", "分析深度", depthMetrics, {
    viewpointQuality: 0.2,
    argumentQuality: 0.25,
    conflictExplanation: 0.2,
    conclusionSynthesis: 0.2,
    limitationAwareness: 0.15,
  });

  const types = new Set(sources.map((source) => source.sourceType).filter(Boolean));
  const coverageMetrics = {
    sourceTypeDiversity: metric(types.size ? Math.min(100, types.size * 25) : null, types.size ? `识别到 ${types.size} 种来源类型。` : "来源没有类型信息。"),
    requiredTypes: metric(assessment?.coverage?.score ?? null, assessment ? "P1-1 来源评估的必需类型覆盖。" : "没有来源评估数据。"),
  };
  const sourceCoverage = dimension("sourceCoverage", "来源覆盖度", coverageMetrics, {
    sourceTypeDiversity: 0.3,
    requiredTypes: 0.7,
  });

  const overall = weightedMetrics({
    completeness: { value: completeness.score, status: completeness.score == null ? "unavailable" : "available" },
    evidenceReliability: { value: evidenceReliability.score, status: evidenceReliability.score == null ? "unavailable" : "available" },
    analysisDepth: { value: analysisDepth.score, status: analysisDepth.score == null ? "unavailable" : "available" },
    sourceCoverage: { value: sourceCoverage.score, status: sourceCoverage.score == null ? "unavailable" : "available" },
  }, { completeness: 0.3, evidenceReliability: 0.4, analysisDepth: 0.15, sourceCoverage: 0.15 });

  const warnings = [];
  const fullSources = sources.filter((source) => contentStatus(source) === "FULL_TEXT").length;
  let grade = "insufficient";
  if (overall.score == null || evidenceReliability.score == null) {
    grade = "insufficient";
    warnings.push("证据或综合质量无法计算，不给出虚高质量等级。");
  } else if (overall.score >= 80 && evidenceReliability.score >= 60 && evidenceReliability.status !== "unavailable" && completeness.score != null && completeness.score >= 50 && fullSources > 0) {
    grade = "high";
  } else if (overall.score >= 55) {
    grade = "moderate";
  } else if (overall.score >= 35) {
    grade = "low";
  }
  if (grade === "high" && evidenceMetrics.verifiedCitationRatio.status === "available" && evidenceMetrics.verifiedCitationRatio.value === 0) {
    grade = "low";
    warnings.push("没有任何引用通过逐字校验，质量等级下调。");
  }

  return {
    version: QUALITY_V3_VERSION,
    algorithm: "stage40-quality-v3",
    heuristic: true,
    score: overall.score,
    status: overall.score == null ? "unavailable" : statusOf(overall.score, { good: 80, partial: 55 }),
    grade,
    gradeLabel: GRADE_LABELS[grade] || "证据不足",
    weights: { completeness: 0.3, evidenceReliability: 0.4, analysisDepth: 0.15, sourceCoverage: 0.15 },
    completeness,
    evidenceReliability,
    analysisDepth,
    sourceCoverage,
    warnings,
  };
}


/**
 * 部分完成（存在高严重度原因）时，不允许报告仍显示 high。
 * 只降级、不升级，也不改动任何子指标分数。
 */
export function capQualityGrade(v3, { partialSeverity } = {}) {
  if (!v3 || v3.grade !== "high" || partialSeverity !== "high") return v3;
  return {
    ...v3,
    grade: "moderate",
    gradeLabel: GRADE_LABELS.moderate || "基本可用",
    warnings: [...(Array.isArray(v3.warnings) ? v3.warnings : []), "存在高严重度的部分完成原因，质量等级由 high 下调为 moderate。"],
  };
}

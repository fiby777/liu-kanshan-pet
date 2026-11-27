/**
 * P1-3 报告结构完整性 + 部分完成原因。
 *
 * 只做“有没有可用内容”的判断，不生成任何内容；
 * 缺资料的章节标 insufficient 并给出原因，数据无法计算标 unavailable。
 */

export const REPORT_SECTIONS_VERSION = "report-sections-1.0";

export const REPORT_SECTIONS = [
  { key: "topic", title: "研究主题" },
  { key: "oneLineConclusion", title: "一句话结论" },
  { key: "scope", title: "研究范围" },
  { key: "method", title: "研究方法" },
  { key: "findings", title: "主要发现" },
  { key: "viewpointComparison", title: "多观点比较" },
  { key: "evidenceAnalysis", title: "证据分析" },
  { key: "supportOppose", title: "支持与反对关系" },
  { key: "unsolved", title: "尚未解决的问题" },
  { key: "limitations", title: "研究局限性" },
  { key: "conclusion", title: "综合结论" },
  { key: "sources", title: "来源列表" },
  { key: "citationMap", title: "引用与证据对应" },
  { key: "quality", title: "质量评价" },
];

function text(value, max = 4000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function list(value, max = 40) {
  return Array.isArray(value) ? value.slice(0, max) : [];
}

function present(key, title, items = []) {
  return { key, title, status: "present", reason: "", items: list(items, 12) };
}

function insufficient(key, title, reason) {
  return { key, title, status: "insufficient", reason, items: [] };
}

function unavailable(key, title, reason) {
  return { key, title, status: "unavailable", reason, items: [] };
}

function firstSentence(value) {
  const raw = text(value, 4000);
  if (!raw) return "";
  const match = raw.split(/(?<=[。！？!?])/).find((sentence) => sentence.trim().length > 0);
  return match ? match.trim() : raw;
}

export function buildReportSections(report, context = {}) {
  const value = report && typeof report === "object" ? report : {};
  const task = context.task && typeof context.task === "object" ? context.task : {};
  const traces = context.traces && typeof context.traces === "object" ? context.traces : null;
  const quality = context.quality || value.quality || null;
  const sections = [];
  const push = (section) => sections.push(section);

  const title = text(value.title || task.topic || task.originalQuery, 240);
  push(title ? present("topic", "研究主题", [title]) : insufficient("topic", "研究主题", "资料不足：没有研究主题。"));

  const oneLine = firstSentence(value.conclusion || value.abstract);
  push(oneLine ? present("oneLineConclusion", "一句话结论", [oneLine]) : insufficient("oneLineConclusion", "一句话结论", "资料不足：报告没有综合结论。"));

  const scopeSource = text(value.background || value.abstract);
  push(scopeSource ? present("scope", "研究范围", [scopeSource]) : insufficient("scope", "研究范围", "资料不足：报告没有说明研究范围。"));

  const method = text(value.method);
  push(method ? present("method", "研究方法", [method]) : insufficient("method", "研究方法", "资料不足：报告没有说明研究方法。"));

  const findings = list(value.keyFindings, 20).map((item) => text(item, 800)).filter(Boolean);
  push(findings.length ? present("findings", "主要发现", findings) : insufficient("findings", "主要发现", "资料不足：没有形成主要发现。"));

  const comparison = list(value.comparison, 20)
    .map((entry) => text(entry && typeof entry === "object" ? entry.summary || entry.dimension : entry, 800))
    .filter(Boolean);
  const viewpointCount = list(task.viewpoints, 60).length;
  if (comparison.length) push(present("viewpointComparison", "多观点比较", comparison));
  else if (viewpointCount) push(present("viewpointComparison", "多观点比较", [`已识别 ${viewpointCount} 条观点，报告未单独给出比较段落。`]));
  else push(insufficient("viewpointComparison", "多观点比较", "资料不足：没有识别到可比较的观点。"));

  const evidence = list(value.evidence, 40).map((entry) => text(entry && typeof entry === "object" ? entry.claim : entry, 800)).filter(Boolean);
  push(evidence.length ? present("evidenceAnalysis", "证据分析", evidence) : insufficient("evidenceAnalysis", "证据分析", "资料不足：没有证据记录。"));

  const opposing = list(value.evidence, 40).filter((entry) => list(entry?.opposingSourceIds, 5).length > 0);
  const relationCount = list(task.viewpointRelations, 80).length;
  if (opposing.length || relationCount) {
    push(present("supportOppose", "支持与反对关系", [
      `反向证据 ${opposing.length} 条`,
      `观点关系 ${relationCount} 条`,
    ]));
  } else {
    push(insufficient("supportOppose", "支持与反对关系", "资料不足：没有识别到相互支持或反对的关系。"));
  }

  const unsolved = [
    ...list(value.futureResearch, 12).map((item) => text(item, 500)),
    ...list(task.explorationGaps, 20).map((gap) => text(gap?.description || gap?.type, 500)),
  ].filter(Boolean);
  push(unsolved.length ? present("unsolved", "尚未解决的问题", unsolved) : insufficient("unsolved", "尚未解决的问题", "资料不足：没有登记未解决问题或知识缺口。"));

  const limitations = list(value.limitations, 12).map((item) => text(item, 600)).filter(Boolean);
  push(limitations.length ? present("limitations", "研究局限性", limitations) : insufficient("limitations", "研究局限性", "资料不足：报告没有声明局限性。"));

  const conclusion = text(value.conclusion);
  push(conclusion ? present("conclusion", "综合结论", [conclusion]) : insufficient("conclusion", "综合结论", "资料不足：没有综合结论。"));

  const sources = list(value.references, 30)
    .map((ref) => text(ref && typeof ref === "object" ? ref.title || ref.url || ref.sourceId : ref, 400))
    .filter(Boolean);
  push(sources.length ? present("sources", "来源列表", sources) : insufficient("sources", "来源列表", "资料不足：没有来源列表。"));

  if (traces && Array.isArray(traces.claims) && traces.claims.length) {
    const counts = traces.counts || {};
    push(present("citationMap", "引用与证据对应", [
      `结论 ${counts.total || 0} 条：有证据 ${counts.supported || 0}，部分 ${counts.partial || 0}，证据不足 ${counts.insufficient || 0}，反向 ${counts.countered || 0}，无法验证 ${counts.unverifiable || 0}`,
    ]));
  } else {
    push(insufficient("citationMap", "引用与证据对应", "资料不足：没有生成结论-证据追溯记录。"));
  }

  const v3 = quality?.v3;
  if (v3 && v3.grade) {
    push(present("quality", "质量评价", [`${v3.gradeLabel || v3.grade}（${v3.score ?? "unavailable"}）`]));
  } else if (quality) {
    push(present("quality", "质量评价", [`旧版质量评分 ${quality.score ?? "unavailable"}（${quality.scoreVersion || "unknown"}）`]));
  } else {
    push(unavailable("quality", "质量评价", "质量数据不可用。"));
  }

  const missing = sections.filter((section) => section.status !== "present");
  return {
    version: REPORT_SECTIONS_VERSION,
    sections,
    missingCount: missing.length,
    missingKeys: missing.map((section) => section.key),
    presentCount: sections.length - missing.length,
    coverage: sections.length ? Math.round(((sections.length - missing.length) / sections.length) * 100) : 0,
  };
}

const SEVERITY = {
  source_failed: "high",
  analysis_failed: "high",
  synthesis_degraded: "high",
  citations_unverified: "medium",
  evidence_insufficient: "medium",
  source_partial: "medium",
  adaptive_stopped: "medium",
  conclusion_missing: "high",
  arguments_empty: "low",
};

export function buildPartialReasons(task, report) {
  const safeTask = task && typeof task === "object" ? task : {};
  const safeReport = report && typeof report === "object" ? report : {};
  const reasons = [];
  const add = (code, reason) => {
    if (reasons.some((item) => item.code === code)) return;
    reasons.push({ code, reason, severity: SEVERITY[code] || "low" });
  };

  const sources = list(safeTask.sources, 60);
  const failed = sources.filter((source) => ["FAILED", "PENDING"].includes(String(source?.contentStatus || "")));
  if (failed.length) add("source_failed", `${failed.length} 条来源获取失败。`);
  const partialText = sources.filter((source) => String(source?.contentStatus || "") === "PARTIAL_TEXT" || source?.isTruncated);
  if (partialText.length) add("source_partial", `${partialText.length} 条来源只有部分正文或摘要。`);

  const analyses = Object.values(safeTask.sourceAnalyses || {});
  const analysisFailed = analyses.filter((entry) => String(entry?.status || "") === "failed");
  if (analysisFailed.length) add("analysis_failed", `${analysisFailed.length} 条来源分析失败。`);

  const adaptive = safeTask.adaptive || safeTask.adaptiveExplore || null;
  const stopReason = text(adaptive?.stopReason, 120);
  if (stopReason && !["question_covered", "sufficient_evidence", "no_new_sources"].includes(stopReason)) {
    add("adaptive_stopped", `自适应探索提前停止：${stopReason}。`);
  }

  const checks = safeReport.citationChecks || safeTask.citationChecks || null;
  if (checks && Number(checks.checked) > 0 && Number(checks.verified) === 0) {
    add("citations_unverified", `${checks.checked} 条引用均未通过逐字校验。`);
  }

  const v3 = safeReport.quality?.v3;
  if (v3 && Number.isFinite(v3.evidenceReliability?.score) && v3.evidenceReliability.score < 40) {
    add("evidence_insufficient", "证据可信度低于 40 分。");
  }

  if (safeReport.modelInfo?.degraded) add("synthesis_degraded", "报告综合由本地兜底生成，未经模型二次综合。");
  if (!text(safeReport.conclusion, 5000)) add("conclusion_missing", "报告没有综合结论。");
  if (Number(safeReport.argumentAnalysis?.counts?.claims) === 0 && Number(safeReport.evidence?.length) === 0) {
    add("arguments_empty", "没有可用于论证分析的论据或证据。");
  }

  return {
    reasons,
    partial: Boolean(safeReport.partial || safeTask.completion === "partial") || reasons.length > 0,
    highestSeverity: reasons.some((item) => item.severity === "high")
      ? "high"
      : reasons.some((item) => item.severity === "medium")
        ? "medium"
        : reasons.length
          ? "low"
          : "none",
  };
}
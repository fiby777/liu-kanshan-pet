/**
 * 阶段三十四 / 34.4-34.7：受控研究执行器。
 *
 * - 只执行 34.3 计划中的搜索/分析/报告步骤；
 * - 所有搜索与知识分析走既有工具注册表；
 * - 单次运行有调用预算，支持暂停/恢复/取消；
 * - 结果只保存来源摘要与结构化报告，不保存整页正文。
 */
import { ResearchError } from "./errors.js";
import { extractViewpoints } from "../exploration/viewpoints.js";
import { classifyViewpointRelations, attachRelationEvidence } from "../exploration/relations.js";
import { buildEvidenceChain } from "../exploration/evidence.js";
import { detectGaps } from "../exploration/gaps.js";
import { classifyResearchType } from "../exploration/research-types.js";
import { ADAPTIVE_LIMITS } from "../exploration/adaptive.js";
import { buildQuality } from "../exploration/quality.js";
import { classifySourceType, sourceTypeLabel, sourcePreferenceForGap, planSourceRound, summarizeSourceStats } from "../exploration/sources.js";

export const RESEARCH_EXECUTION_VERSION = 1;

function uniqueByUrl(items) {
  const seen = new Set();
  return items.filter((item) => {
    const url = String(item?.url || "").trim();
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

function asToolError(result) {
  return new ResearchError(
    "RESEARCH_TOOL_FAILED",
    result?.error?.message || "研究工具执行失败",
    { status: 502, details: { tool: result?.tool || "", code: result?.error?.code || "" } }
  );
}

export function createResearchExecutor({
  store,
  tools,
  contentStore = null,
  logger = console,
  now = () => new Date(),
  maxToolCalls = 64,
  maxSources = 50,
  maxSearchCount = 3,
  adaptive = false,
} = {}) {
  if (!store) throw new Error("createResearchExecutor 需要 Task Store");
  if (!tools || typeof tools.execute !== "function") throw new Error("createResearchExecutor 需要工具注册表");
  const running = new Map();
  const nowIso = () => new Date(now()).toISOString();

  const CONTENT_STATUS_RANK = { FAILED: 0, PENDING: 0, SUMMARY_ONLY: 1, PARTIAL_TEXT: 2, FULL_TEXT: 3 };

  function contentStatusOf(item) {
    if (["FULL_TEXT", "PARTIAL_TEXT", "SUMMARY_ONLY", "FAILED", "PENDING"].includes(item?.contentStatus)) {
      return item.contentStatus;
    }
    const body = String(item?.content || "").trim();
    const snippet = String(item?.snippet || item?.summary || "").trim();
    if (["page_dom", "manual_selection", "user_provided"].includes(item?.sourceMethod)) return "FULL_TEXT";
    if (body.length >= 80) return "PARTIAL_TEXT";
    if (snippet) return "SUMMARY_ONLY";
    return "FAILED";
  }

  function bodyOf(item) {
    return String(item?.content || item?.raw_content || "").trim();
  }

  async function persistSourceContent(item, status) {
    if (!contentStore || typeof contentStore.put !== "function") return { contentRef: "", contentHash: item?.contentHash || "" };
    const body = bodyOf(item);
    if (!body) return { contentRef: "", contentHash: item?.contentHash || "" };
    try {
      const saved = await contentStore.put({
        url: item.url,
        title: item.title,
        content: body,
        origin: item.contentOrigin || item.sourceMethod || "official_api",
        status,
        isTruncated: item.isTruncated === true,
      });
      const hash = String(saved && (saved.hash || saved.contentRef) || "");
      return hash ? { contentRef: hash, contentHash: hash } : { contentRef: "", contentHash: "" };
    } catch (error) {
      logger?.warn?.("研究正文持久化失败", { message: error.message });
      return { contentRef: "", contentHash: item?.contentHash || "" };
    }
  }

  async function get(id) {
    const task = await store.load(id);
    if (!task) throw new ResearchError("RESEARCH_TASK_NOT_FOUND", "研究任务不存在", { status: 404 });
    return task;
  }

  async function save(task, patch = {}) {
    const next = { ...task, ...patch, updatedAt: nowIso() };
    await store.save(next);
    return next;
  }

  async function progress(task, phase, message, currentStep = "") {
    const total = Math.max(1, task.explorationPlan.length);
    const completed = task.explorationPlan.filter((step) => ["completed", "skipped"].includes(step.status)).length;
    return save(task, {
      status: phase === "completed" ? "completed" : phase,
      currentStage: phase,
      progress: {
        phase,
        percent: phase === "completed" ? 100 : Math.min(99, Math.round((completed / total) * 100)),
        currentStep,
        message,
        updatedAt: nowIso(),
      },
    });
  }

  function markStep(task, stepId, patch) {
    return {
      ...task,
      explorationPlan: task.explorationPlan.map((step) =>
        step.stepId === stepId ? { ...step, ...patch } : step
      ),
    };
  }

  async function addSources(task, items, subQuestionId, provider = "zhihu") {
    const next = [...(task.sources || [])];
    const sourceLimit = Math.min(maxSources, Math.max(3, Number(task.sourceLimit) || 40));
    for (const item of items) {
      if (next.length >= sourceLimit) break;
      const url = String(item?.url || "").trim();
      if (!url) continue;
      const status = contentStatusOf(item);
      const resolvedProvider = item.sourceProvider || provider;
      const resolvedType = item.sourceType || classifySourceType({ url, provider: resolvedProvider, contentType: item.contentType });
      const resolvedLabel = item.sourceTypeLabel || sourceTypeLabel(resolvedType);
      const persisted = await persistSourceContent(item, status);
      const contentHash = String(item.contentHash || persisted.contentHash || "");
      const existing = next.find((source) => source.url === url);
      if (existing) {
        const oldRank = CONTENT_STATUS_RANK[existing.contentStatus] || 0;
        const newRank = CONTENT_STATUS_RANK[status] || 0;
        const shouldUpgrade = newRank > oldRank || (!existing.contentRef && persisted.contentRef);
        if (subQuestionId && !(existing.subQuestionIds || []).includes(subQuestionId)) {
          existing.subQuestionIds = [...(existing.subQuestionIds || []), subQuestionId];
        }
        if (shouldUpgrade) {
          existing.contentStatus = status;
          existing.availability = status === "FULL_TEXT" ? "full" : status === "FAILED" ? "unavailable" : "summary";
          existing.contentOrigin = String(item.contentOrigin || item.sourceMethod || "official_api");
          existing.contentLength = Math.max(existing.contentLength || 0, Number(item.contentLength) || bodyOf(item).length);
          existing.isTruncated = item.isTruncated === true;
          existing.extractionMethod = String(item.extractionMethod || "");
          existing.extractionTime = String(item.extractionTime || nowIso());
          existing.contentHash = contentHash;
          existing.contentRef = persisted.contentRef || existing.contentRef || "";
        }
        existing.sourceProvider = existing.sourceProvider || resolvedProvider;
        existing.sourceType = existing.sourceType || resolvedType;
        existing.sourceTypeLabel = existing.sourceTypeLabel || resolvedLabel;
        continue;
      }
      next.push({
        id: String(item.id || contentHash || url),
        url,
        title: String(item.title || "").slice(0, 200),
        snippet: String(item.snippet || item.summary || "").slice(0, 500),
        contentType: String(item.contentType || ""),
        typeLabel: String(item.typeLabel || ""),
        author: String(item.author || "").slice(0, 80),
        sourceProvider: resolvedProvider,
        sourceType: resolvedType,
        sourceTypeLabel: resolvedLabel,
        sourceMethod: String(item.sourceMethod || item.contentOrigin || (resolvedProvider === "web" ? "web_search" : "official_api")),
        availability: status === "FULL_TEXT" ? "full" : status === "FAILED" ? "unavailable" : "summary",
        contentStatus: status,
        contentOrigin: String(item.contentOrigin || item.sourceMethod || "official_api"),
        contentLength: Number(item.contentLength) || bodyOf(item).length || String(item.snippet || "").length,
        isTruncated: item.isTruncated === true,
        extractionMethod: String(item.extractionMethod || ""),
        extractionTime: String(item.extractionTime || nowIso()),
        extractionError: String(item.extractionError || ""),
        contentHash,
        contentRef: persisted.contentRef || "",
        fullAttempted: false,
        analysisStatus: "pending",
        analysisError: "",
        subQuestionIds: subQuestionId ? [subQuestionId] : [],
      });
      if (next.length >= sourceLimit) break;
    }
    return { ...task, sources: next };
  }

  function sourceItems(task, step) {
    const questionIds = new Set([
      ...(step.relatedSubQuestions || []),
      step.relatedSubQuestion,
    ].filter(Boolean));
    return uniqueByUrl(
      (task.sources || []).filter((source) =>
        (source.subQuestionIds || []).some((id) => questionIds.has(id))
      )
    ).slice(0, 8);
  }

  function sourceUrls(task, step) {
    return sourceItems(task, step).map((source) => source.url);
  }

  function summarySources(sources) {
    return (sources || [])
      .map((source) => ({
        title: source.title || "",
        url: source.url || "",
        author: source.author || "",
        contentType: source.contentType || "",
        content: String(source.snippet || "").trim(),
        sourceMethod: "official_api",
      }))
      .filter((source) => source.content);
  }

  function isCacheError(error) {
    const code = error?.details?.code || error?.code || "";
    return code === "TOOL_CONTENT_NOT_CACHED" ||
      /需要先在浏览器打开|不能仅凭链接|CONTENT_NOT_CACHED/.test(String(error?.message || ""));
  }

  function summaryTool(count) {
    return count >= 2 ? "knowledge_compare_answers" : "knowledge_analyze_content";
  }

  function summaryArgs(sources) {
    if (sources.length >= 2) return { sources };
    return { content: sources[0].content, url: sources[0].url, title: sources[0].title };
  }

  function canCall(task) {
    return (task.toolCalls || 0) < maxToolCalls;
  }

  async function callTool(task, tool, args, signal) {
    if (!canCall(task)) {
      throw new ResearchError("RESEARCH_BUDGET_EXHAUSTED", "研究工具调用达到本次预算", { status: 409 });
    }
    const result = await tools.execute(tool, args, { signal });
    task.toolCalls = (task.toolCalls || 0) + 1;
    if (!result || result.ok !== true) throw asToolError(result);
    return result.data;
  }

  async function stopIfRequested(task) {
    const latest = await get(task.taskId);
    if (["paused", "cancelled", "failed"].includes(latest.status)) return latest;
    return null;
  }

  async function executeSearch(task, step, signal) {
    let current = markStep(task, step.stepId, { status: "running" });
    current = await progress(current, "searching", "正在检索：" + step.objective.slice(0, 80), step.stepId);
    const data = await callTool(current, "zhihu_search", {
      query: step.searchQuery,
      count: maxSearchCount,
    }, signal);
    const stopped = await stopIfRequested(current);
    if (stopped) return stopped;
    const items = Array.isArray(data.items) ? data.items : [];
    current = await addSources(current, items, step.relatedSubQuestion);
    if (adaptive && !current.sources.some((source) => source.sourceProvider === "web")) {
      const preference = sourcePreferenceForGap({ description: step.objective, queryCandidates: [step.searchQuery] }, current.researchType || {});
      if (["web", "mixed", "any"].includes(preference.preferredSource)) {
        try {
          const web = await callTool(current, "web_search", { query: step.searchQuery, limit: maxSearchCount });
          const webItems = Array.isArray(web.items) ? web.items : [];
          current = await addSources(current, webItems, step.relatedSubQuestion, "web");
        } catch (error) {
          current.warnings = [...current.warnings, "Web 初始检索失败：" + (error.message || "工具失败")];
        }
      }
    }
    current = markStep(current, step.stepId, { status: "completed" });
    if (!items.length) current.warnings = [...current.warnings, "检索无结果：" + step.searchQuery.slice(0, 80)];
    return save(current);
  }

  async function sourceText(current, source) {
    if (source.contentRef && contentStore && typeof contentStore.get === "function") {
      const saved = await contentStore.get(source.contentRef);
      if (saved && saved.content) {
        return { body: String(saved.content), origin: saved.origin || source.contentOrigin || "page_dom" };
      }
    }
    if (!source.url) return { body: "", origin: "" };
    if (source.sourceProvider === "web") {
      try {
        const data = await callTool(current, "web_fetch", { url: source.url });
        const item = data.items && data.items[0] ? data.items[0] : data;
        const body = String(item && (item.content || item.summary) || "").trim();
        if (!body) return { body: "", origin: "" };
        const status = "PARTIAL_TEXT";
        const persisted = await persistSourceContent({ ...item, url: source.url, title: source.title, contentOrigin: "web_fetch" }, status);
        source.contentStatus = status;
        source.availability = "summary";
        source.contentOrigin = "web_fetch";
        source.contentLength = body.length;
        source.contentRef = persisted.contentRef || "";
        source.contentHash = persisted.contentHash || "";
        source.isTruncated = item.isTruncated === true || data.bytes >= 2 * 1024 * 1024;
        source.fullAttempted = true;
        return { body, origin: "web_fetch" };
      } catch (error) {
        source.fullAttempted = true;
        source.analysisError = error.message || "Web 正文读取失败";
        return { body: "", origin: "" };
      }
    }
    const type = String(source.contentType || "").toLowerCase();
    const tool = type === "article" ? "zhihu_get_article" : type === "answer" ? "zhihu_get_answer" : "";
    if (!tool) return { body: "", origin: "" };
    try {
      const data = await callTool(current, tool, { url: source.url });
      const item = data.items && data.items[0] ? data.items[0] : data;
      const body = String(item && item.content || "").trim();
      if (!body) return { body: "", origin: "" };
      const status = ["page_dom", "manual_selection", "user_provided"].includes(item.sourceMethod)
        ? "FULL_TEXT"
        : "PARTIAL_TEXT";
      const persisted = await persistSourceContent({ ...item, url: source.url, title: source.title }, status);
      source.contentStatus = status;
      source.availability = status === "FULL_TEXT" ? "full" : "summary";
      source.contentOrigin = item.sourceMethod || "page_dom";
      source.contentLength = body.length;
      source.contentRef = persisted.contentRef || "";
      source.contentHash = persisted.contentHash || "";
      source.fullAttempted = true;
      return { body, origin: status === "FULL_TEXT" ? "page_dom" : "official_api" };
    } catch (error) {
      source.fullAttempted = true;
      source.analysisError = error.message || "正文读取失败";
      return { body: "", origin: "" };
    }
  }

  async function analyzeOneSource(current, source) {
    const loaded = await sourceText(current, source);
    let body = loaded.body;
    let summaryOnly = false;
    if (!body) {
      body = String(source.snippet || "").trim();
      summaryOnly = Boolean(body);
    }
    if (!body) {
      return {
        sourceId: source.id,
        status: "failed",
        summaryOnly: true,
        analyzedChars: 0,
        analysis: null,
        error: source.analysisError || "没有可分析的正文或摘要",
      };
    }
    const input = body.slice(0, 12000);
    const data = await callTool(current, "knowledge_analyze_content", {
      content: input,
      title: source.title,
      url: source.url,
    });
    return {
      sourceId: source.id,
      status: "done",
      summaryOnly,
      analyzedChars: input.length,
      truncated: body.length > input.length,
      analysis: data.items && data.items[0] ? data.items[0] : null,
      contentOrigin: summaryOnly ? "official_api" : loaded.origin,
      analyzedAt: nowIso(),
    };
  }

  function buildExploration(task) {
    const sources = task.sources || [];
    const analyses = task.sourceAnalyses || {};
    const researchType = classifyResearchType(task.originalQuery || task.topic || "");
    const viewpoints = extractViewpoints({ sources, analyses });
    const rawRelations = classifyViewpointRelations(viewpoints);
    const chain = buildEvidenceChain({ sources, analyses, viewpoints, relations: rawRelations });
    const relations = attachRelationEvidence(rawRelations, viewpoints, chain.evidence);
    const gaps = detectGaps({ viewpoints, relations, evidence: chain.evidence, researchType }).map((gap) => {
      const preference = sourcePreferenceForGap(gap, researchType);
      return {
        ...gap,
        preferredSource: preference.preferredSource,
        sourceReason: preference.reason,
        status: gap.status || (preference.preferredSource === "blocked" ? "blocked" : "open"),
        relatedQuestion: gap.relatedQuestion || gap.description || "",
      };
    });
    return {
      researchType,
      viewpoints,
      relations,
      evidenceChain: chain.evidence,
      evidenceRelations: chain.relations,
      evidenceGroups: chain.sourceGroups,
      evidenceStats: chain.stats,
      gaps,
    };
  }

  async function adaptiveExplore(task, signal) {
    if (!adaptive) return task;
    let current = task;
    const history = Array.isArray(current.adaptiveRounds) ? [...current.adaptiveRounds] : [];
    let round = Number(current.adaptiveRound || 0);
    while (round < ADAPTIVE_LIMITS.maxRounds && canCall(current)) {
      const exploration = buildExploration(current);
      const plan = planSourceRound({
        round,
        gaps: exploration.gaps,
        history,
        researchType: exploration.researchType,
        limits: ADAPTIVE_LIMITS,
      });
      if (plan.action !== "search") {
        current = await save(current, {
          adaptiveRound: round,
          adaptiveRounds: history,
          adaptiveStopReason: plan.reason,
          gaps: exploration.gaps,
          researchType: exploration.researchType,
        });
        break;
      }
      const record = {
        round: round + 1,
        queries: [],
        queryPlan: [],
        searchCount: 0,
        zhihuSearches: 0,
        webSearches: 0,
        failedSearches: 0,
        newSources: 0,
        newAnalyses: 0,
        sourceTypes: {},
        gapIds: plan.gaps.map((gap) => gap.id),
        reason: plan.reason,
      };
      for (const entry of plan.queryPlan || []) {
        if (!canCall(current)) break;
        const query = entry.query;
        const provider = entry.provider === "web" ? "web" : "zhihu";
        record.searchCount += 1;
        if (provider === "web") record.webSearches += 1;
        else record.zhihuSearches += 1;
        record.queries.push(query);
        record.queryPlan.push({ query, provider, gapId: entry.gapId || "", reason: entry.reason || "" });
        try {
          const data = provider === "web"
            ? await callTool(current, "web_search", { query, count: 3 }, signal)
            : await callTool(current, "zhihu_search", { query, count: 3 }, signal);
          const before = new Set((current.sources || []).map((source) => source.url));
          const items = (data.items || []).map((item) => ({ ...item, sourceProvider: provider }));
          current = await addSources(current, items, "", provider);
          const after = (current.sources || []).filter((source) => !before.has(source.url));
          record.newSources += after.length;
          for (const source of after) {
            record.sourceTypes[source.sourceType || "unknown"] = (record.sourceTypes[source.sourceType || "unknown"] || 0) + 1;
          }
          for (const source of after.slice(0, 4)) {
            if (!canCall(current)) break;
            if ((current.sourceAnalyses || {})[source.id]?.status === "done") continue;
            try {
              const analysis = await analyzeOneSource(current, source);
              current.sourceAnalyses = { ...(current.sourceAnalyses || {}), [source.id]: analysis };
              source.analysisStatus = analysis.status;
              if (analysis.status === "done") record.newAnalyses += 1;
              current = await save(current);
            } catch (error) {
              current.warnings = [...current.warnings, "补充来源分析失败：" + (error.message || "工具失败")];
            }
          }
        } catch (error) {
          record.failedSearches += 1;
          current.warnings = [...current.warnings, `${provider === "web" ? "Web" : "知乎"}自适应检索失败：` + (error.message || "工具失败")];
        }
      }
      history.push(record);
      record.sourceStats = summarizeSourceStats(history);
      round += 1;
      current = await save(current, {
        adaptiveRound: round,
        adaptiveRounds: history,
        gaps: exploration.gaps,
        researchType: exploration.researchType,
      });
      if (!record.newSources || !record.newAnalyses) {
        current = await save(current, { adaptiveStopReason: record.newSources ? "low_return" : "no_new_sources" });
        break;
      }
    }
    const exploration = buildExploration(current);
    return save(current, {
      researchType: exploration.researchType,
      viewpoints: exploration.viewpoints,
      viewpointRelations: exploration.relations,
      evidenceChain: exploration.evidenceChain,
      evidenceRelations: exploration.evidenceRelations,
      evidenceGroups: exploration.evidenceGroups,
      evidenceStats: exploration.evidenceStats,
      gaps: exploration.gaps,
    });
  }

  function qualityOf(task) {
    const sources = task.sources || [];
    const count = (status) => sources.filter((source) => (
      source.contentStatus || (source.availability === "full" ? "FULL_TEXT" : source.availability === "summary" ? "SUMMARY_ONLY" : "FAILED")
    ) === status).length;
    const full = count("FULL_TEXT");
    const partialText = count("PARTIAL_TEXT");
    const summary = count("SUMMARY_ONLY");
    const failed = count("FAILED") + count("PENDING");
    const analyses = task.sourceAnalyses || {};
    const analyzed = Object.values(analyses).filter((item) => item && item.status === "done").length;
    const total = sources.length;
    const percent = (n, d) => (d ? Math.round((n / d) * 100) : 0);
    const fullRate = percent(full, total);
    const effectiveRate = percent(full + partialText, total);
    const analysisRate = percent(analyzed, total);
    const references = task.report && Array.isArray(task.report.references) ? task.report.references : [];
    const verifiedCitations = references.filter((item) => item && item.verificationStatus === "verified").length;
    const citationRate = total ? percent(verifiedCitations, total) : 0;
    const evidenceCount = task.report && Array.isArray(task.report.evidence) ? task.report.evidence.length : 0;
    return {
      sourceCount: total,
      fullSources: full,
      partialSources: partialText,
      summarySources: summary,
      failedSources: failed,
      fullTextRate: fullRate,
      effectiveTextRate: effectiveRate,
      analysisRate,
      citationRate,
      evidenceCount,
      summaryOnly: full === 0 && partialText === 0 && summary > 0,
      partial: failed > 0 || full < total,
    };
  }

  async function executeAnalysis(task, step, signal) {
    let current = markStep(task, step.stepId, { status: "running" });
    current = await progress(current, "analyzing", "正在分析：" + step.objective.slice(0, 80), step.stepId);
    const sources = sourceItems(current, step);
    if (!sources.length) {
      current = markStep(current, step.stepId, { status: "failed" });
      current.warnings = [...current.warnings, "缺少可分析来源：" + step.objective.slice(0, 80)];
      return save(current);
    }
    const analyses = { ...(current.sourceAnalyses || {}) };
    let done = 0;
    for (const source of sources) {
      if (!canCall(current)) break;
      let record = null;
      let lastError = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (!canCall(current)) break;
        try {
          record = await analyzeOneSource(current, source);
          break;
        } catch (error) {
          lastError = error;
          const retryable = /没有可用模型|timeout|超时|queue/i.test(String(error && error.message || ""));
          if (!retryable || attempt === 2) break;
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
      }
      if (!record) {
        record = {
          sourceId: source.id,
          status: "failed",
          summaryOnly: true,
          analyzedChars: 0,
          analysis: null,
          error: lastError?.message || "分析失败",
        };
        current.warnings = [...current.warnings, "单篇分析失败：" + (source.title || source.url).slice(0, 80)];
      }
      analyses[source.id] = record;
      source.analysisStatus = record.status;
      source.analysisError = record.error || "";
      if (record.status === "done") done += 1;
      const stopped = await stopIfRequested(current);
      if (stopped) return stopped;
      current.sourceAnalyses = { ...analyses };
      current = await save(current);
    }
    current.sourceAnalyses = analyses;
    const summaryOnly = Object.values(analyses).some((item) => item && item.status === "done" && item.summaryOnly);
    current = markStep(current, step.stepId, { status: done ? "completed" : "failed" });
    if (summaryOnly) current.warnings = [...current.warnings, "部分分析仅基于官方摘要，未获取全文"];
    if (!done) current.warnings = [...current.warnings, "本步骤没有完成任何单篇分析"];
    return save(current);
  }

  function singleReport(analysis, url) {
    const source = analysis && typeof analysis === "object" ? analysis : {};
    return {
      overview: source.overview || source.summary || "已完成单篇分析。",
      key_points: Array.isArray(source.key_points) ? source.key_points : [],
      viewpoints: Array.isArray(source.viewpoints) ? source.viewpoints : [],
      evidence: Array.isArray(source.evidence) ? source.evidence : [],
      conclusion: source.conclusion || "",
      sources: [url],
      partial: Boolean(source.partial),
      generated_at: nowIso(),
    };
  }

  function citationExcerpt(value) {
    return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim();
  }

  async function validateReportCitations(report, sources) {
    const byId = new Map((sources || []).map((source) => [String(source.id || "").trim(), source]));
    const checks = {
      checked: 0,
      verified: 0,
      unverified: 0,
      missing_source: 0,
      missing_excerpt: 0,
      content_unavailable: 0,
      excerpt_mismatch: 0,
      url_mismatch: 0,
      evidence_checked: 0,
      evidence_verified: 0,
      evidence_unverified: 0,
      evidence_missing_source: 0,
      evidence_missing_evidence: 0,
    };
    const failReference = (reference, status, reason) => {
      reference.verificationStatus = status;
      reference.verificationReason = reason;
      if (status === "missing_source") checks.missing_source += 1;
      else checks.unverified += 1;
      if (Object.prototype.hasOwnProperty.call(checks, reason)) checks[reason] += 1;
    };
    for (const reference of report.references || []) {
      checks.checked += 1;
      reference.excerpt = citationExcerpt(reference.excerpt);
      reference.excerptLength = reference.excerpt.length;
      reference.verificationStatus = "unverified";
      reference.verificationReason = "not_checked";
      const sourceId = String(reference.sourceId || "").trim();
      if (!sourceId) {
        reference.verificationStatus = "missing_source";
        reference.verificationReason = "source_id_missing";
        checks.missing_source += 1;
        continue;
      }
      const source = byId.get(sourceId);
      if (!source) {
        reference.verificationStatus = "missing_source";
        reference.verificationReason = "source_not_found";
        checks.missing_source += 1;
        continue;
      }
      const referenceUrl = String(reference.url || "").trim();
      const sourceUrl = String(source.url || "").trim();
      if (referenceUrl && sourceUrl && referenceUrl !== sourceUrl) {
        failReference(reference, "unverified", "url_mismatch");
        continue;
      }
      if (!reference.excerpt) {
        failReference(reference, "unverified", "missing_excerpt");
        continue;
      }
      if (!contentStore || !source.contentRef) {
        failReference(reference, "unverified", "content_unavailable");
        continue;
      }
      const saved = await contentStore.get(source.contentRef).catch(() => null);
      const content = saved && typeof saved.content === "string" ? saved.content : "";
      if (!content) {
        failReference(reference, "unverified", "content_unavailable");
        continue;
      }
      if (!content.includes(reference.excerpt)) {
        failReference(reference, "unverified", "excerpt_mismatch");
        continue;
      }
      reference.verificationStatus = "verified";
      reference.verificationReason = "exact_excerpt";
      reference.verifiedAgainst = source.contentStatus || "UNKNOWN";
      checks.verified += 1;
    }
    for (const evidence of report.evidence || []) {
      checks.evidence_checked += 1;
      evidence.excerpt = citationExcerpt(evidence.excerpt);
      evidence.excerptLength = evidence.excerpt.length;
      evidence.verificationStatus = "unverified";
      evidence.verificationReason = "not_checked";
      const ids = [...new Set([...(evidence.supportingSourceIds || []), ...(evidence.opposingSourceIds || [])]
        .map((id) => String(id || "").trim()).filter(Boolean))];
      if (!ids.length) {
        evidence.verificationStatus = "unverified";
        evidence.verificationReason = "missing_evidence";
        checks.evidence_unverified += 1;
        checks.evidence_missing_evidence += 1;
        continue;
      }
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length) {
        evidence.verificationStatus = "missing_source";
        evidence.verificationReason = "source_missing";
        checks.evidence_unverified += 1;
        checks.evidence_missing_source += 1;
        continue;
      }
      if (!evidence.excerpt) {
        evidence.verificationStatus = "unverified";
        evidence.verificationReason = "missing_excerpt";
        checks.evidence_unverified += 1;
        checks.missing_excerpt += 1;
        continue;
      }
      const candidates = ids.map((id) => byId.get(id)).filter((source) => source && source.contentRef);
      if (!contentStore || !candidates.length) {
        evidence.verificationStatus = "unverified";
        evidence.verificationReason = "content_unavailable";
        checks.evidence_unverified += 1;
        checks.content_unavailable += 1;
        continue;
      }
      let matchedSource = null;
      for (const source of candidates) {
        const saved = await contentStore.get(source.contentRef).catch(() => null);
        if (saved && typeof saved.content === "string" && saved.content.includes(evidence.excerpt)) {
          matchedSource = source;
          break;
        }
      }
      if (!matchedSource) {
        evidence.verificationStatus = "unverified";
        evidence.verificationReason = "excerpt_mismatch";
        checks.evidence_unverified += 1;
        checks.excerpt_mismatch += 1;
        continue;
      }
      evidence.verificationStatus = "verified";
      evidence.verificationReason = "exact_excerpt";
      evidence.verifiedAgainst = matchedSource.contentStatus || "UNKNOWN";
      checks.evidence_verified += 1;
    }
    report.citationChecks = checks;
    return checks;
  }

  function usableAnalysisText(value) {
    const text = String(value || "");
    return !/非完整\s*JSON|未能提取结构化结论|没有可用模型|工具没有返回任务\s*ID/i.test(text) ? text : "";
  }

  function localReport(task, quality) {
    const sources = uniqueByUrl(task.sources || []).slice(0, 40);
    const analyses = task.sourceAnalyses || {};
    const entries = sources.map((source) => {
      const record = analyses[source.id] || {};
      const analysis = record.analysis || {};
      const summary = analysis.summary || {};
      return {
        sourceId: source.id,
        title: source.title,
        contentStatus: source.contentStatus || "SUMMARY_ONLY",
        summary: usableAnalysisText(summary.main_point) || usableAnalysisText(summary.topic) || source.snippet || "",
        keyPoints: [],
        evidence: [],
        limitations: record.summaryOnly ? ["仅基于官方摘要"] : [],
      };
    });
    const findings = [...new Set(entries.map((entry) => entry.summary).filter(Boolean))].slice(0, 8);
    return {
      title: `${task.topic || task.originalQuery || "研究"}：本地综合报告`,
      abstract: `本报告基于 ${sources.length} 条来源的逐篇分析结果生成；${quality.summaryOnly ? "仅含摘要级资料" : "含部分正文资料"}，未获取完整全文。`,
      background: `研究问题：${task.originalQuery || task.topic || "未提供"}。`,
      method: `按来源逐篇分析后做本地归纳；报告未经模型二次生成，所有结论均来自逐篇分析记录。`,
      sourceOverview: `来源 ${sources.length} 条；部分正文 ${quality.partialSources} 条；摘要 ${quality.summarySources} 条；失败 ${quality.failedSources} 条。`,
      sourceAnalyses: entries,
      keyFindings: findings,
      comparison: [],
      evidence: sources.map((source) => {
        const analysis = analyses[source.id]?.analysis || {};
        const summary = analysis.summary || {};
        return {
          evidenceId: `ev_${source.id}`,
          claim: usableAnalysisText(summary.main_point) || usableAnalysisText(summary.topic) || source.title || "",
          supportingSourceIds: [source.id],
          opposingSourceIds: [],
          excerpt: String(source.snippet || "").slice(0, 300),
          type: "opinion",
          verificationStatus: "unverified",
        };
      }).filter((entry) => entry.claim),
      discussion: "本地综合仅在逐篇分析记录的范围内归纳共同点；没有足够证据支持的判断不作扩展。",
      conclusion: "详细结论与依据见逐篇分析；本报告未完成模型综合，不将摘要视为全文结论。",
      limitations: [
        ...(quality.gaps || []),
        "本地综合报告未经模型二次生成",
        quality.summaryOnly ? "全部资料仅为摘要级" : "未获取完整正文",
      ],
      futureResearch: [],
      references: sources.map((source) => ({
        sourceId: source.id,
        title: source.title,
        url: source.url,
        author: source.author || "",
        contentStatus: source.contentStatus || "SUMMARY_ONLY",
        excerpt: "",
      })),
      partial: true,
      summaryOnly: quality.summaryOnly,
      generationMethod: "local_analysis_fallback",
      generatedAt: nowIso(),
    };
  }

  async function executeReport(task, step, signal) {
    let current = markStep(task, step.stepId, { status: "running" });
    current = await progress(current, "generating_report", "正在生成正式研究报告", step.stepId);
    current = await adaptiveExplore(current, signal);
    const sources = uniqueByUrl(current.sources || []).slice(0, 40);
    if (!sources.length) {
      current = markStep(current, step.stepId, { status: "failed" });
      current.warnings = [...current.warnings, "没有可用于生成报告的来源"];
      return save(current);
    }
    const quality = qualityOf(current);
    const available = sources.filter((source) => {
      const status = source.contentStatus || (source.availability === "full" ? "FULL_TEXT" : source.availability === "summary" ? "SUMMARY_ONLY" : "FAILED");
      return !["FAILED", "PENDING"].includes(status) || Boolean(source.snippet);
    });
    if (!available.length) {
      current = markStep(current, step.stepId, { status: "failed" });
      current.warnings = [...current.warnings, "所有来源均获取失败，未生成确定性报告"];
      return save(current);
    }
    const preExploration = buildExploration(current);
    const reportSources = sources.map((source) => ({
      id: source.id,
      title: source.title,
      url: source.url,
      author: source.author,
      contentType: source.contentType,
      contentStatus: source.contentStatus || "SUMMARY_ONLY",
      contentLength: source.contentLength || 0,
      isTruncated: source.isTruncated === true,
      snippet: source.snippet,
    }));
    let data = null;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        data = await callTool(current, "research_generate_report", {
          topic: current.topic,
          question: current.originalQuery || current.topic,
          sources: reportSources,
          analyses: current.sourceAnalyses || {},
          quality,
          viewpoints: preExploration.viewpoints,
          evidence: preExploration.evidenceChain,
          partial: quality.partial,
          summaryOnly: quality.summaryOnly,
        }, signal);
        break;
      } catch (error) {
        lastError = error;
        const retryable = /没有可用模型|timeout|超时|queue|限流/i.test(String(error && error.message || ""));
        if (!retryable || attempt === 3) break;
        await new Promise((resolve) => setTimeout(resolve, attempt * 4000));
      }
    }
    const stopped = await stopIfRequested(current);
    if (stopped) return stopped;
    let report = data && data.items && data.items[0] ? data.items[0] : null;
    if (!report) {
      report = localReport(current, quality);
      current.warnings = [...current.warnings, "报告模型不可用，已基于逐篇分析生成本地综合报告"];
      if (lastError) current.warnings = [...current.warnings, lastError.message];
    }
    report = {
      ...report,
      tool: "research_generate_report",
      summaryOnly: quality.summaryOnly,
      partial: quality.partial || report.partial === true,
      generatedAt: nowIso(),
    };
    if (!Array.isArray(report.evidence) || report.evidence.length === 0) {
      report.evidence = sources.map((source) => {
        const analysis = (current.sourceAnalyses || {})[source.id]?.analysis || {};
        const summary = analysis.summary || {};
        const claim = summary.main_point || summary.topic || source.title || "";
        return {
          evidenceId: `ev_${source.id}`,
          claim,
          supportingSourceIds: [source.id],
          opposingSourceIds: [],
          excerpt: String(source.snippet || "").slice(0, 300),
          type: "opinion",
          verificationStatus: "unverified",
        };
      }).filter((entry) => entry.claim).slice(0, 12);
      if (report.evidence.length) report.evidenceDerived = "source_analyses";
    }
    await validateReportCitations(report, sources);
    const exploration = buildExploration(current);
    report.viewpoints = exploration.viewpoints;
    report.viewpointRelations = exploration.relations;
    report.evidenceChain = exploration.evidenceChain;
    report.evidenceStats = exploration.evidenceStats;
    report.gaps = exploration.gaps;
    report.researchType = exploration.researchType;
    report.adaptiveRounds = current.adaptiveRounds || [];
    report.adaptiveStopReason = current.adaptiveStopReason || "";
    current.report = report;
    current.researchType = exploration.researchType;
    current.viewpoints = exploration.viewpoints;
    current.viewpointRelations = exploration.relations;
    current.evidenceChain = exploration.evidenceChain;
    current.evidenceStats = exploration.evidenceStats;
    current.gaps = exploration.gaps;
    current.evidenceMatrix = Array.isArray(report.evidence) ? report.evidence : [];
    current.quality = qualityOf({ ...current, report });
    current.quality.viewpointCount = exploration.viewpoints.length;
    current.quality.evidenceCount = exploration.evidenceChain.length;
    current.quality.rounds = (current.adaptiveRounds || []).length;
    current = markStep(current, step.stepId, { status: "completed" });
    if (quality.summaryOnly) current.warnings = [...current.warnings, "报告仅基于摘要，未获取全文"];
    else if (quality.fullSources === 0) current.warnings = [...current.warnings, "报告基于部分正文，未获取完整全文"];
    else if (quality.partial) current.warnings = [...current.warnings, "报告基于部分正文，部分来源仅有摘要"];
    return save(current);
  }

  async function supplement(task, signal) {
    const failed = task.explorationPlan.filter(
      (step) => step.stepType === "analysis" && step.status === "failed"
    );
    if (!failed.length || (task.rounds || 0) >= 1 || !canCall(task)) return task;
    let current = task;
    for (const step of failed.slice(0, 2)) {
      const stopped = await stopIfRequested(current);
      if (stopped) return stopped;
      if (!canCall(current)) break;
      try {
        const data = await callTool(current, "zhihu_search", {
          query: (current.topic + " " + step.objective).slice(0, 200),
          count: 2,
        }, signal);
        current = await addSources(current, data.items || [], step.relatedSubQuestion);
        current = markStep(current, step.stepId, { status: "pending" });
        current = await executeAnalysis(current, step, signal);
        current = { ...current, rounds: 1 };
      } catch (error) {
        current = markStep(current, step.stepId, { status: "failed" });
        current.warnings = [...current.warnings, "补充检索失败：" + (error.message || "工具失败")];
      }
    }
    return current;
  }

  function evaluate(task) {
    const steps = task.explorationPlan || [];
    const completedSteps = steps.filter((step) => step.status === "completed").length;
    const failedSteps = steps.filter((step) => step.status === "failed").length;
    const quality = buildQuality(task);
    const coverage = quality.topicCoverage.score == null ? 0 : quality.topicCoverage.score;
    const gaps = Array.isArray(quality.warnings) ? [...quality.warnings] : [];
    if (!quality.sourceCount) gaps.push("没有获得可用来源");
    if (quality.sourceCount > 0 && quality.sourceCount < 3) gaps.push("来源数量偏少");
    if (failedSteps) gaps.push(`有 ${failedSteps} 个研究步骤未完成`);
    if (quality.completeness.failedAnalyses) gaps.push("部分来源未完成逐篇分析");
    if (quality.evidenceReliability.status === "unavailable") gaps.push("没有可核验引用或证据，证据可信度无法评估");
    if (quality.evidenceReliability.missingExcerpt) gaps.push("部分引用缺少可核验摘录");
    const partial = quality.partial || failedSteps > 0 || Boolean(task.report && task.report.partial);
    return {
      ...quality,
      score: quality.overall.score,
      coverage,
      summaryOnly: quality.summaryOnly || Boolean(task.report && task.report.summaryOnly),
      partial,
      completedSteps,
      totalSteps: steps.length,
      failedSteps,
      gaps: [...new Set(gaps)],
      viewpointCount: Array.isArray(task.viewpoints) ? task.viewpoints.length : 0,
      evidenceCount: Array.isArray(task.evidenceChain) ? task.evidenceChain.length : 0,
      rounds: Array.isArray(task.adaptiveRounds) ? task.adaptiveRounds.length : (task.rounds || 0),
      generatedAt: nowIso(),
    };
  }

  async function run(id, { signal } = {}) {
    if (running.has(id)) {
      throw new ResearchError("RESEARCH_ALREADY_RUNNING", "研究任务正在执行", { status: 409 });
    }
    running.set(id, true);
    try {
      let task = await get(id);
      if (!task.explorationPlan.length) {
        throw new ResearchError("RESEARCH_PLAN_REQUIRED", "请先生成研究计划", { status: 409 });
      }
      if (!["waiting_confirmation", "searching", "paused", "continuing"].includes(task.status)) {
        throw new ResearchError("RESEARCH_START_CONFLICT", "当前状态不能开始研究", { status: 409 });
      }
      task = await save(task, {
        status: "searching",
        currentStage: "searching",
        stopReason: "",
      });
      for (const planned of task.explorationPlan) {
        const latest = await get(id);
        if (["paused", "cancelled", "failed"].includes(latest.status)) return latest;
        if (planned.status !== "pending") continue;
        const step = latest.explorationPlan.find((item) => item.stepId === planned.stepId);
        if (!step || step.status !== "pending") continue;
        try {
          if (step.stepType === "search") task = await executeSearch(latest, step, signal);
          else if (step.stepType === "analysis") task = await executeAnalysis(latest, step, signal);
          else if (step.stepType === "report") task = await executeReport(latest, step, signal);
        } catch (error) {
          if (error.name === "AbortError" || error.code === "ABORT_ERR") {
            return save(await get(id), { status: "cancelled", stopReason: "用户取消" });
          }
          const current = await get(id);
          task = await save(markStep(current, step.stepId, { status: "failed" }), {
            warnings: [...current.warnings, "步骤失败：" + (error.message || "工具错误")],
          });
          if (error.code === "RESEARCH_BUDGET_EXHAUSTED") break;
        }
      }
      task = await get(id);
      if (["paused", "cancelled", "failed"].includes(task.status)) return task;
      task = await supplement(task, signal);
      const latest = await get(id);
      if (["paused", "cancelled", "failed"].includes(latest.status)) return latest;
      const pending = task.explorationPlan.filter((step) => step.status === "pending");
      if (pending.length) {
        task = {
          ...task,
          explorationPlan: task.explorationPlan.map((step) => step.status === "pending" ? { ...step, status: "failed" } : step),
          warnings: [...task.warnings, "步骤未完成：" + pending.map((step) => step.stepId).join(",")],
        };
        task = await save(task);
      }
      const evaluation = evaluate(task);
      task = await save(task, {
        evaluation,
        quality: evaluation,
        evaluations: [...(task.evaluations || []), evaluation].slice(-10),
        completion: evaluation.partial ? "partial" : "complete",
      });
      task = await progress(task, "completed", evaluation.partial ? "研究部分完成" : "研究完成", "");
      return task;
    } catch (error) {
      const current = await get(id).catch(() => null);
      if (current && current.status !== "cancelled") {
        await save(current, { status: "failed", stopReason: error.message || "研究执行失败" }).catch(() => {});
      }
      throw error;
    } finally {
      running.delete(id);
    }
  }

  async function start(id, options = {}) {
    return run(id, options);
  }

  function isRunning(id) {
    return running.has(id);
  }

  return { start, run, evaluate, validateReportCitations, isRunning, version: RESEARCH_EXECUTION_VERSION };
}

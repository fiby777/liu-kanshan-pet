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
import { buildArgumentAnalysis } from "../exploration/arguments.js";
import { classifyResearchType, sourcePlanFor } from "../exploration/research-types.js";
import { assessSources, normalizeSourceMeta } from "../exploration/source-quality.js";
import { normalizeGap } from "../exploration/schema.js";
import { ADAPTIVE_LIMITS, decideAfterRound, evaluateRound, planAdaptiveRound } from "../exploration/adaptive.js";
import { buildQuality, buildQualityV3, capQualityGrade } from "../exploration/quality.js";
import { classifySourceType, sourceTypeLabel, sourcePreferenceForGap, planSourceRound, summarizeSourceStats } from "../exploration/sources.js";
import { mapRelationEvidenceIds, normalizeExcerpt, syncEvidenceChain, unifyReportEvidence } from "./evidence-verify.js";
import { buildClaimTraces } from "./claim-trace.js";
import { buildPartialReasons, buildReportSections } from "./report-sections.js";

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
  maxTaskMs = 0,
} = {}) {
  if (!store) throw new Error("createResearchExecutor 需要 Task Store");
  if (!tools || typeof tools.execute !== "function") throw new Error("createResearchExecutor 需要工具注册表");
  const running = new Map();
  const nowIso = () => new Date(now()).toISOString();

  const CONTENT_STATUS_RANK = { FAILED: 0, PENDING: 0, SUMMARY_ONLY: 1, PARTIAL_TEXT: 2, FULL_TEXT: 3 };
  // web_fetch 的默认正文上限（agent-core/web/fetch.js 的 maxChars 默认值）。
  const WEB_FETCH_TEXT_LIMIT = 60_000;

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
      const meta = normalizeSourceMeta({ ...item, url });
      next.push({
        id: String(item.id || contentHash || url),
        url,
        title: String(item.title || "").slice(0, 200),
        snippet: String(item.snippet || item.summary || "").slice(0, 500),
        contentType: String(item.contentType || ""),
        typeLabel: String(item.typeLabel || ""),
        author: meta.author,
        publishedAt: meta.publishedAt,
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
        // P1-2 全文验证：web_fetch 返回的是整页可读文本（html_to_text）。
        // 只有确实被截断（60k 字符上限 / 2MB 上限 / 工具显式标记）才降级为 PARTIAL_TEXT；
        // 未被截断时按 FULL_TEXT 记录，并标明范围是整页文本而非正文抽取。
        const truncated = item.isTruncated === true
          || body.length >= WEB_FETCH_TEXT_LIMIT
          || Number(data.bytes) >= 2 * 1024 * 1024;
        const status = truncated ? "PARTIAL_TEXT" : "FULL_TEXT";
        const persisted = await persistSourceContent({ ...item, url: source.url, title: source.title, contentOrigin: "web_fetch", isTruncated: truncated }, status);
        source.contentStatus = status;
        source.availability = truncated ? "summary" : "full";
        source.contentOrigin = "web_fetch";
        source.textScope = "page";
        source.extractionMethod = "html_to_text";
        source.contentLength = body.length;
        source.contentRef = persisted.contentRef || "";
        source.contentHash = persisted.contentHash || "";
        source.isTruncated = truncated;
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


  // P1-2 方案 A：引文必须能在正文中逐字定位，否则丢弃并记录，绝不进入论据/风险/报告。
  const VERBATIM_MIN_CHARS = 20;


  // 方案 B：模型没给逐字原句时，从正文里确定性检索候选句（不改写、不生成），并标记来源方式。
  const RETRIEVED_MIN_COVERAGE = 0.6;

  function bigramSet(value) {
    const out = new Set();
    for (const run of String(value || "").toLowerCase().match(/[一-鿿]+/g) || []) {
      for (let index = 0; index < run.length - 1; index += 1) out.add(run.slice(index, index + 2));
    }
    for (const token of String(value || "").toLowerCase().match(/[a-z0-9]{2,}/g) || []) out.add(token);
    return out;
  }

  function findRetrievedQuote(claim, bodyText) {
    const claimTokens = bigramSet(claim);
    if (claimTokens.size < 4) return null;
    const sentences = (String(bodyText || "").match(/[^。！？!?\n]+[。！？!?]?/g) || []).map((item) => item.trim()).filter(Boolean);
    let best = null;
    for (const sentence of sentences) {
      if (sentence.length < VERBATIM_MIN_CHARS || sentence.length > 300) continue;
      const sentenceTokens = bigramSet(sentence);
      let hit = 0;
      for (const token of claimTokens) if (sentenceTokens.has(token)) hit += 1;
      const coverage = hit / claimTokens.size;
      if (coverage < RETRIEVED_MIN_COVERAGE) continue;
      if (!best || coverage > best.coverage || (coverage === best.coverage && sentence.length < best.quote.length)) {
        best = { quote: sentence, coverage: Number(coverage.toFixed(2)) };
      }
    }
    return best;
  }

  function sanitizeAnalysisQuotes(analysis, body) {
    if (!analysis || typeof analysis !== "object") return analysis;
    const bodyText = normalizeExcerpt(body);
    const stat = { checked: 0, kept: 0, dropped: 0, excerptChecked: 0, excerptKept: 0, excerptDropped: 0 };
    const accept = (value) => {
      const quote = normalizeExcerpt(value);
      if (!quote) return "";
      if (quote.length < VERBATIM_MIN_CHARS) return "";
      return bodyText.includes(quote) ? quote : "";
    };
    const viewpoints = Array.isArray(analysis.viewpoints) ? analysis.viewpoints : [];
    for (const viewpoint of viewpoints) {
      if (!viewpoint || typeof viewpoint !== "object") continue;
      if (Array.isArray(viewpoint.supportingArguments)) {
        const kept = [];
        for (const raw of viewpoint.supportingArguments) {
          stat.checked += 1;
          const quote = accept(raw);
          if (quote) {
            stat.kept += 1;
            if (!kept.includes(quote)) kept.push(quote);
          } else {
            stat.dropped += 1;
          }
        }
        viewpoint.supportingArguments = kept;
      }
      // 模型常常只在 source.excerpt 里给原文；若它是逐字原句，就沿用为论据，避免整段证据被白白丢掉。
      if (!Array.isArray(viewpoint.supportingArguments)) viewpoint.supportingArguments = [];
      if (!viewpoint.supportingArguments.length) {
        const fallbackQuote = accept(viewpoint.source?.excerpt);
        if (fallbackQuote) {
          viewpoint.supportingArguments = [fallbackQuote];
          stat.checked += 1;
          stat.kept += 1;
          stat.promoted = (stat.promoted || 0) + 1;
          viewpoint.argumentOrigin = "verbatim_excerpt";
        }
      }
      if (!viewpoint.supportingArguments.length && viewpoint.content) {
        const retrieved = findRetrievedQuote(viewpoint.content, body);
        if (retrieved) {
          viewpoint.supportingArguments = [retrieved.quote];
          viewpoint.argumentOrigin = "retrieved_sentence";
          viewpoint.quoteCoverage = retrieved.coverage;
          stat.checked += 1;
          stat.kept += 1;
          stat.retrieved = (stat.retrieved || 0) + 1;
        }
      }
      if (typeof viewpoint.excerpt === "string" && viewpoint.excerpt.trim()) {
        stat.excerptChecked += 1;
        const quote = accept(viewpoint.excerpt);
        if (quote) {
          stat.excerptKept += 1;
          viewpoint.excerpt = quote;
        } else {
          stat.excerptDropped += 1;
          viewpoint.excerpt = "";
        }
      }
    }
    for (const row of [...(Array.isArray(analysis.classifications) ? analysis.classifications : []), ...(Array.isArray(analysis.evidence) ? analysis.evidence : [])]) {
      if (!row || typeof row !== "object" || typeof row.excerpt !== "string" || !row.excerpt.trim()) continue;
      stat.excerptChecked += 1;
      const quote = accept(row.excerpt);
      if (quote) {
        stat.excerptKept += 1;
        row.excerpt = quote;
      } else {
        stat.excerptDropped += 1;
        row.excerpt = "";
      }
    }
    analysis.verbatimCheck = stat;
    return analysis;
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
    const rawAnalysis = data.items && data.items[0] ? data.items[0] : null;
    const analysis = sanitizeAnalysisQuotes(rawAnalysis, body);
    return {
      sourceId: source.id,
      status: "done",
      summaryOnly,
      analyzedChars: input.length,
      truncated: body.length > input.length,
      analysis,
      contentOrigin: summaryOnly ? "official_api" : loaded.origin,
      analyzedAt: nowIso(),
    };
  }

  /**
   * P1-1：来源评估只做展示与缺口判断；失败时写入 error，不阻断研究主流程。
   */
  function computeSourceAssessment(task, researchType) {
    try {
      const type = researchType || classifyResearchType(task.originalQuery || task.topic || "");
      const plan = sourcePlanFor(type?.type || "topic");
      const subQuestions = (task.subQuestions || []).map((item) => ({
        id: item.id,
        question: item.question || "",
      }));
      return assessSources({
        sources: task.sources || [],
        topic: task.topic || "",
        question: task.originalQuery || "",
        subQuestions,
        researchType: type,
        requiredTypes: plan.required,
        now: Date.now(),
      });
    } catch (error) {
      return {
        version: "source-quality-1.0",
        computedAt: new Date().toISOString(),
        error: String(error?.message || error),
      };
    }
  }

  function buildExploration(task) {
    const sources = task.sources || [];
    const analyses = task.sourceAnalyses || {};
    const researchType = classifyResearchType(task.originalQuery || task.topic || "");
    const viewpoints = extractViewpoints({ sources, analyses });
    const rawRelations = classifyViewpointRelations(viewpoints);
    const chain = buildEvidenceChain({ sources, analyses, viewpoints, relations: rawRelations });
    const relations = attachRelationEvidence(rawRelations, viewpoints, chain.evidence);
    const baseGaps = detectGaps({
      viewpoints,
      relations,
      evidence: chain.evidence,
      researchType,
      sources,
      analyses,
      subQuestions: task.subQuestions || [],
      sourceAssessment: task.sourceAssessment || null,
      topic: task.originalQuery || task.normalizedGoal || task.topic || "",
    });
    const assessedGaps = (task.sourceAssessment?.gaps || [])
      .map((gap) => normalizeGap(gap))
      .filter((gap) => !baseGaps.some((item) => item.type === gap.type));
    const gaps = [...baseGaps, ...assessedGaps].map((gap) => {
      const preference = sourcePreferenceForGap(gap, researchType);
      return {
        ...gap,
        preferredSource: preference.preferredSource,
        sourceReason: preference.reason,
        status: gap.status || (preference.preferredSource === "blocked" ? "blocked" : "open"),
        relatedQuestion: gap.relatedQuestion || gap.description || "",
      };
    });
    const argumentAnalysis = buildArgumentAnalysis({ viewpoints, analyses, evidence: chain.evidence, relations });
    return {
      researchType,
      viewpoints,
      relations,
      argumentAnalysis,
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
    const startedAt = Number(current.timings?.request_received ? Date.parse(current.timings.request_received) : Date.now()) || Date.now();
    while (round < ADAPTIVE_LIMITS.maxRounds && canCall(current)) {
      const exploration = buildExploration(current);
      const qualityBefore = qualityScoreOf(current);
      const gapIdsBefore = (exploration.gaps || []).filter((gap) => gap.status !== "resolved").map((gap) => gap.id);
      const sourcesBefore = (current.sources || []).length;
      const evidenceBefore = (exploration.evidenceChain || []).length;
      const independentBefore = Number(current.sourceAssessment?.summary?.independentCount || 0) || new Set((current.sources || []).map((source) => source.url)).size;
      const plan = planAdaptiveRound({
        round,
        gaps: exploration.gaps,
        history,
        researchType: exploration.researchType,
        limits: ADAPTIVE_LIMITS,
        budget: { toolCalls: current.toolCalls || 0, maxToolCalls },
        elapsedMs: Date.now() - startedAt,
        maxElapsedMs: maxTaskMs,
        cancelled: Boolean(signal?.aborted),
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
        fallbackSearches: 0,
        newSources: 0,
        newAnalyses: 0,
        sourceTypes: {},
        gapIds: plan.gaps.map((gap) => gap.id),
        reason: plan.reason,
        failureReasons: [],
      };
      for (const entry of plan.queryPlan || []) {
        if (!canCall(current)) break;
        const query = entry.query;
        const primary = entry.provider === "web" ? "web" : "zhihu";
        record.queries.push(query);
        record.queryPlan.push({ query, provider: primary, gapId: entry.gapId || "", reason: entry.reason || "" });
        let addedForEntry = 0;
        // 主来源没有结果（配额、网络或相关性闸门）时，同一条查询向另一来源再试一次；
        // 这是“预算复用”，不是无限重试：每个 provider 每次轮次最多一次。
        for (const provider of [primary, primary === "web" ? "zhihu" : "web"]) {
          if (!canCall(current)) break;
          const isFallback = provider !== primary;
          if (isFallback && (addedForEntry > 0 || !query)) break;
          record.searchCount += 1;
          if (provider === "web") record.webSearches += 1;
          else record.zhihuSearches += 1;
          if (isFallback) record.fallbackSearches = (record.fallbackSearches || 0) + 1;
          try {
            const data = provider === "web"
              ? await callTool(current, "web_search", { query, count: 3 }, signal)
              : await callTool(current, "zhihu_search", { query, count: 3 }, signal);
            const knownUrls = new Set((current.sources || []).map((source) => source.url));
            const items = (data.items || []).map((item) => ({ ...item, sourceProvider: provider }));
            current = await addSources(current, items, "", provider);
            const after = (current.sources || []).filter((source) => !knownUrls.has(source.url));
            record.newSources += after.length;
            addedForEntry += after.length;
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
                record.failureReasons.push("analysis_failed:" + (error.message || "工具失败"));
                current.warnings = [...current.warnings, "补充来源分析失败：" + (error.message || "工具失败")];
              }
            }
          } catch (error) {
            record.failedSearches += 1;
            record.failureReasons.push(`${provider}_search_failed:` + (error.message || "工具失败"));
            current.warnings = [...current.warnings, `${provider === "web" ? "Web" : "知乎"}自适应检索失败：` + (error.message || "工具失败")];
          }
        }
      }
      round += 1;
      const assessmentAfter = computeSourceAssessment(current, exploration.researchType);
      const qualityAfter = qualityScoreOf(current);
      const explorationAfter = buildExploration(current);
      const gapIdsAfter = (explorationAfter.gaps || []).filter((gap) => gap.status !== "resolved").map((gap) => gap.id);
      const evidenceAfter = (explorationAfter.evidenceChain || []).length;
      const independentAfter = Number(assessmentAfter?.summary?.independentCount || 0) ||
        new Set((current.sources || []).map((source) => source.url)).size;
      const ledger = evaluateRound({
        round,
        before: { sources: sourcesBefore, evidence: evidenceBefore, independent: independentBefore, quality: qualityBefore.score },
        after: {
          sources: (current.sources || []).length,
          evidence: evidenceAfter,
          independent: independentAfter,
          quality: qualityAfter.score,
        },
        gapIdsBefore,
        gapIdsAfter,
        elapsedMs: Date.now() - startedAt,
        failureReasons: record.failureReasons,
      });
      Object.assign(record, ledger, {
        qualityBasis: qualityAfter.basis,
        sourceStats: summarizeSourceStats(history),
      });
      record.sourceStats = summarizeSourceStats(history);
      history.push(record);
      current = await save(current, {
        adaptiveRound: round,
        adaptiveRounds: history,
        gaps: explorationAfter.gaps,
        researchType: explorationAfter.researchType,
        sourceAssessment: assessmentAfter,
      });
      const decision = decideAfterRound({
        round,
        maxRounds: ADAPTIVE_LIMITS.maxRounds,
        newIndependentSources: ledger.newIndependentSources,
        newEvidence: ledger.newEvidence,
        qualityDelta: ledger.qualityDelta,
        qualityAfter: ledger.qualityAfter,
        unresolvedHighPriority: gapIdsAfter.length
          ? (explorationAfter.gaps || []).filter((gap) => gap.priority === "high" && gap.status !== "resolved").length
          : 0,
        budgetExhausted: !canCall(current),
        elapsedMs: Date.now() - startedAt,
        maxElapsedMs: maxTaskMs,
        cancelled: Boolean(signal?.aborted),
      });
      record.decision = decision.stop ? "stop" : "continue";
      record.marginalBenefit = ledger.marginalBenefit;
      if (decision.stop) {
        current = await save(current, { adaptiveStopReason: decision.reason, adaptiveRounds: history });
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
      sourceAssessment: computeSourceAssessment(current, exploration.researchType),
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

  /**
   * P1-4 轮次账本使用的质量分。
   * 轮次发生在报告生成之前：v2 需要可核验引用，未生成报告时为 null；
   * 此时回落到 v3（对不可计算的维度跳过并重新归一），并在账本里注明来源。
   */
  function qualityScoreOf(task) {
    try {
      const v2 = buildQuality(task)?.overall?.score;
      if (typeof v2 === "number") return { score: v2, basis: "quality-v2" };
      const v3 = buildQualityV3({ task, report: task.report || null, traces: null, sections: null })?.score;
      if (typeof v3 === "number") return { score: v3, basis: "quality-v3" };
      return { score: null, basis: "unavailable" };
    } catch {
      return { score: null, basis: "unavailable" };
    }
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
      if (!canCall(current) || deadlinePassed()) break;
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
    current.sourceAssessment = computeSourceAssessment(current);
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
    const { checks } = await unifyReportEvidence({ report, sources, contentStore, now: () => Date.now() });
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
          claim: usableAnalysisText(summary.main_point) || usableAnalysisText(summary.topic) || source.title || "",
          supportingSourceIds: [source.id],
          opposingSourceIds: [],
          excerpt: String(source.snippet || "").slice(0, 300),
          type: "opinion",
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
      references: sources.map((source) => {
        const analysis = analyses[source.id]?.analysis || {};
        const summary = analysis.summary || {};
        const claim = usableAnalysisText(summary.main_point) || usableAnalysisText(summary.topic) || source.title || "";
        return {
          sourceId: source.id,
          title: source.title,
          url: source.url,
          author: source.author || "",
          contentStatus: source.contentStatus || "SUMMARY_ONLY",
          // 引用与证据使用同一段真实摘录，避免“证据已验证、引用却是空摘录”的假矛盾。
          excerpt: claim && source.snippet ? String(source.snippet).slice(0, 300) : "",
        };
      }),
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
          claims: Object.values(preExploration.argumentAnalysis?.claims || {}).slice(0, 16),
          conflicts: (preExploration.argumentAnalysis?.conflicts || []).slice(0, 8),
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
    const sourcesById = new Map(sources.map((source) => [String(source.id || ""), source]));
    syncEvidenceChain({ chain: exploration.evidenceChain, index: report.evidenceIndex || {}, sourcesById });
    exploration.relations = mapRelationEvidenceIds({ relations: exploration.relations, chain: exploration.evidenceChain });
    report.viewpoints = exploration.viewpoints;
    report.viewpointRelations = exploration.relations;
    report.argumentAnalysis = exploration.argumentAnalysis;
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
    current.argumentAnalysis = exploration.argumentAnalysis;
    current.evidenceChain = exploration.evidenceChain;
    current.evidenceStats = exploration.evidenceStats;
    current.gaps = exploration.gaps;
    current.evidenceMatrix = Array.isArray(report.evidence) ? report.evidence : [];
    current.quality = qualityOf({ ...current, report });
    const traces = buildClaimTraces({ report, task: { ...current, report } });
    report.traceability = traces;
    const qualityV3 = buildQualityV3({ task: { ...current, report }, report, traces, sections: null });
    report.quality = { ...(report.quality || {}), v3: qualityV3 };
    const sections = buildReportSections(report, { task: { ...current, report }, traces, quality: report.quality });
    report.sections = sections;
    report.partialReasons = buildPartialReasons({ ...current, report }, report);
    if (report.partialReasons.highestSeverity === "high") report.partial = true;
    report.quality = {
      ...(report.quality || {}),
      v3: capQualityGrade(
        buildQualityV3({ task: { ...current, report }, report, traces, sections }),
        { partialSeverity: report.partialReasons?.highestSeverity },
      ),
    };
    // 质量 V3 依赖章节覆盖度，章节又需要展示最终等级：用最终 V3 重建一次，避免章节里残留 V2 标签。
    const finalSections = buildReportSections(report, { task: { ...current, report }, traces, quality: report.quality });
    report.sections = finalSections;
    current.quality.v3 = report.quality.v3;
    current.quality.grade = report.quality.v3.grade;
    current.traceability = traces;
    current.reportSections = finalSections;
    current.partialReasons = report.partialReasons;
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

  let deadlineAt = 0;
  const deadlinePassed = () => deadlineAt > 0 && Date.now() > deadlineAt;

  async function run(id, { signal } = {}) {
    if (running.has(id)) {
      throw new ResearchError("RESEARCH_ALREADY_RUNNING", "研究任务正在执行", { status: 409 });
    }
    running.set(id, true);
    const runStartedAt = Date.now();
    deadlineAt = maxTaskMs > 0 ? runStartedAt + maxTaskMs : 0;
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
      let budgetStopped = false;
      for (const planned of task.explorationPlan) {
        // 时间预算在步骤之间强制生效，而不是等到全部步骤跑完才贴标签。
        if (deadlinePassed()) break;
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
          // 预算判断以任务状态为准：工具层错误可能被包装，错误码不可依赖。
          const afterFailure = await get(id);
          if (error.code === "RESEARCH_BUDGET_EXHAUSTED" || !canCall(afterFailure)) {
            budgetStopped = true;
            break;
          }
        }
      }
      task = await get(id);
      if (["paused", "cancelled", "failed"].includes(task.status)) return task;
      if (!budgetStopped && maxTaskMs && Date.now() - runStartedAt > maxTaskMs) {
        task = await save(task, {
          completion: "partial",
          stopReason: "研究超出时间预算",
          adaptiveStopReason: "timeout",
          warnings: [...task.warnings, "研究超过本次时间预算，按部分完成结束。"],
        });
      }
      // 不论预算是在搜索、分析还是报告阶段被打满，都以任务状态为准记录一次停止原因。
      if (budgetStopped || !canCall(task)) {
        budgetStopped = true;
        // 预算耗尽必须留下来源与停止原因，不能被后续逻辑描述成“研究完成”。
        task = await save(task, {
          status: task.status,
          completion: "partial",
          cancelReason: "",
          stopReason: "研究工具调用达到本次预算",
          adaptiveStopReason: "budget_exhausted",
          warnings: [...task.warnings, "工具调用预算耗尽，研究按部分完成结束。"],
        });
      }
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

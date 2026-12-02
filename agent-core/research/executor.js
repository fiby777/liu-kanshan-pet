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
import { buildDeterministicReferences } from "./report-references.js";
import { bindViewpointEvidence } from "../exploration/evidence-binding.js";
import { analyzeSource } from "../exploration/source-insight.js";
import { detectGaps, isUsableQuery, topicOf } from "../exploration/gaps.js";
import { buildArgumentAnalysis } from "../exploration/arguments.js";
import { classifyResearchType, sourcePlanFor } from "../exploration/research-types.js";
import { assessSources, normalizeSourceMeta } from "../exploration/source-quality.js";
import { normalizeGap } from "../exploration/schema.js";
import { ADAPTIVE_LIMITS, decideAfterRound, evaluateRound, judgePositiveEffect, planAdaptiveRound } from "../exploration/adaptive.js";
import { buildQuality, buildQualityV3, capQualityGrade } from "../exploration/quality.js";
import { classifySource, classifySourceType, sourceTypeLabel, sourcePreferenceForGap, planSourceRound, summarizeSourceStats } from "../exploration/sources.js";
import { buildWebQueries } from "../exploration/query-templates.js";
import { mapRelationEvidenceIds, normalizeExcerpt, normalizeForCompare, syncEvidenceChain, unifyReportEvidence } from "./evidence-verify.js";
import { buildClaimTraces } from "./claim-trace.js";
import { buildPartialReasons, buildReportSections } from "./report-sections.js";
import { outcomeOfReason, recordLinkDiscovery, recordSearch, recordSourceOutcome } from "./source-stats.js";

import { identityFieldsOf } from "./source-identity.js";
import { discoverDeepLinks, DEEP_LINK_VERSION } from "../web/deep-link-discovery.js";
import { takeCachedHtml } from "../web/fetch.js";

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

// P1.6-C P1：重定向可能让两条搜索结果落到同一页面；去重必须以最终 URL 为准。
export function normalizeSourceUrl(value) {
  try {
    const url = new URL(String(value || ""));
    url.hash = "";
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return `${host}${path}${url.search}`;
  } catch {
    return "";
  }
}

const PRIMARY_SOURCE_TYPES = new Set(["technology", "product", "commodity", "academic"]);

// P1.6-C P1：语言根路径（/zh-cn、/en、/zh …）同样是站点首页，不能因为多了一段就当成文章。
// 只有“唯一的语言段”才算首页；/en/docs/latest/api/ 这类深链必须保持深层页面。
const LOCALE_ROOTS = new Set([
  "zh", "zh-cn", "zh-hans", "zh-hant", "zh-tw", "zh-hk", "zh-sg",
  "en", "en-us", "en-gb", "en-au", "en-ca",
  "ja", "ja-jp", "ko", "ko-kr", "de", "de-de", "fr", "fr-fr",
  "es", "es-es", "pt", "pt-br", "ru", "ru-ru", "it", "it-it", "nl", "pl", "tr",
]);

export function isHomepageUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (!segments.length) return true;
    if (segments.length === 1) {
      const only = segments[0].toLowerCase();
      if (/^index\.html?$/.test(only) || only === "default.html") return true;
      if (LOCALE_ROOTS.has(only)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 研究类型需要一手来源时，把整句研究问题压缩成“主题 + 官方文档”这类可检索的短词，
 * 避免搜索引擎把长问句匹配到门户首页。仅用于 Web 检索。
 */
export function shapeInitialWebQuery(query, task, options = {}) {
  const text = String(query || "");
  const type = String(task?.researchType?.type || "");
  const preferredSource = String(options?.preferredSource || "");
  // 类型缺失时，只要缺口本身偏好 Web 也要整形（真实任务曾因类型读取时点为 null 而失效）。
  // Web 检索一律不用整句长问句：长问句会被搜索引擎匹配到门户首页或聚合站。
  // 主题不可得时才保留原查询。
  void PRIMARY_SOURCE_TYPES; void type; void preferredSource;
  if (text.length <= 12) return text;
  const topic = topicOf(task?.topic || task?.researchType?.topic || "", task?.researchType || {});
  if (!topic) return text;
  // Stage 41：按研究类型选择“更可能命中一手来源”的查询模板（官方文档 / 仓库 / 论文 / 规范）。
  const [first] = buildWebQueries({ topic, query: text, researchType: task?.researchType || {}, limit: 1 });
  return first?.query || (type === "academic" ? `${topic} 论文 原文` : `${topic} 官方 文档`);
}

/**
 * Web 检索用整句研究问题时，搜索引擎常返回门户首页或聚合站；
 * 存在“缺一手来源”缺口时改用该缺口给出的短检索词（主题 + 官方文档）。
 */
export function shapeAdaptiveQuery(query, provider, gaps = []) {
  const text = String(query || "");
  if (provider !== "web" || text.length <= 30) return text;
  const primaryGap = (gaps || []).find((gap) => gap.type === "missing_primary_source" || gap.type === "missing_source");
  const candidate = primaryGap?.queryCandidates?.[0];
  return candidate ? String(candidate) : text;
}

const EXCERPT_MAX_CHARS = 300;
const SNIPPET_NEEDLE_CHARS = 40;

/** 在正文中定位候选摘录，只返回正文里真实存在的连续片段；定位不到就返回空。 */
export function locateSnippetInBody(body, snippet, maxChars = EXCERPT_MAX_CHARS) {
  const haystack = String(body || "");
  const needleRaw = String(snippet || "").trim().slice(0, SNIPPET_NEEDLE_CHARS);
  if (!haystack || !needleRaw) return "";
  const direct = haystack.indexOf(needleRaw);
  if (direct >= 0) return haystack.slice(direct, direct + maxChars).trim();
  const squash = (value) => normalizeForCompare(value).replace(/\s+/g, "");
  const candidates = [];
  for (const size of [SNIPPET_NEEDLE_CHARS, 24, 16]) {
    const part = squash(needleRaw.slice(0, size));
    if (part.length >= 8 && !candidates.includes(part)) candidates.push(part);
  }
  if (!candidates.length) return "";
  const lines = haystack.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    if (line.length > 1200) continue;
    const squashed = squash(line);
    if (candidates.some((part) => squashed.includes(part))) return line.slice(0, maxChars);
  }
  const windowSize = Math.min(600, haystack.length);
  const step = Math.max(40, Math.floor(windowSize / 12));
  for (let start = 0; start + 1 < haystack.length; start += step) {
    const window = haystack.slice(start, start + windowSize);
    const squashed = squash(window);
    if (candidates.some((part) => squashed.includes(part))) return window.trim().slice(0, maxChars);
  }
  return "";
}

/** 从正文里挑一句与主张最相关的真实句子；相关度不足返回空（宁缺毋滥）。 */
export function bestBodySentence(body, claim, { minScore = 0.35, maxChars = 300 } = {}) {
  const haystack = String(body || "");
  const target = String(claim || "").trim();
  if (!haystack || !target) return "";
  const bigrams = (value) => {
    const text = normalizeForCompare(value).replace(/\s+/g, "");
    const set = new Set();
    for (let i = 0; i + 1 < text.length; i += 1) set.add(text.slice(i, i + 2));
    return set;
  };
  const want = bigrams(target);
  if (!want.size) return "";
  const sentences = haystack
    .split(/(?<=[。！？!?；;\n])/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 20 && line.length <= 600);
  let best = "";
  let bestScore = 0;
  for (const sentence of sentences) {
    const have = bigrams(sentence);
    if (!have.size) continue;
    let hit = 0;
    for (const gram of want) if (have.has(gram)) hit += 1;
    const score = hit / want.size;
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  return bestScore >= minScore ? best.slice(0, maxChars) : "";
}

/**
 * 阶段四十七：外部状态优先。
 * 运行中的步骤用内存快照写盘，若用户在此期间暂停/取消/任务被中断，
 * 快照里的 searching/analyzing 不允许覆盖磁盘上的新状态。
 */
export const FROZEN_STATUSES = Object.freeze(["paused", "cancelled", "interrupted"]);

export function preserveFrozenStatus(stored, next = {}) {
  if (!stored || !FROZEN_STATUSES.includes(stored.status)) return {};
  if (FROZEN_STATUSES.includes(next.status)) return {};
  const patch = {
    status: stored.status,
    currentStage: stored.currentStage || stored.status,
  };
  if (stored.stopReason) patch.stopReason = stored.stopReason;
  if (stored.pausedAt) patch.pausedAt = stored.pausedAt;
  if (stored.checkpoint) patch.checkpoint = stored.checkpoint;
  return patch;
}

export function createResearchExecutor({
  store,
  tools,
  contentStore = null,
  events = null,
  logger = console,
  now = () => new Date(),
  maxToolCalls = 64,
  maxSources = 50,
  maxSearchCount = 3,
  adaptive = false,
  initialWebSearch = adaptive,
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
    // 阶段四十七：运行中的步骤用的是“开始时的任务快照”，如果用户在这期间暂停/取消/被中断，
    // 快照里的 searching/analyzing 会把磁盘上的新状态覆盖掉。保存前读一次真实状态，
    // 外部状态优先，避免“点了暂停但任务继续跑”。
    if (!FROZEN_STATUSES.includes(next.status)) {
      const stored = await store.load(next.taskId).catch(() => null);
      if (stored) Object.assign(next, preserveFrozenStatus(stored, next));
    }
    await store.save(next);
    return next;
  }

  function progressOf(task) {
    const plan = Array.isArray(task?.explorationPlan) ? task.explorationPlan : [];
    const completed = plan.filter((step) => ["completed", "skipped"].includes(step.status)).length;
    return { completed, total: plan.length };
  }

  function emit(task, eventType, extra = {}) {
    if (!events || typeof events.append !== "function") return null;
    try {
      return events.append({
        taskId: task.taskId,
        eventType,
        taskStatus: extra.taskStatus || task.status,
        stepId: extra.stepId || "",
        stepStatus: extra.stepStatus || "",
        progress: progressOf(task),
        message: extra.message || "",
      });
    } catch (error) {
      logger?.warn?.("研究事件写入失败", { taskId: task.taskId, message: error?.message || "" });
      return null;
    }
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

  // P1.5-A：自适应研究为 Web 来源预留配额，避免知乎先用满总上限后 Web 结果被静默丢弃。
  // 非 adaptive 任务不预留，行为与旧版一致。
  function reserveWebSlots(limit) {
    if (!initialWebSearch) return 0;
    if (Number(limit) < 4) return 0;
    // Stage 41：一手来源优先级提升，Web 预留随总上限按一半分配（上限 4），
    // 避免知乎先把 6 个槽位占掉 4 个、Web 只剩 2 个。
    return Math.min(4, Math.max(1, Math.ceil(Number(limit) / 2)));
  }

  // 可被 Web 替换的“低价值”来源：仅摘要、无正文引用、且形态是首页/导航/词典或来源类型未知/商业。
  function isEvictableSource(source) {
    if (!source) return false;
    if (source.contentStatus !== "SUMMARY_ONLY") return false;
    if (source.contentRef) return false;
    if (source.evidenceEligible === true) return false;
    // 仅摘要、没有正文引用、且未被判为可作证据：这类来源对“逐字引用”没有贡献，
    // 让位给 Web 全文的收益高于保留它（首页快照尤其如此）。
    return true;
  }

  // 阶段四十五 P1：Web 检索已真实尝试但没有任何 Web 来源时，不再为 Web 预留槽位，
  // 否则任务会停在“知乎 2 条”这种明显偏少的状态（真实任务 acceptedSourceCount=2）。
  function webSlotsUnused(task, list) {
    const webCount = list.filter((source) => (source.sourceProvider || "zhihu") === "web").length;
    if (webCount > 0) return false;
    const accepted = Number(task.sourceStats?.acceptedByProvider?.web || 0);
    if (accepted > 0) return false;
    const attempts = Array.isArray(task.searchAttempts) ? task.searchAttempts : [];
    const webTried = attempts.some((row) => row?.provider === "web");
    return webTried || Number(task.sourceStats?.webSearches || 0) > 0;
  }

  function sourceLimitOf(task) {
    return Math.min(maxSources, Math.max(3, Number(task.sourceLimit) || 40));
  }

  function acquisitionMetrics() {
    return { rejectedByQuota: 0, added: 0, webSearches: 0, zhihuSearches: 0, webFailed: 0, replacedSources: 0 };
  }

  async function addSources(task, items, subQuestionId, provider = "zhihu", metrics = null) {
    const next = [...(task.sources || [])];
    const sourceLimit = sourceLimitOf(task);
    const reserved = provider === "zhihu" && !webSlotsUnused(task, next) ? reserveWebSlots(sourceLimit) : 0;
    const providerLimit = provider === "zhihu" ? Math.max(1, sourceLimit - reserved) : sourceLimit;
    for (const item of items) {
      const url = String(item?.url || "").trim();
      if (!url) continue;
      // 已知 URL 判定要包含“首页快照地址”和“原始搜索地址”：
      // 深链采纳后来源 URL 已换成深链，如果只比对 source.url，后续轮次会把同一个首页再收一遍。
      const urlKey = normalizeSourceUrl(url);
      const known = next.some((source) => source.url === url
        || source.originalUrl === url
        || source.homepage?.url === url
        || (urlKey && [source.url, source.originalUrl, source.homepage?.url]
          .some((row) => row && normalizeSourceUrl(row) === urlKey)));
      if (!known && next.length >= sourceLimit) {
        // Stage 41：总配额已满时，Web 来源可以替换一条“仅摘要且无正文”的低价值来源，
        // 让一手全文有机会进入；不替换有正文/已判 evidenceEligible 的来源，也不跨 provider 抢槽。
        const evictIndex = provider === "web" ? next.findIndex(isEvictableSource) : -1;
        if (evictIndex === -1) {
          if (metrics) metrics.rejectedByQuota += 1;
          break;
        }
        next.splice(evictIndex, 1);
        if (metrics) metrics.replacedSources = (metrics.replacedSources || 0) + 1;
      }
      // 知乎只写到“总上限 - Web 预留”，其余槽位留给 Web；已存在的 URL 仍允许升级内容。
      // 限额要按 provider 自己的来源数算：Web 先入库时，总来源数已经变化，
      // 用总数判断会把本 provider 还没用完的槽位误判为已满（真实运行里曾因此丢掉全部知乎来源）。
      const providerCount = next.filter((source) => (source.sourceProvider || "zhihu") === provider).length;
      if (!known && providerCount >= providerLimit) {
        if (metrics) metrics.rejectedByQuota += 1;
        continue;
      }
      const status = contentStatusOf(item);
      const resolvedProvider = item.sourceProvider || provider;
      const classified = classifySource({ url, provider: resolvedProvider, contentType: item.contentType, contentKind: item.contentKind });
      const resolvedType = item.sourceType || classified.sourceType;
      const resolvedTypeEvidence = item.sourceTypeEvidence || (item.sourceType ? "item" : classified.sourceTypeEvidence);
      const resolvedLabel = item.sourceTypeLabel || sourceTypeLabel(resolvedType);
      const persisted = await persistSourceContent(item, status);
      const contentHash = String(item.contentHash || persisted.contentHash || "");
      // 同一页面的其它身份（深链来源的首页快照、原始搜索地址）也算已存在，不能再 push 一条。
      const existing = next.find((source) => source.url === url
        || source.originalUrl === url
        || source.homepage?.url === url
        || (urlKey && [source.url, source.originalUrl, source.homepage?.url]
          .some((row) => row && normalizeSourceUrl(row) === urlKey)));
      if (existing) {
        const oldRank = CONTENT_STATUS_RANK[existing.contentStatus] || 0;
        const newRank = CONTENT_STATUS_RANK[status] || 0;
        // 站点首页已按摘要处理，后续检索结果不得把它“升级”回全文。
        const shouldUpgrade = existing.pageKind !== "homepage"
          && (newRank > oldRank || (!existing.contentRef && persisted.contentRef));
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
        if (!existing.canonicalSourceId && !existing.deepLinkUrl) {
          Object.assign(existing, identityFieldsOf({ url: existing.finalUrl || existing.url }));
        }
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
        sourceTypeEvidence: resolvedTypeEvidence,
        pageKind: resolvedProvider === "web" && isHomepageUrl(url) ? "homepage" : "page",
        // P1.6-E-C：来源身份新轨（旁挂）。只写新字段，绝不改写 id。
        ...identityFieldsOf({ url }),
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
      if (metrics) metrics.added += 1;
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
    const preference = initialWebSearch
      ? sourcePreferenceForGap({ description: step.objective, queryCandidates: [step.searchQuery] }, current.researchType || {})
      : { preferredSource: "zhihu" };
    // P1：来源偏好全判成知乎时（例如“产品/经验”类问题的候选词都像社区问题），首轮仍要
    // 至少走一次 Web，否则整项研究的证据全部来自摘要型来源，引用校验必然不可验证。
    // 只在“从未执行过 Web 检索且尚未开始检索”时触发一次，失败照常记录，不影响后续轮次。
    const webAttempted = (current.searchAttempts || []).some((row) => row.provider === "web");
    const alreadyMixed = ["web", "mixed", "any"].includes(preference.preferredSource);
    const webBootstrap = initialWebSearch && !alreadyMixed && !webAttempted && (current.searchAttempts || []).length === 0;
    const webAllowed = initialWebSearch && (webBootstrap || ["web", "mixed", "any"].includes(preference.preferredSource));
    const webFirst = webAllowed && (webBootstrap || preference.preferredSource === "web");
    const attempts = [];
    const metrics = acquisitionMetrics();

    const runWeb = async (reason) => {
      if (!canCall(current)) return;
      if ((current.sources || []).some((source) => source.sourceProvider === "web")) return;
      let webQuery = step.searchQuery;
      try {
        webQuery = shapeInitialWebQuery(step.searchQuery, current, { preferredSource: preference.preferredSource });
        // Stage 41：首条模板查询没有新增来源时，再试一条“下一优先”候选（仓库/论文/规范），
        // 上限 2 条、仍受工具预算约束；通用兜底查询留在候选队尾。
        const topic = topicOf(current.topic || current.originalQuery || "", current.researchType || {});
        const candidates = buildWebQueries({ topic, query: step.searchQuery, researchType: current.researchType || {}, limit: 3 })
          .map((row) => row.query)
          .filter(Boolean);
        const queue = [];
        for (const candidate of [webQuery, ...candidates]) {
          if (!candidate) continue;
          if (queue.some((row) => row.toLowerCase() === candidate.toLowerCase())) continue;
          queue.push(candidate);
          if (queue.length >= 2) break;
        }
        outer: for (const query of queue) {
          // 同一查询失败后允许再试一次（网络抖动），仍失败才换下一优先候选。
          for (let tryIndex = 0; tryIndex < 2; tryIndex += 1) {
            if (!canCall(current)) break outer;
            // 整形后同一主题的 Web 查询在每个步骤都一样，重复请求只会拿到同一批结果；
            // 成功过一次就不必再搜，失败最多重试一次（避免一次网络抖动把整条 Web 通道熔断）。
            const prior = (current.searchAttempts || []).filter((row) => row.provider === "web" && String(row.query || "") === String(query || ""));
            if (prior.length && (prior.some((row) => !row.failed) || prior.length >= 2)) break;
            metrics.webSearches += 1;
            let web = null;
            try {
              web = await callTool(current, "web_search", { query, limit: maxSearchCount }, signal);
            } catch (error) {
              metrics.webFailed += 1;
              attempts.push({
                provider: "web",
                query: String(query || "").slice(0, 80),
                returned: 0,
                added: 0,
                failed: true,
                error: String(error.message || "工具失败").slice(0, 120),
                reason,
              });
              continue;
            }
            const webItems = Array.isArray(web.items) ? web.items : [];
            const before = (current.sources || []).length;
            const quotaBefore = metrics.rejectedByQuota;
            current = await addSources(current, webItems, step.relatedSubQuestion, "web", metrics);
            const added = (current.sources || []).length - before;
            attempts.push({
              provider: "web",
              query: String(query || "").slice(0, 80),
              returned: webItems.length,
              added,
              failed: false,
              relevanceRejected: Number(web.rejectedByRelevance) || 0,
              quotaRejected: metrics.rejectedByQuota - quotaBefore,
              reason,
            });
            if (added > 0) break outer;
            break;
          }
        }
        if (metrics.webFailed > 0 && !(current.sources || []).some((source) => source.sourceProvider === "web")) {
          current.warnings = [...current.warnings, "Web 初始检索失败：工具或网络错误（已按候选顺序重试）。"];
        }
      } catch (error) {
        metrics.webFailed += 1;
        attempts.push({
          provider: "web",
          query: String(webQuery || "").slice(0, 80),
          returned: 0,
          added: 0,
          failed: true,
          error: String(error.message || "工具失败").slice(0, 120),
          reason,
        });
        current.warnings = [...current.warnings, "Web 初始检索失败：" + (error.message || "工具失败")];
      }
    };

    const runZhihu = async () => {
      if (!canCall(current)) return [];
      metrics.zhihuSearches += 1;
      let data = null;
      try {
        data = await callTool(current, "zhihu_search", {
          query: step.searchQuery,
          count: maxSearchCount,
        }, signal);
      } catch (error) {
        // 检索失败也要留痕：先计入统计与 attempt，再把错误交给上层（不能把失败吞成“没搜到”）。
        attempts.push({ provider: "zhihu", query: String(step.searchQuery || "").slice(0, 80), returned: 0, added: 0, failed: true, error: String(error.message || "工具失败").slice(0, 120) });
        let stats = current.sourceStats || null;
        for (const attempt of attempts) stats = recordSearch(stats, { ...attempt, phase: "initial" });
        current.sourceStats = stats;
        current.searchAttempts = [...(current.searchAttempts || []), ...attempts].slice(-50);
        // 失败也要落盘，否则任务文件里看不到这次失败检索。
        current = await save(current);
        throw error;
      }
      const items = Array.isArray(data.items) ? data.items : [];
      const before = (current.sources || []).length;
      const quotaBefore = metrics.rejectedByQuota;
      current = await addSources(current, items, step.relatedSubQuestion, "zhihu", metrics);
      attempts.push({
        provider: "zhihu",
        query: String(step.searchQuery || "").slice(0, 80),
        returned: items.length,
        added: (current.sources || []).length - before,
        failed: false,
        relevanceRejected: 0,
        quotaRejected: metrics.rejectedByQuota - quotaBefore,
      });
      return items;
    };

    // P1.6-B1：查询不可用时不存在“可执行的检索”，既不搜 Web 也不搜知乎，
    // 也不能记成搜索失败（那是工具/网络问题），而是显式的 query_unavailable。
    const queryUsable = isUsableQuery(step.searchQuery);
    let items = [];
    if (!queryUsable) {
      attempts.push({ provider: "none", query: String(step.searchQuery || "").slice(0, 80), returned: 0, added: 0, failed: false, queryUnavailable: true, reason: "query_unavailable" });
    } else {
      // 偏好 Web 缺口时先搜 Web 再补知乎；混合/任意偏好保持知乎优先并依赖预留槽位。
      if (webFirst) await runWeb("web_first");
      items = await runZhihu();
    }
    // 暂停/取消必须在这里生效，避免继续追加 Web 检索或覆盖状态。
    const stopped = await stopIfRequested(current);
    if (stopped) return stopped;
    if (queryUsable && !webFirst && webAllowed) await runWeb("after_zhihu");

    // 初始检索的统计：逐条 attempt 计入同一份任务级统计（phase=initial），不覆盖已有累计。
    let stats = current.sourceStats || null;
    for (const attempt of attempts) {
      stats = recordSearch(stats, { ...attempt, phase: "initial" });
    }
    current.sourceStats = stats;
    current.searchAttempts = [...(current.searchAttempts || []), ...attempts].slice(-50);
    current = markStep(current, step.stepId, { status: "completed" });
    if (!queryUsable) {
      current.queryUnavailable = (current.queryUnavailable || 0) + 1;
      current.warnings = [...current.warnings, "检索查询不可用：缺口缺少可具体检索的问题，已跳过搜索（不计为失败）。"];
    } else if (!items.length) {
      current.warnings = [...current.warnings, "检索无结果：" + step.searchQuery.slice(0, 80)];
    }
    return save(current);
  }

  /**
   * P1.6-B3：给来源打上内容形态、主题相关性与“能否用于证据分析”的标记。
   * 只做标记，不改正文；旧任务缺这些字段时读侧按“未评估”处理。
   */
  function applySourceInsight(current, source, body) {
    const insight = analyzeSource({
      url: source.url,
      title: source.title,
      content: body || "",
      contentStatus: source.contentStatus || "",
      sourceType: source.sourceType || "unknown",
      topic: current.topic || current.originalQuery || "",
      question: current.originalQuery || "",
    });
    source.contentKind = insight.contentKind;
    source.contentKindLabel = insight.contentKindLabel;
    source.contentKindConfidence = insight.contentKindConfidence;
    source.relevance = {
      version: insight.relevance.version,
      verdict: insight.relevance.verdict,
      score: insight.relevance.score,
      reason: insight.relevance.reason,
      titleCoverage: Math.round((insight.relevance.layers?.title?.coverage || 0) * 100) / 100,
      bodyCoverage: Math.round((insight.relevance.layers?.body?.coverage || 0) * 100) / 100,
    };
    source.evidenceEligible = body ? insight.evidenceEligible : false;
    source.ineligibilityReason = body ? insight.eligibilityReason : "content_unavailable";
    source.quoteEligible = body ? insight.quoteEligible : false;
    source.citationAllowed = body ? insight.citationAllowed : false;
    source.citationReason = body ? insight.citationReason : "content_unavailable";
    return insight;
  }

  /**
   * P1.6-C P0：首页已抓取到的 HTML 里找同域深链，最多抓 2 条。
   * 只有通过现有 analyzeSource 资格检查的深链才替换来源记录；
   * 首页本身降为 SUMMARY_ONLY 快照，保留在 source.homepage 里，不参与证据。
   * 不重复抓首页（HTML 来自 fetch 层缓存），不增加搜索槽位，抓取计入工具预算。
   */
  async function tryDeepLink(task, source) {
    const outcome = { task, body: "", sourceId: source.id };
    if (source.discovery?.attempted) return outcome;
    const discovered = {
      version: DEEP_LINK_VERSION,
      attempted: true,
      homepageUrl: source.url,
      candidateCount: 0,
      fetchedCount: 0,
      acceptedUrl: "",
      reason: "",
      rejected: [],
    };
    const finish = async (reason, counts = {}) => {
      discovered.reason = discovered.reason || reason;
      source.discovery = discovered;
      task.sourceStats = recordLinkDiscovery(task.sourceStats, {
        attempted: 1,
        candidates: discovered.candidateCount,
        fetched: discovered.fetchedCount,
        accepted: counts.accepted ? 1 : 0,
        rejected: discovered.rejected.length,
        failed: counts.failed || 0,
      });
      outcome.task = await save(task);
      return outcome;
    };
    const html = takeCachedHtml(source.url) || takeCachedHtml(source.originalUrl || "");
    if (!html) return finish("html_unavailable");
    const result = discoverDeepLinks(html, source.url, { limit: 2 });
    discovered.candidateCount = result.top.length;
    if (!result.top.length) return finish("no_same_site_deep_link");
    let failed = 0;
    for (const candidate of result.top) {
      if (!canCall(task) || deadlinePassed()) return finish("budget_exhausted", { failed });
      discovered.fetchedCount += 1;
      try {
        const data = await callTool(task, "web_fetch", { url: candidate.candidateUrl });
        const item = (data.items && data.items[0]) ? data.items[0] : data;
        const deepBody = String(item && item.content || "").trim();
        if (!deepBody) {
          discovered.rejected.push({ url: candidate.candidateUrl, reason: "empty_body" });
          continue;
        }
        const finalUrl = String(item.finalUrl || item.url || candidate.candidateUrl);
        const probeTitle = String(item.title || candidate.anchorText || "").slice(0, 200);
        const insight = analyzeSource({
          url: finalUrl,
          title: probeTitle,
          content: deepBody,
          contentStatus: "FULL_TEXT",
          sourceType: source.sourceType || "unknown",
          topic: task.topic || task.originalQuery || "",
          question: task.originalQuery || "",
        });
        if (!insight.evidenceEligible) {
          discovered.rejected.push({ url: finalUrl, reason: insight.eligibilityReason || "not_eligible" });
          continue;
        }
        // 采纳：来源记录改指向深链，首页快照留在 homepage 字段里，不重复计一条来源。
        source.originalUrl = source.originalUrl || discovered.homepageUrl;
        source.url = finalUrl;
        source.finalUrl = finalUrl;
        if (Array.isArray(item.redirectChain) && item.redirectChain.length) source.redirectChain = item.redirectChain.slice(0, 5);
        source.title = probeTitle || source.title;
        source.snippet = deepBody.slice(0, 300);
        source.contentStatus = "FULL_TEXT";
        source.availability = "full";
        source.textScope = "page";
        source.extractionMethod = "html_to_text";
        source.contentLength = deepBody.length;
        source.isTruncated = false;
        source.pageKind = "page";
        // P1.6-E-C：深链采纳后身份跟随真实内容页；历史 id 保持不变，首页快照仍在 homepage。
        source.deepLinkUrl = finalUrl;
        Object.assign(source, identityFieldsOf({ url: finalUrl, finalUrl, deepLinkUrl: finalUrl }));
        Object.assign(source, (() => {
          const next = classifySource({ url: finalUrl, provider: "web", contentType: item.contentType, contentKind: item.contentKind });
          return { sourceType: next.sourceType, sourceTypeEvidence: next.sourceTypeEvidence };
        })());
        source.sourceTypeLabel = sourceTypeLabel(source.sourceType);
        const persisted = await persistSourceContent(
          { ...item, url: finalUrl, title: source.title, contentOrigin: "web_fetch", isTruncated: false },
          "FULL_TEXT",
        );
        source.contentRef = persisted.contentRef || "";
        source.contentHash = persisted.contentHash || "";
        discovered.acceptedUrl = finalUrl;
        discovered.reason = "deep_link_adopted";
        task.warnings = [...(task.warnings || []), `站点首页已解析出可用的同域深链：${finalUrl.slice(0, 120)}`];
        const finished = await finish("deep_link_adopted", { accepted: true, failed });
        finished.body = deepBody;
        return finished;
      } catch (error) {
        failed += 1;
        discovered.rejected.push({ url: candidate.candidateUrl, reason: String(error?.message || "fetch_failed").slice(0, 60) });
      }
    }
    return finish("no_eligible_deep_link", { failed });
  }

  async function sourceText(current, source) {
    if (source.contentRef && contentStore && typeof contentStore.get === "function") {
      const saved = await contentStore.get(source.contentRef);
      if (saved && saved.content) {
        const cachedBody = String(saved.content);
        applySourceInsight(current, source, cachedBody);
        return { body: cachedBody, origin: saved.origin || source.contentOrigin || "page_dom" };
      }
    }
    if (!source.url) return { body: "", origin: "" };
    if (source.sourceProvider === "web") {
      try {
        const data = await callTool(current, "web_fetch", { url: source.url });
        const item = data.items && data.items[0] ? data.items[0] : data;
        const body = String(item && (item.content || item.summary) || "").trim();
        // P1.6-C P1：HTTP 重定向后的最终 URL 才是这份正文的真实地址。
        // 保留 originalUrl 追溯搜索来源，但首页识别、来源类型、去重都以最终 URL 为准。
        const finalUrl = String(item?.finalUrl || item?.url || "").trim();
        if (finalUrl && finalUrl !== source.url && /^https?:\/\//i.test(finalUrl)) {
          source.originalUrl = source.originalUrl || source.url;
          source.url = finalUrl;
          source.finalUrl = finalUrl;
          if (Array.isArray(item.redirectChain) && item.redirectChain.length) {
            source.redirectChain = item.redirectChain.slice(0, 5);
          }
          Object.assign(source, (() => {
          const next = classifySource({ url: finalUrl, provider: "web", contentType: item.contentType, contentKind: item.contentKind });
          return { sourceType: next.sourceType, sourceTypeEvidence: next.sourceTypeEvidence };
        })());
          source.sourceTypeLabel = sourceTypeLabel(source.sourceType);
          source.pageKind = isHomepageUrl(finalUrl) ? "homepage" : "page";
        }
        if (!body) return { body: "", origin: "" };
        if (isHomepageUrl(source.url)) {
          // 首页正文通常是导航与推广文案，不能当成文章正文参与分析。
          const snippet = String(source.snippet || "").trim();
          const homepageBody = snippet || body.slice(0, 500);
          const persistedHome = await persistSourceContent({ ...item, content: homepageBody, url: source.url, title: source.title, contentOrigin: "web_fetch", isTruncated: false }, "SUMMARY_ONLY");
          // 首页快照只用于追溯，证据分析只看深链（若有）。
          source.homepage = {
            url: source.url,
            contentStatus: "SUMMARY_ONLY",
            textScope: "homepage",
            contentRef: persistedHome.contentRef || "",
            contentLength: homepageBody.length,
          };
          source.contentStatus = "SUMMARY_ONLY";
          source.availability = "summary";
          source.contentOrigin = "web_fetch";
          source.textScope = "homepage";
          source.extractionMethod = "homepage_snippet";
          source.contentLength = homepageBody.length;
          source.contentRef = persistedHome.contentRef || "";
          source.contentHash = persistedHome.contentHash || "";
          source.isTruncated = false;
          source.fullAttempted = true;
          source.pageKind = "homepage";
          if (!(current.warnings || []).some((row) => String(row).includes("站点首页"))) {
            current.warnings = [...(current.warnings || []), "部分 Web 来源指向站点首页，已按摘要处理，不作为全文证据。"];
          }
          // P1.6-C P0：首页不再直接结束，先尝试同域深链；采纳后来源记录指向深链。
          const deep = await tryDeepLink(current, source);
          current = deep.task;
          const fresh = (current.sources || []).find((row) => row.id === source.id) || source;
          if (deep.body) {
            applySourceInsight(current, fresh, deep.body);
            return { body: deep.body, origin: "web_fetch" };
          }
          applySourceInsight(current, fresh, homepageBody);
          return { body: homepageBody, origin: "web_fetch" };
        }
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
        applySourceInsight(current, source, body);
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
      applySourceInsight(current, source, body);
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
    // 抓取后才知道最终 URL：重定向/深链采纳可能让这条来源指向已经分析过的页面，
    // 此时不再调用模型，直接标记重复，避免同一页面被分析两次、计两次去向。
    const resolvedKey = normalizeSourceUrl(source.url);
    if (resolvedKey) {
      const twin = (current.sources || []).find((row) => row.id !== source.id
        && normalizeSourceUrl(row.url) === resolvedKey
        && ["done", "skipped"].includes((current.sourceAnalyses || {})[row.id]?.status));
      if (twin) {
        return { sourceId: source.id, status: "skipped", reason: "duplicate_url", analyzedChars: 0, analysis: null };
      }
    }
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
    // P1.7-C P0-2：把证据链里明确指向观点的证据回写到 viewpoint.evidenceIds，
    // 只用 supportsViewpoints + 同来源 + 已验证，不做文本相似度推断。
    const binding = bindViewpointEvidence({ viewpoints, evidenceChain: chain.evidence, sources });
    const boundViewpoints = binding.viewpoints;
    const relations = attachRelationEvidence(rawRelations, viewpoints, chain.evidence);
    const baseGaps = detectGaps({
      viewpoints: boundViewpoints,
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
    const argumentAnalysis = buildArgumentAnalysis({ viewpoints: boundViewpoints, analyses, evidence: chain.evidence, relations });
    return {
      researchType,
      viewpoints: boundViewpoints,
      relations,
      argumentAnalysis,
      evidenceChain: chain.evidence,
      evidenceRelations: chain.relations,
      evidenceGroups: chain.sourceGroups,
      evidenceStats: chain.stats,
      evidenceBinding: binding.stats,
      evidenceBindingDiagnostics: {
        invalidViewpointIds: binding.diagnostics.invalidViewpointIds,
        invalidEvidenceIds: binding.diagnostics.invalidEvidenceIds,
        rejectedLinks: binding.diagnostics.rejectedLinks.slice(0, 40),
      },
      gaps,
    };
  }

  async function adaptiveExplore(task, signal) {
    if (!adaptive) return task;
    let current = task;
    const history = Array.isArray(current.adaptiveRounds) ? [...current.adaptiveRounds] : [];
    // P1.7-C P0-1：初始检索真实执行过的查询（含整形后的 Web 查询）必须进入自适应去重集合，
    // 否则第 1 轮会把同一句话再搜一次。只取 searchAttempts 里出现过的 query，未执行的候选不参与。
    // Stage 41：只有“成功过”的查询才进入去重集合。全失败的查询允许自适应轮次再试一次
    // （网络抖动不等于这个问题已经被检索过），但仍受每查询重试上限与总预算约束。
    const initialQueries = [...new Set((current.searchAttempts || [])
      .filter((attempt) => !attempt?.failed)
      .map((attempt) => String(attempt?.query || "").trim())
      .filter(Boolean))];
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
        initialQueries,
        researchType: exploration.researchType,
        limits: ADAPTIVE_LIMITS,
        budget: { toolCalls: current.toolCalls || 0, maxToolCalls },
        elapsedMs: Date.now() - startedAt,
        maxElapsedMs: maxTaskMs,
        cancelled: Boolean(signal?.aborted),
      });
      if (plan.action !== "search") {
        // P1.7-C P0-1：把“为什么没有新查询”落到任务上，便于离线诊断（不含正文）。
        const duplicates = Array.isArray(plan.duplicates) ? plan.duplicates.slice(0, 10) : [];
        const warnings = duplicates.length
          ? [...(current.warnings || []), `自适应第 ${round + 1} 轮没有新的检索问题：${duplicates.length} 条候选与已执行查询近似重复。`].slice(-40)
          : current.warnings;
        current = await save(current, {
          adaptiveRound: round,
          adaptiveRounds: history,
          adaptiveStopReason: plan.reason,
          adaptiveDuplicates: duplicates,
          warnings,
          gaps: exploration.gaps,
          researchType: exploration.researchType,
        });
        break;
      }
      const record = {
        round: round + 1,
        webAddedBefore: (current.sources || []).filter((source) => source.sourceProvider === "web").length,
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
        const primary = entry.provider === "web" ? "web" : "zhihu";
        const query = shapeAdaptiveQuery(entry.query, primary, plan.gaps);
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
              ? await callTool(current, "web_search", { query, limit: 3 }, signal)
              : await callTool(current, "zhihu_search", { query, count: 3 }, signal);
            const knownUrls = new Set((current.sources || []).map((source) => source.url));
            const items = (data.items || []).map((item) => ({ ...item, sourceProvider: provider }));
            const roundMetrics = acquisitionMetrics();
            const quotaBefore = roundMetrics.rejectedByQuota;
            current = await addSources(current, items, "", provider, roundMetrics);
            record.rejectedByQuota = Number(record.rejectedByQuota || 0) + (roundMetrics.rejectedByQuota - quotaBefore);
            const after = (current.sources || []).filter((source) => !knownUrls.has(source.url));
            // 自适应轮次的检索同样计入任务级统计（phase=adaptive），不覆盖初始检索的计数。
            current.sourceStats = recordSearch(current.sourceStats, {
              phase: "adaptive",
              provider,
              returned: items.length,
              added: after.length,
              relevanceRejected: Number(data.rejectedByRelevance) || 0,
              quotaRejected: roundMetrics.rejectedByQuota - quotaBefore,
              failed: false,
            });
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
            current.sourceStats = recordSearch(current.sourceStats, { phase: "adaptive", provider, failed: true, returned: 0, added: 0 });
            record.failureReasons.push(`${provider}_search_failed:` + (error.message || "工具失败"));
            current.warnings = [...current.warnings, `${provider === "web" ? "Web" : "知乎"}自适应检索失败：` + (error.message || "工具失败")];
          }
        }
      }
      // A3：整轮仍没有新增 Web 来源时，追加一次定向 Web 检索（每轮最多一次，不放大搜索量）。
      const webWanted = (plan.gaps || []).some((gap) => ["web", "mixed", "any"].includes(gap.preferredSource));
      const webCountBefore = Number(record.webAddedBefore || 0);
      if (webWanted && current.sources.filter((source) => source.sourceProvider === "web").length <= webCountBefore && canCall(current)) {
        const topic = topicOf(current.originalQuery || current.topic || "", current.researchType || {});
        const candidates = [
          ...((plan.gaps || []).map((gap) => (gap.queryCandidates || [])[0])),
          topic ? `${topic} 官方 文档` : "",
        ].filter(Boolean).map((value) => String(value).slice(0, 80));
        // 兜底查询也必须可执行；没有主题就不要编造一个“研究主题”去搜。
        const forcedQuery = candidates.find((value) => isUsableQuery(value));
        if (!forcedQuery) {
          record.queryUnavailable = (record.queryUnavailable || 0) + 1;
          current.sourceStats = recordSearch(current.sourceStats, { phase: "adaptive", queryUnavailable: true });
        } else {
        record.searchCount += 1;
        record.webSearches += 1;
        record.forcedWebSearches = 1;
        try {
          const data = await callTool(current, "web_search", { query: forcedQuery, limit: 3 }, signal);
          const forcedMetrics = acquisitionMetrics();
          const knownUrls = new Set((current.sources || []).map((source) => source.url));
          const forcedItems = (data.items || []).map((item) => ({ ...item, sourceProvider: "web" }));
          current = await addSources(current, forcedItems, "", "web", forcedMetrics);
          const forcedAdded = (current.sources || []).filter((source) => !knownUrls.has(source.url)).length;
          record.newSources += forcedAdded;
          record.rejectedByQuota = Number(record.rejectedByQuota || 0) + forcedMetrics.rejectedByQuota;
          current.sourceStats = recordSearch(current.sourceStats, {
            phase: "adaptive",
            provider: "web",
            returned: forcedItems.length,
            added: forcedAdded,
            relevanceRejected: Number(data.rejectedByRelevance) || 0,
            quotaRejected: forcedMetrics.rejectedByQuota,
            failed: false,
          });
        } catch (error) {
          record.failedSearches += 1;
          current.sourceStats = recordSearch(current.sourceStats, { phase: "adaptive", provider: "web", failed: true, returned: 0, added: 0 });
          record.failureReasons.push("web_search_failed:" + (error.message || "工具失败"));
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
      const quotaBlocked = Number(record.rejectedByQuota || 0) > 0
        && Number(ledger.newSources || 0) === 0
        && Number(ledger.newEvidence || 0) === 0;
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
        quotaBlocked,
      });
      record.decision = decision.stop ? "stop" : "continue";
      record.marginalBenefit = ledger.marginalBenefit;
      record.quotaBlocked = quotaBlocked;
      record.searchCount = Number(record.webSearches || 0) + Number(record.zhihuSearches || 0);
      record.effect = judgePositiveEffect(record);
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
      evidenceBinding: exploration.evidenceBinding,
      evidenceBindingDiagnostics: exploration.evidenceBindingDiagnostics,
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
    let skipped = 0;
    const skippedByOutcome = { degraded: 0, rejected: 0 };
    // 每个来源只分析一次、只计一次去向：多个分析步骤常引用同一批来源，
    // 重复分析既烧模型调用，也会把 accepted 计数翻倍（3 条来源记成 9）。
    const newlyAccepted = { count: 0 };
    // 重定向可能让两条搜索命中同一页面：下面按“已经分析过的最终 URL”实时判重。
    for (const source of sources) {
      const previous = analyses[source.id];
      if (previous && (previous.status === "done" || previous.status === "skipped")) {
        if (previous.status === "done") done += 1;
        continue;
      }
      // 用任务里的实时来源（save() 之后旧数组已过期），最终 URL 相同且已处理过的只跳过。
      const live = (current.sources || []).find((row) => row.id === source.id) || source;
      const urlKey = normalizeSourceUrl(live.url);
      const duplicate = urlKey
        ? (current.sources || []).find((row) => row.id !== source.id
          && normalizeSourceUrl(row.url) === urlKey
          && ["done", "skipped"].includes((current.sourceAnalyses || {})[row.id]?.status))
        : null;
      if (duplicate) {
        // 合并到任务里的实时分析表；本地的 analyses 是循环开始时的快照，
        // 直接覆盖会把前面已经分析完的来源记录抹掉。
        current.sourceAnalyses = {
          ...(current.sourceAnalyses || {}),
          [source.id]: {
            sourceId: source.id,
            status: "skipped",
            reason: "duplicate_url",
            analyzedChars: 0,
            analysis: null,
          },
        };
        const freshSkip = (current.sources || []).find((row) => row.id === source.id);
        if (freshSkip) {
          freshSkip.analysisStatus = "skipped";
          freshSkip.analysisError = "";
        }
        skipped += 1;
        current = await save(current);
        continue;
      }
      if (source.evidenceEligible === false && source.ineligibilityReason
        && source.ineligibilityReason !== "content_unavailable") {
        current.sourceAnalyses = {
          ...(current.sourceAnalyses || {}),
          [source.id]: {
            sourceId: source.id,
            status: "skipped",
            reason: source.ineligibilityReason,
            analyzedChars: 0,
            analysis: null,
          },
        };
        const freshIneligible = (current.sources || []).find((row) => row.id === source.id);
        if (freshIneligible) {
          freshIneligible.analysisStatus = "skipped";
          freshIneligible.analysisError = "";
        }
        skipped += 1;
        const outcome = outcomeOfReason(source.ineligibilityReason);
        if (outcome) skippedByOutcome[outcome] += 1;
        current = await save(current);
        continue;
      }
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
      if (record.status === "done") {
        done += 1;
        newlyAccepted.count += 1;
      }
      const stopped = await stopIfRequested(current);
      if (stopped) return stopped;
      current.sourceAnalyses = { ...analyses };
      current = await save(current);
    }
    current.sourceAnalyses = analyses;
    // 来源去向：进入分析=accepted；降级保留（低相关/不确定/仅摘要）与拒绝使用（词典百科/导航首页/过短）
    // 分开计数，避免“降级”和“拒绝”混成一个数字。
    current.sourceStats = recordSourceOutcome(current.sourceStats, "accepted", newlyAccepted.count);
    current.sourceStats = recordSourceOutcome(current.sourceStats, "degraded", skippedByOutcome.degraded);
    current.sourceStats = recordSourceOutcome(current.sourceStats, "rejected", skippedByOutcome.rejected);
    if (skipped) {
      current.warnings = [...current.warnings, `有 ${skipped} 条来源因相关性或内容形态不进入证据分析（已标记原因）。`];
    }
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


  /**
   * 阶段四十五 P1：evidence 链的摘录优先取正文里真实存在的片段。
   * 来源 snippet 是搜索摘要的截断，常常与正文不一致，直接引用会被校验判为 excerpt_mismatch；
   * 这里只用正文定位（verified_excerpt / located_snippet / body_sentence），定位不到就保持原状。
   */
  async function enrichEvidenceExcerpts(chain, sources) {
    const list = Array.isArray(chain) ? chain : [];
    if (!list.length) return { updated: 0, replaced: 0 };
    const byId = new Map();
    const byUrl = new Map();
    for (const source of Array.isArray(sources) ? sources : []) {
      if (source?.id) byId.set(String(source.id), source);
      if (source?.url) byUrl.set(String(source.url), source);
    }
    let updated = 0;
    let replaced = 0;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      // 证据条目通常用 supportingSourceIds（数组）指向来源，也可能只有 sourceId / sourceUrl。
      const candidateIds = [
        item.sourceId,
        ...(Array.isArray(item.supportingSourceIds) ? item.supportingSourceIds : []),
        ...(Array.isArray(item.opposingSourceIds) ? item.opposingSourceIds : []),
        ...(Array.isArray(item.sourceIds) ? item.sourceIds : []),
      ]
        .filter(Boolean)
        .map(String);
      const candidates = candidateIds.map((id) => byId.get(id)).filter(Boolean);
      if (!candidates.length && item.sourceUrl) candidates.push(byUrl.get(String(item.sourceUrl)));
      if (!candidates.length) continue;
      let source = null;
      let located = { excerpt: "", excerptOrigin: "content_unavailable" };
      for (const candidate of candidates) {
        const attempt = await excerptFromSource(candidate, item.claim || "");
        if (attempt.excerpt) {
          source = candidate;
          located = attempt;
          break;
        }
      }
      if (!source || !located.excerpt) continue;
      const current = String(item.excerpt || "").trim();
      if (!current) {
        item.excerpt = located.excerpt;
        item.excerptOrigin = located.excerptOrigin;
        updated += 1;
        continue;
      }
      const saved = source.contentRef ? await contentStore.get(source.contentRef).catch(() => null) : null;
      const body = saved && typeof saved.content === "string" ? saved.content : "";
      if (body && !locateSnippetInBody(body, current, Math.max(EXCERPT_MAX_CHARS, current.length))) {
        // 原摘录来自搜索摘要而非正文：换成同一条主张下正文里的真实片段，并保留来源信息。
        item.excerptReplacedFromSnippet = true;
        item.excerptOrigin = located.excerptOrigin;
        item.excerpt = located.excerpt;
        replaced += 1;
      }
    }
    return { updated, replaced };
  }

  async function validateReportCitations(report, sources) {
    const { checks } = await unifyReportEvidence({ report, sources, contentStore, now: () => Date.now() });
    return checks;
  }

  function usableAnalysisText(value) {
    const text = String(value || "");
    return !/非完整\s*JSON|未能提取结构化结论|没有可用模型|工具没有返回任务\s*ID/i.test(text) ? text : "";
  }

  /** 本地兜底摘录只允许来自正文；搜索摘要 snippet 不是正文，不能直接当摘录。 */
  async function excerptFromSource(source, claim = "") {
    if (!source || !source.contentRef || !contentStore || typeof contentStore.get !== "function") {
      return { excerpt: "", excerptOrigin: "content_unavailable" };
    }
    const saved = await contentStore.get(source.contentRef).catch(() => null);
    const body = saved && typeof saved.content === "string" ? saved.content : "";
    if (!body) return { excerpt: "", excerptOrigin: "content_unavailable" };
    const verifiedQuote = String(source.verifiedExcerpt || "").trim();
    if (verifiedQuote) {
      const locatedVerified = locateSnippetInBody(body, verifiedQuote, Math.max(EXCERPT_MAX_CHARS, verifiedQuote.length));
      if (locatedVerified) return { excerpt: locatedVerified, excerptOrigin: "verified_excerpt" };
    }
    const located = locateSnippetInBody(body, source.snippet);
    if (located) return { excerpt: located, excerptOrigin: "located_snippet" };
    const sentence = bestBodySentence(body, claim || source.title || "");
    if (sentence) return { excerpt: sentence, excerptOrigin: "body_sentence" };
    return { excerpt: "", excerptOrigin: "snippet_unlocated" };
  }

  async function localReport(task, quality) {
    const sources = uniqueByUrl(task.sources || []).slice(0, 40);
    const excerptBySource = new Map();
    const analysisMap = task.sourceAnalyses || {};
    for (const source of sources) {
      const record = analysisMap[source.id] || {};
      const summary = record.analysis?.summary || {};
      const claim = summary.main_point || summary.topic || source.title || "";
      excerptBySource.set(source.id, await excerptFromSource(source, claim));
    }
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
          excerpt: excerptBySource.get(source.id)?.excerpt || "",
          excerptOrigin: excerptBySource.get(source.id)?.excerptOrigin || "content_unavailable",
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
          // 引用与证据使用同一段真实正文摘录；定位失败就留空，由最终闸门标记 missing_excerpt。
          excerpt: excerptBySource.get(source.id)?.excerpt || "",
          excerptOrigin: excerptBySource.get(source.id)?.excerptOrigin || "content_unavailable",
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
      // Stage 41：把“能否逐字引用”显式交给报告层，避免模型引用只能作背景的来源。
      evidenceEligible: source.evidenceEligible !== false,
      quoteEligible: source.quoteEligible === true,
      citationAllowed: source.citationAllowed === true,
      citationReason: source.citationReason || "",
    }));
    let data = null;
    let lastError = null;
    // 阶段四十五 P1：报告阶段必须有总预算，避免队列超时叠加重试把任务卡在 generating_report。
    const reportStartedAt = Date.now();
    const REPORT_BUDGET_MS = 240_000;
    const REPORT_ATTEMPT_TIMEOUT_MS = 120_000;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const elapsed = Date.now() - reportStartedAt;
      const remaining = REPORT_BUDGET_MS - elapsed;
      if (remaining < 30_000) {
        lastError = lastError || new Error("报告阶段超出时间预算");
        break;
      }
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
        }, AbortSignal.any([signal, AbortSignal.timeout(Math.min(REPORT_ATTEMPT_TIMEOUT_MS, remaining))].filter(Boolean)));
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
      report = await localReport(current, quality);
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
      const derivedEvidence = [];
      for (const source of sources) {
        const analysis = (current.sourceAnalyses || {})[source.id]?.analysis || {};
        const summary = analysis.summary || {};
        const claim = summary.main_point || summary.topic || source.title || "";
        if (!claim) continue;
        const located = await excerptFromSource(source, claim);
        derivedEvidence.push({
          evidenceId: `ev_${source.id}`,
          claim,
          supportingSourceIds: [source.id],
          opposingSourceIds: [],
          excerpt: located.excerpt,
          excerptOrigin: located.excerptOrigin,
          type: "opinion",
          verificationStatus: "unverified",
        });
      }
      report.evidence = derivedEvidence.slice(0, 12);
      if (report.evidence.length) report.evidenceDerived = "source_analyses";
    }
    {
      const enriched = await enrichEvidenceExcerpts(current.evidenceChain, sources);
      if (enriched.replaced) {
        current.warnings = [...current.warnings, `${enriched.replaced} 条证据摘录来自搜索摘要，已替换为正文中可核实的片段`];
      }
      // P1.7-C P0-3-A：references 由真实来源确定性生成，模型只贡献“指向哪个来源”和摘录提示。
      const built = buildDeterministicReferences({
        sources,
        evidenceChain: current.evidenceChain || [],
        modelReferences: report.references,
        limit: 30,
      });
      report.references = built.references;
      report.referenceDiagnostics = built.diagnostics;
      if (built.diagnostics.dropped.length) {
        current.warnings = [...current.warnings, `${built.diagnostics.dropped.length} 条来源因缺少可用 URL 未进入 references`];
      }
      if (built.diagnostics.modelRefs.dropped.length) {
        current.warnings = [...current.warnings, `${built.diagnostics.modelRefs.dropped.length} 条模型引用因来源不存在或 URL 不一致被丢弃`];
      }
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
    // P1.7-C P0-2：报告层保留观点↔证据的双向引用，并对无效观点 ID 做过滤（记录而不静默改写）。
    report.evidenceBinding = exploration.evidenceBinding || null;
    report.evidenceBindingDiagnostics = exploration.evidenceBindingDiagnostics || null;
    report.viewpointEvidence = (exploration.viewpoints || []).map((viewpoint) => ({
      viewpointId: viewpoint.id,
      claimId: viewpoint.claimId || "",
      claim: viewpoint.claim || "",
      evidenceIds: Array.isArray(viewpoint.evidenceIds) ? [...viewpoint.evidenceIds] : [],
    }));
    {
      const viewpointIds = new Set((exploration.viewpoints || []).map((viewpoint) => viewpoint.id));
      const chainById = new Map((exploration.evidenceChain || []).map((item) => [String(item.id || item.evidenceId || ""), item]));
      const droppedViewpointLinks = [];
      report.evidence = (Array.isArray(report.evidence) ? report.evidence : []).map((entry) => {
        const chained = chainById.get(String(entry.evidenceId || "")) || null;
        const keep = (values) => {
          const list = [];
          for (const value of Array.isArray(values) ? values : []) {
            const id = String(value || "");
            if (viewpointIds.has(id)) {
              if (!list.includes(id)) list.push(id);
            } else if (id) {
              droppedViewpointLinks.push({ evidenceId: String(entry.evidenceId || ""), viewpointId: id, reason: "unknown_viewpoint" });
            }
          }
          return list;
        };
        return {
          ...entry,
          supportsViewpoints: keep(chained?.supportsViewpoints),
          opposesViewpoints: keep(chained?.opposesViewpoints),
        };
      });
      if (droppedViewpointLinks.length) {
        report.evidenceBindingDiagnostics = {
          ...(report.evidenceBindingDiagnostics || {}),
          invalidViewpointLinks: droppedViewpointLinks.slice(0, 40),
        };
      }
    }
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
    current.evidenceBinding = exploration.evidenceBinding || null;
    current.evidenceBindingDiagnostics = exploration.evidenceBindingDiagnostics || null;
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
      if (!["waiting_confirmation", "searching", "paused", "continuing", "resuming"].includes(task.status)) {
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
        // 阶段四十七：每一步记录真实计时（排队/开始/完成/耗时），并广播起点事件。
        const stepStartedAt = Date.now();
        const queuedAt = Date.parse(step.timings?.queuedAt || latest.updatedAt || "") || stepStartedAt;
        task = await save(markStep(latest, step.stepId, {
          status: "running",
          timings: {
            queuedAt: new Date(queuedAt).toISOString(),
            startedAt: new Date(stepStartedAt).toISOString(),
            completedAt: "",
            waitingDurationMs: Math.max(0, stepStartedAt - queuedAt),
            executionDurationMs: 0,
            durationMs: 0,
            resultStatus: "running",
          },
        }));
        emit(task, "step_started", { stepId: step.stepId, stepStatus: "running", message: step.objective || step.stepType });
        try {
          if (step.stepType === "search") task = await executeSearch(latest, step, signal);
          else if (step.stepType === "analysis") task = await executeAnalysis(latest, step, signal);
          else if (step.stepType === "report") task = await executeReport(latest, step, signal);
          const stepFinishedAt = Date.now();
          const finishedStep = task.explorationPlan.find((item) => item.stepId === step.stepId);
          task = await save(markStep(task, step.stepId, {
            timings: {
              ...(finishedStep?.timings || { queuedAt: new Date(queuedAt).toISOString(), startedAt: new Date(stepStartedAt).toISOString() }),
              completedAt: new Date(stepFinishedAt).toISOString(),
              durationMs: stepFinishedAt - stepStartedAt,
              executionDurationMs: stepFinishedAt - stepStartedAt,
              resultStatus: finishedStep?.status || "completed",
            },
          }));
          emit(task, "step_completed", { stepId: step.stepId, stepStatus: finishedStep?.status || "completed", message: "步骤完成" });
          if (step.stepType === "report" && task.report) {
            emit(task, "report_ready", { stepId: step.stepId, message: "研究报告已生成" });
          }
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
          emit(afterFailure, "step_failed", { stepId: step.stepId, stepStatus: "failed", message: error.message || "步骤失败" });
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
      emit(task, evaluation.partial ? "task_partial" : "task_completed", {
        message: evaluation.partial ? "研究部分完成" : "研究完成",
      });
      return task;
    } catch (error) {
      const current = await get(id).catch(() => null);
      if (current && current.status !== "cancelled") {
        const failed = await save(current, { status: "failed", stopReason: error.message || "研究执行失败" }).catch(() => null);
        if (failed) emit(failed, "task_failed", { message: failed.stopReason || "研究执行失败" });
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

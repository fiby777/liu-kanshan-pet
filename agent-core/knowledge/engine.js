/**
 * 阶段三十三：知识理解与多观点分析引擎。
 *
 * 内容只作为不可信资料；模型只输出结构化分析。
 * 复用 ModelManager / ModelRouter / ZhihuContent；不直接访问 DOM 或 Key。
 */
import { classifyTask, selectModel } from "../model-router.js";
import {
  normalizeEvidence, normalizeReport, normalizeSingleAnalysis,
  normalizeSourceRef, normalizeUncertainties,
} from "./schema.js";
import { comparePrompt, evidencePrompt, KNOWLEDGE_SYSTEM, singlePrompt } from "./prompts.js";
import { normalizeResearchReport, researchReportPrompt } from "./research-report.js";

const MAX_CONTENT_CHARS = 20000;
const MAX_SOURCES = 5;
const MAX_TOKENS = 3200;

function text(value, max = 4000) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}

function parseJson(raw) {
  const source = String(raw || "").trim();
  if (!source) return null;
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : source;
  try { return JSON.parse(candidate); } catch (_) {}
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(candidate.slice(start, end + 1)); } catch (_) {}
  }
  return null;
}

function readableFallback(raw) {
  const source = text(raw, 12000);
  if (!source.startsWith("{")) return source;
  for (const key of ["summary", "integrated_analysis", "main_point", "overview"]) {
    const match = source.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`));
    if (match) {
      try { return JSON.parse(`"${match[1]}"`); } catch (_) { return match[1]; }
    }
  }
  return "";
}

function normalizeContent(raw = {}, index = 0) {
  const content = text(raw.content || raw.text || raw.body, MAX_CONTENT_CHARS);
  const id = text(raw.contentId || raw.content_id || raw.id, 120) || `source_${index + 1}`;
  return {
    contentId: id,
    contentType: text(raw.contentType || raw.content_type || raw.type, 30) || "unknown",
    title: text(raw.title, 240),
    author: text(raw.author, 120),
    url: text(raw.url, 2000),
    questionId: text(raw.questionId || raw.question_id, 120),
    sourceMethod: text(raw.sourceMethod || raw.source_method, 30) || "unknown",
    contentHash: text(raw.contentHash || raw.content_hash, 80),
    sections: Array.isArray(raw.sections) ? raw.sections.slice(0, 40) : [],
    content,
    analyzedChars: content.length,
    truncated: text(raw.content || raw.text || raw.body, 40000).length > content.length,
  };
}

function sourceRef(source) {
  return normalizeSourceRef({
    sourceContentId: source.contentId,
    sourceUrl: source.url,
    sourceType: source.contentType,
    title: source.title,
    author: source.author,
    sourceMethod: source.sourceMethod,
  });
}

function createRoute(models, routing, task, input = {}) {
  const route = selectModel({
    task,
    models,
    mode: ["manual", "default", "auto"].includes(input.model_mode) ? input.model_mode : (routing.mode || "default"),
    manualId: input.model_id || routing.manualModelId || "",
    defaultId: input.default_id || "glm",
    estimatedTokens: 8000,
    allowFallback: input.allow_model_fallback !== false,
  });
  if (!route.ok) return { ok: false, error: route };
  const order = [route.modelId];
  for (const id of [route.fallbackModelId, input.default_id || "glm", "glm"]) {
    if (id && !order.includes(id)) order.push(id);
  }
  return {
    ok: true,
    order,
    modelInfo: {
      mode: route.mode,
      task,
      task_label: route.taskLabel,
      selected_model_id: route.modelId,
      selected_model_label: route.model?.label || route.modelId,
      reason: route.reason,
      requested_model_id: input.model_id || null,
      fallback_allowed: input.allow_model_fallback !== false,
      fallback_used: false,
      warnings: route.warnings || [],
    },
  };
}

function createKnowledgeEngine({
  modelManager, modelCenter, routingStore, logger, now = Date.now,
} = {}) {
  if (!modelManager || typeof modelManager.complete !== "function") {
    throw new Error("KnowledgeEngine 需要 ModelManager");
  }

  function routeFor(task, input = {}) {
    const routing = routingStore && typeof routingStore.get === "function" ? routingStore.get() : {};
    const models = modelCenter && typeof modelCenter.listModels === "function" ? modelCenter.listModels() : [];
    const defaultId = modelCenter && typeof modelCenter.getDefaultId === "function" ? modelCenter.getDefaultId() : "glm";
    return createRoute(models, routing, task, { ...input, default_id: defaultId });
  }

  async function call(messages, route, { signal, maxTokens = MAX_TOKENS, timeoutMs = 90000 } = {}) {
    const started = now();
    const result = await modelManager.complete({
      messages,
      maxTokens,
      order: route.order,
      signal,
      timeoutMs,
      temperature: 0.2,
    });
    return {
      text: String(result?.text || ""),
      provider: result?.provider || route.order[0] || "unknown",
      latencyMs: Math.max(0, now() - started),
    };
  }

  async function runJson({ task, messages, input, route, signal, maxTokens, timeoutMs, fallback }) {
    const answer = await call([
      { role: "system", content: KNOWLEDGE_SYSTEM },
      { role: "user", content: messages.join("\n") },
    ], route, { signal, maxTokens, timeoutMs });
    const parsed = parseJson(answer.text);
    if (!parsed && typeof fallback !== "function") {
      const error = new Error("模型没有返回可解析的知识分析 JSON");
      error.code = "INVALID_RESPONSE";
      throw error;
    }
    route.modelInfo.final_provider = answer.provider;
    if (!parsed) {
      route.modelInfo.warnings = [
        ...(Array.isArray(route.modelInfo.warnings) ? route.modelInfo.warnings : []),
        "模型返回非结构化文本，已降级为纯文本摘要，未生成结构化观点。",
      ];
      return {
        parsed: fallback(answer.text),
        provider: answer.provider,
        latencyMs: answer.latencyMs,
        degraded: true,
      };
    }
    return { parsed, provider: answer.provider, latencyMs: answer.latencyMs, degraded: false };
  }

  async function analyzeContent(raw = {}, options = {}) {
    const source = normalizeContent(raw, 0);
    if (source.content.length < 10) {
      const error = new Error("没有可分析的正文");
      error.code = "INVALID_CONTENT";
      throw error;
    }
    const task = source.content.length > 12000 ? "long_text" : "knowledge";
    const route = routeFor(task, options);
    if (!route.ok) {
      const error = new Error(route.error.message || "没有可用模型");
      error.code = route.error.code || "MODEL_UNAVAILABLE";
      throw error;
    }
    const warnings = [];
    if (source.truncated) warnings.push(`正文超过 ${MAX_CONTENT_CHARS} 字，仅分析前 ${MAX_CONTENT_CHARS} 字`);
    const run = await runJson({
      task, route, input: options, signal: options.signal,
      messages: [singlePrompt(source)], maxTokens: 3600,
      fallback: (rawText) => {
        const readable = readableFallback(rawText).slice(0, 1200);
        if (!readable) {
          const error = new Error("模型输出未能解析为结构化分析");
          error.code = "KNOWLEDGE_PARSE_FAILED";
          throw error;
        }
        return {
          summary: { topic: source.title, main_point: readable },
          sources: [sourceRef(source)],
        };
      },
    });
    if (run.degraded) warnings.push("模型返回非 JSON，已保留纯文本要点，未生成结构化观点。");
    const result = normalizeSingleAnalysis(run.parsed, {
      partial: warnings.length > 0,
      warnings,
      modelInfo: route.modelInfo,
      analyzed: { chars: source.content.length, truncated: source.truncated },
    });
    if (!result.sources.length) result.sources = [sourceRef(source)];
    else result.sources = result.sources.map((item) => normalizeSourceRef({
      sourceContentId: item.sourceContentId || source.contentId,
      sourceUrl: item.sourceUrl || source.url,
      sourceType: item.sourceType || source.contentType,
      title: item.title || source.title,
      author: item.author || source.author,
      sourceMethod: item.sourceMethod || source.sourceMethod,
      paragraphIndex: item.paragraphIndex,
      excerpt: item.excerpt,
      located: item.located,
    }));
    const primary = result.sources[0] || sourceRef(source);
    result.viewpoints = result.viewpoints.map((vp) => ({
      ...vp,
      author: vp.author || primary.author,
      sourceContentId: vp.sourceContentId || primary.sourceContentId,
      sourceUrl: vp.sourceUrl || primary.sourceUrl,
      sourceMethod: vp.sourceMethod || primary.sourceMethod,
      source: {
        ...(vp.source || {}),
        sourceContentId: vp.source?.sourceContentId || primary.sourceContentId,
        sourceUrl: vp.source?.sourceUrl || primary.sourceUrl,
        title: vp.source?.title || primary.title,
        author: vp.source?.author || primary.author,
        sourceMethod: vp.source?.sourceMethod || primary.sourceMethod,
      },
    }));
    return result;
  }

  async function compareContents(rawSources = [], options = {}) {
    const sources = (Array.isArray(rawSources) ? rawSources : []).slice(0, MAX_SOURCES)
      .map(normalizeContent).filter((source) => source.content.length >= 10);
    if (sources.length < 1) {
      const error = new Error("没有可比较的内容");
      error.code = "INVALID_CONTENT";
      throw error;
    }
    const route = routeFor("reasoning", options);
    if (!route.ok) throw Object.assign(new Error(route.error.message || "没有可用模型"), { code: route.error.code || "MODEL_UNAVAILABLE" });
    const warnings = sources.filter((source) => source.truncated).map((source) => `${source.title || source.contentId} 正文被截断到 ${MAX_CONTENT_CHARS} 字`);
    if (sources.length > MAX_SOURCES) warnings.push(`最多比较 ${MAX_SOURCES} 条内容`);
    const question = text(options.question || options.title, 500);
    const run = await runJson({
      task: "reasoning", route, input: options, signal: options.signal,
      messages: [comparePrompt(sources, question)], maxTokens: 4200,
      fallback: (rawText) => ({
        summary: readableFallback(rawText).slice(0, 4000),
        integrated_analysis: readableFallback(rawText).slice(0, 5000),
        sources: sources.map(sourceRef),
      }),
    });
    if (run.degraded) warnings.push("模型返回非 JSON，已保留纯文本分析，未生成结构化比较。");
    const report = normalizeReport(run.parsed, {
      title: question || "知识分析报告",
      contentIds: sources.map((source) => source.contentId),
      contentCount: sources.length,
      sourceTypes: Array.from(new Set(sources.map((source) => source.contentType))),
      sources: sources.map(sourceRef),
      partial: warnings.length > 0,
      warnings,
      modelInfo: route.modelInfo,
    });
    report.kind = "compare";
    if (!report.sources.length) report.sources = sources.map(sourceRef);
    return report;
  }

  async function generateReport(rawSources = [], options = {}) {
    const report = await compareContents(rawSources, options);
    report.kind = "report";
    if (!report.summary && report.viewpoints.length) {
      report.summary = report.integrated_analysis || "已提取多来源观点，详见下方比较与证据。";
    }
    return report;
  }

  async function analyzeEvidence(rawSources = [], options = {}) {
    const sources = (Array.isArray(rawSources) ? rawSources : []).slice(0, MAX_SOURCES)
      .map(normalizeContent).filter((source) => source.content.length >= 10);
    if (!sources.length) throw Object.assign(new Error("没有可分析的内容"), { code: "INVALID_CONTENT" });
    const route = routeFor("reasoning", options);
    if (!route.ok) throw Object.assign(new Error(route.error.message || "没有可用模型"), { code: route.error.code || "MODEL_UNAVAILABLE" });
    const { parsed } = await runJson({
      task: "reasoning", route, input: options, signal: options.signal,
      messages: [evidencePrompt(sources)], maxTokens: 2600,
    });
    return {
      evidence: normalizeEvidence(parsed.evidence),
      uncertainties: normalizeUncertainties(parsed.uncertainties),
      sources: sources.map(sourceRef),
      model_info: route.modelInfo,
    };
  }

  async function generateResearchReport(input = {}, options = {}) {
    const sources = (Array.isArray(input.sources) ? input.sources : []).slice(0, 40);
    const analyses = input.analyses && typeof input.analyses === "object" ? input.analyses : {};
    if (!sources.length) throw Object.assign(new Error("没有可生成报告的研究来源"), { code: "INVALID_CONTENT" });
    const route = routeFor("reasoning", options);
    if (!route.ok) throw Object.assign(new Error(route.error.message || "没有可用模型"), { code: route.error.code || "MODEL_UNAVAILABLE" });
    const result = await runJson({
      task: "reasoning",
      route,
      input: options,
      signal: options.signal,
      maxTokens: 6000,
      timeoutMs: 120000,
      messages: [researchReportPrompt({
        topic: input.topic,
        question: input.question,
        sources,
        analyses,
        quality: input.quality,
        viewpoints: Array.isArray(input.viewpoints) ? input.viewpoints : [],
        evidence: Array.isArray(input.evidence) ? input.evidence : [],
        claims: Array.isArray(input.claims) ? input.claims : [],
        conflicts: Array.isArray(input.conflicts) ? input.conflicts : [],
      })],
    });
    const report = normalizeResearchReport(result.parsed, {
      title: input.topic || "研究报告",
      sources,
      partial: Boolean(input.partial || result.degraded),
      summaryOnly: Boolean(input.summaryOnly),
      quality: input.quality || null,
      modelInfo: { ...route.modelInfo, final_provider: result.provider, latency_ms: result.latencyMs, degraded: result.degraded },
    });
    report.kind = "research_report";
    return report;
  }

  function traceSources(claim, sources = []) {
    const needle = text(claim, 300);
    const refs = [];
    for (const source of sources) {
      const content = text(source.content, MAX_CONTENT_CHARS);
      const index = needle ? content.indexOf(needle.slice(0, 40)) : -1;
      if (index >= 0) refs.push({ ...sourceRef(source), paragraphIndex: null, excerpt: needle.slice(0, 120), located: true });
    }
    return refs;
  }

  return { analyzeContent, compareContents, generateReport, generateResearchReport, analyzeEvidence, traceSources };
}

export { createKnowledgeEngine, MAX_CONTENT_CHARS, MAX_SOURCES, parseJson };

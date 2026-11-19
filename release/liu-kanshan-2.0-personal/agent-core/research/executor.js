/**
 * 阶段三十四 / 34.4-34.7：受控研究执行器。
 *
 * - 只执行 34.3 计划中的搜索/分析/报告步骤；
 * - 所有搜索与知识分析走既有工具注册表；
 * - 单次运行有调用预算，支持暂停/恢复/取消；
 * - 结果只保存来源摘要与结构化报告，不保存整页正文。
 */
import { ResearchError } from "./errors.js";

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
  logger = console,
  now = () => new Date(),
  maxToolCalls = 24,
  maxSources = 50,
  maxSearchCount = 3,
} = {}) {
  if (!store) throw new Error("createResearchExecutor 需要 Task Store");
  if (!tools || typeof tools.execute !== "function") throw new Error("createResearchExecutor 需要工具注册表");
  const running = new Map();
  const nowIso = () => new Date(now()).toISOString();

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

  function addSources(task, items, subQuestionId) {
    const next = [...(task.sources || [])];
    for (const item of items) {
      const url = String(item?.url || "").trim();
      if (!url || next.some((source) => source.url === url)) continue;
      next.push({
        id: String(item.id || ""),
        url,
        title: String(item.title || "").slice(0, 200),
        snippet: String(item.snippet || item.summary || "").slice(0, 500),
        contentType: String(item.contentType || ""),
        typeLabel: String(item.typeLabel || ""),
        author: String(item.author || "").slice(0, 80),
        sourceMethod: String(item.sourceMethod || "official_api"),
        availability: ["full", "summary", "unavailable"].includes(item.availability)
          ? item.availability
          : (String(item.snippet || item.summary || "").trim() ? "summary" : "unavailable"),
        subQuestionIds: subQuestionId ? [subQuestionId] : [],
      });
      if (next.length >= maxSources) break;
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
    ).slice(0, 5);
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
    current = addSources(current, items, step.relatedSubQuestion);
    current = markStep(current, step.stepId, { status: "completed" });
    if (!items.length) current.warnings = [...current.warnings, "检索无结果：" + step.searchQuery.slice(0, 80)];
    return save(current);
  }

  async function executeAnalysis(task, step, signal) {
    let current = markStep(task, step.stepId, { status: "running" });
    current = await progress(current, "analyzing", "正在分析：" + step.objective.slice(0, 80), step.stepId);
    const sources = sourceItems(current, step);
    const urls = sources.map((source) => source.url);
    const summarized = summarySources(sources);
    if (!urls.length && !summarized.length) {
      current = markStep(current, step.stepId, { status: "failed" });
      current.warnings = [...current.warnings, "缺少可分析来源：" + step.objective.slice(0, 80)];
      return save(current);
    }
    let tool;
    let args;
    let data;
    let summaryOnly = false;
    if (urls.length) {
      try {
        tool = urls.length >= 2 ? "knowledge_compare_answers" : "knowledge_analyze_content";
        args = urls.length >= 2 ? { urls } : { url: urls[0] };
        data = await callTool(current, tool, args, signal);
      } catch (error) {
        if (!isCacheError(error) || !summarized.length) throw error;
        summaryOnly = true;
      }
    }
    if (!data) {
      if (!summarized.length) {
        throw new ResearchError("RESEARCH_ANALYSIS_SOURCE_MISSING", "没有可用于分析的来源", { status: 409 });
      }
      tool = summaryTool(summarized.length);
      args = summaryArgs(summarized);
      data = await callTool(current, tool, args, signal);
      summaryOnly = true;
    }
    const stopped = await stopIfRequested(current);
    if (stopped) return stopped;
    const result = data.items && data.items[0] ? data.items[0] : null;
    current.analyses = {
      ...(current.analyses || {}),
      [step.stepId]: { tool, urls, summaryOnly, result },
    };
    current = markStep(current, step.stepId, { status: result ? "completed" : "failed" });
    if (summaryOnly) current.warnings = [...current.warnings, "分析仅基于官方摘要：" + step.objective.slice(0, 60)];
    if (!result) current.warnings = [...current.warnings, "分析未返回结果：" + step.objective.slice(0, 80)];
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

  async function executeReport(task, step, signal) {
    let current = markStep(task, step.stepId, { status: "running" });
    current = await progress(current, "generating_report", "正在生成综合报告", step.stepId);
    const sources = uniqueByUrl(current.sources || []).slice(0, 5);
    const urls = sources.map((source) => source.url);
    const summarized = summarySources(sources);
    let report;
    let tool = "";
    let summaryOnly = false;
    let data;
    if (urls.length >= 2) {
      try {
        data = await callTool(current, "knowledge_generate_report", { urls }, signal);
        report = data.items && data.items[0] ? data.items[0] : null;
        tool = "knowledge_generate_report";
      } catch (error) {
        if (!isCacheError(error) || summarized.length < 2) throw error;
        summaryOnly = true;
      }
    } else if (urls.length === 1) {
      try {
        data = await callTool(current, "knowledge_analyze_content", { url: urls[0] }, signal);
        report = data.items && data.items[0] ? singleReport(data.items[0], urls[0]) : null;
        tool = "knowledge_analyze_content";
      } catch (error) {
        if (!isCacheError(error) || !summarized.length) throw error;
        summaryOnly = true;
      }
    }
    if (!report && summaryOnly) {
      if (summarized.length >= 2) {
        data = await callTool(current, "knowledge_generate_report", { sources: summarized }, signal);
        report = data.items && data.items[0] ? data.items[0] : null;
        tool = "knowledge_generate_report";
      } else {
        data = await callTool(current, "knowledge_analyze_content", {
          content: summarized[0].content,
          url: summarized[0].url,
          title: summarized[0].title,
        }, signal);
        report = data.items && data.items[0] ? singleReport(data.items[0], summarized[0].url) : null;
        tool = "knowledge_analyze_content";
      }
    }
    if (!report && !urls.length) {
      report = {
        overview: "未检索到可分析的来源，未生成结论。",
        key_points: [],
        viewpoints: [],
        evidence: [],
        conclusion: "",
        sources: [],
        partial: true,
        summaryOnly: true,
        generated_at: nowIso(),
      };
    }
    if (report && summaryOnly) {
      report = { ...report, partial: true, summaryOnly: true };
      current.warnings = [...current.warnings, "报告部分基于官方摘要，未使用全文"];
    }
    const stopped = await stopIfRequested(current);
    if (stopped) return stopped;
    current.report = report ? { ...report, tool } : null;
    current = markStep(current, step.stepId, { status: report ? "completed" : "failed" });
    if (!report) current.warnings = [...current.warnings, "报告未生成"];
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
        current = addSources(current, data.items || [], step.relatedSubQuestion);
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
    const sourceCount = (task.sources || []).length;
    const fullSources = (task.sources || []).filter((source) => source.availability === "full").length;
    const summarySources = (task.sources || []).filter((source) => source.availability === "summary").length;
    const summaryOnly = Object.values(task.analyses || {}).some((item) => item && item.summaryOnly) ||
      Boolean(task.report && task.report.summaryOnly);
    const answered = new Set();
    for (const source of task.sources || []) {
      for (const id of source.subQuestionIds || []) answered.add(id);
    }
    const coverage = task.subQuestions.length
      ? Math.round((answered.size / task.subQuestions.length) * 100)
      : 0;
    const gaps = [];
    if (!sourceCount) gaps.push("没有获得可用来源");
    if (sourceCount > 0 && sourceCount < 3) gaps.push("来源数量偏少");
    for (const step of steps.filter((item) => item.status === "failed")) {
      gaps.push("步骤未完成：" + (step.objective || step.stepId));
    }
    if (summaryOnly) gaps.push("部分结论仅基于官方摘要，未获取全文");
    const score = Math.max(0, Math.min(100,
      Math.round((sourceCount ? 40 : 0) + coverage * 0.35 + (failedSteps ? 0 : 25))
    ));
    return {
      score,
      coverage,
      sourceCount,
      fullSources,
      summarySources,
      summaryOnly,
      partial: failedSteps > 0 || summaryOnly,
      completedSteps,
      totalSteps: steps.length,
      failedSteps,
      gaps,
      rounds: task.rounds || 0,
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

  return { start, run, evaluate, isRunning, version: RESEARCH_EXECUTION_VERSION };
}

/**
 * 研究任务服务：34.1 只负责目标理解、任务创建、读取与列表。
 * 不在本批启动搜索或模型循环。
 */
import { randomUUID } from "node:crypto";

import { RESEARCH_LIMITS } from "./config.js";
import { ResearchError } from "./errors.js";
import { parseResearchGoal } from "./goal-parser.js";
import { createResearchTask, normalizeReportMeta, taskSummary } from "./schema.js";
import { createResearchDecomposer } from "./decomposer.js";
import { createResearchPlanner } from "./planner.js";
import { createResearchExecutor } from "./executor.js";

function queryOf(input) {
  if (typeof input === "string") return input.trim();
  if (!input || typeof input !== "object") return "";
  return String(input.query || input.goal || input.topic || input.originalQuery || "").trim();
}

export function createResearchService({
  store,
  tools = null,
  executor = null,
  contentStore = null,
  now = () => new Date(),
  parseGoal = parseResearchGoal,
  logger = console,
  decomposer = createResearchDecomposer({ now, logger }),
  planner = createResearchPlanner({ now, logger }),
} = {}) {
  if (!store) throw new Error("createResearchService 需要 Task Store");
  const execution = executor || (tools ? createResearchExecutor({
    store,
    tools,
    contentStore,
    now,
    logger,
    adaptive: true,
    // P1-4：仅用于验证停止条件；默认 0/64 表示不额外限制时间与工具预算。
    maxTaskMs: Number(process.env.LKS_RESEARCH_MAX_MS || 0) || 0,
    maxToolCalls: Number(process.env.LKS_RESEARCH_MAX_TOOL_CALLS || 64) || 64,
  }) : null);
  const controllers = new Map();
  const ACTIVE_STATUSES = ["searching", "analyzing", "evaluating", "continuing", "generating_report"];

  /**
   * 阶段四十六修复：上一进程被杀/重启后，任务文件仍停留在 searching/analyzing 等状态，
   * 前端会一直显示“运行中”并每 2.5s 轮询，既误导用户又持续占用事件循环。
   * 启动时（此时 controllers 为空）把这些任务显式标记为 interrupted，由用户点“继续”恢复。
   */
  async function interruptStale() {
    if (controllers.size > 0) return 0;
    const tasks = await store.list();
    const stale = tasks.filter((task) => ACTIVE_STATUSES.includes(task.status));
    for (const task of stale) {
      const at = new Date(now()).toISOString();
      await store.save({
        ...task,
        status: "interrupted",
        currentStage: "interrupted",
        stopReason: "服务重启，任务已中断",
        interruptions: [
          ...(Array.isArray(task.interruptions) ? task.interruptions : []),
          { at, from: task.status, reason: "service_restart" },
        ].slice(-10),
        updatedAt: at,
      });
    }
    if (stale.length) {
      logger.info?.("启动时发现未完成的研究任务，已标记为中断", { count: stale.length });
    }
    return stale.length;
  }

  async function init() {
    await store.init();
    await interruptStale();
  }

  async function create(input) {
    const query = queryOf(input);
    if (!query) {
      throw new ResearchError("RESEARCH_GOAL_REQUIRED", "请提供研究主题", { status: 400 });
    }
    if (Array.from(query).length > RESEARCH_LIMITS.maxQueryChars) {
      throw new ResearchError("RESEARCH_GOAL_TOO_LONG", "研究目标过长", { status: 413 });
    }
    const parsed = parseGoal(query);
    if (!parsed.ok) {
      throw new ResearchError(parsed.code || "RESEARCH_GOAL_AMBIGUOUS", parsed.message || "研究目标不够明确", {
        status: 422,
        details: { clarificationQuestion: parsed.clarificationQuestion || "" },
      });
    }
    const id = "research_" + randomUUID().replace(/-/g, "").slice(0, 24);
    const requestedSources = Number(input?.maxSources);
    const maxSources = Number.isFinite(requestedSources)
      ? Math.max(3, Math.min(40, Math.round(requestedSources)))
      : 12;
    const task = createResearchTask(parsed, { id, now, maxSources });
    await store.save(task);
    logger.info?.("研究任务已创建", { taskId: task.taskId, subQuestions: task.subQuestions.length });
    return task;
  }

  async function get(id) {
    const task = await store.load(id);
    if (!task) throw new ResearchError("RESEARCH_TASK_NOT_FOUND", "研究任务不存在", { status: 404 });
    return task;
  }

  async function decompose(id) {
    const task = await get(id);
    if (!["created", "understanding"].includes(task.status)) {
      throw new ResearchError("RESEARCH_DECOMPOSE_CONFLICT", "研究任务已经开始执行，不能重新拆解", { status: 409 });
    }
    if (task.explorationPlan.length || (Array.isArray(task.sources) && task.sources.length)) {
      throw new ResearchError("RESEARCH_DECOMPOSE_CONFLICT", "已有研究计划或资料，不能覆盖拆解结果", { status: 409 });
    }
    const result = decomposer.decompose(task);
    const updated = {
      ...task,
      directions: result.directions,
      subQuestions: result.subQuestions,
      decomposition: {
        source: result.source,
        version: result.version,
        createdAt: result.createdAt,
      },
      status: "understanding",
      currentStage: "understanding",
      updatedAt: new Date(now()).toISOString(),
    };
    await store.save(updated);
    logger.info?.("研究任务已完成问题拆解", {
      taskId: updated.taskId,
      directions: result.directions.length,
      subQuestions: result.subQuestions.length,
    });
    return updated;
  }

  async function plan(id, { confirmationMode = "confirm" } = {}) {
    if (!["confirm", "auto"].includes(confirmationMode)) {
      throw new ResearchError("INVALID_CONFIRMATION_MODE", "确认模式只支持 confirm 或 auto", { status: 400 });
    }
    const task = await get(id);
    if (task.explorationPlan.length || (Array.isArray(task.sources) && task.sources.length)) {
      throw new ResearchError("RESEARCH_PLAN_CONFLICT", "研究计划已存在，不能覆盖", { status: 409 });
    }
    if (task.status !== "understanding") {
      throw new ResearchError("RESEARCH_PLAN_CONFLICT", "只有已拆解且尚未开始执行的任务可以生成计划", { status: 409 });
    }
    const result = planner.plan(task, { confirmationMode });
    const updated = {
      ...task,
      explorationPlan: result.steps,
      planMeta: result.planMeta,
      status: "waiting_confirmation",
      currentStage: "waiting_confirmation",
      updatedAt: new Date(now()).toISOString(),
    };
    await store.save(updated);
    logger.info?.("研究计划已保存", {
      taskId: updated.taskId,
      steps: updated.explorationPlan.length,
      confirmationMode: updated.planMeta.confirmationMode,
    });
    return updated;
  }

  function launch(id) {
    if (!execution) {
      throw new ResearchError("RESEARCH_UNAVAILABLE", "研究执行器未启用", { status: 503 });
    }
    const controller = new AbortController();
    controllers.set(id, controller);
    Promise.resolve()
      .then(() => execution.start(id, { signal: controller.signal }))
      .catch((error) => {
        logger.warn?.("研究执行结束但未成功", {
          taskId: id,
          code: error?.code || "RESEARCH_EXECUTION_FAILED",
        });
      })
      .finally(() => controllers.delete(id));
  }

  async function start(id) {
    const task = await get(id);
    if (task.status !== "waiting_confirmation") {
      throw new ResearchError("RESEARCH_START_CONFLICT", "只有待确认的计划可以开始执行", { status: 409 });
    }
    if (controllers.has(id)) {
      throw new ResearchError("RESEARCH_ALREADY_RUNNING", "研究任务正在执行", { status: 409 });
    }
    const updated = {
      ...task,
      status: "searching",
      currentStage: "searching",
      stopReason: "",
      updatedAt: new Date(now()).toISOString(),
    };
    await store.save(updated);
    launch(id);
    return updated;
  }

  async function pause(id) {
    const task = await get(id);
    if (!["searching", "analyzing", "evaluating", "continuing", "generating_report"].includes(task.status)) {
      throw new ResearchError("RESEARCH_PAUSE_CONFLICT", "当前状态不能暂停", { status: 409 });
    }
    const updated = {
      ...task,
      status: "paused",
      currentStage: "paused",
      stopReason: "用户暂停",
      updatedAt: new Date(now()).toISOString(),
    };
    await store.save(updated);
    return updated;
  }

  async function resume(id) {
    const task = await get(id);
    if (!["paused", "interrupted"].includes(task.status)) {
      throw new ResearchError("RESEARCH_RESUME_CONFLICT", "只有已暂停或已中断的任务可以恢复", { status: 409 });
    }
    if (controllers.has(id)) {
      throw new ResearchError("RESEARCH_ALREADY_RUNNING", "研究任务正在执行", { status: 409 });
    }
    const updated = {
      ...task,
      status: "continuing",
      currentStage: "continuing",
      stopReason: "",
      updatedAt: new Date(now()).toISOString(),
    };
    await store.save(updated);
    launch(id);
    return updated;
  }

  async function cancel(id) {
    const task = await get(id);
    if (["completed", "cancelled", "failed"].includes(task.status)) {
      throw new ResearchError("RESEARCH_CANCEL_CONFLICT", "任务已经结束", { status: 409 });
    }
    const updated = {
      ...task,
      status: "cancelled",
      currentStage: "cancelled",
      stopReason: "用户取消",
      // 被用户取消的任务不等于“研究完成”，不能保留旧的 completion=complete。
      completion: "partial",
      cancelledAt: new Date(now()).toISOString(),
      updatedAt: new Date(now()).toISOString(),
    };
    await store.save(updated);
    const controller = controllers.get(id);
    if (controller) controller.abort();
    return updated;
  }

  async function remove(id) {
    const task = await get(id);
    if (controllers.has(id) || ["created", "understanding", "searching", "analyzing", "evaluating", "continuing", "generating_report"].includes(task.status)) {
      throw new ResearchError("RESEARCH_DELETE_ACTIVE", "请先取消正在执行的研究任务，再删除", { status: 409 });
    }
    await store.remove(id);
    return { taskId: id, removed: true };
  }

  async function updateReportMeta(id, patch = {}) {
    const task = await get(id);
    if (!task.report) {
      throw new ResearchError("RESEARCH_REPORT_NOT_FOUND", "该任务还没有可管理的报告", { status: 404 });
    }
    const current = task.reportMeta || {};
    const reportMeta = normalizeReportMeta({
      ...current,
      ...patch,
      updatedAt: new Date(now()).toISOString(),
      savedAt: current.savedAt || new Date(now()).toISOString(),
    }, now());
    const updated = {
      ...task,
      reportMeta,
      updatedAt: new Date(now()).toISOString(),
    };
    await store.save(updated);
    return updated;
  }

  async function list() {
    const tasks = await store.list();
    return tasks.map(taskSummary);
  }

  return { init, interruptStale, create, get, list, decompose, plan, start, pause, resume, cancel, remove, updateReportMeta };
}

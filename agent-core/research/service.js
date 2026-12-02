/**
 * 研究任务服务：目标理解、任务创建、读取、列表，以及执行生命周期（启动/暂停/继续/取消）。
 *
 * 阶段四十七改动：
 * - 暂停不再依赖“步骤之间轮询磁盘”，而是显式进入 pausing → paused，并记录检查点；
 * - 继续在旧执行尚未退出时排队（pendingResume），不再直接 409；
 * - 每次真实状态变化写一条事件，供前端增量同步（events.js）。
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

const ACTIVE_STATUSES = ["searching", "analyzing", "evaluating", "continuing", "generating_report", "pausing"];
const PAUSABLE_STATUSES = [...ACTIVE_STATUSES, "resuming"];

export function createResearchService({
  store,
  tools = null,
  executor = null,
  contentStore = null,
  events = null,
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
    events,
    now,
    logger,
    adaptive: true,
    // P1-4：仅用于验证停止条件；默认 0/64 表示不额外限制时间与工具预算。
    maxTaskMs: Number(process.env.LKS_RESEARCH_MAX_MS || 0) || 0,
    maxToolCalls: Number(process.env.LKS_RESEARCH_MAX_TOOL_CALLS || 64) || 64,
  }) : null);
  const controllers = new Map();
  const pendingResume = new Set();

  function nowIso() {
    return new Date(now()).toISOString();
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
        timestamp: Date.parse(task.updatedAt || "") || Date.now(),
      });
    } catch (error) {
      logger.warn?.("研究事件写入失败", { taskId: task.taskId, message: error?.message || "" });
      return null;
    }
  }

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
      const at = nowIso();
      const updated = await store.save({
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
      emit(updated, "task_interrupted", { message: "服务重启，任务已中断" });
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
    emit(task, "task_created", { message: "研究任务已创建" });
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
      updatedAt: nowIso(),
    };
    await store.save(updated);
    emit(updated, "stage_changed", { message: "已完成问题拆解" });
    logger.info?.("研究任务已完成问题拆解", {
      taskId: updated.taskId,
      directions: updated.directions.length,
      subQuestions: updated.subQuestions.length,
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
      updatedAt: nowIso(),
    };
    await store.save(updated);
    emit(updated, "stage_changed", { message: "研究计划已生成" });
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
    if (controllers.has(id)) return false;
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
      .finally(() => {
        controllers.delete(id);
        // 暂停时点了“继续”：等旧执行真正退出后再启动，避免两个执行实例并行。
        if (pendingResume.delete(id)) {
          launch(id);
        }
      });
    return true;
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
      pausedAt: "",
      updatedAt: nowIso(),
    };
    await store.save(updated);
    emit(updated, "task_started", { message: "研究开始执行" });
    launch(id);
    return updated;
  }

  /**
   * 暂停：只阻止“下一步”，不强行中断正在执行的步骤。
   *
   * 已暂停的任务再次暂停直接返回当前状态（幂等），不再抛 409。
   */
  async function pause(id) {
    const task = await get(id);
    if (task.status === "paused") return task;
    if (task.status === "pausing") return task;
    if (["waiting_confirmation", "created", "understanding"].includes(task.status)) {
      // 还没开始执行：直接标记暂停，避免“暂停一个未开始的任务”报错。
      const idle = {
        ...task,
        status: "paused",
        currentStage: "paused",
        stopReason: "用户暂停",
        pausedAt: nowIso(),
        checkpoint: { completedSteps: progressOf(task).completed, totalSteps: progressOf(task).total, stepId: "" },
        updatedAt: nowIso(),
      };
      await store.save(idle);
      emit(idle, "task_paused", { message: "任务已暂停（尚未开始执行）" });
      return idle;
    }
    if (!PAUSABLE_STATUSES.includes(task.status)) {
      throw new ResearchError("RESEARCH_PAUSE_CONFLICT", "当前状态不能暂停", { status: 409 });
    }
    const running = controllers.has(id);
    const at = nowIso();
    const progress = progressOf(task);
    const currentStep = (task.explorationPlan || []).find((step) => step.status === "running" || step.status === "in_progress");
    const paused = {
      ...task,
      status: "paused",
      currentStage: "paused",
      stopReason: "用户暂停",
      pausedAt: at,
      checkpoint: {
        completedSteps: progress.completed,
        totalSteps: progress.total,
        stepId: currentStep?.stepId || "",
        at,
      },
      updatedAt: at,
    };
    await store.save(paused);
    emit(paused, "task_paused", {
      message: running ? "已暂停；正在等待当前步骤安全结束" : "任务已暂停",
      stepId: currentStep?.stepId || "",
    });
    return paused;
  }

  /**
   * 继续：旧执行还占着 controller 时排队，等它退出后自动重新启动。
   * 重复调用是幂等的（只排一次队）。
   */
  async function resume(id) {
    const task = await get(id);
    if (["completed", "cancelled", "failed"].includes(task.status)) {
      throw new ResearchError("RESEARCH_RESUME_CONFLICT", "只有已暂停或已中断的任务可以恢复", { status: 409 });
    }
    if (task.status === "resuming" || pendingResume.has(id)) {
      return { ...task, resumeQueued: true };
    }
    if (!["paused", "interrupted"].includes(task.status)) {
      throw new ResearchError("RESEARCH_RESUME_CONFLICT", "只有已暂停或已中断的任务可以恢复", { status: 409 });
    }
    const at = nowIso();
    const next = {
      ...task,
      status: "resuming",
      currentStage: "resuming",
      stopReason: "",
      resumedAt: at,
      updatedAt: at,
    };
    await store.save(next);
    if (controllers.has(id)) {
      pendingResume.add(id);
      emit(next, "task_resumed", { message: "恢复已排队，等待当前步骤安全结束后继续" });
      return { ...next, resumeQueued: true };
    }
    emit(next, "task_resumed", { message: "研究已恢复" });
    launch(id);
    return next;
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
      cancelledAt: nowIso(),
      updatedAt: nowIso(),
    };
    await store.save(updated);
    emit(updated, "task_cancelled", { message: "研究已取消" });
    pendingResume.delete(id);
    const controller = controllers.get(id);
    if (controller) controller.abort();
    return updated;
  }

  async function remove(id) {
    const task = await get(id);
    if (controllers.has(id) || ["created", "understanding", "searching", "analyzing", "evaluating", "continuing", "generating_report", "pausing", "resuming"].includes(task.status)) {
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
      updatedAt: nowIso(),
      savedAt: current.savedAt || nowIso(),
    }, now());
    const updated = {
      ...task,
      reportMeta,
      updatedAt: nowIso(),
    };
    await store.save(updated);
    return updated;
  }

  async function list() {
    const tasks = await store.list();
    return tasks.map(taskSummary);
  }

  /** 前端增量同步入口：since 之后的事件。 */
  function changes(since = 0, options = {}) {
    if (!events || typeof events.read !== "function") {
      return { sequence: 0, events: [], truncated: false };
    }
    return events.read(since, options);
  }

  return {
    init,
    interruptStale,
    create,
    get,
    list,
    decompose,
    plan,
    start,
    pause,
    resume,
    cancel,
    remove,
    updateReportMeta,
    changes,
    emit,
    isRunning: (id) => controllers.has(id),
  };
}
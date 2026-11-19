/**
 * 阶段三十四 / 34.3：把已拆解的子问题映射成可执行研究计划。
 *
 * 本批只生成计划，不执行搜索、不调用模型。每个步骤都绑定到
 * agent-core/agent/tools.js 中真实注册的只读工具。
 */
import { RESEARCH_LIMITS } from "./config.js";
import { ResearchError } from "./errors.js";

export const RESEARCH_PLAN_VERSION = 1;
export const RESEARCH_PLAN_TOOLS = Object.freeze([
  "zhihu_search",
  "zhihu_global_search",
  "knowledge_analyze_content",
  "knowledge_compare_answers",
  "knowledge_generate_report",
]);

function clip(value, max) {
  return String(value || "").trim().slice(0, max);
}

function queryFor(task, question) {
  const body = clip(question, 160).replace(/[？?]+$/g, "");
  const candidate = clip(task.topic || task.title, 40);
  const topic = candidate && candidate.length <= 40 ? candidate : "";
  return clip(topic ? topic + " " + body : body, 200);
}

function stepId(index) {
  return "s" + (index + 1);
}

/**
 * 纯函数：不修改传入 task，不产生任何网络/模型副作用。
 * @param {object} task
 * @param {{now?:() => Date, confirmationMode?: "confirm"|"auto"}} options
 */
export function buildResearchPlan(task, { now = () => new Date(), confirmationMode = "confirm" } = {}) {
  if (!task || typeof task !== "object") {
    throw new ResearchError("INVALID_RESEARCH_TASK", "研究任务不存在", { status: 400 });
  }
  const subQuestions = Array.isArray(task.subQuestions) ? task.subQuestions : [];
  const directions = Array.isArray(task.directions) ? task.directions : [];
  if (!subQuestions.length || !directions.length) {
    throw new ResearchError("RESEARCH_DECOMPOSE_REQUIRED", "请先完成问题拆解再生成计划", { status: 409 });
  }
  if (confirmationMode !== "confirm" && confirmationMode !== "auto") {
    throw new ResearchError("INVALID_CONFIRMATION_MODE", "确认模式只支持 confirm 或 auto", { status: 400 });
  }

  const steps = [];
  const searchStepByQuestion = new Map();
  const orderedQuestions = subQuestions
    .slice()
    .sort((left, right) => (left.priority || 0) - (right.priority || 0));
  for (const question of orderedQuestions) {
    const step = {
      stepType: "search",
      relatedSubQuestion: question.id,
      relatedSubQuestions: [question.id],
      objective: "检索并收集子问题的公开信息：" + clip(question.question, 180),
      searchQuery: queryFor(task, question.question),
      selectedTool: "zhihu_search",
      expectedInformation: clip(question.rationale || question.question, 500),
      priority: question.priority || steps.length + 1,
      status: "pending",
      dependencies: [],
      inputFrom: [],
    };
    searchStepByQuestion.set(question.id, stepId(steps.length));
    steps.push(step);
  }

  const analysisSteps = [];
  for (const direction of directions.slice(0, RESEARCH_LIMITS.maxDirections)) {
    const questionIds = (direction.subQuestionIds || []).filter((id) => searchStepByQuestion.has(id));
    if (!questionIds.length) continue;
    const dependencies = questionIds.map((id) => searchStepByQuestion.get(id)).filter(Boolean);
    const useCompare = questionIds.length > 1;
    const step = {
      stepType: "analysis",
      relatedSubQuestion: questionIds[0],
      relatedSubQuestions: questionIds,
      objective: "归纳「" + clip(direction.title, 80) + "」方向的观点、证据与限制",
      searchQuery: "",
      selectedTool: useCompare ? "knowledge_compare_answers" : "knowledge_analyze_content",
      expectedInformation: "针对方向「" + clip(direction.title, 80) + "」形成可引用的结构化结论，并保留来源。",
      priority: Math.min(89, 30 + (direction.priority || 1)),
      status: "pending",
      dependencies,
      inputFrom: questionIds,
    };
    analysisSteps.push(stepId(steps.length));
    steps.push(step);
  }

  const reportStep = {
    stepType: "report",
    relatedSubQuestion: "",
    relatedSubQuestions: orderedQuestions.map((question) => question.id),
    objective: "综合全部分析结果生成最终研究报告",
    searchQuery: "",
    selectedTool: "knowledge_generate_report",
    expectedInformation: "输出包含核心结论、观点差异、证据、信息缺口和来源的最终报告。",
    priority: 90,
    status: "pending",
    dependencies: analysisSteps,
    inputFrom: orderedQuestions.map((question) => question.id),
  };
  steps.push(reportStep);

  if (steps.length > RESEARCH_LIMITS.maxPlanSteps) {
    throw new ResearchError("RESEARCH_PLAN_TOO_LARGE", "研究计划步骤超过上限", { status: 422 });
  }

  const normalized = steps.map((step, index) => ({ ...step, stepId: stepId(index) }));
  return {
    steps: normalized,
    planMeta: {
      version: RESEARCH_PLAN_VERSION,
      source: "local_rules",
      confirmationMode,
      createdAt: new Date(now()).toISOString(),
      estimatedCalls: normalized.length,
    },
  };
}

export function createResearchPlanner({ now = () => new Date(), logger = console } = {}) {
  return {
    plan(task, options = {}) {
      const result = buildResearchPlan(task, { ...options, now });
      logger.info?.("研究计划已生成", {
        taskId: task.taskId,
        steps: result.steps.length,
        confirmationMode: result.planMeta.confirmationMode,
      });
      return result;
    },
  };
}

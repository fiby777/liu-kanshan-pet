/**
 * 阶段三十四 / 34.2：复杂研究目标拆解。
 *
 * 当前批次使用可解释的规则拆解，保证：
 * - 不调用模型也能稳定创建结构化问题；
 * - 不把同一问题重复成多个方向；
 * - 每个子问题都能被后续 34.3 映射为搜索步骤。
 *
 * 后续批次可以在保留本结果的基础上，用模型深化措辞或补充方向；
 * 这里不提前实现搜索、计划或报告。
 */
import { RESEARCH_LIMITS } from "./config.js";
import { ResearchError } from "./errors.js";

const DIRECTION_TEMPLATES = {
  "基本概念与范围": [
    ["核心定义与边界", "研究对象的核心定义、范围和边界是什么？"],
    ["与相邻概念的区别", "它与相邻概念、传统方案或替代方案的关键区别是什么？"],
    ["为什么值得研究", "这个问题为什么值得研究，当前讨论的主要背景是什么？"],
  ],
  "技术路线与核心机制": [
    ["主流技术路线", "当前主流技术路线和架构由哪些部分组成？"],
    ["关键运行机制", "工具调用、记忆、规划或执行机制分别如何工作？"],
    ["工程约束", "实际工程实现中的关键技术约束和取舍是什么？"],
  ],
  "应用场景与案例": [
    ["典型场景", "有哪些典型应用场景，分别解决什么问题？"],
    ["实际案例", "有哪些可核验的实际案例、产品或用户反馈？"],
    ["场景限制", "这些场景的效果、适用条件和失败边界是什么？"],
  ],
  "当前问题与限制": [
    ["主要问题", "当前最主要的问题、失败模式和争议是什么？"],
    ["成本与可靠性", "成本、可靠性、延迟和运维方面有哪些限制？"],
    ["隐私与安全", "隐私、安全、权限和合规风险如何体现？"],
  ],
  "未来发展趋势": [
    ["近期方向", "未来一到三年的主要技术或应用发展方向是什么？"],
    ["推动与阻碍", "哪些条件会加速落地，哪些因素会阻碍发展？"],
  ],
  "方案比较与选择": [
    ["比较维度", "比较对象在目标、成本、效果和适用条件上的关键差异是什么？"],
    ["选择建议", "在不同场景和约束下应如何选择，依据是什么？"],
  ],
  "效果与价值评估": [
    ["评估指标", "如何衡量该主题的效果、效率或价值？"],
    ["证据与反例", "有哪些支持或反对其价值的证据、案例或反例？"],
  ],
  "商业化与市场": [
    ["商业与市场规模", "商业模式、市场规模、付费方和竞争格局是什么？"],
    ["落地成本", "实际落地成本、投入产出和采用门槛是什么？"],
  ],
};

const DEFAULT_DIRECTIONS = [
  "基本概念与范围",
  "核心机制与技术路线",
  "应用场景与案例",
  "当前问题与限制",
  "未来发展趋势",
];

function clip(value, max) {
  return String(value || "").trim().slice(0, max);
}

function buildSubject(task) {
  const topic = clip(task.topic || task.normalizedGoal || task.title, 160);
  const domain = task.scope?.domains?.[0];
  return domain ? topic + "在" + domain + "领域" : topic;
}

function questionsFor(focus, index, subject) {
  const exact = DIRECTION_TEMPLATES[focus];
  if (exact) return exact.slice(0, 3);
  if (/概念|定义|范围/.test(focus)) return DIRECTION_TEMPLATES["基本概念与范围"];
  if (/技术|机制|架构|路线/.test(focus)) return DIRECTION_TEMPLATES["技术路线与核心机制"];
  if (/应用|场景|案例|落地/.test(focus)) return DIRECTION_TEMPLATES["应用场景与案例"];
  if (/问题|限制|风险|挑战|安全|隐私/.test(focus)) return DIRECTION_TEMPLATES["当前问题与限制"];
  if (/趋势|未来|发展/.test(focus)) return DIRECTION_TEMPLATES["未来发展趋势"];
  if (/比较|对比|选择|差异/.test(focus)) return DIRECTION_TEMPLATES["方案比较与选择"];
  if (/效果|价值|评估/.test(focus)) return DIRECTION_TEMPLATES["效果与价值评估"];
  if (/商业|市场|成本|规模/.test(focus)) return DIRECTION_TEMPLATES["商业化与市场"];
  return [
    [focus, "关于「" + subject + "」的" + focus + "，目前有哪些关键信息？"],
    [focus, "「" + subject + "」在" + focus + "方面有哪些不同观点和证据？"],
  ];
}

/**
 * 把研究任务拆成 1–8 个研究方向，再拆成最多 24 个去重子问题。
 * 纯函数，不修改传入 task。
 */
export function decomposeResearchTask(task, { now = () => new Date() } = {}) {
  if (!task || typeof task !== "object") {
    throw new ResearchError("INVALID_RESEARCH_TASK", "研究任务不存在", { status: 400 });
  }
  const subject = buildSubject(task);
  const focusAreas = (Array.isArray(task.focusAreas) && task.focusAreas.length
    ? task.focusAreas
    : DEFAULT_DIRECTIONS
  ).slice(0, RESEARCH_LIMITS.maxDirections);
  const directions = [];
  const subQuestions = [];
  const seen = new Set();

  for (let i = 0; i < focusAreas.length; i += 1) {
    const focus = clip(focusAreas[i], 80);
    const directionId = "d" + (i + 1);
    const templates = questionsFor(focus, i, subject);
    const ids = [];
    for (const [label, question] of templates) {
      if (subQuestions.length >= RESEARCH_LIMITS.maxSubQuestions) break;
      const normalized = question.replace(/\s+/g, "");
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      const id = "q" + (subQuestions.length + 1);
      ids.push(id);
      subQuestions.push({
        id,
        question,
        priority: subQuestions.length + 1,
        importance: i === 0 && ids.length === 1 ? "high" : "medium",
        searchStatus: "pending",
        analysisStatus: "pending",
        informationGap: "尚未检索",
        sources: [],
        directionId,
        rationale: "覆盖方向「" + focus + "」中的「" + label + "」。",
      });
    }
    if (ids.length) {
      directions.push({
        directionId,
        title: focus,
        summary: "围绕「" + subject + "」的" + focus + "形成 " + ids.length + " 个可检索问题。",
        priority: i + 1,
        subQuestionIds: ids,
      });
    }
  }

  if (!subQuestions.length) {
    throw new ResearchError("RESEARCH_DECOMPOSE_EMPTY", "没有生成可执行的子问题", { status: 422 });
  }

  return {
    directions,
    subQuestions,
    source: "local_rules",
    version: 1,
    createdAt: new Date(now()).toISOString(),
  };
}

export function createResearchDecomposer({ now = () => new Date(), logger = console } = {}) {
  return {
    decompose(task) {
      const result = decomposeResearchTask(task, { now });
      logger.info?.("研究目标已拆解", {
        directions: result.directions.length,
        subQuestions: result.subQuestions.length,
        source: result.source,
      });
      return result;
    },
  };
}

export { DEFAULT_DIRECTIONS };

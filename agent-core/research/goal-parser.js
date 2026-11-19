/**
 * 阶段三十四 / 34.1：研究目标解析。
 *
 * 这里只做可解释、可测试的规则解析；34.2 可以在保留原始输入的前提下，
 * 使用模型继续深化子问题拆解，而不是把一个模糊的“研究”直接当任务执行。
 */
import { RESEARCH_LIMITS } from "./config.js";

const LEADING_RE = /^(?:请|麻烦|帮我|帮忙|我想|想|希望|需要)?\s*(?:系统|全面|深入|详细|快速|简单)?\s*(?:研究|调研|分析|了解|比较|对比|整理|总结)(?:一下|下)?\s*[：:，,]?\s*/;
const TRAILING_RE = /[。！？!?；;]+$/;
const FOCUS_RULES = [
  ["基本概念与范围", /(定义|概念|是什么|区别|边界|范围|是什么)/],
  ["技术路线与核心机制", /(技术|原理|架构|算法|工具调用|模型|实现|机制|路线)/],
  ["应用场景与案例", /(应用|场景|落地|案例|产品|实践|教育|办公|医疗|金融|行业)/],
  ["当前问题与限制", /(问题|挑战|限制|风险|成本|隐私|安全|可靠性|争议|缺点|不足)/],
  ["未来发展趋势", /(趋势|未来|发展|前景|方向)/],
  ["方案比较与选择", /(比较|对比|差异|哪个|哪家|vs|选择)/],
  ["效果与价值评估", /(效果|评估|价值|收益|影响|效率)/],
  ["商业化与市场", /(商业|市场|盈利|规模|价格|付费|产业)/],
];

const DEFAULT_FOCUS = [
  "基本概念与范围",
  "核心机制与技术路线",
  "典型应用场景与案例",
  "当前问题与限制",
  "未来发展趋势",
];

function clip(value, max) {
  return String(value || "").trim().slice(0, max);
}

function cleanInput(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, RESEARCH_LIMITS.maxQueryChars);
}

function unique(items, limit) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const text = clip(item, 80);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= limit) break;
  }
  return result;
}

function detectDepth(text) {
  if (/(全面|系统|深入|详细|完整|深度)/.test(text)) return "deep";
  if (/(快速|简单|简要|概览|初步)/.test(text)) return "quick";
  return "standard";
}

function detectOutput(text) {
  if (/(对比|比较|哪个更好|方案选择|表格)/.test(text)) return "comparison";
  if (/(简要|简短|一句话|概览|简报)/.test(text)) return "brief";
  return "report";
}

function detectTimeRange(text) {
  const match = text.match(/(?:近|过去)\s*[一二三四五六七八九十\d]+\s*年|20\d{2}\s*年(?:以来|以后|至今|后)?/);
  return match ? match[0].replace(/\s+/g, "") : "";
}

function detectDomain(text) {
  const match = text.match(/(?:在|针对|面向)([^，。；]{2,24}?)(?:领域|行业|场景|市场|教育|医疗|金融|办公|学习)/);
  if (!match) return "";
  return clip(match[1], 30).replace(/^的/, "");
}

function detectTopic(goal) {
  let topic = goal;
  topic = topic.replace(LEADING_RE, "").replace(TRAILING_RE, "").trim();
  // 只取第一个分句，避免把“分析技术路线、应用场景…”写进主题。
  topic = topic.split(/[，,。；;]/)[0].trim();
  topic = topic.replace(/(?:在|针对|面向)[^，。；]{1,30}?(?:领域|行业|场景|市场|产业|赛道)/g, " ").trim();
  topic = topic.replace(/(?:在|针对|面向)[^，。；]{1,30}?(?:中|上|里|内)(?:的)?/g, " ").trim();
  topic = topic.replace(/^(?:关于|有关)\s*/, "").trim();
  topic = topic.replace(/(?:的)?(?:应用|发展|现状|趋势|差异|比较|分析|研究|问题)$/, "").trim();
  topic = topic.replace(/[的，,]\s*$/, "").trim();
  return clip(topic || goal, RESEARCH_LIMITS.maxGoalChars);
}

function detectFocusAreas(goal, topic) {
  const found = [];
  for (const [label, pattern] of FOCUS_RULES) {
    if (pattern.test(goal)) found.push(label);
  }
  // 明确用顿号/“以及”列出的方向，补进结果，保证复杂主题不丢重点。
  const listed = goal.match(/(?:重点|主要|关注|围绕)([^。；]{2,100})/);
  if (listed) {
    listed[1]
      .split(/[、，,和及]|以及/)
      .map((item) => item.replace(/^(?:关注|重点|主要)/, "").trim())
      .filter((item) => item.length >= 2 && item.length <= 24)
      .forEach((item) => found.push(item));
  }
  if (!found.length) return DEFAULT_FOCUS.slice();
  const normalized = unique(found, RESEARCH_LIMITS.maxFocusAreas);
  if (!normalized.includes("基本概念与范围") && /(定义|是什么|区别|概念)/.test(goal)) {
    normalized.unshift("基本概念与范围");
  }
  return normalized.slice(0, RESEARCH_LIMITS.maxFocusAreas);
}

function buildInitialSubQuestions(topic, focusAreas) {
  return focusAreas.slice(0, 6).map((focus, index) => ({
    id: "q" + (index + 1),
    question: "关于「" + topic + "」的" + focus + "，目前有哪些关键信息？",
    priority: index + 1,
    importance: index < 2 ? "high" : "medium",
    searchStatus: "pending",
    analysisStatus: "pending",
    informationGap: "",
    sources: [],
  }));
}

/**
 * 解析用户研究目标，返回可持久化的研究任务草案。
 *
 * 不调用模型；规则结果可以完整解释，便于 34.1 的单元测试与 Mock。
 */
export function parseResearchGoal(input) {
  const originalQuery = cleanInput(input);
  const plain = originalQuery.replace(TRAILING_RE, "").trim();
  const tooShort = plain.length < Math.max(RESEARCH_LIMITS.minQueryChars, 8);
  const generic = /^(?:研究|调研|分析|了解一下|整理)(?:一下)?$/.test(plain);
  if (!plain || tooShort || generic) {
    return {
      ok: false,
      code: "RESEARCH_GOAL_AMBIGUOUS",
      message: "研究目标还不够明确，请补充研究对象、范围或希望重点关注的方向。",
      clarificationQuestion: "你想研究的具体对象是什么？希望重点关注技术、应用、问题还是趋势？",
      originalQuery,
    };
  }

  const topic = detectTopic(plain);
  if (!topic || Array.from(topic).length < 2) {
    return {
      ok: false,
      code: "RESEARCH_GOAL_AMBIGUOUS",
      message: "没有识别出明确的研究对象。",
      clarificationQuestion: "请补充要研究的具体主题或对象。",
      originalQuery,
    };
  }

  const focusAreas = detectFocusAreas(plain, topic);
  const domain = detectDomain(plain);
  const timeRange = detectTimeRange(plain);
  const depth = detectDepth(plain);
  const expectedOutput = detectOutput(plain);
  const subQuestions = buildInitialSubQuestions(topic, focusAreas);

  return {
    ok: true,
    originalQuery,
    normalizedGoal: clip(plain.replace(LEADING_RE, ""), RESEARCH_LIMITS.maxGoalChars),
    topic,
    title: clip("关于「" + topic + "」的研究", RESEARCH_LIMITS.maxTitleChars),
    scope: {
      domains: domain ? [domain] : [],
      timeRange,
      geography: "",
      exclusions: [],
    },
    focusAreas,
    subQuestions,
    constraints: timeRange ? { timeRange } : {},
    expectedOutput,
    depth,
    ambiguities: [],
  };
}

export { detectDepth, detectOutput, detectTimeRange, detectTopic, detectFocusAreas };

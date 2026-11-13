/**
 * 意图识别（阶段八新增，为阶段九预留）。
 *
 * 本阶段只用「本地关键词规则」，不额外调用大模型（成本控制要求）。
 * 规则识别不出来时返回 unknown，绝不为了好看而伪造识别结果。
 */

import { INTENTS } from "./response.js";

/** 每个意图对应的中文标签，供后续 UI 使用。 */
export const INTENT_LABELS = Object.freeze({
  chat: "闲聊",
  study: "学习",
  task: "任务",
  timer: "番茄钟",
  knowledge: "知识纸条",
  emotion: "情绪",
  unknown: "未识别",
});

/**
 * 关键词规则表。顺序即优先级：越具体的场景越靠前。
 * 这里只看「用户这句话」，不读取聊天历史，避免意图被历史带偏。
 */
const RULES = Object.freeze([
  {
    intent: "timer",
    keywords: [
      "番茄钟",
      "番茄",
      "计时",
      "倒计时",
      "专注模式",
      "开始专注",
      "休息五分钟",
      "休息一下",
    ],
  },
  {
    intent: "task",
    keywords: [
      "任务",
      "待办",
      "清单",
      "勾选",
      "todolist",
      "todo",
      "今天要做",
      "还有几件事",
      "完成了什么",
    ],
  },
  {
    intent: "knowledge",
    keywords: ["纸条", "知识点", "小知识", "知识卡片", "记下来", "冷知识"],
  },
  {
    intent: "study",
    keywords: [
      "学习",
      "复习",
      "题目",
      "解题",
      "公式",
      "讲解",
      "看不懂",
      "考试",
      "作业",
      "英语",
      "数学",
      "物理",
      "化学",
      "编程",
      "代码",
      "算法",
      "概念",
    ],
  },
  {
    intent: "emotion",
    keywords: [
      "难过",
      "焦虑",
      "好累",
      "累死",
      "烦",
      "压力",
      "沮丧",
      "紧张",
      "心情",
      "情绪",
      "开心",
      "高兴",
      "失落",
      "崩溃",
    ],
  },
  {
    intent: "chat",
    keywords: [
      "你好",
      "在吗",
      "早上好",
      "晚上好",
      "晚安",
      "谢谢",
      "再见",
      "聊聊",
      "陪我",
      "哈哈",
      "你是谁",
      "介绍一下你",
    ],
  },
]);

/** 问句标记：有明显提问但没有命中任何场景时，按闲聊处理。 */
const QUESTION_PATTERN = /[?？]|吗$|呢$|怎么|为什么|什么|如何/;

/**
 * 识别一句话的意图。
 *
 * @param {string} text 用户本轮输入
 * @param {{ scene?: string, pomodoroRunning?: boolean }} [context] 预留上下文
 * @returns {{ intent: string, matched: string|null, confident: boolean }}
 */
export function classifyIntent(text, context = {}) {
  const content = typeof text === "string" ? text.trim() : "";
  if (!content) {
    return { intent: "unknown", matched: null, confident: false };
  }

  const lower = content.toLowerCase();

  for (const rule of RULES) {
    const hit = rule.keywords.find((keyword) => lower.includes(keyword));
    if (hit) {
      return { intent: rule.intent, matched: hit, confident: true };
    }
  }

  // 番茄钟正在运行时，简单问句优先落在 timer 场景之外不猜测，
  // 避免「还有多久」被误判成闲聊或任务。
  if (
    context &&
    context.pomodoroRunning === true &&
    /还有多久|还剩|剩多少|时间/.test(content)
  ) {
    return { intent: "timer", matched: "pomodoro-context", confident: true };
  }

  // 有明确提问语气但没命中场景：属于普通对话，标为 chat（不是伪造）。
  if (QUESTION_PATTERN.test(content)) {
    return { intent: "chat", matched: null, confident: false };
  }

  return { intent: "unknown", matched: null, confident: false };
}

/** 只取意图字符串的便捷版本（fallback.js 使用）。 */
export function detectIntent(text, context) {
  return classifyIntent(text, context).intent;
}

/** 是否为合法意图（白名单校验）。 */
export function isValidIntent(value) {
  return typeof value === "string" && INTENTS.includes(value);
}

/** 全部意图类型（供后续设置页/文档使用）。 */
export function listIntents() {
  return INTENTS.slice();
}

/**
 * 阶段十五：学习助手共享配置。
 *
 * 只放白名单、长度与动作定义，避免把业务逻辑写进 server.js 或 Prompt。
 */

export const LEARNING_ACTIONS = [
  "explain",
  "tutor",
  "practice_generate",
  "practice_evaluate",
  "summarize",
  "organize",
  "plan",
  "weakness",
];

export const LEARNING_MODES = {
  explain: ["basic", "system", "exam", "advanced", "compare", "example"],
  tutor: ["hint", "step", "full", "check"],
};

export const LEARNING_LEVELS = ["L1", "L2", "L3", "L4"];

export const LEARNING_SUBJECTS = [
  "math",
  "linear_algebra",
  "circuit",
  "physics",
  "programming",
  "other",
];

export const LEARNING_LIMITS = {
  bodyLimitBytes: 36 * 1024,
  maxQuestionChars: 1200,
  maxAnswerChars: 1600,
  maxContextChars: 3000,
  maxHistory: 6,
  maxHistoryChars: 600,
  maxEvidence: 8,
  maxExistingTasks: 20,
  maxTokens: 1400,
  providerTimeoutMs: 40000,
  deadlineMs: 45000,
};

export function normalizeLearningAction(value) {
  return LEARNING_ACTIONS.includes(value) ? value : "explain";
}

export function normalizeLearningMode(action, value) {
  const allowed = LEARNING_MODES[action] || [];
  return allowed.includes(value) ? value : allowed[0] || "";
}

export function normalizeLearningLevel(value) {
  return LEARNING_LEVELS.includes(value) ? value : "L2";
}

export function normalizeLearningSubject(value) {
  return LEARNING_SUBJECTS.includes(value) ? value : "other";
}

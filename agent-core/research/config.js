/**
 * 阶段三十四：自主研究任务的硬边界。
 *
 * 只放数值和状态名，不把策略写进这里。后续 34.2-34.8 复用这些上限。
 */
export const RESEARCH_SCHEMA_VERSION = 1;

export const RESEARCH_STATUSES = Object.freeze([
  "created",
  "understanding",
  "planning",
  "waiting_confirmation",
  "searching",
  "analyzing",
  "evaluating",
  "continuing",
  "pausing",
  "resuming",
  "generating_report",
  "completed",
  "paused",
  "interrupted",
  "cancelled",
  "failed",
]);

export const RESEARCH_TERMINAL_STATUSES = Object.freeze([
  "completed",
  "cancelled",
  "failed",
]);

export const RESEARCH_LIMITS = Object.freeze({
  maxQueryChars: 2000,
  minQueryChars: 4,
  maxTitleChars: 100,
  maxGoalChars: 500,
  maxFocusAreas: 8,
  maxDirections: 8,
  maxSubQuestionsPerDirection: 4,
  maxSubQuestions: 24,
  maxPlanSteps: 40,
  maxTaskBytes: 1_000_000,
  maxStoredTasks: 100,
  maxScopeItems: 8,
});

export const RESEARCH_DEPTHS = Object.freeze(["quick", "standard", "deep"]);
export const RESEARCH_OUTPUTS = Object.freeze(["report", "comparison", "brief"]);

export const RESEARCH_ID_PATTERN = /^research_[a-z0-9]{8,40}$/;

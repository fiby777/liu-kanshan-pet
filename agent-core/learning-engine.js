/**
 * 阶段十五：学习助手结构化引擎。
 *
 * 与聊天链路分开：这里只接受学习动作，要求模型输出 JSON，
 * 解析失败按 GLM → 知乎 → 本地学习提示降级，不把坏 JSON 当成功。
 */

import {
  LEARNING_ACTIONS,
  LEARNING_LIMITS,
  normalizeLearningAction,
  normalizeLearningLevel,
  normalizeLearningMode,
  normalizeLearningSubject,
} from "./learning-config.js";
import { buildLearningMessages } from "./learning-prompts.js";
import { complete as completeGlm } from "./providers/glm.js";
import { complete as completeZhihu } from "./providers/zhihu.js";

const HTML_LIKE = /<\/?[a-z][^>]*>/gi;

function text(value, max = 2000) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.replace(HTML_LIKE, "").slice(0, max);
}

function list(value, maxItems = 8, maxChars = 300) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item, maxChars))
    .filter(Boolean)
    .slice(0, maxItems);
}

function number(value, fallback = 0, min = 0, max = 100) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

export function normalizeLearningRequest(body = {}) {
  const action = normalizeLearningAction(body.action);
  const mode = normalizeLearningMode(action, body.mode);
  const question = text(body.question, LEARNING_LIMITS.maxQuestionChars);
  const context = text(body.context, LEARNING_LIMITS.maxContextChars);
  const topic = text(body.topic, 120);
  const answer = text(body.answer, LEARNING_LIMITS.maxAnswerChars);
  const subject = normalizeLearningSubject(body.subject);
  const level = normalizeLearningLevel(body.level);

  if (!question && !context && !topic) {
    const error = new Error("请先填写学习问题或材料。");
    error.code = "LEARNING_INPUT_REQUIRED";
    throw error;
  }

  const history = Array.isArray(body.history)
    ? body.history
        .filter((item) => item && typeof item === "object")
        .filter((item) => item.role === "user" || item.role === "assistant")
        .slice(-LEARNING_LIMITS.maxHistory)
        .map((item) => ({
          role: item.role,
          content: text(item.content, LEARNING_LIMITS.maxHistoryChars),
        }))
        .filter((item) => item.content)
    : [];

  const evidence = Array.isArray(body.evidence)
    ? body.evidence.map((item) => text(item, 300)).filter(Boolean).slice(0, LEARNING_LIMITS.maxEvidence)
    : [];

  const existingTasks = Array.isArray(body.existing_tasks)
    ? body.existing_tasks
        .map((item) => ({ text: text(item && item.text, 120) }))
        .filter((item) => item.text)
        .slice(0, LEARNING_LIMITS.maxExistingTasks)
    : [];

  return {
    action,
    mode,
    subject,
    level,
    topic,
    question,
    context,
    answer,
    evidence,
    existing_tasks: existingTasks,
    history,
  };
}

/** 从模型文本中取出第一个完整 JSON 对象，允许代码围栏/前后说明。 */
export function parseLearningResult(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    const error = new Error("模型没有返回内容");
    error.code = "LEARNING_INVALID_RESPONSE";
    throw error;
  }
  let source = raw.trim();
  const fence = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) source = fence[1].trim();

  const start = source.indexOf("{");
  if (start === -1) {
    const error = new Error("模型输出不是 JSON 对象");
    error.code = "LEARNING_INVALID_RESPONSE";
    throw error;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, index + 1));
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("学习结果必须是对象");
          }
          return parsed;
        } catch (error) {
          const wrapped = new Error("模型输出不是合法 JSON 对象");
          wrapped.code = "LEARNING_INVALID_RESPONSE";
          wrapped.cause = error;
          throw wrapped;
        }
      }
    }
  }

  const error = new Error("模型输出的 JSON 不完整");
  error.code = "LEARNING_INVALID_RESPONSE";
  throw error;
}

function normalizeSections(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const heading = text(item.heading, 120);
      const content = text(item.content, 2500);
      if (!heading && !content) return null;
      return { heading, content };
    })
    .filter(Boolean)
    .slice(0, 10);
}

function normalizeComparison(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const columns = Array.isArray(value.columns)
    ? value.columns.map((item) => text(item, 80)).filter(Boolean).slice(0, 6)
    : [];
  const rows = Array.isArray(value.rows)
    ? value.rows
        .map((row) =>
          Array.isArray(row) ? row.map((item) => text(item, 500)).slice(0, columns.length) : []
        )
        .filter((row) => row.length > 0)
        .slice(0, 12)
    : [];
  if (columns.length < 2 || rows.length === 0) return null;
  return { columns, rows };
}

function normalizeQuestions(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const question = text(item.question, 1200);
      if (!question) return null;
      return {
        id: text(item.id, 40) || `q${index + 1}`,
        question,
        hint: text(item.hint, 500),
        difficulty: normalizeLearningLevel(item.difficulty),
        answer: text(item.answer, 1500),
      };
    })
    .filter(Boolean)
    .slice(0, 8);
}

function normalizePlanTasks(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const taskText = text(item.text, 160);
      if (!taskText) return null;
      return {
        id: `plan_${index + 1}`,
        text: taskText,
        subject: normalizeLearningSubject(item.subject),
        topic: text(item.topic, 120),
        estimated_minutes: number(item.estimated_minutes, 25, 5, 180),
        level: normalizeLearningLevel(item.level),
        priority: ["high", "normal", "low"].includes(item.priority) ? item.priority : "normal",
      };
    })
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeWeaknesses(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const topic = text(item.topic, 120);
      if (!topic) return null;
      const evidence = list(item.evidence, 5, 240);
      return {
        topic,
        subject: normalizeLearningSubject(item.subject),
        evidence,
        status: item.status === "practicing" ? "practicing" : "watch",
        suggestion: text(item.suggestion, 500),
      };
    })
    .filter(Boolean)
    .slice(0, 5);
}

export function normalizeLearningResult(action, raw) {
  const warnings = [];
  switch (action) {
    case "explain":
      return {
        result: {
          title: text(raw.title, 160) || "知识讲解",
          overview: text(raw.overview, 600),
          sections: normalizeSections(raw.sections),
          key_points: list(raw.key_points, 8),
          example: text(raw.example, 2000),
          pitfalls: list(raw.pitfalls, 6),
          summary: text(raw.summary, 1000),
          comparison: normalizeComparison(raw.comparison),
          steps: normalizeSections(raw.steps),
          answer: text(raw.answer, 1500),
          method_summary: text(raw.method_summary, 1200),
        },
        warnings,
      };
    case "tutor":
      return {
        result: {
          state: ["waiting_for_student", "guiding", "solving", "summarizing", "completed"].includes(
            raw.state
          )
            ? raw.state
            : "guiding",
          step_title: text(raw.step_title, 160),
          guidance: text(raw.guidance, 2500),
          question: text(raw.question, 800),
          hint: text(raw.hint, 600),
          summary: text(raw.summary, 1000),
        },
        warnings,
      };
    case "practice_generate": {
      const questions = normalizeQuestions(raw.questions);
      if (questions.length === 0) warnings.push("模型没有生成可用题目。");
      return {
        result: {
          title: text(raw.title, 160) || "专项练习",
          questions,
          notes: text(raw.notes, 800),
        },
        warnings,
      };
    }
    case "practice_evaluate":
      return {
        result: {
          verdict: ["correct", "partly_correct", "incorrect", "unclear"].includes(raw.verdict)
            ? raw.verdict
            : "unclear",
          score: number(raw.score, 0, 0, 100),
          correct_parts: list(raw.correct_parts, 6),
          issues: list(raw.issues, 6),
          explanation: text(raw.explanation, 2000),
          next_step: text(raw.next_step, 800),
        },
        warnings,
      };
    case "summarize":
    case "organize":
      return {
        result: {
          title: text(raw.title, 160) || "知识笔记",
          summary: text(raw.summary, 2500),
          key_points: list(raw.key_points, 10),
          concepts: list(raw.concepts, 10),
          formulas: list(raw.formulas, 8),
          examples: list(raw.examples, 6),
          common_mistakes: list(raw.common_mistakes, 6),
          cards: Array.isArray(raw.cards)
            ? raw.cards
                .map((card) => ({
                  front: text(card && card.front, 300),
                  back: text(card && card.back, 800),
                }))
                .filter((card) => card.front && card.back)
                .slice(0, 10)
            : [],
          related_topics: list(raw.related_topics, 8),
        },
        warnings,
      };
    case "plan":
      return {
        result: {
          title: text(raw.title, 160) || "学习计划建议",
          rationale: text(raw.rationale, 1200),
          tasks: normalizePlanTasks(raw.tasks),
          questions: list(raw.questions, 6),
        },
        warnings,
      };
    case "weakness":
      return {
        result: {
          summary: text(raw.summary, 1200),
          weaknesses: normalizeWeaknesses(raw.weaknesses),
        },
        warnings,
      };
    default:
      return { result: {}, warnings: ["未知学习动作"] };
  }
}

export function localLearningFallback(request) {
  const warning = "当前模型不可用，以下为本地安全提示，不是模型生成的完整学习内容。";
  const base = { warnings: [warning], provider: "local", fallback_level: 3 };
  switch (request.action) {
    case "explain":
      return {
        ...base,
        result: {
          title: request.topic || "知识讲解",
          overview: warning,
          sections: [
            {
              heading: "先确认问题",
              content: "请补充你卡住的具体步骤或已尝试的思路，模型恢复后可以继续讲解。",
            },
          ],
          key_points: [],
          example: "",
          pitfalls: [],
          summary: "",
          comparison: null,
          steps: [],
          answer: "",
          method_summary: "",
        },
      };
    case "tutor":
      return {
        ...base,
        result: {
          state: "waiting_for_student",
          step_title: "先写下你的思路",
          guidance: warning,
          question: "你能先说说自己已经尝试到哪一步了吗？",
          hint: "",
          summary: "",
        },
      };
    case "practice_generate":
      return {
        ...base,
        result: { title: "专项练习", questions: [], notes: warning },
      };
    case "practice_evaluate":
      return {
        ...base,
        result: {
          verdict: "unclear",
          score: 0,
          correct_parts: [],
          issues: [],
          explanation: warning,
          next_step: "请保留你的解题过程，稍后再试。",
        },
      };
    case "summarize":
    case "organize":
      return {
        ...base,
        result: {
          title: "知识笔记",
          summary: warning,
          key_points: [],
          concepts: [],
          formulas: [],
          examples: [],
          common_mistakes: [],
          cards: [],
          related_topics: [],
        },
      };
    case "plan":
      return {
        ...base,
        result: {
          title: "学习计划建议",
          rationale: warning,
          tasks: [],
          questions: ["请先告诉我今天可用的学习时间和优先学科。"],
        },
      };
    case "weakness":
      return {
        ...base,
        result: { summary: warning, weaknesses: [] },
      };
    default:
      return { ...base, result: {} };
  }
}

/**
 * 用 GLM → 知乎 → 本地提示生成学习结果。
 * 注入 complete 便于单测；生产默认使用两个 provider 的 complete。
 */
export async function generateLearningReply({
  request,
  signal,
  primary = completeGlm,
  secondary = completeZhihu,
  primaryLabel = "glm",
  secondaryLabel = "zhihu",
  logger = null,
  now = Date.now,
} = {}) {
  if (!LEARNING_ACTIONS.includes(request?.action)) {
    const error = new Error("未知学习动作");
    error.code = "LEARNING_INVALID_REQUEST";
    throw error;
  }
  const messages = buildLearningMessages(request);
  const startedAt = now();

  async function attempt(complete, provider, level) {
    const value = await complete({
      messages,
      signal,
      maxTokens: LEARNING_LIMITS.maxTokens,
      timeoutMs: LEARNING_LIMITS.providerTimeoutMs,
    });
    const parsed = parseLearningResult(value && value.text);
    const normalized = normalizeLearningResult(request.action, parsed);
    return {
      ok: true,
      provider,
      fallback_level: level,
      result: normalized.result,
      warnings: normalized.warnings,
      usage: value && value.usage ? value.usage : null,
    };
  }

  try {
    const primaryResult = await attempt(primary, primaryLabel, 1);
    return { ...primaryResult, duration_ms: now() - startedAt };
  } catch (error) {
    if (signal?.aborted) throw error;
    logger?.warn?.("学习主模型失败，尝试辅助模型", {
      code: error?.code || "LEARNING_ERROR",
      provider: "glm",
    });
  }

  try {
    const secondaryResult = await attempt(secondary, secondaryLabel, 2);
    return { ...secondaryResult, duration_ms: now() - startedAt };
  } catch (error) {
    if (signal?.aborted) throw error;
    logger?.warn?.("学习辅助模型失败，使用本地提示", {
      code: error?.code || "LEARNING_ERROR",
      provider: "zhihu",
    });
  }

  const local = localLearningFallback(request);
  return { ...local, duration_ms: now() - startedAt };
}

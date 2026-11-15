/**
 * 阶段十：模型 JSON 输出解析与白名单清洗。
 * 模型输出只作为数据，绝不拼接 HTML 或执行其中内容。
 */

import { AppError, ERROR_CODES } from "../providers/errors.js";

function stripFence(text) {
  const trimmed = String(text || "").trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

/** 从可能带说明文字的回复中提取第一个完整 JSON 对象。 */
export function extractJsonObject(text) {
  const source = stripFence(text);
  const start = source.indexOf("{");
  if (start < 0) throw new AppError("模型没有返回 JSON 对象", ERROR_CODES.INVALID_RESPONSE);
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
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, index + 1));
        } catch (cause) {
          throw new AppError("模型 JSON 无法解析", ERROR_CODES.INVALID_RESPONSE, { cause });
        }
      }
    }
  }
  throw new AppError("模型 JSON 不完整", ERROR_CODES.INVALID_RESPONSE);
}

function text(value, max = 1200) {
  if (typeof value !== "string") return "";
  return Array.from(value.trim()).slice(0, max).join("");
}

function stringList(value, maxItems = 8, maxChars = 240) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? text(item, maxChars) : ""))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sectionList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const title = text(item.title, 120);
      const summary = text(item.summary, 900);
      if (!title && !summary) return null;
      return { title, summary, key_points: stringList(item.key_points, 6, 180) };
    })
    .filter(Boolean)
    .slice(0, 20);
}

/** 分块摘要。 */
export function normalizeChunkSummary(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("分块摘要不是对象", ERROR_CODES.INVALID_RESPONSE);
  }
  const summary = text(raw.summary ?? raw.full_summary, 900);
  if (!summary) throw new AppError("分块摘要为空", ERROR_CODES.INVALID_RESPONSE);
  return {
    summary,
    key_points: stringList(raw.key_points ?? raw.points),
    concepts: stringList(raw.concepts ?? raw.important_concepts),
    examples: stringList(raw.examples),
    conclusion: text(raw.conclusion, 500),
  };
}

/** 全文摘要。 */
export function normalizeFinalSummary(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("全文摘要不是对象", ERROR_CODES.INVALID_RESPONSE);
  }
  const overview = text(raw.overview ?? raw.one_sentence, 300);
  const fullSummary = text(raw.full_summary ?? raw.summary, 5000);
  if (!overview && !fullSummary) {
    throw new AppError("全文摘要为空", ERROR_CODES.INVALID_RESPONSE);
  }
  return {
    overview,
    full_summary: fullSummary,
    sections: sectionList(raw.sections),
    key_points: stringList(raw.key_points, 12, 240),
    important_concepts: stringList(raw.concepts ?? raw.important_concepts, 12, 240),
    examples: stringList(raw.examples ?? raw.cases, 8, 280),
    conclusion: text(raw.conclusion, 1200),
    reflection_questions: stringList(raw.questions ?? raw.reflection_questions, 6, 200),
  };
}

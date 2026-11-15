/**
 * 统一 AI 响应处理（阶段八新增）。
 *
 * 目标：让「文字回复 / 桌宠姿态 / 意图 / 模型来源 / 降级等级」各司其职，
 * 并且所有响应在离开 Agent Core 之前都经过同一处校验。
 *
 * 三条硬规则：
 * 1. 只信任我们自己构造的字段，绝不把模型返回的任意 JSON 原样透传。
 * 2. reply 必须是安全的纯文本字符串；pet_state 非法时回退 idle 而不是整体失败；
 *    intent 无法判断时回退 unknown，绝不伪造。
 * 3. usage 只有供应商真的给了才记录，否则明确标记 available:false。
 */

import { LIMITS, PET_STATES } from "./config.js";
import { AppError, ERROR_CODES } from "./providers/errors.js";
import { buildEmotionSuggestion } from "./emotion-engine.js";

/** 允许的意图集合（阶段八只做预留与本地规则分类）。 */
export const INTENTS = Object.freeze([
  "chat",
  "study",
  "task",
  "timer",
  "knowledge",
  "emotion",
  "unknown",
]);

/** 合法的降级等级：1 = 主模型，2 = 备用模型，3 = 本地预设。 */
export const FALLBACK_LEVELS = Object.freeze([1, 2, 3]);

export const DEFAULT_PET_STATE = "idle";
export const DEFAULT_INTENT = "unknown";
/** request_id 的最大长度，超过直接拒绝（不截断，避免两个请求撞成同一个 id）。 */
export const REQUEST_ID_MAX_CHARS = 64;

/** 按码点计数，避免 emoji / 生僻字把长度算错。 */
export function countChars(text) {
  return Array.from(text).length;
}

/** 非法姿态一律回退到安全默认值 idle。 */
export function sanitizePetState(value) {
  return typeof value === "string" && PET_STATES.includes(value)
    ? value
    : DEFAULT_PET_STATE;
}

/** 非法意图一律回退 unknown；不做任何猜测。 */
export function normalizeIntent(value) {
  return typeof value === "string" && INTENTS.includes(value)
    ? value
    : DEFAULT_INTENT;
}

/**
 * 归一化模型回复文本。
 * 非字符串或全是空白时返回空串，交由调用方按「响应不合法」处理。
 */
export function sanitizeReply(value, maxChars = LIMITS.maxReplyChars) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";

  const chars = Array.from(trimmed);
  return chars.length > maxChars ? chars.slice(0, maxChars).join("") : trimmed;
}

/**
 * 归一化 token 用量。
 *
 * 只有三个字段都是非负整数时才认为「可用」；否则明确标记 unavailable，
 * 绝不把估算值伪装成真实用量（阶段八验收要求）。
 */
export function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) {
    return Object.freeze({ available: false, reason: "unavailable" });
  }

  const prompt = usage.prompt_tokens;
  const completion = usage.completion_tokens;
  const total = usage.total_tokens;
  const isCount = (value) => Number.isInteger(value) && value >= 0;

  if (!isCount(prompt) || !isCount(completion) || !isCount(total)) {
    return Object.freeze({ available: false, reason: "unavailable" });
  }

  return Object.freeze({
    available: true,
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
  });
}

function normalizeRequestId(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || countChars(trimmed) > REQUEST_ID_MAX_CHARS) return null;
  return trimmed;
}

function invalid(reason) {
  return new AppError(
    `响应结构不合法：${reason}`,
    ERROR_CODES.INVALID_RESPONSE,
  );
}

/**
 * 构造统一响应。内部先校验再返回，保证不会构造出半成品。
 *
 * @param {{
 *   reply: string,
 *   pet_state?: string,
 *   intent?: string,
 *   provider: string,
 *   fallback_level: number,
 *   request_id?: string|null,
 *   usage?: object|null,
 *   emotion?: object|null,
 *   action?: object|null,
 * }} input
 */
export function createResponse(input = {}) {
  const reply = sanitizeReply(input.reply);
  if (!reply) throw invalid("reply 为空");

  const provider = typeof input.provider === "string" ? input.provider.trim() : "";
  if (!provider || provider.length > 32) throw invalid("provider 非法");

  const level = input.fallback_level;
  if (!FALLBACK_LEVELS.includes(level)) throw invalid("fallback_level 非法");

  const petState = sanitizePetState(input.pet_state);
  const intent = normalizeIntent(input.intent);
  const suggestion = buildEmotionSuggestion({
    modelEmotion: input.emotion,
    modelAction: input.action,
    petState,
    intent,
    source: level === 3 ? "fallback" : "ai_reply",
  });

  return {
    reply,
    pet_state: petState,
    intent,
    emotion: suggestion.emotion,
    action: suggestion.action,
    provider,
    fallback_level: level,
    metadata: Object.freeze({ request_id: normalizeRequestId(input.request_id) }),
    usage: normalizeUsage(input.usage),
  };
}

/**
 * 校验并归一化一个响应对象。
 *
 * 与 createResponse 的区别：这里用于「外部传进来的结果」，
 * reply / provider / fallback_level 非法时抛错（交由上层降级），
 * 而 pet_state / intent 非法时只做安全回退，不整体拒绝。
 *
 * @returns {{reply:string, pet_state:string, intent:string, provider:string,
 *   fallback_level:number, metadata:{request_id:string|null}, usage:object}}
 */
export function validateResponse(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalid("不是对象");
  }

  const reply = sanitizeReply(value.reply);
  if (!reply) throw invalid("reply 为空");

  const provider =
    typeof value.provider === "string" ? value.provider.trim() : "";
  if (!provider || provider.length > 32) throw invalid("provider 非法");

  if (!FALLBACK_LEVELS.includes(value.fallback_level)) {
    throw invalid("fallback_level 非法");
  }

  const metadata =
    value.metadata && typeof value.metadata === "object" && !Array.isArray(value.metadata)
      ? value.metadata
      : {};

  const petState = sanitizePetState(value.pet_state);
  const intent = normalizeIntent(value.intent);
  const suggestion = buildEmotionSuggestion({
    modelEmotion: value.emotion,
    modelAction: value.action,
    petState,
    intent,
    source: value.fallback_level === 3 ? "fallback" : "ai_reply",
  });

  return {
    reply,
    pet_state: petState,
    intent,
    emotion: suggestion.emotion,
    action: suggestion.action,
    provider,
    fallback_level: value.fallback_level,
    metadata: Object.freeze({ request_id: normalizeRequestId(metadata.request_id) }),
    usage: normalizeUsage(value.usage),
  };
}

/** 布尔版校验，测试与前端轻校验时使用。 */
export function isValidResponse(value) {
  try {
    validateResponse(value);
    return true;
  } catch {
    return false;
  }
}

/** 兼容阶段七的四字段结构（不含新增字段），仅在需要旧格式时使用。 */
export function toLegacyShape(response) {
  return {
    reply: response.reply,
    pet_state: response.pet_state,
    provider: response.provider,
    fallback_level: response.fallback_level,
  };
}

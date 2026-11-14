/**
 * 阶段十四：情绪识别与动作决策（纯函数）。
 *
 * 设计边界：
 * 1. 模型给出的 emotion/action 一律视为“建议”，必须经过白名单和范围校验。
 * 2. 模型没有给、给错或只给 pet_state 时，用本地规则推导一个安全建议。
 * 3. 本模块不调用模型、不读写文件、不操作 DOM。
 */

import { PET_STATES } from "./config.js";
import {
  ACTION_ANIMATIONS,
  ACTION_DURATION,
  EMOTION_ANIMATION,
  EMOTION_DEFAULT_INTENSITY,
  EMOTION_POSE,
  EMOTION_PRIORITY,
  EMOTIONS,
  INTENT_TO_EMOTION,
  PET_STATE_TO_EMOTION,
} from "./emotion-config.js";

const MAX_REASON_CHARS = 120;

/** 强度限制在 0–1；非法值给默认值。 */
export function clampIntensity(value, fallback = 0.5) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

/** 时长限制在合理区间；0 表示“保持到下一次状态变化”。 */
export function clampDuration(value, fallback = ACTION_DURATION.default) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  if (number === 0) return 0;
  return Math.min(ACTION_DURATION.max, Math.max(ACTION_DURATION.min, Math.round(number)));
}

/** 原因只保留短文本，避免把长段用户内容塞进响应。 */
export function sanitizeReason(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return Array.from(trimmed).slice(0, MAX_REASON_CHARS).join("");
}

/** 从 pet_state 推导情绪；未知姿态回退 neutral。 */
export function deriveEmotionFromPetState(petState) {
  return PET_STATE_TO_EMOTION[petState] || "neutral";
}

/** 从本地意图推导情绪；不改写用户情绪。 */
export function deriveEmotionFromIntent(intent) {
  return INTENT_TO_EMOTION[intent] || "neutral";
}

/**
 * 选择一个安全情绪类型。
 * 优先级：合法模型值 > pet_state 映射 > intent 映射 > neutral。
 */
export function resolveEmotionType({ rawEmotion, petState, intent } = {}) {
  const rawType =
    typeof rawEmotion === "string"
      ? rawEmotion
      : rawEmotion && typeof rawEmotion === "object"
        ? rawEmotion.type || rawEmotion.emotion
        : "";
  if (EMOTIONS.includes(rawType)) return rawType;

  if (PET_STATES.includes(petState) && petState !== "idle") {
    return deriveEmotionFromPetState(petState);
  }
  return deriveEmotionFromIntent(intent);
}

/**
 * 归一化情绪。非法输入不会抛错，而是返回 fallback 情绪。
 *
 * @param {unknown} raw
 * @param {{ fallbackType?: string, source?: string, now?: Date }} [options]
 */
export function sanitizeEmotion(raw, options = {}) {
  const fallbackType = EMOTIONS.includes(options.fallbackType)
    ? options.fallbackType
    : "neutral";
  const object = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const rawType =
    typeof raw === "string"
      ? raw
      : object.type || object.emotion;
  const type = EMOTIONS.includes(rawType) ? rawType : fallbackType;
  const source = typeof options.source === "string" ? options.source : "ai_reply";

  return {
    type,
    intensity: clampIntensity(
      object.intensity,
      EMOTION_DEFAULT_INTENSITY[type],
    ),
    source,
    duration_ms: clampDuration(object.duration_ms, ACTION_DURATION.default),
    reason: sanitizeReason(object.reason, ""),
    priority: EMOTION_PRIORITY[type],
    created_at:
      object.created_at && typeof object.created_at === "string"
        ? object.created_at
        : (options.now instanceof Date ? options.now.toISOString() : new Date().toISOString()),
  };
}

/**
 * 归一化动作。姿态必须是九姿态之一，动画必须在白名单内。
 * 缺失动作时根据情绪生成安全映射。
 */
export function sanitizeAction(raw, emotionType = "neutral") {
  const type = EMOTIONS.includes(emotionType) ? emotionType : "neutral";
  const object = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const pose = PET_STATES.includes(object.pose)
    ? object.pose
    : EMOTION_POSE[type];
  const animation = ACTION_ANIMATIONS.includes(object.animation)
    ? object.animation
    : EMOTION_ANIMATION[type];

  return {
    pose,
    animation,
    duration_ms: clampDuration(object.duration_ms, ACTION_DURATION.default),
    interruptible:
      typeof object.interruptible === "boolean" ? object.interruptible : true,
  };
}

/**
 * 生成一条完整的情绪 + 动作建议。
 *
 * 这是后端唯一对外的“情绪决策”入口。模型只提供建议，非法值全部回退。
 *
 * @param {{
 *   modelEmotion?: unknown,
 *   modelAction?: unknown,
 *   petState?: string,
 *   intent?: string,
 *   source?: string,
 *   now?: Date,
 * }} input
 */
export function buildEmotionSuggestion(input = {}) {
  const intent = typeof input.intent === "string" ? input.intent : "unknown";
  const petState = typeof input.petState === "string" ? input.petState : "idle";
  const fallbackType = resolveEmotionType({
    rawEmotion: input.modelEmotion,
    petState,
    intent,
  });
  const emotion = sanitizeEmotion(input.modelEmotion, {
    fallbackType,
    source: input.source || "ai_reply",
    now: input.now,
  });

  // 模型没给情绪时，reason 用 pet_state/意图生成一个可读原因，便于前端展示。
  if (!emotion.reason) {
    emotion.reason =
      PET_STATES.includes(petState) && petState !== "idle"
        ? `pet_state:${petState}`
        : `intent:${intent}`;
  }

  return {
    emotion,
    action: sanitizeAction(input.modelAction, emotion.type),
  };
}

/**
 * 判断一个普通 AI 情绪是否应该覆盖当前持久状态。
 * 持久专注/休息时，低优先级情绪不直接覆盖；完成类事件由前端本地规则放行。
 */
export function shouldShowEmotion(emotion, petState) {
  if (!emotion || !EMOTIONS.includes(emotion.type)) return false;
  if (petState === "focus" && emotion.priority < 70) return false;
  if (petState === "rest" && emotion.priority < 90) return false;
  return true;
}

/** 给测试/前端用的安全映射表。 */
export const EMOTION_MAP = Object.freeze(
  Object.fromEntries(
    EMOTIONS.map((type) => [
      type,
      Object.freeze({
        pose: EMOTION_POSE[type],
        animation: EMOTION_ANIMATION[type],
        priority: EMOTION_PRIORITY[type],
      }),
    ]),
  ),
);

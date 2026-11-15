/**
 * 阶段十四：情绪与动作的统一配置。
 *
 * 情绪、动作、姿态是三个不同概念：
 * - 情绪：happy / curious / ...
 * - 动作：wave / peek / ...
 * - 姿态：九张角色图片对应的 id（happy_wave / observing / ...）
 *
 * 本文件只放白名单和映射，不做任何 I/O，前后端测试都容易复用。
 */

/** 允许的情绪（阶段十四八类 + 阶段十九 encouraging/confused）。 */
export const EMOTIONS = Object.freeze([
  "neutral",
  "curious",
  "happy",
  "thinking",
  "focused",
  "concerned",
  "tired",
  "resting",
  "encouraging",
  "confused",
]);

/** 情绪默认强度。 */
export const EMOTION_DEFAULT_INTENSITY = Object.freeze({
  neutral: 0.2,
  curious: 0.5,
  happy: 0.7,
  thinking: 0.6,
  focused: 0.7,
  concerned: 0.6,
  tired: 0.5,
  resting: 0.5,
  encouraging: 0.7,
  confused: 0.5,
});

/**
 * 情绪优先级。数字越大越优先。
 * 与前端 animation-controller 的优先级保持一致。
 */
export const EMOTION_PRIORITY = Object.freeze({
  neutral: 10,
  curious: 45,
  happy: 50,
  thinking: 55,
  concerned: 55,
  focused: 70,
  tired: 40,
  resting: 90,
  encouraging: 52,
  confused: 48,
});

/** 情绪 → 九姿态之一。 */
export const EMOTION_POSE = Object.freeze({
  neutral: "idle",
  curious: "observing",
  happy: "happy_wave",
  thinking: "thinking",
  focused: "focus",
  concerned: "worried_hold",
  tired: "tired",
  resting: "rest",
  encouraging: "happy_wave",
  confused: "observing",
});

/** 情绪 → 动作动画名。 */
export const EMOTION_ANIMATION = Object.freeze({
  neutral: "none",
  curious: "peek",
  happy: "wave",
  thinking: "think",
  focused: "focus",
  concerned: "hold",
  tired: "droop",
  resting: "sleep",
  encouraging: "wave",
  confused: "peek",
});

/** 允许的动画名（前端会再次校验）。 */
export const ACTION_ANIMATIONS = Object.freeze([
  "none",
  "breathe",
  "wave",
  "peek",
  "think",
  "focus",
  "hold",
  "droop",
  "sleep",
  "note",
]);

/** 动作时长上下限（毫秒）。 */
export const ACTION_DURATION = Object.freeze({
  min: 800,
  max: 6000,
  default: 2400,
});

/** 姿态 → 情绪（用于模型只给 pet_state 时的本地回退）。 */
export const PET_STATE_TO_EMOTION = Object.freeze({
  idle: "neutral",
  observing: "curious",
  thinking: "thinking",
  focus: "focused",
  happy_wave: "happy",
  worried_hold: "concerned",
  tired: "tired",
  rest: "resting",
  note_push: "curious",
});

/** 意图 → 情绪（模型没有给情绪时的本地规则）。 */
export const INTENT_TO_EMOTION = Object.freeze({
  chat: "neutral",
  study: "focused",
  task: "neutral",
  timer: "focused",
  knowledge: "curious",
  emotion: "concerned",
  unknown: "neutral",
});

/** 情绪来源（仅用于诊断，不写入长期记忆）。 */
export const EMOTION_SOURCES = Object.freeze([
  "ai_reply",
  "local_event",
  "user",
  "system",
  "fallback",
]);

/** 对外的统一结构，便于测试断言字段顺序。 */
export function createEmotion(input = {}) {
  const type = EMOTIONS.includes(input.type) ? input.type : "neutral";
  return {
    type,
    intensity: EMOTION_DEFAULT_INTENSITY[type],
    source: "system",
    duration_ms: ACTION_DURATION.default,
    reason: "",
    priority: EMOTION_PRIORITY[type],
    created_at: null,
  };
}

import test from "node:test";
import assert from "node:assert/strict";

import {
  buildEmotionSuggestion,
  clampDuration,
  clampIntensity,
  deriveEmotionFromIntent,
  deriveEmotionFromPetState,
  sanitizeAction,
  sanitizeEmotion,
  shouldShowEmotion,
} from "../emotion-engine.js";
import { EMOTIONS, EMOTION_POSE, EMOTION_PRIORITY } from "../emotion-config.js";
import { createResponse } from "../response.js";
import { parseModelReply } from "../providers/parse.js";
import { buildSystemPrompt } from "../prompt-builder.js";

test("clampIntensity：限制在 0–1，非法值给默认值", () => {
  assert.equal(clampIntensity(2), 1);
  assert.equal(clampIntensity(-1), 0);
  assert.equal(clampIntensity("0.4"), 0.4);
  assert.equal(clampIntensity("bad", 0.3), 0.3);
});

test("clampDuration：0 表示保持，其他限制在 800–6000", () => {
  assert.equal(clampDuration(0), 0);
  assert.equal(clampDuration(100), 800);
  assert.equal(clampDuration(99999), 6000);
  assert.equal(clampDuration("x"), 2400);
});

test("sanitizeEmotion：未知情绪/强度/原因长度安全回退", () => {
  const emotion = sanitizeEmotion(
    { type: "angry", intensity: 9, reason: "x".repeat(200) },
    { fallbackType: "happy", source: "local_event" },
  );
  assert.equal(emotion.type, "happy");
  assert.equal(emotion.intensity, 1);
  assert.equal(emotion.source, "local_event");
  assert.equal(emotion.reason.length, 120);
  assert.equal(emotion.priority, EMOTION_PRIORITY.happy);
});

test("sanitizeAction：未知姿态/动画回退到情绪映射", () => {
  const action = sanitizeAction({ pose: "dance", animation: "spin" }, "curious");
  assert.equal(action.pose, "observing");
  assert.equal(action.animation, "peek");
  assert.equal(action.duration_ms, 2400);
});

test("buildEmotionSuggestion：模型合法建议优先", () => {
  const suggestion = buildEmotionSuggestion({
    modelEmotion: { type: "happy", intensity: 0.8, reason: "task_done" },
    modelAction: { pose: "happy_wave", animation: "wave", duration_ms: 3000 },
    petState: "thinking",
    intent: "study",
  });
  assert.equal(suggestion.emotion.type, "happy");
  assert.equal(suggestion.emotion.intensity, 0.8);
  assert.equal(suggestion.action.pose, "happy_wave");
  assert.equal(suggestion.action.animation, "wave");
  assert.equal(suggestion.action.duration_ms, 3000);
});

test("buildEmotionSuggestion：非法模型情绪按 pet_state / intent 回退", () => {
  const fromState = buildEmotionSuggestion({
    modelEmotion: { type: "not-real" },
    petState: "worried_hold",
    intent: "chat",
  });
  assert.equal(fromState.emotion.type, "concerned");

  const fromIntent = buildEmotionSuggestion({
    modelEmotion: null,
    petState: "idle",
    intent: "study",
  });
  assert.equal(fromIntent.emotion.type, "focused");
  assert.equal(fromIntent.action.pose, "focus");
});

test("情绪/姿态映射覆盖八类情绪", () => {
  for (const type of EMOTIONS) {
    assert.ok(EMOTION_POSE[type], `缺少姿态映射：${type}`);
    const emotion = sanitizeEmotion({ type }, { fallbackType: type });
    assert.equal(emotion.type, type);
    assert.ok(emotion.priority > 0);
  }
});

test("deriveEmotionFromPetState / Intent：未知值安全回退", () => {
  assert.equal(deriveEmotionFromPetState("focus"), "focused");
  assert.equal(deriveEmotionFromPetState("unknown"), "neutral");
  assert.equal(deriveEmotionFromIntent("study"), "focused");
  assert.equal(deriveEmotionFromIntent("unknown-intent"), "neutral");
});

test("shouldShowEmotion：普通 AI 情绪不覆盖持久 focus/rest", () => {
  assert.equal(shouldShowEmotion({ type: "happy", priority: 50 }, "focus"), false);
  assert.equal(shouldShowEmotion({ type: "focused", priority: 70 }, "focus"), true);
  assert.equal(shouldShowEmotion({ type: "happy", priority: 50 }, "rest"), false);
  assert.equal(shouldShowEmotion({ type: "resting", priority: 90 }, "rest"), true);
});

test("createResponse：新增 emotion/action，旧字段保持不变", () => {
  const response = createResponse({
    reply: "做题做得很稳。",
    pet_state: "happy_wave",
    intent: "study",
    provider: "glm",
    fallback_level: 1,
    emotion: { type: "happy", intensity: 0.9, reason: "progress" },
    action: { pose: "happy_wave", animation: "wave", duration_ms: 2500 },
  });
  assert.equal(response.reply, "做题做得很稳。");
  assert.equal(response.pet_state, "happy_wave");
  assert.equal(response.intent, "study");
  assert.equal(response.emotion.type, "happy");
  assert.equal(response.action.pose, "happy_wave");
});

test("createResponse：旧调用缺少情绪时自动生成安全建议", () => {
  const response = createResponse({
    reply: "好。",
    pet_state: "focus",
    provider: "glm",
    fallback_level: 1,
  });
  assert.equal(response.emotion.type, "focused");
  assert.equal(response.action.pose, "focus");
});

test("parseModelReply：保留可选 emotion/action，旧格式无多余字段", () => {
  const withEmotion = parseModelReply(
    JSON.stringify({
      reply: "好呀",
      pet_state: "happy_wave",
      emotion: { type: "happy", intensity: 0.7 },
      action: { pose: "happy_wave" },
    }),
  );
  assert.equal(withEmotion.reply, "好呀");
  assert.equal(withEmotion.emotion.type, "happy");
  assert.equal(withEmotion.action.pose, "happy_wave");

  const legacy = parseModelReply('{"reply":"好","pet_state":"idle"}');
  assert.deepEqual(legacy, { reply: "好", pet_state: "idle" });
});

test("Prompt：包含情绪/动作白名单和不随机约束", () => {
  const prompt = buildSystemPrompt({ scene: "chat" });
  assert.equal(prompt.includes("neutral"), true);
  assert.equal(prompt.includes("happy_wave"), true);
  assert.equal(prompt.includes("不随机"), true);
  assert.equal(prompt.includes("不能覆盖用户手动设置"), true);
});

/**
 * 统一响应处理测试（阶段八新增）。
 *
 * 重点验证三件事：
 * 1. 只接受我们自己的结构，不信任模型返回的任意 JSON。
 * 2. pet_state / intent 非法时回退安全默认值，而不是整条失败。
 * 3. 没有真实 token 用量时必须标 unavailable，绝不伪造。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_INTENT,
  DEFAULT_PET_STATE,
  INTENTS,
  createResponse,
  isValidResponse,
  normalizeIntent,
  normalizeUsage,
  sanitizePetState,
  sanitizeReply,
  toLegacyShape,
  validateResponse,
} from "../response.js";
import { ERROR_CODES } from "../providers/errors.js";

function assertInvalid(fn) {
  assert.throws(fn, (error) => error.code === ERROR_CODES.INVALID_RESPONSE);
}

test("createResponse：合法输入返回完整统一结构", () => {
  const response = createResponse({
    reply: "  我在呢  ",
    pet_state: "thinking",
    intent: "chat",
    provider: "glm",
    fallback_level: 1,
    request_id: "lks-1",
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });

  assert.equal(response.reply, "我在呢");
  assert.equal(response.pet_state, "thinking");
  assert.equal(response.intent, "chat");
  assert.equal(response.provider, "glm");
  assert.equal(response.fallback_level, 1);
  assert.deepEqual(response.metadata, { request_id: "lks-1" });
  assert.deepEqual(response.usage, {
    available: true,
    prompt_tokens: 10,
    completion_tokens: 5,
    total_tokens: 15,
  });
});

test("createResponse：非法 pet_state 回退 idle，非法 intent 回退 unknown", () => {
  const response = createResponse({
    reply: "你好",
    pet_state: "dancing",
    intent: "dancing",
    provider: "zhihu",
    fallback_level: 2,
  });

  assert.equal(response.pet_state, DEFAULT_PET_STATE);
  assert.equal(response.intent, DEFAULT_INTENT);
});

test("createResponse：reply 为空、provider 为空、fallback_level 非法都抛错", () => {
  assertInvalid(() => createResponse({ reply: "   ", pet_state: "idle", provider: "glm", fallback_level: 1 }));
  assertInvalid(() => createResponse({ reply: "你好", provider: "", fallback_level: 1 }));
  assertInvalid(() => createResponse({ reply: "你好", provider: "glm", fallback_level: 4 }));
  assertInvalid(() => createResponse({ reply: "你好", provider: "glm" }));
});

test("createResponse：缺少 emotion / 非法 action 不影响 reply", () => {
  const response = createResponse({
    reply: "先做五分钟就好。",
    pet_state: "idle",
    provider: "glm",
    fallback_level: 1,
    emotion: undefined,
    action: { pose: "dance", animation: "explode", duration_ms: 999999 },
  });

  assert.equal(response.reply, "先做五分钟就好。");
  assert.equal(response.pet_state, "idle");
  assert.equal(response.emotion.type, "neutral");
  assert.ok(!["dance", "explode"].includes(response.action.pose));
  assert.ok(response.action.duration_ms <= 6000);
});

test("createResponse：reply 超长按上限截断，不抛错", () => {
  const response = createResponse({
    reply: "很".repeat(1200),
    provider: "glm",
    fallback_level: 1,
  });
  assert.equal(Array.from(response.reply).length, 1000);
});

test("normalizeUsage：没有真实用量时标记 unavailable", () => {
  assert.deepEqual(normalizeUsage(null), { available: false, reason: "unavailable" });
  assert.deepEqual(normalizeUsage({ prompt_tokens: 1 }), {
    available: false,
    reason: "unavailable",
  });
  assert.deepEqual(normalizeUsage({ prompt_tokens: -1, completion_tokens: 1, total_tokens: 0 }), {
    available: false,
    reason: "unavailable",
  });
});

test("normalizeUsage：非整数用量也标记 unavailable（不四舍五入冒充）", () => {
  assert.equal(
    normalizeUsage({ prompt_tokens: 1.5, completion_tokens: 2, total_tokens: 3 }).available,
    false,
  );
});

test("sanitizePetState / normalizeIntent：白名单判定", () => {
  assert.equal(sanitizePetState("focus"), "focus");
  assert.equal(sanitizePetState("FOCUS"), "idle");
  assert.equal(sanitizePetState(null), "idle");
  assert.equal(normalizeIntent("study"), "study");
  assert.equal(normalizeIntent("nope"), "unknown");
  assert.deepEqual([...INTENTS], ["chat", "study", "task", "timer", "knowledge", "emotion", "unknown"]);
});

test("sanitizeReply：非字符串与空白返回空串", () => {
  assert.equal(sanitizeReply(123), "");
  assert.equal(sanitizeReply("  "), "");
  assert.equal(sanitizeReply(" hi "), "hi");
});

test("validateResponse：接受四字段旧结构并补齐新字段", () => {
  const response = validateResponse({
    reply: "我在",
    pet_state: "idle",
    provider: "preset",
    fallback_level: 3,
  });
  assert.equal(response.metadata.request_id, null);
  assert.equal(response.usage.available, false);
  assert.equal(response.intent, "unknown");
});

test("validateResponse：request_id 过长时归一化为 null", () => {
  const response = validateResponse({
    reply: "我在",
    provider: "glm",
    fallback_level: 1,
    metadata: { request_id: "x".repeat(80) },
  });
  assert.equal(response.metadata.request_id, null);
});

test("validateResponse：reply/provider/fallback_level 非法时抛错", () => {
  assertInvalid(() => validateResponse(null));
  assertInvalid(() => validateResponse({ reply: "", provider: "glm", fallback_level: 1 }));
  assertInvalid(() => validateResponse({ reply: "x", provider: "glm", fallback_level: 0 }));
  assertInvalid(() => validateResponse({ reply: "x", provider: "  ", fallback_level: 1 }));
});

test("isValidResponse：布尔版校验", () => {
  assert.equal(isValidResponse({ reply: "x", provider: "glm", fallback_level: 1 }), true);
  assert.equal(isValidResponse({ reply: "", provider: "glm", fallback_level: 1 }), false);
});

test("toLegacyShape：只返回阶段七的四个字段", () => {
  const legacy = toLegacyShape({
    reply: "x",
    pet_state: "idle",
    provider: "glm",
    fallback_level: 1,
    intent: "chat",
    metadata: { request_id: "id" },
    usage: { available: false, reason: "unavailable" },
  });
  assert.deepEqual(legacy, {
    reply: "x",
    pet_state: "idle",
    provider: "glm",
    fallback_level: 1,
  });
});

import test from "node:test";
import assert from "node:assert/strict";

import { createGlmProvider } from "../providers/glm.js";

/**
 * GLM Provider finish_reason 透传测试：只替换 fetch，不触碰真实网络。
 * 校验：有效值原样透传、缺失标记 unavailable、回复正文不变、未知值不伪装成 stop。
 */

function providerWith(body, { status = 200 } = {}) {
  const calls = [];
  const provider = createGlmProvider({
    apiKey: "test-key-not-real",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: status >= 200 && status < 300,
        status,
        async json() { return body; },
        async text() { return JSON.stringify(body); },
      };
    },
  });
  return { provider, calls };
}

function chatBody(finishReason, content = "你好") {
  const choice = { index: 0, message: { role: "assistant", content } };
  if (finishReason !== undefined) choice.finish_reason = finishReason;
  return { id: "x", model: "glm-4-flash", choices: [choice], usage: { prompt_tokens: 3, completion_tokens: 2 } };
}

const messages = [{ role: "user", content: "hi" }];

test("上游返回 stop：透传 stop 且 available=true", async () => {
  const { provider } = providerWith(chatBody("stop"));
  const result = await provider.complete({ messages });
  assert.equal(result.finishReason, "stop");
  assert.equal(result.finishReasonAvailable, true);
  assert.equal(result.text, "你好");
});

test("上游返回 length：透传 length（供引擎判定截断）", async () => {
  const { provider } = providerWith(chatBody("length"));
  const result = await provider.complete({ messages });
  assert.equal(result.finishReason, "length");
  assert.equal(result.finishReasonAvailable, true);
});

test("上游返回其他有效值：原样保留，不映射成 stop", async () => {
  const { provider } = providerWith(chatBody("content_filter"));
  const result = await provider.complete({ messages });
  assert.equal(result.finishReason, "content_filter");
  assert.equal(result.finishReasonAvailable, true);
  assert.notEqual(result.finishReason, "stop");
});

test("上游缺少 finish_reason：标记 unavailable 且不伪造 stop", async () => {
  const { provider } = providerWith(chatBody(undefined));
  const result = await provider.complete({ messages });
  assert.equal(result.finishReason, null);
  assert.equal(result.finishReasonAvailable, false);
});

test("上游 finish_reason 为 null：标记 unavailable", async () => {
  const { provider } = providerWith(chatBody(null));
  const result = await provider.complete({ messages });
  assert.equal(result.finishReason, null);
  assert.equal(result.finishReasonAvailable, false);
});

test("上游 choices 结构异常：沿用既有 INVALID_RESPONSE，而不是伪造成功", async () => {
  const { provider } = providerWith({ id: "x", choices: "not-an-array" });
  await assert.rejects(() => provider.complete({ messages }), (error) => {
    assert.equal(error.code, "INVALID_RESPONSE");
    return true;
  });
});

test("finish_reason 不进入用户可见回复正文", async () => {
  const { provider } = providerWith(chatBody("length", "这是一段正文"));
  const result = await provider.complete({ messages });
  assert.equal(result.text, "这是一段正文");
  assert.ok(!String(result.text).includes("length"));
});

test("聊天协议返回契约保持不变（finish_reason 只在 complete 出口透传）", async () => {
  const { provider } = providerWith(chatBody("stop", JSON.stringify({ reply: "好的", pet_state: "idle" })));
  const result = await provider.chat({ messages });
  assert.equal(result.reply, "好的");
  assert.equal(result.pet_state, "idle");
  // /chat 的前端契约不新增字段，避免响应结构变化。
  assert.equal("finishReason" in result, false);
  assert.equal("finishReasonAvailable" in result, false);
});
import assert from "node:assert/strict";
import test from "node:test";

import { createApp } from "../server.js";
import { createCooldownRegistry } from "../provider-cooldown.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

const silentLogger = { info() {}, warn() {}, error() {}, debug() {} };

function rateLimited() {
  return new AppError("限流", ERROR_CODES.RATE_LIMITED, {
    provider: "glm",
    status: 429,
    details: { upstreamCode: 1302, upstreamKind: "rate_limit" },
  });
}

/** 起一个真实 HTTP 服务：/chat 走真实 createApp，模型调用替换为受控假 Provider。 */
async function startService({ cooldown, delayMs = 30 }) {
  let calls = 0;
  const generateReply = async ({ signal }) => {
    const token = cooldown.beginCall("glm");
    if (!token.ok) {
      return {
        reply: "本地预设回复",
        provider: "preset",
        fallback_level: 3,
        pet_state: "idle",
        intent: "unknown",
      };
    }
    try {
      calls += 1;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener?.("abort", () => {
          clearTimeout(timer);
          reject(new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" }));
        }, { once: true });
      });
      cooldown.endCall(token, { success: true });
      return {
        reply: "模型回复",
        provider: "glm",
        fallback_level: 1,
        pet_state: "idle",
        intent: "unknown",
      };
    } catch (error) {
      cooldown.endCall(token, { success: false });
      cooldown.record(error, "glm");
      throw error;
    }
  };
  const app = createApp({ generateReply, logger: silentLogger, securityAuth: null });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const { port } = server.address();
  return {
    server,
    port,
    base: `http://127.0.0.1:${port}`,
    calls: () => calls,
  };
}

function postChat(base, index, signal) {
  return fetch(`${base}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: `并发请求 ${index} ${Math.random().toString(36).slice(2)}` }],
      scene: "chat",
    }),
    signal,
  });
}

test("H-1 冷却中的 20 个 HTTP /chat 并发：不触达上游", async (t) => {
  const cooldown = createCooldownRegistry({ defaults: DEFAULTS });
  cooldown.record(rateLimited(), "glm");
  const service = await startService({ cooldown });
  t.after(() => new Promise((resolve) => service.server.close(resolve)));
  const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => postChat(service.base, index)));
  const bodies = await Promise.all(responses.map((response) => response.json()));
  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(service.calls(), 0, "冷却期间不得触达上游");
  assert.ok(bodies.every((body) => body.provider === "preset"));
});

test("H-2 冷却到期瞬间 20 个 HTTP /chat 并发：只有一个探测请求到上游", async (t) => {
  const cooldown = createCooldownRegistry({ defaults: DEFAULTS });
  cooldown.record(new AppError("限流", ERROR_CODES.RATE_LIMITED, {
    provider: "glm",
    status: 429,
    details: { upstreamCode: 1302, upstreamKind: "rate_limit", retryAfterMs: 1 },
  }), "glm");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const service = await startService({ cooldown });
  t.after(() => new Promise((resolve) => service.server.close(resolve)));
  const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => postChat(service.base, index)));
  const bodies = await Promise.all(responses.map((response) => response.json()));
  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(service.calls(), 1, "半开只允许一个探测请求");
  assert.equal(bodies.filter((body) => body.provider === "glm").length, 1);
  assert.equal(cooldown.halfOpenState("glm"), null, "探测许可已释放");
  assert.equal(cooldown.isCooling("glm"), false);
});

test("H-3 探测失败后的 20 个 HTTP /chat 并发：重新冷却且不再冲击上游", async (t) => {
  const cooldown = createCooldownRegistry({ defaults: DEFAULTS });
  cooldown.record(new AppError("限流", ERROR_CODES.RATE_LIMITED, {
    provider: "glm",
    status: 429,
    details: { upstreamCode: 1302, upstreamKind: "rate_limit", retryAfterMs: 1 },
  }), "glm");
  await new Promise((resolve) => setTimeout(resolve, 5));

  let calls = 0;
  const generateReply = async () => {
    const token = cooldown.beginCall("glm");
    if (!token.ok) {
      return { reply: "本地预设回复", provider: "preset", fallback_level: 3, pet_state: "idle", intent: "unknown" };
    }
    calls += 1;
    cooldown.endCall(token, { success: false });
    cooldown.record(rateLimited(), "glm");
    throw rateLimited();
  };
  const app = createApp({ generateReply, logger: silentLogger, securityAuth: null });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const first = await postChat(base, 0);
  assert.ok(first.status >= 400 || first.status === 200, "首个探测请求被处理");
  const probeCalls = calls;
  assert.equal(probeCalls, 1);
  const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => postChat(base, index + 1)));
  assert.equal(calls, probeCalls, "重新冷却后不得继续冲击上游");
  assert.ok(responses.every((response) => response.status === 200 || response.status >= 400));
});
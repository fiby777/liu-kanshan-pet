import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry } from "../provider-cooldown.js";
import { createModelManager, createModelRegistry } from "../model-manager.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 20_000_000) {
  let current = start;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

function rateLimited() {
  return new AppError("限流", ERROR_CODES.RATE_LIMITED, {
    provider: "glm",
    status: 429,
    details: { upstreamCode: 1302, upstreamKind: "rate_limit" },
  });
}

function buildChatManager({ cooldown, behaviour, id = "glm" }) {
  const calls = [];
  const adapter = {
    id,
    label: id.toUpperCase(),
    kind: "custom",
    protocol: "custom",
    model: "test-chat-model",
    models: ["test-chat-model"],
    enabled: true,
    capabilities: { textChat: true, complete: false, chat: true },
    isConfigured: () => true,
    async chat() {
      calls.push(Date.now());
      return behaviour(calls.length);
    },
  };
  const registry = createModelRegistry({ primary: id });
  registry.register(adapter);
  return { manager: createModelManager({ registry, cooldown, logger: null }), calls };
}

test("CC-1 冷却中的路由主模型：chat 不再触达上游", async () => {
  const cooldown = createCooldownRegistry({ defaults: DEFAULTS });
  cooldown.record(rateLimited(), "glm");
  const { manager, calls } = buildChatManager({
    cooldown,
    behaviour: () => ({ reply: "不应到达" }),
  });
  await assert.rejects(
    () => manager.chat({ messages: [{ role: "user", content: "hi" }], maxTokens: 8 }),
    (error) => error.code === ERROR_CODES.MODEL_UNAVAILABLE,
  );
  assert.equal(calls.length, 0, "冷却期间不得调用上游");
});

test("CC-2 路由主模型失败：写入冷却并释放许可", async () => {
  const cooldown = createCooldownRegistry({ defaults: DEFAULTS });
  const { manager, calls } = buildChatManager({
    cooldown,
    behaviour: () => { throw rateLimited(); },
  });
  await assert.rejects(() => manager.chat({ messages: [{ role: "user", content: "hi" }], maxTokens: 8 }));
  assert.equal(calls.length, 1);
  assert.equal(cooldown.isCooling("glm"), true);
  assert.equal(cooldown.halfOpenState("glm"), null);
});

test("CC-3 到期后只允许一个探测，成功后恢复", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(), "glm");
  clock.advance(15001);
  const { manager, calls } = buildChatManager({
    cooldown,
    behaviour: () => ({ reply: "ok" }),
  });
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => manager.chat({ messages: [{ role: "user", content: "hi" }], maxTokens: 8 })),
  );
  assert.equal(calls.length, 1, "半开只放行一个探测");
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(cooldown.halfOpenState("glm"), null);
  assert.equal(cooldown.isCooling("glm"), false);
});

test("CC-4 路由主模型取消：释放许可且不写冷却", async () => {
  const cooldown = createCooldownRegistry({ defaults: DEFAULTS });
  const controller = new AbortController();
  const { manager, calls } = buildChatManager({
    cooldown,
    behaviour: () => {
      controller.abort();
      throw new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" });
    },
  });
  await assert.rejects(() => manager.chat({
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 8,
    signal: controller.signal,
  }));
  assert.equal(calls.length, 1);
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.halfOpenState("glm"), null);
});

test("CC-5 冷却中的 chat 也会返回诊断明细（attempts 分类）", async () => {
  const cooldown = createCooldownRegistry({ defaults: DEFAULTS });
  cooldown.record(rateLimited(), "glm");
  const { manager } = buildChatManager({ cooldown, behaviour: () => ({ reply: "x" }) });
  const error = await manager.chat({ messages: [{ role: "user", content: "hi" }], maxTokens: 8 }).catch((value) => value);
  assert.equal(error.code, ERROR_CODES.MODEL_UNAVAILABLE);
  assert.equal(error.details.lastCode, ERROR_CODES.RATE_LIMITED);
  assert.ok(Array.isArray(error.attempts));
  assert.equal(error.attempts.length, 1);
});
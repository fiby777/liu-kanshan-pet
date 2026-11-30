import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry } from "../provider-cooldown.js";
import { createModelManager, createModelRegistry, createProviderAdapter } from "../model-manager.js";
import { createGenerateReply } from "../fallback.js";
import { createSummaryCompleter } from "../summary/complete.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 19_000_000) {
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

function coolingRegistry(clock) {
  const registry = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  registry.record(rateLimited(), "glm");
  clock.advance(15001);
  return registry;
}

function buildManager({ registry, cooldown, behaviour }) {
  const calls = [];
  const adapter = createProviderAdapter({
    id: "glm",
    label: "GLM",
    kind: "glm",
    protocol: "glm-chat",
    model: "test-model",
    provider: {
      model: "test-model",
      async complete() {
        calls.push(Date.now());
        return behaviour(calls.length);
      },
    },
    capabilities: { textChat: true, complete: true },
  });
  registry.register(adapter);
  return { manager: createModelManager({ registry, cooldown, logger: null }), calls };
}

test("P-1 Manager：探测成功释放许可并恢复正常", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  assert.equal(cooldown.halfOpenState("glm"), null, "到期后尚未有请求认领探测"); 
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => ({ text: "ok", provider: "glm", finishReason: "stop" }),
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "p" }], maxTokens: 8 });
  assert.equal(result.text, "ok");
  assert.equal(cooldown.halfOpenState("glm"), null);
  assert.equal(cooldown.isCooling("glm"), false);
});

test("P-2 Manager：Provider 异常释放许可并进入冷却", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => { throw rateLimited(); },
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "p" }], maxTokens: 8 }));
  assert.equal(calls.length, 1);
  assert.equal(cooldown.halfOpenState("glm").probeActive, false, "许可已释放");
  assert.equal(cooldown.isCooling("glm"), true, "探测失败后重新冷却");
});

test("P-3 Manager：取消释放许可且不写冷却", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const controller = new AbortController();
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => {
      controller.abort();
      throw new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" });
    },
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "p" }], maxTokens: 8, signal: controller.signal }));
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.halfOpenState("glm").probeActive, false);
});

function buildReply({ registry, cooldown, glmChat, zhihuChat }) {
  return createGenerateReply({
    providers: { glm: { chat: glmChat }, zhihu: { chat: zhihuChat } },
    quotaMonitor: { shouldUseZhihu: async () => false },
    cooldownRegistry: cooldown,
    logger: null,
    presets: { generic: ["本地预设"] },
    random: () => 0,
  });
}

test("P-4 /chat：探测成功释放许可", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const generateReply = buildReply({
    cooldown,
    glmChat: async () => ({ reply: "你好", pet_state: "idle" }),
    zhihuChat: async () => { throw new Error("不应调用知乎"); },
  });
  const result = await generateReply({ scene: "chat", messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.provider, "glm");
  assert.equal(cooldown.halfOpenState("glm"), null);
});

test("P-5 /chat：Provider 失败释放许可并只写一次冷却", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const generateReply = buildReply({
    cooldown,
    glmChat: async () => { throw rateLimited(); },
    zhihuChat: async () => { throw new Error("不应调用知乎"); },
  });
  const result = await generateReply({ scene: "chat", messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.fallback_level, 3, "进入本地预设");
  assert.equal(cooldown.halfOpenState("glm").probeActive, false);
  assert.equal(cooldown.isCooling("glm"), true);
  const entry = cooldown.get("glm");
  assert.ok(entry.durationMs <= 15000);
});

test("P-6 /chat：调用前取消不获取也不释放探测许可", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  let calls = 0;
  const controller = new AbortController();
  controller.abort();
  const generateReply = buildReply({
    cooldown,
    glmChat: async () => { calls += 1; return { reply: "x", pet_state: "idle" }; },
    zhihuChat: async () => { calls += 1; return { reply: "y", pet_state: "idle" }; },
  });
  const result = await generateReply({ scene: "chat", messages: [{ role: "user", content: "hi" }], signal: controller.signal });
  assert.equal(calls, 0);
  assert.equal(result.provider, "preset");
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.halfOpenState("glm").probeActive, false, "未被占用的许可保持空闲，可被下一个请求探测");
});

test("P-7 长文总结：探测成功释放许可", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const complete = createSummaryCompleter({
    providers: { glm: { isConfigured: () => true, complete: async () => ({ text: "摘要", provider: "glm", finishReason: "stop" }) } },
    cooldown,
    order: ["glm"],
    logger: null,
  });
  const result = await complete({ messages: [{ role: "user", content: "长文" }], maxTokens: 64 });
  assert.equal(result.text, "摘要");
  assert.equal(cooldown.halfOpenState("glm"), null);
});

test("P-8 长文总结：Provider 异常释放许可并进入冷却", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const complete = createSummaryCompleter({
    providers: { glm: { isConfigured: () => true, complete: async () => { throw rateLimited(); } } },
    cooldown,
    order: ["glm"],
    logger: null,
  });
  await assert.rejects(() => complete({ messages: [{ role: "user", content: "长文" }], maxTokens: 64 }));
  assert.equal(cooldown.halfOpenState("glm").probeActive, false);
  assert.equal(cooldown.isCooling("glm"), true);
});

test("P-9 长文总结：取消释放许可且不写冷却", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const complete = createSummaryCompleter({
    providers: {
      glm: { isConfigured: () => true, complete: async () => { throw new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" }); } },
    },
    cooldown,
    order: ["glm"],
    logger: null,
  });
  await assert.rejects(() => complete({ messages: [{ role: "user", content: "长文" }], maxTokens: 64 }), (error) => error.code === ERROR_CODES.CANCELLED);
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.halfOpenState("glm").probeActive, false);
});

test("P-10 许可只在成功清除时约束为“调用前写入”的冷却", async () => {
  const clock = makeClock();
  const cooldown = coolingRegistry(clock);
  const probe = cooldown.beginCall("glm");
  assert.equal(probe.probe, true);
  // 探测进行中，其他请求写入新的额度冷却
  cooldown.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm" }), "glm");
  cooldown.endCall(probe, { success: true });
  assert.equal(cooldown.halfOpenState("glm"), null, "许可已释放");
  assert.equal(cooldown.isCooling("glm"), true, "期间新写入的冷却不被成功清除");
});
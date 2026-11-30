import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry } from "../provider-cooldown.js";
import { createModelManager, createModelRegistry, createProviderAdapter } from "../model-manager.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 5_000_000) {
  let current = start;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

function rateLimited(retryAfterMs) {
  return new AppError("限流", ERROR_CODES.RATE_LIMITED, {
    provider: "glm",
    status: 429,
    details: { retryAfterMs, upstreamCode: 1302, upstreamKind: "rate_limit" },
  });
}

/** 构造只有 glm 一个候选的 Manager；provider.complete 由用例控制。 */
function buildManager({ registry, cooldown, behaviour }) {
  const calls = [];
  const adapter = createProviderAdapter({
    id: "glm",
    label: "GLM",
    kind: "glm",
    protocol: "glm-chat",
    model: "glm-4-flash",
    provider: {
      model: "glm-4-flash",
      async complete() {
        calls.push(Date.now());
        return behaviour(calls.length);
      },
    },
    capabilities: { textChat: true, complete: true },
  });
  registry.register(adapter);
  const manager = createModelManager({ registry, cooldown, logger: null });
  return { manager, calls };
}

test("R1 冷却中的 Provider 不再被调用，错误里带真实冷却原因", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(20000), "glm");
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => ({ text: "不应被调用" }),
  });
  await assert.rejects(
    () => manager.complete({ messages: [{ role: "user", content: "hi" }] }),
    (error) => {
      assert.equal(error.code, ERROR_CODES.MODEL_UNAVAILABLE);
      assert.equal(error.details.lastCode, ERROR_CODES.RATE_LIMITED);
      assert.equal(error.details.lastCategory, "RATE_LIMITED");
      return true;
    },
  );
  assert.equal(calls.length, 0);
});

test("R2 冷却到期后重新选中 Provider 并真实发起请求，成功后清除冷却", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(5000), "glm");
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => ({ text: "恢复成功", finishReason: "stop" }),
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "hi" }] }));
  assert.equal(calls.length, 0);
  clock.advance(5001);
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.text, "恢复成功");
  assert.equal(calls.length, 1);
  assert.equal(cooldown.isCooling("glm"), false);
});

test("R3 成功调用会清掉此前记录的冷却", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED), "glm");
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => ({ text: "ok" }),
  });
  await manager.complete({ messages: [{ role: "user", content: "hi" }], ignoreCooldown: true });
  assert.equal(cooldown.isCooling("glm"), false);
});

test("R4 调用前已取消：不调用 Provider、不写冷却、错误是 CANCELLED", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => ({ text: "不应被调用" }),
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => manager.complete({ messages: [{ role: "user", content: "hi" }], signal: controller.signal }),
    (error) => error.code === ERROR_CODES.CANCELLED,
  );
  assert.equal(calls.length, 0);
  assert.equal(cooldown.isCooling("glm"), false);
});

test("R5 鉴权失败不写限流冷却", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => {
      throw new AppError("鉴权失败", ERROR_CODES.AUTH_FAILED, { provider: "glm", status: 401 });
    },
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "hi" }] }));
  assert.equal(cooldown.isCooling("glm"), false);
});

test("R6 限流错误会写入冷却，且额度与限流不混淆", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => { throw rateLimited(12000); },
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "hi" }] }));
  assert.equal(cooldown.get("glm").reason, ERROR_CODES.RATE_LIMITED);

  cooldown.clear("glm");
  const quota = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => { throw new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm", status: 429 }); },
  });
  await assert.rejects(() => quota.manager.complete({ messages: [{ role: "user", content: "hi" }] }));
  assert.equal(cooldown.get("glm").reason, ERROR_CODES.QUOTA_EXCEEDED);
});

test("R7 ignoreCooldown=true 允许等待后的受控重试", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(30000), "glm");
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => ({ text: "重试成功" }),
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }], ignoreCooldown: true });
  assert.equal(result.text, "重试成功");
  assert.equal(calls.length, 1);
});

test("R8 冷却期间恢复不依赖重启：只用注册表状态", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(1000), "glm");
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => ({ text: "ok" }),
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "hi" }] }));
  clock.advance(1001);
  const snapshot = cooldown.snapshot();
  assert.equal(snapshot.entries.length, 0);
  assert.equal((await manager.complete({ messages: [{ role: "user", content: "hi" }] })).text, "ok");
  assert.equal(calls.length, 1);
});
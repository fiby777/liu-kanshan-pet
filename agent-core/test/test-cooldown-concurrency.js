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

function makeClock(start = 6_000_000) {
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

function buildManager({ registry, cooldown, behaviour, id = "glm", kind = "glm" }) {
  const calls = [];
  const adapter = createProviderAdapter({
    id,
    label: id.toUpperCase(),
    kind,
    protocol: kind === "glm" ? "glm-chat" : "openai-compatible",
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
  const manager = createModelManager({ registry, cooldown, logger: null });
  return { manager, calls };
}

const ok = () => ({ text: "ok", provider: "glm", finishReason: "stop" });

test("C1 冷却期间 20 个并发请求都没有触达 Provider", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(20000), "glm");
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: ok,
  });
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, index) => manager.complete({ messages: [{ role: "user", content: `q${index}` }], maxTokens: 16 })),
  );
  assert.equal(calls.length, 0);
  assert.ok(results.every((item) => item.status === "rejected"));
  const codes = new Set(results.map((item) => item.reason?.code));
  assert.ok(codes.has(ERROR_CODES.MODEL_UNAVAILABLE));
});

test("C2 冷却到期瞬间，20 个并发只有 1 个探测请求真正调用 Provider", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(5000), "glm");
  clock.advance(5001);
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: ok,
  });
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, index) => manager.complete({ messages: [{ role: "user", content: `q${index}` }], maxTokens: 16 })),
  );
  const fulfilled = results.filter((item) => item.status === "fulfilled");
  assert.equal(calls.length, 1, "到期瞬间只允许一个探测请求");
  assert.equal(fulfilled.length, 1, "其余并发应被 half_open_busy 拒绝");
  assert.equal(fulfilled[0].value.text, "ok");
  assert.equal(cooldown.isCooling("glm"), false);
});

test("C3 探测成功后，后续并发全部放行", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(5000), "glm");
  clock.advance(5001);
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: ok,
  });
  await manager.complete({ messages: [{ role: "user", content: "probe" }], maxTokens: 16 });
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, index) => manager.complete({ messages: [{ role: "user", content: `q${index}` }], maxTokens: 16 })),
  );
  assert.equal(calls.length, 21);
  assert.ok(results.every((item) => item.text === "ok"));
});

test("C4 探测失败会重新进入冷却，其余并发不会继续冲击", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(5000), "glm");
  clock.advance(5001);
  let calls = 0;
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => {
      calls += 1;
      throw rateLimited(30000);
    },
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "probe" }], maxTokens: 16 }));
  assert.equal(calls, 1);
  assert.equal(cooldown.isCooling("glm"), true);
  assert.ok(cooldown.get("glm").durationMs >= 29000);

  const after = await Promise.allSettled(
    Array.from({ length: 10 }, () => manager.complete({ messages: [{ role: "user", content: "q" }], maxTokens: 16 })),
  );
  assert.equal(calls, 1, "重新冷却后不应再有上游调用");
  assert.ok(after.every((item) => item.status === "rejected"));
});

test("C5 不同 Provider 的冷却互不影响（注册表级隔离）", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(20000), "glm");
  assert.equal(cooldown.isCooling("glm"), true);
  assert.equal(cooldown.isCooling("zhihu"), false);
  const glmGate = cooldown.beginCall("glm");
  assert.equal(glmGate.ok, false);
  assert.equal(glmGate.reason, "cooling");
  const zhihuGate = cooldown.beginCall("zhihu");
  assert.equal(zhihuGate.ok, true);
  cooldown.endCall(zhihuGate, { success: true });
  assert.equal(cooldown.isCooling("glm"), true, "其他 Provider 的成功不影响 glm 冷却");
});

test("C6 取消/超时结束探测不造成永久锁定", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const token = cooldown.beginCall("glm");
  assert.equal(token.ok, true);
  cooldown.endCall(token, { success: false });
  assert.equal(cooldown.halfOpenState()?.glm, undefined);
  const next = cooldown.beginCall("glm");
  assert.equal(next.ok, true);
});

test("C7 更长的冷却不会被更短的覆盖，成功也不清除他人冷却", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm" }), "glm");
  const first = cooldown.get("glm");
  assert.equal(first.durationMs, 60000);
  cooldown.record(rateLimited(3000), "glm");
  assert.equal(cooldown.get("glm").untilMs, first.untilMs, "短冷却不得缩短已存在冷却");

  cooldown.record(rateLimited(3000), "zhihu");
  cooldown.markSuccess("glm");
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.isCooling("zhihu"), true, "成功清理只影响自身 Provider");
});

test("C8 冷却中与到期后的调用数量可解释（Mock 并发，非真实 429）", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(4000), "glm");
  const { manager, calls } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: ok,
  });
  await Promise.allSettled(Array.from({ length: 5 }, () => manager.complete({ messages: [{ role: "user", content: "x" }], maxTokens: 8 })));
  assert.equal(calls.length, 0);
  clock.advance(4001);
  const batch = await Promise.allSettled(Array.from({ length: 5 }, () => manager.complete({ messages: [{ role: "user", content: "y" }], maxTokens: 8 })));
  assert.equal(calls.length, 1);
  assert.equal(batch.filter((item) => item.status === "fulfilled").length, 1);
});
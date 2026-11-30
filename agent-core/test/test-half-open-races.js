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

function makeClock(start = 17_000_000) {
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
  return { manager: createModelManager({ registry, cooldown, logger: null }), calls };
}

const ok = () => ({ text: "ok", provider: "glm", finishReason: "stop" });

test("R-A 冷却刚到期：20 并发只有 1 个探测，其余按策略降级", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(4000), "glm");
  clock.advance(4001);
  const { manager, calls } = buildManager({ registry: createModelRegistry({ primary: "glm" }), cooldown, behaviour: ok });
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, index) => manager.complete({ messages: [{ role: "user", content: `q${index}` }], maxTokens: 8 })),
  );
  assert.equal(calls.length, 1);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
});

test("R-B 探测失败后 20 并发：不继续冲击上游", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(4000), "glm");
  clock.advance(4001);
  let calls = 0;
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => {
      calls += 1;
      throw rateLimited(30000);
    },
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "probe" }], maxTokens: 8 }));
  assert.equal(calls, 1);
  const batch = await Promise.allSettled(
    Array.from({ length: 20 }, () => manager.complete({ messages: [{ role: "user", content: "q" }], maxTokens: 8 })),
  );
  assert.equal(calls, 1);
  assert.ok(batch.every((item) => item.status === "rejected"));
});

test("R-C 探测成功后：HALF_OPEN 不残留，后续全部恢复", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(4000), "glm");
  clock.advance(4001);
  const { manager, calls } = buildManager({ registry: createModelRegistry({ primary: "glm" }), cooldown, behaviour: ok });
  await manager.complete({ messages: [{ role: "user", content: "probe" }], maxTokens: 8 });
  assert.equal(cooldown.halfOpenState("glm"), null);
  const batch = await Promise.all(
    Array.from({ length: 20 }, (_, index) => manager.complete({ messages: [{ role: "user", content: `q${index}` }], maxTokens: 8 })),
  );
  assert.equal(calls.length, 21);
  assert.ok(batch.every((item) => item.text === "ok"));
});

test("R-D 探测请求取消：许可释放、不写冷却、不误判成功", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(4000), "glm");
  clock.advance(4001);
  const controller = new AbortController();
  let calls = 0;
  const { manager } = buildManager({
    registry: createModelRegistry({ primary: "glm" }),
    cooldown,
    behaviour: () => {
      calls += 1;
      controller.abort();
      throw new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" });
    },
  });
  await assert.rejects(() => manager.complete({ messages: [{ role: "user", content: "p" }], maxTokens: 8, signal: controller.signal }));
  assert.equal(calls, 1);
  assert.equal(cooldown.isCooling("glm"), false, "取消不写冷却");
  assert.equal(cooldown.halfOpenState("glm").probeActive, false, "取消释放探测许可");
  const next = cooldown.beginCall("glm");
  assert.equal(next.ok, true);
  assert.equal(next.probe, true, "下一个请求重新探测，而不是被误认为已恢复");
});

test("R-E 两个 Provider 同时恢复：各自独立探测", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(3000), "glm");
  cooldown.record(rateLimited(3000), "zhihu");
  clock.advance(3001);
  const glmProbe = cooldown.beginCall("glm");
  const zhihuProbe = cooldown.beginCall("zhihu");
  assert.equal(glmProbe.probe, true);
  assert.equal(zhihuProbe.probe, true);
  assert.equal(cooldown.beginCall("glm").reason, "half_open_busy");
  assert.equal(cooldown.beginCall("zhihu").reason, "half_open_busy");
  cooldown.endCall(glmProbe, { success: true });
  assert.equal(cooldown.halfOpenState("glm"), null);
  assert.equal(cooldown.halfOpenState("zhihu").probeActive, true, "GLM 恢复不影响知乎探测");
});

test("R-F 长冷却与短冷却竞争：短冷却不覆盖长冷却，半开不能绕过长冷却", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm" }), "glm");
  const long = cooldown.get("glm");
  cooldown.record(rateLimited(3000), "glm");
  const current = cooldown.get("glm");
  assert.equal(current.untilMs, long.untilMs);
  assert.equal(current.durationMs, 60000);
  clock.advance(3001);
  const gate = cooldown.beginCall("glm");
  assert.equal(gate.ok, false);
  assert.equal(gate.reason, "cooling");
  assert.equal(gate.entry.durationMs, 60000);
});

test("R-G 探测进行中又出现新的冷却记录：探测结束时不得谎报成功", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(3000), "glm");
  clock.advance(3001);
  const probe = cooldown.beginCall("glm");
  cooldown.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm" }), "glm");
  assert.equal(cooldown.endCall(probe, { success: true }), true);
  // 探测“成功”但期间写入的冷却必须保留，不能因一次成功清空真实额度冷却
  assert.equal(cooldown.isCooling("glm"), true);
});

test("R-H 冷却中请求不占用探测许可（只读检查可重复）", () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(5000), "glm");
  const first = cooldown.beginCall("glm");
  const second = cooldown.beginCall("glm");
  assert.equal(first.reason, "cooling");
  assert.equal(second.reason, "cooling");
  assert.equal(cooldown.halfOpenState("glm"), null);
});
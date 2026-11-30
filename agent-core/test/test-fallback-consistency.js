import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry } from "../provider-cooldown.js";
import { createGenerateReply } from "../fallback.js";
import { createModelManager, createModelRegistry, createProviderAdapter } from "../model-manager.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

function makeClock(start = 9_000_000) {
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

const PRESETS = { generic: ["本地回复"] };

/**
 * 构造 /chat 降级链：glm 由行为控制，zhihu 恒成功。
 * @returns {{generateReply: Function, glmCalls: Array, zhihuCalls: Array}}
 */
function buildChat({ cooldown, clock, glmBehaviour, signal }) {
  const glmCalls = [];
  const zhihuCalls = [];
  const generateReply = createGenerateReply({
    providers: {
      glm: {
        async chat(params) {
          glmCalls.push(params);
          return glmBehaviour(glmCalls.length, params);
        },
      },
      zhihu: {
        async chat(params) {
          zhihuCalls.push(params);
          return { reply: "知乎备用回复", pet_state: "idle" };
        },
      },
    },
    quotaMonitor: { shouldUseZhihu: async () => true },
    presets: PRESETS,
    logger: null,
    now: clock.now,
    cooldownRegistry: cooldown,
    quotaCooldownMs: DEFAULTS.quotaCooldownMs,
    rateLimitCooldownMs: DEFAULTS.rateLimitCooldownMs,
    unknownRateCooldownMs: DEFAULTS.unknownRateCooldownMs,
    maxCooldownMs: DEFAULTS.maxCooldownMs,
  });
  return { generateReply, glmCalls, zhihuCalls };
}

function buildManager({ cooldown, behaviour }) {
  const calls = [];
  const registry = createModelRegistry({ primary: "glm" });
  registry.register(createProviderAdapter({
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
  }));
  return { manager: createModelManager({ registry, cooldown, logger: null }), calls };
}

test("C1 /chat 限流后写入共享冷却，备用能力接管且结果如实标注", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { generateReply, glmCalls, zhihuCalls } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => { throw rateLimited(12000); },
  });
  const first = await generateReply({ scene: "chat", messages: [{ role: "user", content: "在吗" }] });
  assert.equal(first.provider, "zhihu");
  assert.equal(first.fallback_level, 2);
  assert.equal(glmCalls.length, 1);
  assert.equal(zhihuCalls.length, 1);
  assert.equal(cooldown.get("glm").reason, ERROR_CODES.RATE_LIMITED);
});

test("C2 冷却期间 /chat 不再调用 GLM（跨请求生效）", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { generateReply, glmCalls, zhihuCalls } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => { throw rateLimited(12000); },
  });
  await generateReply({ scene: "chat", messages: [{ role: "user", content: "第一次" }] });
  const second = await generateReply({ scene: "chat", messages: [{ role: "user", content: "第二次" }] });
  assert.equal(second.provider, "zhihu");
  assert.equal(glmCalls.length, 1, "冷却中不应再次调用 GLM");
  assert.equal(zhihuCalls.length, 2);
});

test("C3 同一冷却事实对知识分析路径生效（Manager 也跳过 GLM）", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(rateLimited(20000), "glm");
  const { manager, calls } = buildManager({ cooldown, behaviour: () => ({ text: "不应调用" }) });
  await assert.rejects(
    () => manager.complete({ messages: [{ role: "user", content: "分析" }] }),
    (error) => error.details.lastCategory === "RATE_LIMITED",
  );
  assert.equal(calls.length, 0);
});

test("C4 冷却到期后两条路径都恢复，且成功会清除冷却", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { generateReply, glmCalls } = buildChat({
    cooldown,
    clock,
    glmBehaviour: (n) => {
      if (n === 1) throw rateLimited(4000);
      return { reply: "GLM 已恢复", pet_state: "idle" };
    },
  });
  await generateReply({ scene: "chat", messages: [{ role: "user", content: "第一次" }] });
  assert.equal(glmCalls.length, 1);
  clock.advance(4001);
  const { manager, calls } = buildManager({ cooldown, behaviour: () => ({ text: "分析成功" }) });
  const result = await manager.complete({ messages: [{ role: "user", content: "分析" }] });
  assert.equal(result.text, "分析成功");
  assert.equal(calls.length, 1);
  assert.equal(cooldown.isCooling("glm"), false);
  const recovered = await generateReply({ scene: "chat", messages: [{ role: "user", content: "恢复后" }] });
  assert.equal(recovered.provider, "glm");
  assert.equal(glmCalls.length, 2);
});

test("C5 取消后不调用备用模型、不写冷却、结果不冒充成功", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const controller = new AbortController();
  const { generateReply, glmCalls, zhihuCalls } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => { throw new AppError("取消", ERROR_CODES.CANCELLED, { provider: "glm" }); },
  });
  controller.abort();
  const result = await generateReply({
    scene: "chat",
    messages: [{ role: "user", content: "在吗" }],
    signal: controller.signal,
  });
  assert.equal(result.provider, "preset");
  assert.equal(result.fallback_level, 3);
  assert.equal(glmCalls.length, 0, "已取消不应发起主模型请求");
  assert.equal(zhihuCalls.length, 0, "已取消不应发起备用模型请求");
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.isCooling("zhihu"), false);
});

test("C6 单次请求最多两级模型调用，不产生重复降级", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { generateReply, glmCalls, zhihuCalls } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => { throw rateLimited(12000); },
  });
  const result = await generateReply({ scene: "chat", messages: [{ role: "user", content: "在吗" }] });
  assert.equal(result.fallback_level, 2);
  assert.equal(glmCalls.length + zhihuCalls.length, 2);
});

test("C7 鉴权失败不使用限流冷却，但依旧进入既有降级", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { generateReply, zhihuCalls } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => { throw new AppError("鉴权", ERROR_CODES.AUTH_FAILED, { provider: "glm", status: 401 }); },
  });
  const result = await generateReply({ scene: "chat", messages: [{ role: "user", content: "在吗" }] });
  assert.equal(result.provider, "zhihu");
  assert.equal(zhihuCalls.length, 1);
  assert.equal(cooldown.isCooling("glm"), false);
});

test("C8 额度冷却可查询，未知 Provider 名不会被写入", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  cooldown.record(new AppError("额度", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm" }), "glm");
  cooldown.record(rateLimited(5000), "ghu"); // 非白名单名称，应被忽略
  const snapshot = cooldown.snapshot();
  assert.equal(snapshot.entries.length, 1);
  assert.equal(snapshot.entries[0].provider, "glm");
  assert.equal(snapshot.entries[0].reason, ERROR_CODES.QUOTA_EXCEEDED);
  assert.ok(snapshot.entries[0].remainingMs <= DEFAULTS.quotaCooldownMs);
});
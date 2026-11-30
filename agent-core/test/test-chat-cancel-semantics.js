import assert from "node:assert/strict";
import test from "node:test";

import { createCooldownRegistry } from "../provider-cooldown.js";
import { createGenerateReply } from "../fallback.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const DEFAULTS = {
  quotaCooldownMs: 60000,
  rateLimitCooldownMs: 15000,
  unknownRateCooldownMs: 10000,
  maxCooldownMs: 300000,
};

const PRESETS = { generic: ["本地预设回复"] };

function makeClock(start = 11_000_000) {
  let current = start;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

function buildChat({ cooldown, clock, glmBehaviour }) {
  const glmCalls = [];
  const zhihuCalls = [];
  const warnings = [];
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
    logger: { warn: (message, meta) => warnings.push({ message, meta }) },
    now: clock.now,
    cooldownRegistry: cooldown,
    quotaCooldownMs: DEFAULTS.quotaCooldownMs,
    rateLimitCooldownMs: DEFAULTS.rateLimitCooldownMs,
    unknownRateCooldownMs: DEFAULTS.unknownRateCooldownMs,
    maxCooldownMs: DEFAULTS.maxCooldownMs,
  });
  return { generateReply, glmCalls, zhihuCalls, warnings };
}

test("X1 调用前已取消：一个请求都不发，状态 CANCELLED，不写冷却", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const controller = new AbortController();
  controller.abort();
  const { generateReply, glmCalls, zhihuCalls, warnings } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => ({ reply: "不应调用", pet_state: "idle" }),
  });
  const result = await generateReply({
    scene: "chat",
    messages: [{ role: "user", content: "你好" }],
    signal: controller.signal,
  });
  assert.equal(glmCalls.length, 0);
  assert.equal(zhihuCalls.length, 0);
  assert.equal(result.provider, "preset");
  const failures = warnings.flatMap((item) => item.meta?.failures || []);
  assert.deepEqual(failures.map((item) => [item.provider, item.code]), [["glm", ERROR_CODES.CANCELLED]]);
  assert.equal(cooldown.isCooling("glm"), false);
});

test("X2 主 Provider 请求中取消：不再调用备用模型，也不计入普通失败", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { generateReply, glmCalls, zhihuCalls, warnings } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => {
      throw new AppError("请求已取消", ERROR_CODES.CANCELLED, { provider: "glm" });
    },
  });
  const result = await generateReply({ scene: "chat", messages: [{ role: "user", content: "你好" }] });
  assert.equal(glmCalls.length, 1);
  assert.equal(zhihuCalls.length, 0, "取消后不得再请求备用模型");
  assert.equal(result.provider, "preset");
  const failures = warnings.flatMap((item) => item.meta?.failures || []);
  assert.deepEqual(failures.map((item) => [item.provider, item.code]), [["glm", ERROR_CODES.CANCELLED]]);
  assert.equal(cooldown.isCooling("glm"), false);
  assert.equal(cooldown.isCooling("zhihu"), false);
});

test("X3 请求超时仍是 TIMEOUT，会走原有降级且不写冷却", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const { generateReply, glmCalls, zhihuCalls } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => {
      throw new AppError("请求超时", ERROR_CODES.TIMEOUT, { provider: "glm" });
    },
  });
  const result = await generateReply({ scene: "chat", messages: [{ role: "user", content: "你好" }] });
  assert.equal(glmCalls.length, 1);
  assert.equal(zhihuCalls.length, 1, "超时不是取消，允许保持原有备用路径");
  assert.equal(result.provider, "zhihu", "超时仍走原有降级链");
  assert.equal(cooldown.isCooling("glm"), false, "超时不产生冷却");
});

test("X4 取消信号会传到 Provider（不吞掉 AbortSignal）", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const controller = new AbortController();
  let seenSignal = null;
  const { generateReply } = buildChat({
    cooldown,
    clock,
    glmBehaviour: (count, params) => {
      seenSignal = params.signal;
      controller.abort();
      throw new AppError("请求已取消", ERROR_CODES.CANCELLED, { provider: "glm" });
    },
  });
  await generateReply({ scene: "chat", messages: [{ role: "user", content: "你好" }], signal: controller.signal });
  assert.ok(seenSignal, "Provider 必须拿到 signal");
  assert.equal(seenSignal.aborted, true);
});

test("X5 取消不会影响其他并发请求（隔离）", async () => {
  const clock = makeClock();
  const cooldown = createCooldownRegistry({ now: clock.now, defaults: DEFAULTS });
  const cancelled = new AbortController();
  cancelled.abort();
  let normalCalls = 0;
  const { generateReply } = buildChat({
    cooldown,
    clock,
    glmBehaviour: () => {
      normalCalls += 1;
      return { reply: "正常回复", pet_state: "idle" };
    },
  });
  const [first, second] = await Promise.all([
    generateReply({ scene: "chat", messages: [{ role: "user", content: "取消这个" }], signal: cancelled.signal }),
    generateReply({ scene: "chat", messages: [{ role: "user", content: "正常这个" }] }),
  ]);
  assert.equal(normalCalls, 1);
  assert.equal(first.provider, "preset");
  assert.equal(second.provider, "glm");
  assert.equal(second.reply, "正常回复");
});
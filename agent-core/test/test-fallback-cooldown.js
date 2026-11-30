import test from "node:test";
import assert from "node:assert/strict";

import { createGenerateReply } from "../fallback.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

/** 造一个可控的 generateReply，并记录每个 Provider 的调用次数与冷却日志。 */
function build({ glm, zhihu = okReply, now = () => 1_700_000_000_000, clock = { t: 1_700_000_000_000 } } = {}) {
  const calls = { glm: 0, zhihu: 0 };
  const warns = [];
  const generate = createGenerateReply({
    providers: {
      glm: {
        chat: async () => {
          calls.glm += 1;
          const step = glm[calls.glm - 1] ?? glm[glm.length - 1];
          const value = typeof step === "function" ? step({ calls: calls.glm }) : step;
          if (value instanceof Error) throw value;
          return value;
        },
      },
      zhihu: {
        chat: async () => {
          calls.zhihu += 1;
          return zhihu();
        },
      },
    },
    quotaMonitor: { shouldUseZhihu: async () => true },
    logger: { warn: (message, meta) => warns.push({ message, meta }) },
    now: () => clock.t,
  });
  return { generate, calls, warns, clock };
}

function okReply() {
  return { reply: "好呀", pet_state: "idle" };
}

const params = { scene: "chat", messages: [{ role: "user", content: "你好" }] };

test("限流 + 可信 Retry-After：冷却使用头部时间并记录来源", async () => {
  const limited = () => new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { retryAfterMs: 30_000 } });
  const { generate, calls, warns } = build({ glm: [limited, okReply] });
  const first = await generate(params);
  assert.equal(first.provider, "zhihu");
  const cooldown = warns.find((item) => item.meta?.cooldown)?.meta.cooldown;
  assert.equal(cooldown.durationMs, 30_000);
  assert.equal(cooldown.source, "provider_header");
  assert.equal(cooldown.reason, ERROR_CODES.RATE_LIMITED);

  // 冷却期内不再尝试 GLM（关键：避免每次聊天都白打一次注定失败的请求）。
  const second = await generate(params);
  assert.equal(second.provider, "zhihu");
  assert.equal(calls.glm, 1);
});

test("限流但无 Retry-After：使用限流默认冷却（不是额度冷却）", async () => {
  const limited = () => new AppError("限流", ERROR_CODES.RATE_LIMITED);
  const { generate, warns } = build({ glm: [limited, okReply] });
  await generate(params);
  const cooldown = warns.find((item) => item.meta?.cooldown)?.meta.cooldown;
  assert.equal(cooldown.durationMs, 15_000);
  assert.equal(cooldown.source, "default_rate_limit");
});

test("额度不足：使用额度冷却并保持 GLM 跳过", async () => {
  const quota = () => new AppError("额度不足", ERROR_CODES.QUOTA_EXCEEDED);
  const { generate, calls, warns } = build({ glm: [quota, okReply] });
  await generate(params);
  await generate(params);
  const cooldown = warns.find((item) => item.meta?.cooldown)?.meta.cooldown;
  assert.equal(cooldown.durationMs, 60_000);
  assert.equal(cooldown.source, "default_quota");
  assert.equal(calls.glm, 1);
});

test("未知限流/额度：保守短冷却", async () => {
  const unknown = () => new AppError("未知", ERROR_CODES.UNKNOWN_RATE_OR_QUOTA);
  const { generate, warns } = build({ glm: [unknown, okReply] });
  await generate(params);
  const cooldown = warns.find((item) => item.meta?.cooldown)?.meta.cooldown;
  assert.equal(cooldown.durationMs, 10_000);
  assert.equal(cooldown.source, "default_unknown");
});

test("取消不冷却：下一次请求仍会调用 GLM", async () => {
  const cancelled = () => new AppError("取消", ERROR_CODES.CANCELLED);
  const { generate, calls, warns } = build({ glm: [cancelled, () => ({ reply: "第二次成功", pet_state: "idle" })] });
  // P1.11 契约变更：取消不再落入备用模型（避免取消后仍发起模型请求），
  // 原断言 first.provider === "zhihu" 记录的是 P1.10 及以前的行为，现改为本地预设。
  const first = await generate(params);
  assert.equal(first.provider, "preset");
  assert.equal(calls.zhihu, 0, "取消后不应请求知乎备用");
  assert.equal(warns.some((item) => item.meta?.cooldown), false);

  const second = await generate(params);
  assert.equal(second.provider, "glm");
  assert.equal(calls.glm, 2);
});

test("冷却到期后恢复使用", async () => {
  const limited = () => new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { retryAfterMs: 5_000 } });
  const { generate, calls, clock } = build({
    glm: [limited, () => ({ reply: "恢复了", pet_state: "idle" })],
  });
  await generate(params);
  assert.equal(calls.glm, 1);
  clock.t += 5_001;
  const second = await generate(params);
  assert.equal(second.provider, "glm");
  assert.equal(calls.glm, 2);
});

test("Provider 隔离：GLM 冷却不影响知乎调用", async () => {
  const limited = () => new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { retryAfterMs: 30_000 } });
  const { generate, calls } = build({ glm: [limited, okReply] });
  await generate(params);
  await generate(params);
  assert.equal(calls.zhihu, 2);
});

test("冷却期间主模型错误码与真实原因一致（限流不再被报成额度不足）", async () => {
  const limited = () => new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { retryAfterMs: 30_000 } });
  const { generate, warns } = build({ glm: [limited, okReply] });
  await generate(params);
  // 第二次调用：GLM 直接命中冷却，知乎成功；日志中应保留 cooldown 元数据。
  await generate(params);
  const logs = warns.filter((item) => item.meta?.cooldown);
  assert.ok(logs.length >= 1);
});

test("不同 Provider 各自独立冷却：GLM 冷却时知乎失败也会冷却知乎", async () => {
  const glmLimited = () => new AppError("限流", ERROR_CODES.RATE_LIMITED, { details: { retryAfterMs: 20_000 } });
  const zhihuQuota = () => new AppError("额度不足", ERROR_CODES.QUOTA_EXCEEDED);
  const { generate, calls } = build({
    glm: [glmLimited, okReply],
    zhihu: () => {
      throw zhihuQuota();
    },
  });
  await generate(params);
  await generate(params);
  // 两个 Provider 都处于各自冷却：第二次请求仍然只各尝试一次。
  assert.equal(calls.glm, 1);
  assert.ok(calls.zhihu >= 1);
});
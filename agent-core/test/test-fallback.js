/**
 * 三级降级系统单元测试。
 *
 * 全部使用注入的 Mock Provider，不发起任何真实网络请求。
 * 除了返回值，还必须验证「实际调用了谁、按什么顺序、调用了几次」。
 *
 * 方案 B 的降级链：GLM（level 1）→ 知乎（level 2，先查额度）→ 本地预设（level 3）。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createGenerateReply } from "../fallback.js";
import { createQuotaMonitor } from "../quota-monitor.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const PRESETS = JSON.parse(
  readFileSync(new URL("../presets.json", import.meta.url), "utf8"),
);

const USER_MESSAGES = [{ role: "user", content: "今天有点累" }];

/** 构造一个可记录调用的 Mock Provider。 */
function makeProvider(name, behavior, calls) {
  return {
    async chat(args) {
      calls.push({ provider: name, scene: args.scene, messages: args.messages });
      if (behavior instanceof Error) throw behavior;
      if (typeof behavior === "function") return behavior(args);
      return behavior ?? { reply: `${name} 的回复`, pet_state: "idle", provider: name };
    },
  };
}

/**
 * 搭建测试环境。
 * quota 可以是布尔值，也可以是返回布尔值的函数（用来模拟「额度查询失败」等场景）。
 */
function setup(options = {}) {
  const { glm, zhihu, quota = true, quotaMonitor } = options;
  // 允许传数字（固定随机结果）或函数；默认固定为 0，保证测试可重复。
  const randomOption = options.random ?? 0;
  const random = typeof randomOption === "function" ? randomOption : () => randomOption;
  const calls = [];
  const quotaChecks = [];

  const providers = {
    zhihu: makeProvider("zhihu", zhihu, calls),
    glm: makeProvider("glm", glm, calls),
  };

  const monitor = quotaMonitor ?? {
    async shouldUseZhihu() {
      quotaChecks.push(true);
      return typeof quota === "function" ? quota() : quota;
    },
  };

  const generateReply = createGenerateReply({
    providers,
    quotaMonitor: monitor,
    presets: PRESETS,
    random,
    now: options.now,
    quotaCooldownMs: options.quotaCooldownMs,
  });

  return {
    generateReply,
    providers,
    calls,
    quotaChecks,
    countOf(provider) {
      return calls.filter((item) => item.provider === provider).length;
    },
  };
}

test("1. GLM 成功：主模型返回，fallback_level=1，不查知乎额度", async () => {
  const { generateReply, calls, quotaChecks } = setup({
    glm: { reply: "  我在呢  ", pet_state: "thinking", provider: "glm" },
  });
  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });

  assert.deepEqual(
    {
      reply: result.reply,
      pet_state: result.pet_state,
      provider: result.provider,
      fallback_level: result.fallback_level,
    },
    {
      reply: "我在呢",
      pet_state: "thinking",
      provider: "glm",
      fallback_level: 1,
    },
  );
  // 阶段八新增字段：意图走本地规则（「今天有点累」没有命中任何规则 → unknown，
  // 不伪造识别结果），request_id 未提供时为 null，usage 未上报时 unavailable。
  assert.equal(result.intent, "unknown");
  assert.deepEqual(result.metadata, { request_id: null });
  assert.equal(result.usage.available, false);
  assert.deepEqual(calls.map((item) => item.provider), ["glm"]);
  assert.equal(quotaChecks.length, 0, "GLM 是主模型时不应查询知乎额度");
});

test("2. GLM 失败后切换知乎，fallback_level=2，且先查额度", async () => {
  const { generateReply, calls, countOf, quotaChecks } = setup({
    glm: new AppError("GLM 超时", ERROR_CODES.TIMEOUT, { provider: "glm" }),
    zhihu: { reply: "换我来", pet_state: "rest", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.equal(result.reply, "换我来");
  assert.equal(result.pet_state, "rest");
  assert.deepEqual(calls.map((item) => item.provider), ["glm", "zhihu"]);
  assert.equal(countOf("glm"), 1);
  assert.equal(quotaChecks.length, 1, "备用模型为知乎时必须检查额度");
});

test("3. GLM 额度耗尽（QUOTA_EXCEEDED）时切换知乎", async () => {
  const { generateReply, calls } = setup({
    glm: new AppError("GLM 限流", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm" }),
    zhihu: { reply: "知乎接住", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "knowledge", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.deepEqual(calls.map((item) => item.provider), ["glm", "zhihu"]);
});

test("4. GLM 超时后切换知乎，不会把失败当成功", async () => {
  const { generateReply, calls } = setup({
    glm: new AppError("GLM 请求超时", ERROR_CODES.TIMEOUT, { provider: "glm" }),
  });
  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.equal(calls.length, 2);
});

test("5. GLM 网络错误后切换知乎", async () => {
  const { generateReply, calls } = setup({
    glm: new AppError("GLM 网络错误", ERROR_CODES.NETWORK_ERROR, { provider: "glm" }),
  });
  const result = await generateReply({ scene: "chat", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.deepEqual(calls.map((item) => item.provider), ["glm", "zhihu"]);
});

test("6. GLM 返回非法 pet_state 时回退 idle，但保留这条回复（不切换知乎）", async () => {
  const { generateReply, calls } = setup({
    glm: { reply: "乱码", pet_state: "dancing", provider: "glm" },
    zhihu: { reply: "知乎兜底", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  assert.equal(result.provider, "glm");
  assert.equal(result.fallback_level, 1);
  assert.equal(result.pet_state, "idle");
  assert.equal(result.reply, "乱码");
  assert.deepEqual(calls.map((item) => item.provider), ["glm"]);
});

test("7. GLM 返回空 reply 时按失败处理并切换知乎", async () => {
  const { generateReply } = setup({
    glm: { reply: "   ", pet_state: "idle", provider: "glm" },
    zhihu: { reply: "知乎兜底", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "task", messages: USER_MESSAGES });
  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
});

test("8. GLM 队列等待超时后切换知乎", async () => {
  const { generateReply, calls } = setup({
    glm: new AppError("排队超时", ERROR_CODES.QUEUE_TIMEOUT, { provider: "glm" }),
    zhihu: { reply: "知乎接住", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "chat", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.deepEqual(calls.map((item) => item.provider), ["glm", "zhihu"]);
});

test("9. 知乎额度不足时跳过知乎，进入本地预设（不会调用知乎）", async () => {
  const { generateReply, countOf, quotaChecks } = setup({
    quota: false,
    glm: new AppError("GLM 挂了", ERROR_CODES.TIMEOUT, { provider: "glm" }),
  });
  const result = await generateReply({ scene: "knowledge", messages: USER_MESSAGES });

  assert.equal(result.provider, "preset");
  assert.equal(result.fallback_level, 3);
  assert.equal(countOf("zhihu"), 0, "额度不足时不能调用知乎");
  assert.equal(quotaChecks.length, 1);
});

test("10. 额度查询失败时 fail-open 允许尝试知乎，且不伪造额度", async () => {
  const calls = [];
  const providers = {
    zhihu: makeProvider("zhihu", { reply: "知乎仍可尝试", pet_state: "idle", provider: "zhihu" }, calls),
    glm: makeProvider("glm", new AppError("GLM 挂了", ERROR_CODES.TIMEOUT, { provider: "glm" }), calls),
  };
  const quotaMonitor = createQuotaMonitor({
    getQuota: async () => {
      throw new AppError("额度接口挂了", ERROR_CODES.TIMEOUT, { provider: "zhihu" });
    },
  });
  const generateReply = createGenerateReply({ providers, quotaMonitor, presets: PRESETS });

  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.deepEqual(calls.map((item) => item.provider), ["glm", "zhihu"]);
  assert.equal(quotaMonitor.getStatus().status, "unknown");
  assert.equal(quotaMonitor.getStatus().remaining, null);
});

test("11. 两个模型都失败时返回本地预设，fallback_level=3", async () => {
  const { generateReply, calls } = setup({
    glm: new AppError("GLM 挂了", ERROR_CODES.PROVIDER_HTTP_ERROR, { provider: "glm", status: 500 }),
    zhihu: new AppError("知乎挂了", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
  });
  const result = await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  assert.equal(result.provider, "preset");
  assert.equal(result.fallback_level, 3);
  assert.equal(result.pet_state, "idle");
  assert.ok(PRESETS.emotion.includes(result.reply), "预设必须来自 emotion 分组");
  assert.equal(calls.length, 2);
});

test("12. 所有已知场景的主模型都是 GLM，未知场景也安全默认 GLM", async () => {
  for (const scene of ["emotion", "study", "zhihu", "chat", "task", "knowledge", "mystery"]) {
    const { generateReply, calls, quotaChecks } = setup();
    const result = await generateReply({ scene, messages: USER_MESSAGES });
    assert.equal(result.provider, "glm", `场景 ${scene} 应使用 GLM`);
    assert.equal(result.fallback_level, 1);
    assert.equal(calls[0].provider, "glm");
    assert.equal(quotaChecks.length, 0);
  }
});

test("13. GLM 收到保留 system 角色的消息（原生支持 system）", async () => {
  const { generateReply, calls } = setup();
  await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  const glmCall = calls.find((item) => item.provider === "glm");
  assert.ok(glmCall);
  assert.equal(glmCall.messages[0].role, "system");
  assert.match(glmCall.messages[0].content, /刘看山/);
  assert.match(glmCall.messages[0].content, /JSON/);
  assert.equal(glmCall.messages.at(-1).content, "今天有点累");
});

test("14. 知乎作为备用时同样收到 system 角色与场景提示词", async () => {
  const { generateReply, calls } = setup({
    glm: new AppError("GLM 挂了", ERROR_CODES.TIMEOUT, { provider: "glm" }),
  });
  await generateReply({ scene: "study", messages: USER_MESSAGES });

  const zhihuCall = calls.find((item) => item.provider === "zhihu");
  assert.ok(zhihuCall);
  assert.equal(zhihuCall.messages[0].role, "system");
  assert.match(zhihuCall.messages[0].content, /学习场景/);
  assert.equal(zhihuCall.messages.at(-1).content, "今天有点累");
});

test("15. 系统提示词强制要求 JSON 输出并包含姿态约束", async () => {
  const { generateReply, calls } = setup();
  await generateReply({ scene: "study", messages: USER_MESSAGES });

  const system = calls[0].messages[0].content;
  assert.match(system, /JSON/);
  assert.match(system, /pet_state/);
  assert.match(system, /reply/);
});

test("16. 预设兜底按场景分组，不同场景使用不同分组", async () => {
  const taskRun = setup({
    glm: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "glm" }),
    zhihu: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    random: 0,
  });
  const taskResult = await taskRun.generateReply({ scene: "task", messages: USER_MESSAGES });

  const knowledgeRun = setup({
    glm: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "glm" }),
    zhihu: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    random: 0,
  });
  const knowledgeResult = await knowledgeRun.generateReply({
    scene: "knowledge",
    messages: USER_MESSAGES,
  });

  assert.equal(taskResult.reply, PRESETS.task[0]);
  assert.equal(knowledgeResult.reply, PRESETS.knowledge[0]);
  assert.notEqual(taskResult.reply, knowledgeResult.reply);
});

test("17. 预设随机选择遵循注入的 random", async () => {
  const { generateReply } = setup({
    glm: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "glm" }),
    zhihu: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    random: 0.999999,
  });
  const result = await generateReply({ scene: "chat", messages: USER_MESSAGES });
  assert.equal(result.reply, PRESETS.chat[PRESETS.chat.length - 1]);
});

test("18. GLM 成功时知乎一次都不会被调用，也不查额度", async () => {
  const { generateReply, countOf, quotaChecks } = setup();
  await generateReply({ scene: "knowledge", messages: USER_MESSAGES });

  assert.equal(countOf("glm"), 1);
  assert.equal(countOf("zhihu"), 0);
  assert.equal(quotaChecks.length, 0);
});

test("19. 知乎额度不足且 GLM 失败时，知乎调用次数为 0", async () => {
  const { generateReply, countOf, quotaChecks } = setup({
    quota: false,
    glm: new AppError("GLM 挂了", ERROR_CODES.TIMEOUT, { provider: "glm" }),
  });
  await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  assert.equal(countOf("zhihu"), 0);
  assert.equal(quotaChecks.length, 1);
});

test("20. 非法输入（空 messages）抛 INVALID_REQUEST，且不调用任何模型", async () => {
  const { generateReply, calls, quotaChecks } = setup();

  await assert.rejects(
    () => generateReply({ scene: "chat", messages: [] }),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
  assert.equal(calls.length, 0, "参数校验失败时不能调用模型");
  assert.equal(quotaChecks.length, 0);
});

test("21. 非法 role 同样在进入模型前被拒绝", async () => {
  const { generateReply, calls } = setup();
  await assert.rejects(
    () => generateReply({ scene: "chat", messages: [{ role: "tool", content: "x" }] }),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
  assert.equal(calls.length, 0);
});

test("22. 不修改调用方传入的 messages 数组与对象", async () => {
  const messages = [{ role: "user", content: "原内容" }];
  const { generateReply } = setup();
  await generateReply({ scene: "chat", messages });

  assert.deepEqual(messages, [{ role: "user", content: "原内容" }]);
});

test("23. Provider 未分类异常也会触发降级，不会让请求崩溃", async () => {
  const { generateReply, calls } = setup({
    glm: new Error("boom"),
    zhihu: { reply: "知乎接住", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "task", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.equal(calls.length, 2);
});

test("24. 预设文件本身满足要求：至少 20 条、每条不超过 30 字", () => {
  const all = Object.values(PRESETS).flat();
  assert.ok(all.length >= 20, `预设总数应至少 20 条，实际 ${all.length}`);
  for (const reply of all) {
    assert.equal(typeof reply, "string");
    assert.ok(reply.trim().length > 0);
    assert.ok(Array.from(reply).length <= 30, `预设过长：${reply}`);
  }
  for (const scene of ["chat", "emotion", "task", "study", "knowledge", "zhihu", "generic"]) {
    assert.ok(Array.isArray(PRESETS[scene]) && PRESETS[scene].length > 0, `缺少 ${scene} 分组`);
  }
});

test("25. 三个降级级别的 provider 与 fallback_level 一一对应", async () => {
  const level1 = await setup().generateReply({ scene: "study", messages: USER_MESSAGES });
  assert.deepEqual([level1.provider, level1.fallback_level], ["glm", 1]);

  const level2 = await setup({
    glm: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "glm" }),
  }).generateReply({ scene: "study", messages: USER_MESSAGES });
  assert.deepEqual([level2.provider, level2.fallback_level], ["zhihu", 2]);

  const level3 = await setup({
    glm: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "glm" }),
    zhihu: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
  }).generateReply({ scene: "study", messages: USER_MESSAGES });
  assert.deepEqual([level3.provider, level3.fallback_level], ["preset", 3]);
});

test("26. 主模型只调用一次，降级顺序严格为 GLM → 知乎 → 预设", async () => {
  const { generateReply, calls } = setup({
    glm: new AppError("GLM 失败", ERROR_CODES.PROVIDER_HTTP_ERROR, { provider: "glm", status: 503 }),
    zhihu: new AppError("知乎失败", ERROR_CODES.INVALID_RESPONSE, { provider: "zhihu" }),
  });
  const result = await generateReply({ scene: "chat", messages: USER_MESSAGES });

  assert.deepEqual(calls.map((item) => item.provider), ["glm", "zhihu"]);
  assert.equal(result.provider, "preset");
  assert.equal(result.fallback_level, 3);
});

test("27. 第二轮失败、第三轮恢复：失败不会永久跳过 GLM", async () => {
  let glmCalls = 0;
  const { generateReply, calls } = setup({
    glm: () => {
      glmCalls += 1;
      if (glmCalls === 2) {
        throw new AppError("第二轮超时", ERROR_CODES.TIMEOUT, { provider: "glm" });
      }
      return { reply: `GLM 第 ${glmCalls} 次回复`, pet_state: "idle", provider: "glm" };
    },
    zhihu: { reply: "知乎接住第二轮", pet_state: "idle", provider: "zhihu" },
  });

  const first = await generateReply({ scene: "chat", messages: USER_MESSAGES });
  const second = await generateReply({ scene: "chat", messages: USER_MESSAGES });
  const third = await generateReply({ scene: "chat", messages: USER_MESSAGES });

  assert.equal(first.provider, "glm");
  assert.equal(second.provider, "zhihu");
  assert.equal(third.provider, "glm");
  assert.deepEqual(calls.map((item) => item.provider), ["glm", "glm", "zhihu", "glm"]);
  assert.equal(glmCalls, 3);
});

test("28. 历史 assistant 纯文本在送入模型前归一化为 JSON", async () => {
  const { generateReply, calls } = setup();
  const messages = [
    { role: "user", content: "第一问" },
    { role: "assistant", content: "第一答" },
    { role: "user", content: "第二问" },
  ];

  await generateReply({ scene: "chat", messages });

  const sent = calls[0].messages;
  const assistant = sent.find((item) => item.role === "assistant");
  assert.deepEqual(JSON.parse(assistant.content), {
    reply: "第一答",
    pet_state: "idle",
  });
  assert.equal(sent[sent.length - 1].content, "第二问");
});

test("29. 429/额度冷却有时限，冷却结束后重新尝试 GLM", async () => {
  let t = 1000;
  let glmCalls = 0;
  const { generateReply, calls } = setup({
    now: () => t,
    quotaCooldownMs: 60000,
    glm: () => {
      glmCalls += 1;
      if (glmCalls === 1) {
        throw new AppError("限流 429", ERROR_CODES.QUOTA_EXCEEDED, { provider: "glm", status: 429 });
      }
      return { reply: "GLM 恢复了", pet_state: "idle", provider: "glm" };
    },
    zhihu: { reply: "知乎先接住", pet_state: "idle", provider: "zhihu" },
  });

  const first = await generateReply({ scene: "chat", messages: USER_MESSAGES });
  const cooling = await generateReply({ scene: "chat", messages: USER_MESSAGES });
  t += 60001;
  const recovered = await generateReply({ scene: "chat", messages: USER_MESSAGES });

  assert.equal(first.provider, "zhihu");
  assert.equal(cooling.provider, "zhihu");
  assert.equal(recovered.provider, "glm");
  assert.equal(glmCalls, 2, "冷却期内不重复打 GLM，冷却结束后必须重试");
  assert.deepEqual(calls.map((item) => item.provider), ["glm", "zhihu", "zhihu", "glm"]);
});

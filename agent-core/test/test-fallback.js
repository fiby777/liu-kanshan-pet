/**
 * 三级降级系统单元测试。
 *
 * 全部使用注入的 Mock Provider，不发起任何真实网络请求。
 * 除了返回值，还必须验证"实际调用了谁、按什么顺序、调用了几次"。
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
 * quota 可以是布尔值，也可以是返回布尔值的函数（用来模拟"额度查询失败"等场景）。
 */
function setup(options = {}) {
  const { zhihu, spark, quota = true, quotaMonitor } = options;
  // 允许传数字（固定随机结果）或函数；默认固定为 0，保证测试可重复。
  const randomOption = options.random ?? 0;
  const random = typeof randomOption === "function" ? randomOption : () => randomOption;
  const calls = [];
  const quotaChecks = [];

  const providers = {
    zhihu: makeProvider("zhihu", zhihu, calls),
    spark: makeProvider("spark", spark, calls),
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

test("1. 知乎成功：主模型返回，fallback_level=1", async () => {
  const { generateReply, calls, quotaChecks } = setup({
    zhihu: { reply: "  知乎的回复  ", pet_state: "thinking", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });

  assert.deepEqual(result, {
    reply: "知乎的回复",
    pet_state: "thinking",
    provider: "zhihu",
    fallback_level: 1,
  });
  assert.deepEqual(calls.map((item) => item.provider), ["zhihu"]);
  assert.equal(quotaChecks.length, 1, "主模型是知乎时必须检查额度");
});

test("2. 知乎失败后切换 Spark，fallback_level=2", async () => {
  const { generateReply, calls, countOf } = setup({
    zhihu: new AppError("知乎超时", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    spark: { reply: "换我来", pet_state: "rest", provider: "spark" },
  });
  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });

  assert.equal(result.provider, "spark");
  assert.equal(result.fallback_level, 2);
  assert.equal(result.reply, "换我来");
  assert.deepEqual(calls.map((item) => item.provider), ["zhihu", "spark"]);
  assert.equal(countOf("zhihu"), 1);
});

test("3. 知乎额度不足时跳过知乎，直接使用 Spark", async () => {
  const { generateReply, countOf, quotaChecks } = setup({
    quota: false,
    zhihu: { reply: "不该出现", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "knowledge", messages: USER_MESSAGES });

  assert.equal(result.provider, "spark");
  assert.equal(result.fallback_level, 2);
  assert.equal(countOf("zhihu"), 0, "额度不足时不能调用知乎");
  assert.equal(quotaChecks.length, 1);
});

test("4. 知乎返回额度耗尽错误时切换 Spark", async () => {
  const { generateReply, calls } = setup({
    zhihu: new AppError("额度用尽", ERROR_CODES.QUOTA_EXCEEDED, { provider: "zhihu" }),
  });
  const result = await generateReply({ scene: "zhihu", messages: USER_MESSAGES });

  assert.equal(result.provider, "spark");
  assert.equal(result.fallback_level, 2);
  assert.deepEqual(calls.map((item) => item.provider), ["zhihu", "spark"]);
});

test("5. 知乎超时后切换 Spark，且有错误时不会把假回复当成功", async () => {
  const { generateReply, calls } = setup({
    zhihu: new AppError("知乎请求超时", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
  });
  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });
  assert.equal(result.provider, "spark");
  assert.equal(calls.length, 2);
});

test("6. Spark 失败后切换知乎（备用为知乎时也必须查额度）", async () => {
  const { generateReply, calls, quotaChecks } = setup({
    spark: new AppError("Spark 网络错误", ERROR_CODES.NETWORK_ERROR, { provider: "spark" }),
    zhihu: { reply: "知乎备用回复", pet_state: "observing", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "chat", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.equal(result.pet_state, "observing");
  assert.deepEqual(calls.map((item) => item.provider), ["spark", "zhihu"]);
  assert.equal(quotaChecks.length, 1, "备用模型为知乎时必须检查额度");
});

test("7. 两个模型都失败时返回本地预设，fallback_level=3", async () => {
  const { generateReply, calls } = setup({
    zhihu: new AppError("知乎挂了", ERROR_CODES.PROVIDER_HTTP_ERROR, { provider: "zhihu", status: 500 }),
    spark: new AppError("Spark 挂了", ERROR_CODES.TIMEOUT, { provider: "spark" }),
  });
  const result = await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  assert.equal(result.provider, "preset");
  assert.equal(result.fallback_level, 3);
  assert.equal(result.pet_state, "idle");
  assert.ok(PRESETS.emotion.includes(result.reply), "预设必须来自 emotion 分组");
  assert.equal(calls.length, 2);
});

test("8. Spark 返回非法 pet_state 时按失败处理并切换知乎", async () => {
  const { generateReply } = setup({
    spark: { reply: "乱码", pet_state: "dancing", provider: "spark" },
    zhihu: { reply: "知乎兜底", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
});

test("9. Spark 返回空 reply 时按失败处理并切换知乎", async () => {
  const { generateReply } = setup({
    spark: { reply: "   ", pet_state: "idle", provider: "spark" },
    zhihu: { reply: "知乎兜底", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "task", messages: USER_MESSAGES });
  assert.equal(result.provider, "zhihu");
});

test("10. emotion 场景优先调用 Spark", async () => {
  const { generateReply, calls } = setup();
  const result = await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  assert.equal(result.provider, "spark");
  assert.equal(result.fallback_level, 1);
  assert.equal(calls[0].provider, "spark");
});

test("11. 未知场景安全默认为知乎主模型", async () => {
  const { generateReply, calls, quotaChecks } = setup();
  const result = await generateReply({ scene: "mystery", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(calls[0].provider, "zhihu");
  assert.equal(quotaChecks.length, 1);
});

test("12. 额度查询失败时 fail-open 允许尝试知乎，且不伪造额度", async () => {
  const calls = [];
  const providers = {
    zhihu: makeProvider("zhihu", { reply: "知乎仍可尝试", pet_state: "idle", provider: "zhihu" }, calls),
    spark: makeProvider("spark", undefined, calls),
  };
  const quotaMonitor = createQuotaMonitor({
    getQuota: async () => {
      throw new AppError("额度接口挂了", ERROR_CODES.TIMEOUT, { provider: "zhihu" });
    },
  });
  const generateReply = createGenerateReply({ providers, quotaMonitor, presets: PRESETS });

  const result = await generateReply({ scene: "study", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 1);
  assert.deepEqual(calls.map((item) => item.provider), ["zhihu"]);
  assert.equal(quotaMonitor.getStatus().status, "unknown");
  assert.equal(quotaMonitor.getStatus().remaining, null);
});

test("13. Spark 队列等待超时后切换知乎", async () => {
  const { generateReply, calls } = setup({
    spark: new AppError("排队超时", ERROR_CODES.QUEUE_TIMEOUT, { provider: "spark" }),
    zhihu: { reply: "知乎接住", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "chat", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.deepEqual(calls.map((item) => item.provider), ["spark", "zhihu"]);
});

test("14. 预设兜底按场景分组，不同场景使用不同分组", async () => {
  const taskRun = setup({
    zhihu: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    spark: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "spark" }),
    random: 0,
  });
  const taskResult = await taskRun.generateReply({ scene: "task", messages: USER_MESSAGES });

  const knowledgeRun = setup({
    zhihu: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    spark: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "spark" }),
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

test("15. 预设随机选择遵循注入的 random", async () => {
  const { generateReply } = setup({
    zhihu: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    spark: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "spark" }),
    random: 0.999999,
  });
  const result = await generateReply({ scene: "chat", messages: USER_MESSAGES });
  assert.equal(result.reply, PRESETS.chat[PRESETS.chat.length - 1]);
});

test("16. 知乎成功时 Spark 一次都不会被调用", async () => {
  const { generateReply, countOf, quotaChecks } = setup();
  await generateReply({ scene: "knowledge", messages: USER_MESSAGES });

  assert.equal(countOf("zhihu"), 1);
  assert.equal(countOf("spark"), 0);
  assert.equal(quotaChecks.length, 1);
});

test("17. 主模型为 Spark 时不提前查询知乎额度", async () => {
  const { generateReply, quotaChecks, countOf } = setup();
  await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  assert.equal(quotaChecks.length, 0, "Spark 成功时不应查询知乎额度");
  assert.equal(countOf("zhihu"), 0);
});

test("18. Spark 收到的是合并过 system 的消息（无 system 角色）", async () => {
  const { generateReply, calls } = setup();
  await generateReply({ scene: "emotion", messages: USER_MESSAGES });

  const sparkCall = calls.find((item) => item.provider === "spark");
  assert.ok(sparkCall);
  const { messages } = sparkCall;
  assert.equal(messages.some((item) => item.role === "system"), false);
  assert.equal(messages[0].role, "user");
  assert.match(messages[0].content, /刘看山/, "system 提示词应合并进首条 user");
  assert.match(messages[0].content, /今天有点累/, "用户原消息不能被丢掉");
});

test("19. 知乎收到的消息保留 system 角色与场景提示词", async () => {
  const { generateReply, calls } = setup();
  await generateReply({ scene: "study", messages: USER_MESSAGES });

  const zhihuCall = calls.find((item) => item.provider === "zhihu");
  assert.ok(zhihuCall);
  assert.equal(zhihuCall.messages[0].role, "system");
  assert.match(zhihuCall.messages[0].content, /学习场景/);
  assert.equal(zhihuCall.messages.at(-1).content, "今天有点累");
});

test("20. 系统提示词强制要求 JSON 输出并包含姿态约束", async () => {
  const { generateReply, calls } = setup();
  await generateReply({ scene: "study", messages: USER_MESSAGES });

  const system = calls[0].messages[0].content;
  assert.match(system, /JSON/);
  assert.match(system, /pet_state/);
  assert.match(system, /reply/);
});

test("21. 非法输入（空 messages）抛 INVALID_REQUEST，且不调用任何模型", async () => {
  const { generateReply, calls, quotaChecks } = setup();

  await assert.rejects(
    () => generateReply({ scene: "chat", messages: [] }),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
  assert.equal(calls.length, 0, "参数校验失败时不能调用模型");
  assert.equal(quotaChecks.length, 0);
});

test("22. 非法 role 同样在进入模型前被拒绝", async () => {
  const { generateReply, calls } = setup();
  await assert.rejects(
    () => generateReply({ scene: "chat", messages: [{ role: "tool", content: "x" }] }),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
  assert.equal(calls.length, 0);
});

test("23. 不修改调用方传入的 messages 数组与对象", async () => {
  const messages = [{ role: "user", content: "原内容" }];
  const { generateReply } = setup();
  await generateReply({ scene: "chat", messages });

  assert.deepEqual(messages, [{ role: "user", content: "原内容" }]);
});

test("24. Provider 未分类异常也会触发降级，不会让请求崩溃", async () => {
  const { generateReply, calls } = setup({
    spark: new Error("boom"),
    zhihu: { reply: "知乎接住", pet_state: "idle", provider: "zhihu" },
  });
  const result = await generateReply({ scene: "task", messages: USER_MESSAGES });

  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
  assert.equal(calls.length, 2);
});

test("25. 预设文件本身满足要求：至少 20 条、每条不超过 30 字", () => {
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

test("26. 三个降级级别的 provider 与 fallback_level 一一对应", async () => {
  const level1 = await setup().generateReply({ scene: "study", messages: USER_MESSAGES });
  assert.deepEqual([level1.provider, level1.fallback_level], ["zhihu", 1]);

  const level2 = await setup({
    zhihu: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
  }).generateReply({ scene: "study", messages: USER_MESSAGES });
  assert.deepEqual([level2.provider, level2.fallback_level], ["spark", 2]);

  const level3 = await setup({
    zhihu: new AppError("x", ERROR_CODES.TIMEOUT, { provider: "zhihu" }),
    spark: new AppError("y", ERROR_CODES.TIMEOUT, { provider: "spark" }),
  }).generateReply({ scene: "study", messages: USER_MESSAGES });
  assert.deepEqual([level3.provider, level3.fallback_level], ["preset", 3]);
});

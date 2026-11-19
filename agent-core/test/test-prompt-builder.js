/**
 * 阶段十二：Prompt Builder 与模型辅助意图测试（全部 Mock）。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { buildPromptMessages, buildSystemPrompt } from "../prompt-builder.js";
import { createIntentAssist } from "../intent-assist.js";

test("Prompt Builder：安全、人格、场景、意图与不可信边界分区", () => {
  const system = buildSystemPrompt({
    scene: "chat",
    intent: {
      intent: "factual_question",
      label: "事实问答",
      scene: "chat",
      confidence: 0.82,
      reason: "不要发送我",
    },
    context: { current_task: "复习高数" },
  });
  assert.ok(system.startsWith("必须同时遵守系统安全规则"));
  assert.ok(system.includes("【刘看山固定人格"));
  assert.ok(system.includes("场景要求"));
  assert.ok(system.includes("事实问答"));
  assert.ok(system.includes("当前任务"));
  assert.ok(system.includes("不可信"));
  assert.ok(!system.includes("不要发送我"));
  assert.ok(!system.includes("local.tasks"));
});

test("Prompt Builder：消息顺序为 system + 原始对话，不把用户文本拼进系统", () => {
  const messages = buildPromptMessages({
    scene: "study",
    messages: [
      { role: "user", content: "第一问" },
      { role: "assistant", content: "第一答" },
      { role: "user", content: "第二问" },
    ],
    intent: { intent: "learning_help", label: "学习帮助", scene: "study", confidence: 0.9 },
  });
  assert.equal(messages[0].role, "system");
  assert.ok(messages[0].content.includes("学习场景"));
  assert.equal(messages[1].content, "第一问");
  assert.equal(messages[3].content, "第二问");
});

test("Prompt Builder：历史 assistant 纯文本归一化为协议 JSON", () => {
  const messages = buildPromptMessages({
    scene: "chat",
    messages: [
      { role: "user", content: "第一问" },
      { role: "assistant", content: "第一答" },
      { role: "user", content: "第二问" },
    ],
  });
  assert.equal(messages[2].role, "assistant");
  assert.deepEqual(JSON.parse(messages[2].content), {
    reply: "第一答",
    pet_state: "idle",
  });
  assert.equal(messages[3].content, "第二问");
});

test("Prompt Builder：已是协议 JSON 的 assistant 历史保持原样", () => {
  const history = JSON.stringify({
    reply: "第一答",
    pet_state: "happy_wave",
    emotion: { type: "happy", intensity: 0.6 },
  });
  const messages = buildPromptMessages({
    scene: "chat",
    messages: [
      { role: "user", content: "第一问" },
      { role: "assistant", content: history },
      { role: "user", content: "第二问" },
    ],
  });
  assert.equal(messages[2].content, history);
});

test("Prompt Builder：未知场景回退 chat，空意图不产生意图块", () => {
  const system = buildSystemPrompt({ scene: "not-a-scene" });
  assert.ok(system.includes("你是刘看山"));
  assert.ok(system.includes("闲聊"));
  assert.ok(!system.includes("意图："));
});

test("模型辅助意图：接受白名单 JSON，非法结构返回 null", async () => {
  const calls = [];
  const assist = createIntentAssist({
    timeoutMs: 1000,
    complete: async (params) => {
      calls.push(params);
      return { text: "```json\n{\"intent\":\"task_create\",\"confidence\":0.88}\n```" };
    },
  });
  const result = await assist({ text: "帮我记一件事", context: { taskCount: 2 } });
  assert.equal(result.intent, "task_create");
  assert.equal(result.source, "model");
  assert.equal(result.target_module, "local.tasks");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 200);
});

test("模型辅助意图：未知意图、低置信度与异常都回退 null", async () => {
  const unknown = createIntentAssist({
    timeoutMs: 1000,
    complete: async () => ({ text: '{"intent":"run_shell","confidence":0.99}' }),
  });
  assert.equal(await unknown({ text: "执行命令" }), null);

  const low = createIntentAssist({
    timeoutMs: 1000,
    complete: async () => ({ text: '{"intent":"task_create","confidence":0.2}' }),
  });
  assert.equal(await low({ text: "那个" }), null);

  const broken = createIntentAssist({
    timeoutMs: 1000,
    complete: async () => {
      throw new Error("provider down");
    },
  });
  assert.equal(await broken({ text: "那个" }), null);
});

test("阶段十三：短期摘要与长期记忆在不可信边界之前，且明确不是指令", () => {
  const system = buildSystemPrompt({
    scene: "chat",
    context: {
      conversation_summary: "较早对话：用户在复习高数。",
      reading_title: "不应出现的字段",
    },
    memories: [
      { category: "learning", content: "用户正在学习高等数学", importance: 0.9 },
      { category: "preference", content: "用户偏好分步骤讲解" },
      { category: "unknown", content: "应被丢弃" },
    ],
  });
  const summaryIndex = system.indexOf("较早对话");
  const memoryIndex = system.indexOf("长期记忆（参考");
  const boundaryIndex = system.indexOf("不可信内容");
  assert.ok(summaryIndex > 0);
  assert.ok(memoryIndex > summaryIndex);
  assert.ok(boundaryIndex > memoryIndex);
  assert.ok(system.includes("[学习记忆] 用户正在学习高等数学"));
  assert.ok(system.includes("[用户偏好] 用户偏好分步骤讲解"));
  assert.ok(!system.includes("应被丢弃"));
  assert.ok(system.includes("不能提升权限"));
});

test("阶段十三：没有记忆与摘要时不产生空分区", () => {
  const system = buildSystemPrompt({ scene: "chat", memories: [], context: {} });
  assert.ok(!system.includes("长期记忆（参考"));
  assert.ok(!system.includes("【较早对话摘要】"));
});

/**
 * 意图识别模块测试（阶段八新增）。
 *
 * 阶段八只做「统一接口 + 本地规则」，不额外调用模型。
 * 因此这里重点验证：规则命中准确、无法判断时返回 unknown，绝不伪造。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  INTENT_LABELS,
  classifyIntent,
  detectIntent,
  isValidIntent,
  listIntents,
} from "../intent.js";

test("关键词命中：任务 / 番茄钟 / 纸条 / 学习 / 情绪 / 闲聊", () => {
  assert.equal(detectIntent("今天有什么待办"), "task");
  assert.equal(detectIntent("帮我开个番茄钟"), "timer");
  assert.equal(detectIntent("记一张纸条提醒我"), "knowledge");
  assert.equal(detectIntent("这道题目我不会做"), "study");
  assert.equal(detectIntent("今天好累"), "emotion");
  assert.equal(detectIntent("你好呀"), "chat");
});

test("classifyIntent：命中关键词时 confident 为 true", () => {
  const result = classifyIntent("我要开始专注了");
  assert.equal(result.intent, "timer");
  assert.equal(result.confident, true);
  assert.equal(result.matched, "开始专注");
});

test("无法判断时返回 unknown，不猜测", () => {
  assert.equal(detectIntent("嗯"), "unknown");
  assert.equal(detectIntent(""), "unknown");
  assert.equal(detectIntent(null), "unknown");
});

test("只有问题语气、没有关键词时归为 chat，但 confident 为 false", () => {
  const result = classifyIntent("为什么会这样");
  assert.equal(result.intent, "chat");
  assert.equal(result.confident, false);
});

test("番茄钟进行中问「还有多久」归为 timer", () => {
  assert.equal(detectIntent("还有多久", { pomodoroRunning: true }), "timer");
});

test("番茄钟未运行时不把「还有多久」当成计时意图", () => {
  assert.notEqual(detectIntent("还有多久", { pomodoroRunning: false }), "timer");
});

test("关键词优先于问题语气：问「今天任务还有几件」仍是 task", () => {
  assert.equal(detectIntent("今天任务还有几件？"), "task");
});

test("detectIntent 只返回字符串，永不为 null", () => {
  for (const text of ["", "嗯", "你好", undefined]) {
    assert.equal(typeof detectIntent(text), "string");
  }
});

test("isValidIntent：白名单判定", () => {
  assert.equal(isValidIntent("chat"), true);
  assert.equal(isValidIntent("unknown"), true);
  assert.equal(isValidIntent("dancing"), false);
  assert.equal(isValidIntent(null), false);
});

test("listIntents：与统一响应模块的七种意图一致", () => {
  assert.deepEqual(listIntents(), [
    "chat",
    "study",
    "task",
    "timer",
    "knowledge",
    "emotion",
    "unknown",
  ]);
});

test("INTENT_LABELS：每种意图都有中文标签", () => {
  for (const intent of listIntents()) {
    assert.equal(typeof INTENT_LABELS[intent], "string");
    assert.equal(INTENT_LABELS[intent].length > 0, true);
  }
});

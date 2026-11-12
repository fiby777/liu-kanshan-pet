/**
 * Context Manager 单元测试。
 * 重点：只处理调用方明确传入的数据，非法输入一律 INVALID_REQUEST。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildContext,
  mergeSystemIntoUser,
  normalizeMessages,
  normalizeScene,
} from "../context.js";
import { ERROR_CODES } from "../providers/errors.js";

const smallLimits = { maxMessages: 3, maxMessageChars: 10, maxTotalChars: 20 };

test("normalizeScene：缺失或空白回退到 chat，其余保留", () => {
  assert.equal(normalizeScene(undefined), "chat");
  assert.equal(normalizeScene("   "), "chat");
  assert.equal(normalizeScene(42), "chat");
  assert.equal(normalizeScene(" emotion "), "emotion");
});

test("normalizeMessages：保持顺序并剔除多余字段", () => {
  const messages = [
    { role: "user", content: "你好", extra: "should-drop", apiKey: "secret" },
    { role: "assistant", content: "嗯。" },
  ];
  const result = normalizeMessages(messages);
  assert.deepEqual(result, [
    { role: "user", content: "你好" },
    { role: "assistant", content: "嗯。" },
  ]);
  // 不修改入参
  assert.equal(messages[0].extra, "should-drop");
});

test("normalizeMessages：非数组被拒绝", () => {
  for (const value of [undefined, null, "hi", {}, 5]) {
    assert.throws(() => normalizeMessages(value), (error) => error.code === ERROR_CODES.INVALID_REQUEST);
  }
});

test("normalizeMessages：空数组被拒绝", () => {
  assert.throws(() => normalizeMessages([]), (error) => error.code === ERROR_CODES.INVALID_REQUEST);
});

test("normalizeMessages：超过条数上限被拒绝", () => {
  const messages = Array.from({ length: 4 }, () => ({ role: "user", content: "hi" }));
  assert.throws(() => normalizeMessages(messages, smallLimits), (error) => error.code === ERROR_CODES.INVALID_REQUEST);
});

test("normalizeMessages：非法 role 被拒绝", () => {
  for (const role of ["tool", "system2", "", 1, undefined]) {
    assert.throws(
      () => normalizeMessages([{ role, content: "hi" }]),
      (error) => error.code === ERROR_CODES.INVALID_REQUEST,
    );
  }
});

test("normalizeMessages：空 content、非字符串 content 被拒绝", () => {
  for (const content of ["", "   ", 1, null, undefined, {}]) {
    assert.throws(
      () => normalizeMessages([{ role: "user", content }]),
      (error) => error.code === ERROR_CODES.INVALID_REQUEST,
    );
  }
});

test("normalizeMessages：单条与总量长度限制生效", () => {
  assert.throws(
    () => normalizeMessages([{ role: "user", content: "x".repeat(11) }], smallLimits),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
  assert.throws(
    () =>
      normalizeMessages(
        [
          { role: "user", content: "x".repeat(10) },
          { role: "user", content: "y".repeat(11) },
        ],
        smallLimits,
      ),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
});

test("buildContext：默认 context 全为 null，pet_state 默认 idle", () => {
  const result = buildContext({ messages: [{ role: "user", content: "在吗" }] });
  assert.equal(result.scene, "chat");
  assert.equal(result.pet_state, "idle");
  assert.deepEqual(result.context, {
    current_task: null,
    pomodoro_status: null,
    selected_zhihu_content: null,
  });
});

test("buildContext：接受合法的可选上下文字段并去除空白", () => {
  const result = buildContext({
    scene: "task",
    pet_state: "focus",
    messages: [{ role: "user", content: "写报告" }],
    context: {
      current_task: "  写周报  ",
      pomodoro_status: "running",
      selected_zhihu_content: null,
      ignored_field: "不该出现",
    },
  });
  assert.equal(result.scene, "task");
  assert.equal(result.pet_state, "focus");
  assert.deepEqual(result.context, {
    current_task: "写周报",
    pomodoro_status: "running",
    selected_zhihu_content: null,
  });
});

test("buildContext：非法 pet_state 与非法 context 类型被拒绝", () => {
  assert.throws(
    () => buildContext({ pet_state: "dancing", messages: [{ role: "user", content: "hi" }] }),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
  assert.throws(
    () => buildContext({ context: [], messages: [{ role: "user", content: "hi" }] }),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
  assert.throws(
    () =>
      buildContext({
        context: { current_task: { title: "x" } },
        messages: [{ role: "user", content: "hi" }],
      }),
    (error) => error.code === ERROR_CODES.INVALID_REQUEST,
  );
});

test("mergeSystemIntoUser：system 合并进首条 user", () => {
  const input = [
    { role: "system", content: "S1" },
    { role: "system", content: "S2" },
    { role: "user", content: "U" },
    { role: "assistant", content: "A" },
  ];
  const result = mergeSystemIntoUser(input);
  assert.deepEqual(result, [
    { role: "user", content: "S1\n\nS2\n\nU" },
    { role: "assistant", content: "A" },
  ]);
  // 入参未被修改
  assert.equal(input[0].role, "system");
});

test("mergeSystemIntoUser：没有 system 时原样复制，不共享引用", () => {
  const input = [{ role: "user", content: "U" }];
  const result = mergeSystemIntoUser(input);
  assert.deepEqual(result, [{ role: "user", content: "U" }]);
  assert.notEqual(result[0], input[0]);
});

test("mergeSystemIntoUser：只有 system 时补一条 user", () => {
  const result = mergeSystemIntoUser([{ role: "system", content: "S" }]);
  assert.deepEqual(result, [{ role: "user", content: "S" }]);
});

test("mergeSystemIntoUser：首条不是 user 时把 system 放在最前面", () => {
  const result = mergeSystemIntoUser([
    { role: "system", content: "S" },
    { role: "assistant", content: "A" },
    { role: "user", content: "U" },
  ]);
  assert.deepEqual(result, [
    { role: "user", content: "S" },
    { role: "assistant", content: "A" },
    { role: "user", content: "U" },
  ]);
});

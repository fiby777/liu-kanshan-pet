import assert from "node:assert/strict";
import test from "node:test";

import { normalizeIntentText, detectAmbiguity, detectMultiGoal } from "../agent/intent.js";

test("同义表达归一化到同一学习计划意图", () => {
  const inputs = [
    "帮我制定一个学习计划",
    "我接下来想系统学习高等数学，帮我安排一下",
    "给我规划未来两周的学习任务",
    "我想把这个知识点学透，应该怎么安排？",
    "帮我设计一个循序渐进的学习路线",
  ];
  for (const input of inputs) {
    const text = normalizeIntentText(input);
    assert.match(text, /学习计划/, input + " -> " + text);
  }
});

test("缺少关键对象时返回澄清问题", () => {
  assert.ok(detectAmbiguity("帮我安排一下"));
  assert.ok(detectAmbiguity("开始一下"));
  assert.equal(detectAmbiguity("帮我安排两周高等数学学习计划"), null);
});

test("复杂组合目标被识别为多目标", () => {
  assert.equal(detectMultiGoal("制定英语计划，同时研究 AI 在英语学习中的应用"), true);
  assert.equal(detectMultiGoal("帮我制定两周高等数学计划"), false);
});

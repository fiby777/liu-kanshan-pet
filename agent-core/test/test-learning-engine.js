import test from "node:test";
import assert from "node:assert/strict";

import {
  generateLearningReply,
  normalizeLearningRequest,
  normalizeLearningResult,
  parseLearningResult,
} from "../learning-engine.js";

test("normalizeLearningRequest fills defaults and limits text", () => {
  const request = normalizeLearningRequest({
    action: "explain",
    mode: "exam",
    topic: " 隐函数求导 ",
    question: "请举例",
    level: "L9",
    history: [
      { role: "assistant", content: "前面讲过链式法则" },
      { role: "user", content: "我卡在第二步" },
      { role: "system", content: "不应进入" },
    ],
  });
  assert.equal(request.action, "explain");
  assert.equal(request.mode, "exam");
  assert.equal(request.topic, "隐函数求导");
  assert.equal(request.level, "L2");
  assert.equal(request.subject, "other");
  assert.equal(request.history.length, 2);
});

test("normalizeLearningRequest rejects empty input", () => {
  assert.throws(() => normalizeLearningRequest({ action: "explain" }), /学习问题|材料/);
});

test("parseLearningResult accepts fenced JSON and rejects plain prose", () => {
  const parsed = parseLearningResult('```json\n{"title":"导数","sections":[]}\n```');
  assert.equal(parsed.title, "导数");
  assert.throws(() => parseLearningResult("这是一段纯文本"), /JSON/);
});

test("normalizeLearningResult keeps explain structure and strips HTML", () => {
  const { result } = normalizeLearningResult("explain", {
    title: "<b>隐函数</b>",
    overview: "先看条件",
    sections: [{ heading: "定义", content: "<script>alert(1)</script>求导" }],
    key_points: ["链式法则"],
    pitfalls: ["漏乘 y'"],
  });
  assert.equal(result.title, "隐函数");
  assert.equal(result.sections[0].content.includes("<script>"), false);
  assert.deepEqual(result.key_points, ["链式法则"]);
});

test("normalizeLearningResult normalizes practice and plan tasks", () => {
  const practice = normalizeLearningResult("practice_generate", {
    questions: [
      { question: "求导", difficulty: "L3", answer: "答案", hint: "提示" },
      { question: "" },
    ],
  }).result;
  assert.equal(practice.questions.length, 1);
  assert.equal(practice.questions[0].difficulty, "L3");

  const plan = normalizeLearningResult("plan", {
    tasks: [
      { text: "做五道题", subject: "math", estimated_minutes: 999, level: "L4" },
      { text: "" },
    ],
  }).result;
  assert.equal(plan.tasks.length, 1);
  assert.equal(plan.tasks[0].estimated_minutes, 180);
});

test("generateLearningReply uses primary successful JSON", async () => {
  let secondaryCalled = false;
  const result = await generateLearningReply({
    request: normalizeLearningRequest({ action: "explain", topic: "矩阵的秩" }),
    primary: async () => ({ text: '{"title":"矩阵的秩","overview":"行秩等于列秩","sections":[]}' }),
    secondary: async () => {
      secondaryCalled = true;
      return { text: "{}" };
    },
  });
  assert.equal(result.provider, "glm");
  assert.equal(result.fallback_level, 1);
  assert.equal(result.result.title, "矩阵的秩");
  assert.equal(secondaryCalled, false);
});

test("generateLearningReply falls back to secondary, then local", async () => {
  const request = normalizeLearningRequest({ action: "explain", topic: "电路暂态" });
  const secondary = await generateLearningReply({
    request,
    primary: async () => {
      throw new Error("primary down");
    },
    secondary: async () => ({ text: '{"title":"暂态响应","overview":"从初始条件出发"}' }),
  });
  assert.equal(secondary.provider, "zhihu");
  assert.equal(secondary.fallback_level, 2);

  const local = await generateLearningReply({
    request,
    primary: async () => ({ text: "不是 JSON" }),
    secondary: async () => ({ text: "也不是 JSON" }),
  });
  assert.equal(local.provider, "local");
  assert.equal(local.fallback_level, 3);
  assert.equal(local.warnings.length > 0, true);
  assert.equal(local.result.sections.length, 1);
});

test("generateLearningReply does not fake practice questions when models fail", async () => {
  const result = await generateLearningReply({
    request: normalizeLearningRequest({ action: "practice_generate", topic: "行列式" }),
    primary: async () => {
      throw new Error("down");
    },
    secondary: async () => {
      throw new Error("down");
    },
  });
  assert.equal(result.provider, "local");
  assert.deepEqual(result.result.questions, []);
  assert.equal(result.warnings.length > 0, true);
});

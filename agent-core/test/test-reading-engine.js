/** 阶段二十八阅读引擎单测（Mock 模型，不调用真实 API）。 */
"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import { createReadingEngine, splitIntoChunks, extractJson } from "../reading-engine.js";

const MODELS = [
  { id: "glm", label: "智谱 GLM", enabled: true, status: "NOT_TESTED", capabilities: { textChat: true }, priority: 50, tags: [] },
];

function managerWith(replies) {
  let index = 0;
  return {
    calls: [],
    async complete({ messages }) {
      this.calls.push(messages);
      const value = replies[Math.min(index, replies.length - 1)];
      index += 1;
      const text = typeof value === "function" ? value(messages) : value;
      return { text, provider: "glm", latencyMs: 1 };
    },
  };
}

function makeEngine(manager) {
  return createReadingEngine({
    modelManager: manager,
    modelCenter: { listModels: () => MODELS, getDefaultId: () => "glm" },
    routingStore: { get: () => ({ mode: "default", manualModelId: "", allowFallback: true }) },
    now: () => Date.now(),
  });
}

const FULL = JSON.stringify({
  one_sentence: "文章讲学习系统。",
  brief: "诊断、目标、练习、反馈。",
  standard: "先诊断，再设定目标。",
  detailed: "第一章诊断。第二章目标。",
  structured: { topic: "学习系统", key_points: ["诊断"], questions: [], evidence: ["案例"], data: [], concepts: ["反馈"], solution: "循环", conclusion: "重建", further_questions: [] },
  sections: [{ title: "第一章", summary: "诊断", key_points: ["记录"] }],
  key_points: ["诊断优先"],
  evidence: [{ claim: "反馈重要", type: "case", supports: "案例" }],
  data_points: [{ value: "5 个阶段", context: "全文", source: "第一章" }],
  concepts: [{ term: "反馈", meaning: "复盘", explanation: "根据结果调整" }],
  logic: "问题→证据→结论",
  conclusion: "重建学习系统",
  limitations: ["样本有限"],
  citations: [{ chapter: "第一章", excerpt: "先诊断" }],
  uncertain: [],
});

test("短文章直接分析，输出结构化字段和来源", async () => {
  const manager = managerWith([FULL]);
  const engine = makeEngine(manager);
  const result = await engine.analyze({
    title: "学习系统", url: "https://example.com/a", content: "这是一篇足够长的网页文章。".repeat(10),
    sections: [{ title: "第一章", level: 1, char_start: 0, char_end: 160 }],
    mode: "standard",
  });
  assert.equal(result.document.title, "学习系统");
  assert.equal(result.one_sentence, "文章讲学习系统。");
  assert.equal(result.key_points[0], "诊断优先");
  assert.equal(result.citations[0].chapter, "第一章");
  assert.equal(result.model_info.selected_model_id, "glm");
  assert.equal(result.partial, false);
});

test("长文章按分段分析并整合，失败分段标记 partial", async () => {
  const long = "第一章内容。".repeat(2500) + "\n\n" + "第二章内容。".repeat(2500);
  const chunkReply = (messages) => {
    const prompt = messages[1].content;
    if (prompt.includes("第 2/")) throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
    return JSON.stringify({ chunk_summary: "分段摘要", key_points: ["要点1"], evidence: [], data_points: [], concepts: [], section_summary: "分段" });
  };
  const manager = managerWith([chunkReply, chunkReply, FULL]);
  const engine = makeEngine(manager);
  const result = await engine.analyze({
    title: "长文", content: long,
    sections: [
      { title: "第一章", char_start: 0, char_end: long.indexOf("\n\n") },
      { title: "第二章", char_start: long.indexOf("\n\n") + 2, char_end: long.length },
    ],
    mode: "detailed",
  });
  assert.ok(result.partial);
  assert.ok(result.warnings.some((item) => item.includes("分段")));
  assert.equal(result.document.section_count, 2);
});

test("原文问答返回 sources，不伪造来源", async () => {
  const manager = managerWith(["原文说的是反馈循环。\n来源：1"]);
  const engine = makeEngine(manager);
  const result = await engine.ask({
    title: "文章", content: "第一章讲诊断。第二章讲反馈循环。".repeat(40),
    sections: [
      { title: "第一章", char_start: 0, char_end: 10 },
      { title: "第二章", char_start: 10, char_end: 40 },
    ],
    question: "作者怎么讲反馈？",
  });
  assert.match(result.answer, /反馈/);
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].chapter, "第二章");
});

test("学习资料生成知识点，不自动写入存储", async () => {
  const manager = managerWith([JSON.stringify({ knowledge_points: [{ title: "诊断", explanation: "先看现状", chapter: "第一章" }] })]);
  const engine = makeEngine(manager);
  const result = await engine.study({ title: "文章", content: "诊断很重要。".repeat(30), study_kind: "knowledge" });
  assert.equal(result.kind, "knowledge");
  assert.equal(result.knowledge_points[0].title, "诊断");
});

test("分段函数按章节保留顺序和边界", () => {
  const content = "a".repeat(20000);
  const chunks = splitIntoChunks(content, [{ title: "一", char_start: 0, char_end: 9000 }]);
  assert.ok(chunks.length > 1);
  assert.equal(chunks[0].start, 0);
  assert.ok(chunks[chunks.length - 1].end <= content.length);
});

test("JSON 提取支持围栏和说明文字", () => {
  assert.deepEqual(extractJson('说明\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('前缀 {"b":2} 后缀'), { b: 2 });
  assert.equal(extractJson("没有 JSON"), null);
});

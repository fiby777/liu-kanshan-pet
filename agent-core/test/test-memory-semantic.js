import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeSemanticMemory,
  buildSemanticPrompt,
  detectSensitiveText,
  normalizeSemanticResult,
  parseSemanticResult,
} from "../memory-semantic.js";

const memories = [
  { id: "mem_1", category: "project", content: "当前主模型是 Spark。", summary: "主模型 Spark" },
  { id: "mem_2", category: "learning", content: "用户喜欢详细解释。", summary: "详细解释" },
];

test("parseSemanticResult：支持纯 JSON、围栏和前后说明", () => {
  assert.deepEqual(parseSemanticResult('{"candidates":[]}'), { candidates: [] });
  assert.deepEqual(parseSemanticResult('```json\n{"candidates":[{"content":"x"}]}\n```'), {
    candidates: [{ content: "x" }],
  });
  assert.deepEqual(parseSemanticResult('说明\n{"candidates":[]}\n结束'), { candidates: [] });
  assert.throws(() => parseSemanticResult("不是 JSON"));
});

test("normalizeSemanticResult：新增候选归一化并生成指纹", () => {
  const result = normalizeSemanticResult(
    {
      candidates: [
        {
          category: "learning_preference",
          content: "用户偏好循序渐进的数学讲解。",
          semantic_summary: "循序渐进",
          confidence: 1.8,
          evidence: ["不要直接给答案", 123],
          relation: "add",
        },
      ],
    },
    { sourceText: "以后讲数学循序渐进", memories },
  );
  assert.equal(result.candidates.length, 1);
  const candidate = result.candidates[0];
  assert.equal(candidate.category, "learning");
  assert.equal(candidate.confidence, 1);
  assert.equal(candidate.source, "semantic_model");
  assert.equal(candidate.needs_confirmation, true);
  assert.ok(candidate.fingerprint);
  assert.deepEqual(candidate.evidence, ["不要直接给答案"]);
});

test("normalizeSemanticResult：明确 replace 生成更新候选，old_content 来自本地记忆", () => {
  const result = normalizeSemanticResult(
    {
      candidates: [
        {
          category: "project",
          content: "当前主模型是 GLM-4-Flash。",
          relation: "replace",
          target_memory_id: "mem_1",
          old_content: "模型伪造的旧内容",
          new_content: "当前主模型是 GLM-4-Flash。",
          reason: "用户明确更换模型",
          confidence: 0.95,
        },
      ],
    },
    { memories },
  );
  assert.equal(result.candidates.length, 0);
  assert.equal(result.updates.length, 1);
  assert.equal(result.updates[0].old_content, "当前主模型是 Spark。");
  assert.equal(result.updates[0].target_memory_id, "mem_1");
  assert.equal(result.updates[0].action, "replace");
});

test("normalizeSemanticResult：无效 target 降级为新增，temporary 丢弃", () => {
  const result = normalizeSemanticResult(
    {
      candidates: [
        {
          category: "preference",
          content: "用户喜欢简洁回答。",
          relation: "replace",
          target_memory_id: "mem_missing",
          confidence: 0.8,
        },
        {
          category: "task",
          content: "这次先简单讲。",
          relation: "temporary",
          confidence: 0.9,
        },
      ],
    },
    { memories },
  );
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].content, "用户喜欢简洁回答。");
  assert.equal(result.updates.length, 0);
  assert.ok(result.warnings.some((item) => item.includes("降级")));
});

test("normalizeSemanticResult：敏感内容与低置信度被忽略", () => {
  const result = normalizeSemanticResult(
    {
      candidates: [
        { category: "preference", content: "用户密码是 abc123", confidence: 0.9 },
        { category: "preference", content: "用户可能喜欢蓝色。", confidence: 0.2 },
      ],
    },
    { memories: [] },
  );
  assert.equal(result.candidates.length, 0);
  assert.ok(result.warnings.some((item) => item.includes("敏感")));
  assert.equal(detectSensitiveText("我的手机号是 13800138000"), true);
});

test("buildSemanticPrompt：包含旧记忆 id、近期上下文和不可信边界", () => {
  const messages = buildSemanticPrompt({
    text: "还是按刚才那样来",
    recentMessages: [{ role: "user", content: "请一步步引导" }],
    memories,
  });
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /记忆分析器/);
  assert.match(messages[1].content, /id=mem_1/);
  assert.match(messages[1].content, /请一步步引导/);
  assert.match(messages[1].content, /<<<还是按刚才那样来>>>/);
});

test("analyzeSemanticMemory：调用注入的 complete 并返回候选", async () => {
  let captured = null;
  const result = await analyzeSemanticMemory({
    text: "以后数学题先给提示，不要直接给答案。",
    recentMessages: [],
    memories,
    complete: async ({ messages, maxTokens }) => {
      captured = { messages, maxTokens };
      return {
        text: JSON.stringify({
          candidates: [
            {
              category: "learning",
              content: "用户偏好数学题先给提示，不直接给出完整答案。",
              confidence: 0.9,
              relation: "add",
              evidence: ["不要直接给答案"],
            },
          ],
        }),
        usage: { available: false },
      };
    },
  });
  assert.equal(captured.maxTokens, 700);
  assert.equal(result.source, "semantic_model");
  assert.equal(result.candidates.length, 1);
  assert.match(result.candidates[0].content, /先给提示/);
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  applyUpdateToMemories,
  createUpdateCandidate,
  mergeUpdateCandidates,
  normalizeRelation,
  validateUpdateCandidate,
} from "../memory-update.js";

const memory = {
  id: "mem_1",
  category: "project",
  content: "当前主模型是 Spark。",
  summary: "主模型 Spark",
  history: [],
};

test("normalizeRelation：别名归一化", () => {
  assert.equal(normalizeRelation("supplement"), "refine");
  assert.equal(normalizeRelation("correct"), "replace");
  assert.equal(normalizeRelation("conflicting"), "conflict");
  assert.equal(normalizeRelation("dancing"), "add");
});

test("createUpdateCandidate：old_content 只取本地记忆，保留证据", () => {
  const update = createUpdateCandidate({
    relation: "replace",
    memory,
    candidate: {
      content: "当前主模型是 GLM-4-Flash。",
      old_content: "伪造旧内容",
      reason: "用户明确改口",
      confidence: 0.95,
      evidence: ["我已经换成 GLM 了"],
    },
    now: new Date("2026-01-01T00:00:00Z"),
  });
  assert.equal(update.old_content, "当前主模型是 Spark。");
  assert.equal(update.new_content, "当前主模型是 GLM-4-Flash。");
  assert.equal(update.action, "replace");
  assert.equal(update.status, "pending");
  assert.ok(update.fingerprint);
});

test("validateUpdateCandidate：目标不存在或内容非法返回 null", () => {
  const update = createUpdateCandidate({
    relation: "refine",
    memory,
    candidate: { content: "用户希望在数学场景下详细解释。" },
  });
  assert.ok(validateUpdateCandidate(update, [memory]));
  assert.equal(validateUpdateCandidate(update, []), null);
  assert.equal(validateUpdateCandidate({ ...update, new_content: "" }, [memory]), null);
});

test("mergeUpdateCandidates：按 fingerprint 去重", () => {
  const update = createUpdateCandidate({
    relation: "conflict",
    memory,
    candidate: { content: "用户现在更喜欢详细回答。" },
  });
  assert.equal(mergeUpdateCandidates([update, update]).length, 1);
});

test("applyUpdateToMemories：只改目标记忆并保留 history", () => {
  const update = createUpdateCandidate({
    relation: "replace",
    memory,
    candidate: { content: "当前主模型是 GLM-4-Flash。", reason: "用户更换模型" },
    now: new Date("2026-02-01T00:00:00Z"),
  });
  const next = applyUpdateToMemories(
    [memory, { id: "mem_2", category: "learning", content: "用户喜欢示例。" }],
    update,
    new Date("2026-02-01T00:00:00Z"),
  );
  assert.equal(next[0].content, "当前主模型是 GLM-4-Flash。");
  assert.equal(next[0].history.length, 1);
  assert.equal(next[0].history[0].content, "当前主模型是 Spark。");
  assert.equal(next[1].content, "用户喜欢示例。");
  assert.equal(memory.content, "当前主模型是 Spark。");
});

test("applyUpdateToMemories：目标不存在时原样返回", () => {
  const update = createUpdateCandidate({
    relation: "replace",
    memory,
    candidate: { content: "新内容" },
  });
  const next = applyUpdateToMemories(
    [{ id: "other", category: "learning", content: "X" }],
    update,
  );
  assert.deepEqual(next, [{ id: "other", category: "learning", content: "X" }]);
});

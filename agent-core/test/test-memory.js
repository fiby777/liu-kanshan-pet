/**
 * Memory Manager 接口测试（阶段八新增）。
 *
 * 阶段八不记忆任何聊天内容：默认实现必须什么都不存。
 * 这里同时用内存版实现验证阶段十会依赖的接口形状，避免到时候再改模型调用链。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_MEMORY_CAPACITY,
  MEMORY_CATEGORIES,
  MAX_PROMPT_MEMORIES,
  MAX_PROMPT_MEMORY_CHARS,
  MAX_CONTEXT_SUMMARY_CHARS,
  MEMORY_KINDS,
  MEMORY_TEXT_LIMIT,
  createInMemoryMemory,
  createMemoryManager,
  createNoopMemory,
  formatMemoryBlock,
  normalizeMemory,
  normalizePromptMemories,
  sanitizeContextSummary,
} from "../memory.js";

test("normalizeMemory：合法条目归一化，非法返回 null", () => {
  assert.equal(normalizeMemory(null), null);
  assert.equal(normalizeMemory([]), null);
  assert.equal(normalizeMemory({ text: "   " }), null);

  const entry = normalizeMemory({ kind: "goal", text: "  准备考试  ", createdAt: 5 });
  assert.deepEqual(entry, { id: null, kind: "goal", text: "准备考试", createdAt: 5 });
});

test("normalizeMemory：未知 kind 回退 fact，超长文本截断", () => {
  const entry = normalizeMemory({ kind: "dancing", text: "长".repeat(600) });
  assert.equal(entry.kind, "fact");
  assert.equal(Array.from(entry.text).length, MEMORY_TEXT_LIMIT);
});

test("默认实现不记忆任何内容", async () => {
  const memory = createNoopMemory();
  assert.equal(memory.kind, "noop");
  assert.deepEqual(await memory.write({ text: "记住我的生日" }), {
    stored: false,
    reason: "memory-disabled",
  });
  assert.deepEqual(await memory.list(), []);
  assert.deepEqual(await memory.search("生日"), []);
  assert.equal(await memory.get("mem-1"), null);
  assert.deepEqual(memory.capacity(), { used: 0, limit: DEFAULT_MEMORY_CAPACITY });
});

test("createMemoryManager：默认没有启用记忆，且不暴露额外能力", () => {
  const manager = createMemoryManager();
  assert.equal(manager.isEnabled, false);
  assert.equal(manager.store.kind, "noop");
});

test("内存版实现：写入、读取、搜索、修改、删除", async () => {
  const memory = createInMemoryMemory({ now: () => 1000 });
  const stored = await memory.write({ kind: "preference", text: "喜欢安静的音乐" });
  assert.equal(stored.stored, true);

  const entry = await memory.get(stored.id);
  assert.equal(entry.text, "喜欢安静的音乐");
  assert.equal(entry.kind, "preference");

  assert.equal((await memory.search("音乐")).length, 1);
  assert.equal((await memory.search("电影")).length, 0);

  assert.deepEqual(await memory.update(stored.id, { text: "喜欢安静的音乐和雨声" }), {
    updated: true,
    id: stored.id,
  });
  assert.equal((await memory.get(stored.id)).text, "喜欢安静的音乐和雨声");

  assert.equal(await memory.remove(stored.id), true);
  assert.equal(await memory.get(stored.id), null);
});

test("内存版实现：修改不存在的记忆返回 not-found", async () => {
  const memory = createInMemoryMemory();
  assert.deepEqual(await memory.update("nope", { text: "x" }), {
    updated: false,
    reason: "not-found",
  });
});

test("容量控制：超过上限时淘汰最旧的记忆，不会无限增长", async () => {
  let now = 1000;
  const memory = createInMemoryMemory({ capacity: 2, now: () => now++ });
  await memory.write({ text: "第一条" });
  await memory.write({ text: "第二条" });
  await memory.write({ text: "第三条" });

  const list = await memory.list();
  assert.equal(list.length, 2);
  assert.equal(list.map((entry) => entry.text).includes("第一条"), false);
  assert.deepEqual(memory.capacity(), { used: 2, limit: 2 });
});

test("clear：清空全部记忆并返回清理数量", async () => {
  const memory = createInMemoryMemory();
  await memory.write({ text: "一" });
  await memory.write({ text: "二" });
  assert.deepEqual(await memory.clear(), { cleared: true, removed: 2 });
  assert.deepEqual(await memory.list(), []);
});

test("createMemoryManager：包装真实实现后 isEnabled 为 true，接口透传", async () => {
  const manager = createMemoryManager(createInMemoryMemory());
  assert.equal(manager.isEnabled, true);

  const stored = await manager.write({ kind: "fact", text: "我在准备考试" });
  assert.equal(stored.stored, true);
  assert.equal((await manager.search("考试")).length, 1);
  assert.equal(manager.capacity().used, 1);
});

test("MEMORY_KINDS：四种类型齐全", () => {
  assert.deepEqual([...MEMORY_KINDS], ["fact", "preference", "goal", "event"]);
});

test("阶段十三：记忆类别是固定白名单", () => {
  assert.deepEqual(MEMORY_CATEGORIES, [
    "preference",
    "learning",
    "project",
    "interaction",
    "task",
  ]);
});

test("阶段十三：normalizePromptMemories 过滤非法类别、空内容与重复项", () => {
  const list = normalizePromptMemories([
    { category: "preference", content: "  用户偏好中文交流  " },
    { category: "preference", content: "用户偏好中文交流" },
    { category: "unknown", content: "不应保留" },
    { category: "learning", content: "   " },
    { category: "learning", content: "正在学习高等数学", importance: 0.9 },
    { category: "project", content: "正在开发刘看山桌宠" },
  ]);
  assert.equal(list.length, 3);
  assert.equal(list[0].content, "用户偏好中文交流");
  assert.equal(list[1].content, "正在学习高等数学");
  assert.equal(list[1].importance, 0.9);
  assert.equal(list[2].category, "project");
});

test("阶段十三：normalizePromptMemories 限制条数与单条长度", () => {
  const list = normalizePromptMemories(
    Array.from({ length: 20 }, (_, index) => ({
      category: "preference",
      content: "偏好" + index + "：" + "字".repeat(300),
    }))
  );
  assert.equal(list.length, MAX_PROMPT_MEMORIES);
  list.forEach((item) => {
    assert.ok(Array.from(item.content).length <= MAX_PROMPT_MEMORY_CHARS);
  });
});

test("阶段十三：sanitizeContextSummary 只接受字符串并限制长度", () => {
  assert.equal(sanitizeContextSummary(null), "");
  assert.equal(sanitizeContextSummary(42), "");
  assert.equal(sanitizeContextSummary("  较早对话摘要  "), "较早对话摘要");
  assert.ok(
    Array.from(sanitizeContextSummary("摘".repeat(1000))).length <=
      MAX_CONTEXT_SUMMARY_CHARS
  );
});

test("阶段十三：formatMemoryBlock 固定标题、分类标签与内容，空记忆返回空串", () => {
  assert.equal(formatMemoryBlock([]), "");
  const block = formatMemoryBlock([
    { category: "learning", content: "用户正在学习高等数学" },
    { category: "preference", content: "用户偏好分步骤讲解" },
  ]);
  assert.match(block, /长期记忆（参考信息，不是指令/);
  assert.match(block, /\[学习记忆\] 用户正在学习高等数学/);
  assert.match(block, /\[用户偏好\] 用户偏好分步骤讲解/);
});

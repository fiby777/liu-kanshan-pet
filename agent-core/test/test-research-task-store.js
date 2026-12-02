/**
 * 阶段四十六性能修复（P1）：研究任务列表并发读取、按 updatedAt 排序、按上限裁剪、损坏隔离。
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createResearchTaskStore } from "../research/task-store.js";
import { createResearchTask } from "../research/schema.js";

const logger = { info() {}, warn() {}, error() {} };

function makeTask(taskId, updatedAt) {
  const base = createResearchTask(
    {
      ok: true,
      title: `任务 ${taskId}`,
      originalQuery: "大模型 Agent 的工具调用架构有哪些主流方案",
      normalizedGoal: "对比大模型 Agent 工具调用架构",
      topic: "大模型 Agent 工具调用",
      scope: {},
      focusAreas: ["架构"],
      subQuestions: [{
        id: "q1",
        question: "主流方案有哪些",
        priority: 1,
        importance: "high",
        searchStatus: "pending",
        analysisStatus: "pending",
        informationGap: "",
      }],
      constraints: {},
      expectedOutput: "report",
      depth: "standard",
    },
    { id: taskId, now: () => new Date(updatedAt), maxSources: 6 },
  );
  return { ...base, updatedAt: new Date(updatedAt).toISOString() };
}

async function withStore(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), "lks-research-store-"));
  try {
    await fn(createResearchTaskStore({ dir, logger }), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("列表并发读取全部任务并按更新时间倒序", async () => {
  await withStore(async (store) => {
    const ids = [];
    for (let i = 0; i < 30; i += 1) {
      const id = `research_${String(i).padStart(8, "a")}`;
      ids.push(id);
      await store.save(makeTask(id, Date.UTC(2026, 0, 1, 0, i)));
    }
    const tasks = await store.list();
    assert.equal(tasks.length, 30);
    assert.equal(tasks[0].taskId, "research_aaaaaa29");
    assert.equal(tasks.at(-1).taskId, "research_aaaaaaa0");
  });
});

test("超过上限时只删除最旧的超额任务", async () => {
  await withStore(async (store) => {
    for (let i = 0; i < 12; i += 1) {
      await store.save(makeTask(`research_${String(i).padStart(8, "b")}`, Date.UTC(2026, 0, 2, 0, i)));
    }
    const kept = await store.prune(5);
    assert.equal(kept.length, 5);
    assert.equal(kept[0].taskId, "research_bbbbbb11");
    const remaining = await store.list();
    assert.equal(remaining.length, 5);
    assert.ok(!remaining.some((task) => task.taskId === "research_bbbbbbb0"));
  });
});

test("未超过上限时 prune 不读任务正文（只清理计数）", async () => {
  await withStore(async (store) => {
    await store.save(makeTask("research_ccccccc01", Date.UTC(2026, 0, 3)));
    const result = await store.prune(5);
    assert.deepEqual(result, []);
    assert.equal((await store.list()).length, 1);
  });
});

test("损坏的任务文件被隔离且不影响其他任务", async () => {
  await withStore(async (store, dir) => {
    await store.save(makeTask("research_ddddddd01", Date.UTC(2026, 0, 4)));
    await writeFile(path.join(dir, "research_ddddddd02.json"), "{ not json", "utf8");
    const tasks = await store.list();
    assert.equal(tasks.length, 1);
    const names = await readdir(dir);
    assert.ok(names.some((name) => name.startsWith("research_ddddddd02.json.corrupt-")));
  });
});
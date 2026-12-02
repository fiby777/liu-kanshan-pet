/**
 * 阶段四十六性能修复（P2）：服务重启后把非终态研究任务标记为 interrupted，
 * 避免前端一直显示“运行中”并持续轮询；用户可以从“继续”恢复。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createResearchTaskStore } from "../research/task-store.js";
import { createResearchService } from "../research/service.js";
import { createResearchTask, normalizeResearchTask } from "../research/schema.js";

const logger = { info() {}, warn() {}, error() {} };

function makeTask(taskId, status) {
  const base = createResearchTask(
    {
      ok: true,
      title: "大模型 Agent 工具调用架构",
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
    { id: taskId, now: () => new Date("2026-12-02T02:00:00.000Z"), maxSources: 6 },
  );
  return normalizeResearchTask({ ...base, status, currentStage: status });
}

async function withStore(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), "lks-research-interrupt-"));
  try {
    const store = createResearchTaskStore({ dir, logger });
    await store.init();
    await fn(store, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("启动时把非终态研究任务标记为中断", async () => {
  await withStore(async (store) => {
    await store.save(makeTask("research_aaaaaaaa", "searching"));
    await store.save(makeTask("research_bbbbbbbb", "analyzing"));
    await store.save(makeTask("research_cccccccc", "completed"));

    const service = createResearchService({ store, logger, executor: { start: async () => {} } });
    await service.init();

    const searching = await store.load("research_aaaaaaaa");
    const analyzing = await store.load("research_bbbbbbbb");
    const completed = await store.load("research_cccccccc");

    assert.equal(searching.status, "interrupted");
    assert.equal(searching.currentStage, "interrupted");
    assert.equal(searching.stopReason, "服务重启，任务已中断");
    assert.equal(searching.interruptions.length, 1);
    assert.equal(searching.interruptions[0].from, "searching");
    assert.equal(searching.interruptions[0].reason, "service_restart");
    assert.equal(analyzing.status, "interrupted");
    assert.equal(completed.status, "completed");
    assert.equal(completed.interruptions.length, 0);
  });
});

test("已中断任务可以恢复，其他状态仍拒绝", async () => {
  await withStore(async (store) => {
    await store.save(makeTask("research_dddddddd", "analyzing"));
    await store.save(makeTask("research_eeeeeeee", "completed"));
    const service = createResearchService({ store, logger, executor: { start: async () => {} } });
    await service.init();

    const resumed = await service.resume("research_dddddddd");
    assert.equal(resumed.status, "continuing");
    assert.equal(resumed.stopReason, "");

    await assert.rejects(
      () => service.resume("research_eeeeeeee"),
      (error) => error.code === "RESEARCH_RESUME_CONFLICT",
    );
  });
});

test("列表摘要带上中断原因，便于 UI 解释", async () => {
  await withStore(async (store) => {
    await store.save(makeTask("research_ffffffff", "searching"));
    const service = createResearchService({ store, logger, executor: { start: async () => {} } });
    await service.init();
    const [summary] = await service.list();
    assert.equal(summary.status, "interrupted");
    assert.equal(summary.stopReason, "服务重启，任务已中断");
    assert.ok(summary.interruptedAt);
  });
});
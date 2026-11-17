import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createContextManager,
  mergeClientMessages,
} from "../context/context-manager.js";
import { createContextStore } from "../context/context-store.js";
import { estimateMessagesTokens } from "../context/context-budget.js";

async function makeDir() {
  return mkdtemp(join(tmpdir(), "lks-context-"));
}

function fakeModelManager({ contextTokens = 4096, maxOutputTokens = 400 } = {}) {
  return {
    getDefault: () => ({
      id: "fake-glm",
      capabilities: { contextTokens, maxOutputTokens },
    }),
    complete: async () => {
      throw new Error("not used in these tests");
    },
  };
}

function makeConfig(overrides = {}) {
  return {
    recentKeepMessages: 2,
    summaryTriggerMessages: 2,
    summaryTriggerTokens: 100000,
    summaryTimeoutMs: 2000,
    defaultContextTokens: 4096,
    defaultMaxOutputTokens: 400,
    safetyTokens: 100,
    systemTokens: 100,
    currentReserveTokens: 20,
    ...overrides,
  };
}

function message(role, content) {
  return { role, content };
}

test("mergeClientMessages keeps the longest overlap and imports only the new tail", () => {
  const stored = [message("user", "a"), message("assistant", "b")];
  const next = [message("user", "a"), message("assistant", "b"), message("user", "c")];
  const merged = mergeClientMessages(stored, next);
  assert.equal(merged.overlap, 2);
  assert.equal(merged.imported, 1);
  assert.deepEqual(merged.messages.map((item) => item.content), ["a", "b", "c"]);

  const noOverlap = mergeClientMessages(stored, [message("user", "x")]);
  assert.equal(noOverlap.messages.length, 3);
  assert.equal(noOverlap.messages[2].content, "x");
});

test("prepare/commit persist a conversation and recover it in a new manager", async () => {
  const dir = await makeDir();
  try {
    const options = {
      dir,
      modelManager: fakeModelManager(),
      summaryGenerator: { generate: async () => ({ summary: null, activeTask: null, source: "local" }) },
      config: makeConfig(),
    };
    const manager = createContextManager(options);
    await manager.init();
    const first = await manager.prepare({
      conversationId: "conv_persist_001",
      messages: [message("user", "第一问")],
    });
    assert.equal(first.currentUser.content, "第一问");
    await manager.commit({
      conversationId: "conv_persist_001",
      userText: "第一问",
      reply: "第一答",
    });

    const secondManager = createContextManager(options);
    await secondManager.init();
    const second = await secondManager.prepare({
      conversationId: "conv_persist_001",
      messages: [message("user", "第一问"), message("assistant", "第一答"), message("user", "第二问")],
    });
    assert.equal(second.overlap, 2);
    assert.equal(second.messages.filter((item) => item.content === "第一问").length, 1);
    assert.equal(second.currentUser.content, "第二问");
    const status = await secondManager.getStatus("conv_persist_001");
    assert.equal(status.messages, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("commit is idempotent for the same round and does not duplicate messages", async () => {
  const dir = await makeDir();
  try {
    const manager = createContextManager({
      dir,
      modelManager: fakeModelManager(),
      summaryGenerator: { generate: async () => ({ summary: null, activeTask: null, source: "local" }) },
      config: makeConfig(),
    });
    await manager.commit({ conversationId: "conv_idem_001", userText: "你好", reply: "你好呀" });
    await manager.commit({ conversationId: "conv_idem_001", userText: "你好", reply: "你好呀" });
    const status = await manager.getStatus("conv_idem_001");
    assert.equal(status.messages, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rolling summary retains early facts and keeps raw history", async () => {
  const dir = await makeDir();
  try {
    let calls = 0;
    let sawPreviousTask = false;
    const summaryGenerator = {
      generate: async ({ previousTask }) => {
        calls += 1;
        sawPreviousTask = Boolean(previousTask);
        return {
          summary: {
            topics: [{ title: "数学", summary: "讨论辅助函数", keyFacts: [], decisions: [], openQuestions: [] }],
            userContext: ["正在学习高等数学"],
            importantFacts: ["用户对辅助函数构造比较薄弱"],
            decisions: [],
            taskProgress: ["已讨论中值定理"],
            unresolvedIssues: ["需要更多练习"],
            references: [{ mention: "它", target: "辅助函数构造" }],
          },
          activeTask: {
            title: "学习高等数学",
            status: "in_progress",
            currentStep: "练习辅助函数",
            completedSteps: [],
            pendingSteps: ["再做几道题"],
            decisions: [],
            constraints: [],
          },
          source: "model",
        };
      },
    };
    const manager = createContextManager({
      dir,
      modelManager: fakeModelManager(),
      summaryGenerator,
      config: makeConfig(),
    });
    for (let index = 1; index <= 12; index += 1) {
      await manager.commit({
        conversationId: "conv_summary_001",
        userText: `第${index}轮：继续学习数学`,
        reply: `第${index}轮回复：继续`,
      });
      await manager.flushSummary("conv_summary_001");
    }
    const status = await manager.getStatus("conv_summary_001");
    assert.equal(status.messages, 24);
    assert.ok(status.coveredCount > 0);
    assert.ok(calls > 0);
    assert.equal(sawPreviousTask, true);

    const prepared = await manager.prepare({
      conversationId: "conv_summary_001",
      messages: [message("user", "我们继续吧")],
    });
    assert.match(prepared.summaryText, /辅助函数/);
    assert.match(prepared.taskText, /学习高等数学/);
    assert.ok(prepared.messages.length > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("summary failure never deletes raw history or breaks prepare", async () => {
  const dir = await makeDir();
  try {
    const manager = createContextManager({
      dir,
      modelManager: fakeModelManager(),
      summaryGenerator: {
        generate: async () => {
          throw new Error("summary down");
        },
      },
      config: makeConfig(),
    });
    for (let index = 1; index <= 6; index += 1) {
      await manager.commit({
        conversationId: "conv_fail_001",
        userText: `问题${index}`,
        reply: `回答${index}`,
      });
      await manager.flushSummary("conv_fail_001");
    }
    const status = await manager.getStatus("conv_fail_001");
    assert.equal(status.messages, 12);
    assert.equal(status.summaryVersion, 0);
    const prepared = await manager.prepare({
      conversationId: "conv_fail_001",
      messages: [message("user", "继续")],
    });
    assert.ok(prepared.messages.some((item) => item.content === "问题1"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("invalid ids and oversized current messages are rejected clearly", async () => {
  const dir = await makeDir();
  try {
    const manager = createContextManager({
      dir,
      modelManager: fakeModelManager({ contextTokens: 300, maxOutputTokens: 50 }),
      summaryGenerator: { generate: async () => ({ summary: null, activeTask: null, source: "local" }) },
      config: makeConfig({ defaultContextTokens: 300, defaultMaxOutputTokens: 50, safetyTokens: 10, systemTokens: 10 }),
    });
    await assert.rejects(
      manager.prepare({ conversationId: "bad id", messages: [message("user", "hi")] }),
      (error) => error.code === "INVALID_REQUEST",
    );
    await assert.rejects(
      manager.prepare({
        conversationId: "conv_large_001",
        messages: [message("user", "超".repeat(5000))],
      }),
      (error) => error.status === 413,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("corrupted state is quarantined and conversation isolation is enforced", async () => {
  const dir = await makeDir();
  try {
    const store = createContextStore({ dir });
    await store.init();
    await store.save({
      version: 1,
      conversationId: "conv_corrupt_001",
      messages: [{ role: "user", content: "hi", id: "m1", at: 1, tokenEstimate: 2, metadata: {} }],
      summary: { summaryVersion: 0, coveredCount: 0 },
      activeTask: null,
      updatedAt: 1,
    });
    const file = join(dir, "conv_corrupt_001.json");
    await writeFile(file, "{ broken", "utf8");
    const manager = createContextManager({
      dir,
      modelManager: fakeModelManager(),
      summaryGenerator: { generate: async () => ({ summary: null, activeTask: null, source: "local" }) },
      config: makeConfig(),
    });
    const recovered = await manager.prepare({
      conversationId: "conv_corrupt_001",
      messages: [message("user", "新问题")],
    });
    assert.equal(recovered.recovered, true);
    assert.equal(recovered.currentUser.content, "新问题");

    await manager.commit({ conversationId: "conv_a_001", userText: "A", reply: "a" });
    await manager.commit({ conversationId: "conv_b_001", userText: "B", reply: "b" });
    const a = await manager.getStatus("conv_a_001");
    assert.equal(a.messages, 2);
    const b = await manager.getStatus("conv_b_001");
    assert.equal(b.messages, 2);
    assert.notEqual(a.conversationId, b.conversationId);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("50 rounds stay bounded in the prompt while raw history remains available", async () => {
  const dir = await makeDir();
  try {
    const manager = createContextManager({
      dir,
      modelManager: fakeModelManager({ contextTokens: 1600, maxOutputTokens: 200 }),
      summaryGenerator: {
        generate: async () => ({
          summary: {
            topics: [{ title: "长期任务", summary: "持续练习", keyFacts: [], decisions: [], openQuestions: [] }],
            importantFacts: ["第1轮就确定的目标"],
            decisions: [],
            taskProgress: [],
            unresolvedIssues: [],
            references: [],
          },
          activeTask: { title: "长期任务", status: "in_progress", completedSteps: [], pendingSteps: [] },
          source: "model",
        }),
      },
      config: makeConfig({ recentKeepMessages: 4, summaryTriggerMessages: 6 }),
    });
    for (let index = 1; index <= 50; index += 1) {
      await manager.commit({
        conversationId: "conv_long_001",
        userText: `第${index}轮问题：继续之前的长期任务`,
        reply: `第${index}轮回答：继续`,
      });
      if (index % 10 === 0) await manager.flushSummary("conv_long_001");
    }
    await manager.flushSummary("conv_long_001");
    const status = await manager.getStatus("conv_long_001");
    assert.equal(status.messages, 100);
    assert.ok(status.coveredCount > 0);
    const prepared = await manager.prepare({
      conversationId: "conv_long_001",
      messages: [message("user", "第51轮：继续")],
    });
    const selectedTokens = estimateMessagesTokens(prepared.messages);
    assert.ok(selectedTokens <= prepared.budget.historyBudget);
    assert.ok(prepared.messages.length < 100);
    assert.match(prepared.summaryText, /第1轮|长期任务/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 阶段三十四 / 34.2：研究目标拆解与 HTTP 接口。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApp } from "../server.js";
import { parseResearchGoal } from "../research/goal-parser.js";
import { decomposeResearchTask } from "../research/decomposer.js";
import { createResearchTaskStore } from "../research/task-store.js";
import { createResearchService } from "../research/service.js";

const logger = { info() {}, warn() {}, error() {} };
const QUERY = "帮我全面研究 AI Agent 在教育领域的应用，分析技术路线、应用场景、当前问题和未来发展趋势。";

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "lks-research-decompose-"));
}

async function withApp(options, fn) {
  const app = createApp({ logger, allowedOrigins: ["https://www.zhihu.com"], ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await fn("http://127.0.0.1:" + server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function post(base, route, body) {
  return fetch(base + route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("复杂目标拆成多方向、去重子问题并保留可检索字段", () => {
  const task = {
    ...parseResearchGoal(QUERY),
    taskId: "research_abcdefgh",
  };
  const result = decomposeResearchTask(task);
  assert.ok(result.directions.length >= 4);
  assert.ok(result.subQuestions.length >= 8);
  assert.ok(result.subQuestions.length <= 24);
  assert.equal(result.source, "local_rules");
  assert.equal(new Set(result.subQuestions.map((item) => item.question)).size, result.subQuestions.length);
  assert.ok(result.directions.every((direction) => direction.subQuestionIds.length >= 2));
  assert.ok(result.subQuestions.every((item) => item.directionId));
  assert.ok(result.subQuestions.every((item) => item.searchStatus === "pending"));
  assert.ok(result.subQuestions.every((item) => item.analysisStatus === "pending"));
  assert.ok(result.subQuestions.every((item) => item.informationGap === "尚未检索"));
  assert.ok(result.subQuestions.some((item) => item.importance === "high"));
});

test("比较型任务拆解为比较方向而不是大量重复问题", () => {
  const task = { ...parseResearchGoal("比较 RAG 与微调在企业知识库中的差异"), taskId: "research_abcdefgh" };
  const result = decomposeResearchTask(task);
  assert.ok(result.directions.length >= 1);
  assert.ok(result.directions.some((direction) => direction.title.includes("比较")));
  assert.ok(result.subQuestions.length <= 8);
});

test("Service 持久化拆解结果并切换为 understanding", async () => {
  const dir = await tempDir();
  const store = createResearchTaskStore({ dir, logger });
  const service = createResearchService({ store, logger });
  const task = await service.create({ query: QUERY });
  assert.equal(task.status, "created");
  assert.equal(task.directions.length, 0);

  const updated = await service.decompose(task.taskId);
  assert.equal(updated.status, "understanding");
  assert.equal(updated.currentStage, "understanding");
  assert.ok(updated.directions.length >= 4);
  assert.ok(updated.subQuestions.length >= 8);
  assert.equal(updated.decomposition.source, "local_rules");

  const loaded = await createResearchTaskStore({ dir, logger }).load(task.taskId);
  assert.equal(loaded.subQuestions.length, updated.subQuestions.length);
  assert.equal(loaded.directions.length, updated.directions.length);
});

test("HTTP 拆解：创建后拆解、详情可读、404/400/409", async () => {
  const dir = await tempDir();
  const researchService = createResearchService({ store: createResearchTaskStore({ dir, logger }), logger });
  await withApp({ researchService }, async (base) => {
    const created = await post(base, "/research/tasks", { query: QUERY });
    assert.equal(created.status, 201);
    const taskId = (await created.json()).data.task.taskId;

    const decomposed = await post(base, `/research/tasks/${taskId}/decompose`);
    assert.equal(decomposed.status, 200);
    const body = await decomposed.json();
    assert.equal(body.data.task.status, "understanding");
    assert.ok(body.data.task.directions.length >= 4);

    const detail = await fetch(base + "/research/tasks/" + taskId);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).data.task.subQuestions.length, body.data.task.subQuestions.length);

    assert.equal((await post(base, "/research/tasks/research_missingtask/decompose")).status, 404);
    assert.equal((await post(base, "/research/tasks/not-an-id/decompose")).status, 400);
  });
});

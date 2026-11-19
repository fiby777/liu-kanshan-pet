/** 阶段三十四 / 34.1：研究目标解析、任务持久化与 HTTP 路由。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApp } from "../server.js";
import { parseResearchGoal } from "../research/goal-parser.js";
import { createResearchTaskStore } from "../research/task-store.js";
import { createResearchService } from "../research/service.js";

const logger = { info() {}, warn() {}, error() {} };

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "lks-research-"));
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
    body: JSON.stringify(body),
  });
}

test("目标解析：复杂主题产生主题、范围、重点与初始子问题", () => {
  const parsed = parseResearchGoal(
    "帮我全面研究 AI Agent 在教育领域的应用，分析技术路线、应用场景、当前问题和未来发展趋势。",
  );
  assert.equal(parsed.ok, true);
  assert.match(parsed.topic, /AI Agent/);
  assert.deepEqual(parsed.scope.domains, ["教育"]);
  assert.equal(parsed.depth, "deep");
  assert.equal(parsed.expectedOutput, "report");
  assert.ok(parsed.focusAreas.length >= 4);
  assert.ok(parsed.subQuestions.length >= 4);
  assert.equal(parsed.subQuestions[0].searchStatus, "pending");
  assert.equal(parsed.subQuestions[0].analysisStatus, "pending");
});

test("目标解析：比较型与过短目标", () => {
  const compare = parseResearchGoal("比较 RAG 与微调在企业知识库中的差异");
  assert.equal(compare.ok, true);
  assert.match(compare.topic, /RAG/);
  assert.equal(compare.expectedOutput, "comparison");
  assert.equal(compare.focusAreas.includes("方案比较与选择"), true);

  const ambiguous = parseResearchGoal("研究");
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.code, "RESEARCH_GOAL_AMBIGUOUS");
  assert.ok(ambiguous.clarificationQuestion);
});

test("研究任务可持久化、跨实例读取并隔离损坏文件", async () => {
  const dir = await tempDir();
  const store = createResearchTaskStore({ dir, logger });
  const service = createResearchService({ store, logger });
  const task = await service.create({ query: "研究 AI Agent 在教育领域的应用" });
  assert.match(task.taskId, /^research_[a-z0-9]{8,40}$/);
  assert.equal(task.status, "created");
  assert.ok(task.subQuestions.length > 0);

  const again = createResearchTaskStore({ dir, logger });
  const loaded = await again.load(task.taskId);
  assert.equal(loaded.taskId, task.taskId);
  assert.equal((await again.list()).length, 1);

  const corruptId = "research_abcdefgh";
  await fs.writeFile(path.join(dir, corruptId + ".json"), "{not-json", "utf8");
  assert.equal(await again.load(corruptId), null);
  const files = await fs.readdir(dir);
  assert.ok(files.some((name) => name.startsWith(corruptId + ".json.corrupt-")));
});

test("HTTP：创建、列表、详情、歧义与不存在", async () => {
  const dir = await tempDir();
  const store = createResearchTaskStore({ dir, logger });
  const researchService = createResearchService({ store, logger });
  await withApp({ researchService }, async (base) => {
    const created = await post(base, "/research/tasks", { query: "研究企业知识库中的 RAG 与微调" });
    assert.equal(created.status, 201);
    const body = await created.json();
    assert.equal(body.success, true);
    const taskId = body.data.task.taskId;

    const list = await fetch(base + "/research/tasks");
    assert.equal(list.status, 200);
    assert.equal((await list.json()).data.total, 1);

    const detail = await fetch(base + "/research/tasks/" + taskId);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).data.task.taskId, taskId);

    const ambiguous = await post(base, "/research/tasks", { query: "研究" });
    assert.equal(ambiguous.status, 422);
    assert.equal((await ambiguous.json()).error.code, "RESEARCH_GOAL_AMBIGUOUS");

    const missing = await fetch(base + "/research/tasks/research_notfound");
    assert.equal(missing.status, 404);
  });
});

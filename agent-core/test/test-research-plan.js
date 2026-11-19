/** 阶段三十四 / 34.3：研究计划生成与 HTTP 接口。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApp } from "../server.js";
import { parseResearchGoal } from "../research/goal-parser.js";
import { decomposeResearchTask } from "../research/decomposer.js";
import { buildResearchPlan, RESEARCH_PLAN_TOOLS } from "../research/planner.js";
import { createResearchTaskStore } from "../research/task-store.js";
import { createResearchService } from "../research/service.js";

const logger = { info() {}, warn() {}, error() {} };
const QUERY = "帮我全面研究 AI Agent 在教育领域的应用，分析技术路线、应用场景、当前问题和未来发展趋势。";

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "lks-research-plan-"));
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

function preparedTask() {
  const base = { ...parseResearchGoal(QUERY), taskId: "research_abcdefgh" };
  const decomposed = decomposeResearchTask(base);
  return { ...base, ...decomposed, status: "understanding", currentStage: "understanding" };
}

test("计划覆盖每个子问题、方向分析、最终报告且只使用真实工具", () => {
  const task = preparedTask();
  const result = buildResearchPlan(task);
  assert.equal(result.planMeta.confirmationMode, "confirm");
  assert.equal(result.planMeta.estimatedCalls, result.steps.length);
  assert.equal(result.steps.length, task.subQuestions.length + task.directions.length + 1);
  const ids = new Set(result.steps.map((step) => step.stepId));
  assert.equal(ids.size, result.steps.length);
  const search = result.steps.filter((step) => step.stepType === "search");
  assert.equal(search.length, task.subQuestions.length);
  assert.ok(search.every((step) => step.searchQuery && step.selectedTool === "zhihu_search"));
  const analysis = result.steps.filter((step) => step.stepType === "analysis");
  assert.equal(analysis.length, task.directions.length);
  assert.ok(analysis.every((step) => step.dependencies.length >= 2));
  assert.ok(analysis.every((step) => ids.has(step.dependencies[0])));
  assert.ok(analysis.every((step) => ["knowledge_analyze_content", "knowledge_compare_answers"].includes(step.selectedTool)));
  const report = result.steps[result.steps.length - 1];
  assert.equal(report.stepType, "report");
  assert.equal(report.selectedTool, "knowledge_generate_report");
  assert.ok(report.dependencies.length >= 1);
  assert.ok(result.steps.every((step) => RESEARCH_PLAN_TOOLS.includes(step.selectedTool)));
  assert.ok(result.steps.every((step) => step.status === "pending"));
});

test("计划不修改任务且确认模式非法时拒绝", () => {
  const task = preparedTask();
  const before = JSON.stringify(task);
  buildResearchPlan(task, { confirmationMode: "auto" });
  assert.equal(JSON.stringify(task), before);
  assert.throws(() => buildResearchPlan(task, { confirmationMode: "later" }), /确认模式/);
});

test("Service 持久化计划并切换为等待确认", async () => {
  const dir = await tempDir();
  const store = createResearchTaskStore({ dir, logger });
  const service = createResearchService({ store, logger });
  const task = await service.create({ query: QUERY });
  await assert.rejects(() => service.plan(task.taskId), /已拆解/);
  const decomposed = await service.decompose(task.taskId);
  const updated = await service.plan(task.taskId, { confirmationMode: "auto" });
  assert.equal(updated.status, "waiting_confirmation");
  assert.equal(updated.currentStage, "waiting_confirmation");
  assert.equal(updated.planMeta.confirmationMode, "auto");
  assert.equal(updated.explorationPlan.length, decomposed.subQuestions.length + decomposed.directions.length + 1);
  const loaded = await createResearchTaskStore({ dir, logger }).load(task.taskId);
  assert.equal(loaded.explorationPlan.length, updated.explorationPlan.length);
  assert.equal(loaded.planMeta.confirmationMode, "auto");
  await assert.rejects(() => service.plan(task.taskId), /不能覆盖/);
});

test("HTTP 计划：必须先生成拆解，成功返回完整计划并拒绝非法模式", async () => {
  const dir = await tempDir();
  const researchService = createResearchService({ store: createResearchTaskStore({ dir, logger }), logger });
  await withApp({ researchService }, async (base) => {
    const created = await post(base, "/research/tasks", { query: QUERY });
    assert.equal(created.status, 201);
    const taskId = (await created.json()).data.task.taskId;

    assert.equal((await post(base, `/research/tasks/${taskId}/plan`)).status, 409);
    assert.equal((await post(base, `/research/tasks/${taskId}/decompose`)).status, 200);
    const planned = await post(base, `/research/tasks/${taskId}/plan`, { confirmationMode: "confirm" });
    assert.equal(planned.status, 200);
    const body = await planned.json();
    assert.equal(body.data.task.status, "waiting_confirmation");
    assert.ok(body.data.task.explorationPlan.length >= 10);
    assert.equal(body.data.task.explorationPlan.at(-1).selectedTool, "knowledge_generate_report");

    assert.equal((await post(base, `/research/tasks/${taskId}/plan`, { confirmationMode: "wrong" })).status, 400);
    assert.equal((await post(base, "/research/tasks/research_missingtask/plan")).status, 404);
    assert.equal((await post(base, "/research/tasks/not-an-id/plan")).status, 400);
  });
});

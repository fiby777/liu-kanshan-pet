"use strict";
/** 阶段36.2：真实 Agent 生成学习计划草稿，确认前不得生成正式任务。 */
const fs = require("node:fs");
const path = require("node:path");

const BASE = "http://127.0.0.1:3210";
const TOKEN = fs.readFileSync(path.join(__dirname, "..", "agent-core", ".data", "api-token"), "utf8").trim();
const HEADERS = { "content-type": "application/json", "x-lks-token": TOKEN };

async function request(url, options = {}) {
  const response = await fetch(BASE + url, {
    ...options,
    headers: { ...HEADERS, ...(options.headers || {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || (!body?.ok && !body?.success)) {
    throw new Error(`${options.method || "GET"} ${url} -> ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

async function main() {
  const started = await request("/agent/run", {
    method: "POST",
    body: {
      goal: "帮我制定一个两周的 AI Agent 学习计划，每天 30 分钟，先检查我知识库里的已有资料，先给我草稿，不要直接创建正式任务。",
      context: { tasks: [] },
    },
  });
  const taskId = started.task?.id || started.id;
  let task = null;
  for (let index = 0; index < 90; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const current = await request(`/agent/tasks/${taskId}`);
    task = current.task;
    if (["completed", "failed", "cancelled"].includes(task.status)) break;
  }
  const snapshotBody = await request("/learning/snapshot");
  const snapshot = snapshotBody.data || {};
  const draft = (snapshot.plans || [])
    .filter((plan) => plan.status === "draft" && /AI Agent/i.test(plan.name))
    .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0];
  console.log(JSON.stringify({
    taskId,
    status: task?.status,
    provider: task?.provider,
    steps: (task?.steps || []).map((step) => ({ tool: step.tool, status: step.status, error: step.error })),
    reply: task?.reply,
    draftPlan: draft ? { id: draft.id, name: draft.name, tasks: (draft.draftTasks || []).length } : null,
    formalTasks: (snapshot.tasks || []).length,
  }, null, 2));
  if (task?.status !== "completed" || !draft) process.exit(2);
}

main().catch((error) => { console.error("[FAIL]", error.message); process.exit(1); });

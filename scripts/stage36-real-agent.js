"use strict";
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
  if (!response.ok || !body?.ok && !body?.success) {
    throw new Error(`${options.method || "GET"} ${url} -> ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

async function main() {
  const title = `阶段36 Agent任务-${Date.now().toString(36)}`;
  const started = await request("/agent/run", {
    method: "POST",
    body: {
      goal: `请帮我创建一个今天的学习任务：${title}，预计学习 20 分钟，优先级高。`,
      context: { tasks: [] },
    },
  });
  const taskId = started.task?.id || started.id;
  if (!taskId) throw new Error("Agent 未返回任务 id：" + JSON.stringify(started).slice(0, 500));
  let task = null;
  for (let index = 0; index < 80; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const current = await request(`/agent/tasks/${taskId}`);
    task = current.task;
    if (["completed", "failed", "cancelled"].includes(task.status)) break;
  }
  const snapshotBody = await request("/learning/snapshot");
  const snapshot = snapshotBody.data || {};
  const found = (snapshot.tasks || []).find((item) => item.title.includes(title));
  console.log(JSON.stringify({
    taskId,
    status: task?.status,
    provider: task?.provider,
    steps: (task?.steps || []).map((step) => ({ tool: step.tool, status: step.status, error: step.error, args: step.args })),
    reply: task?.reply,
    learningTaskFound: Boolean(found),
    learningTask: found ? { id: found.id, title: found.title, status: found.status } : null,
    taskCount: snapshot.tasks.length,
  }, null, 2));
}

main().catch((error) => { console.error("[FAIL]", error.message); process.exit(1); });

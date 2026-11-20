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
  if (!response.ok || !body?.success) {
    throw new Error(`${options.method || "GET"} ${url} -> ${response.status} ${JSON.stringify(body)}`);
  }
  return body.data;
}

async function main() {
  const suffix = Date.now().toString(36);
  const today = new Date().toISOString().slice(0, 10);

  const snapshot = await request("/learning/snapshot");
  if (snapshot.tasks.length || snapshot.plans.length || snapshot.records.length) {
    throw new Error("学习库非空，拒绝冒烟以免污染用户数据");
  }

  const taskResult = await request("/learning/tasks", {
    method: "POST",
    body: { title: `阶段36真实任务-${suffix}`, date: today, estimatedMinutes: 20, priority: "high" },
  });
  const task = taskResult.task;
  const completed = await request(`/learning/tasks/${task.id}/complete`, {
    method: "POST",
    body: { summary: "真实 HTTP 冒烟完成" },
  });

  const planResult = await request("/learning/plans", {
    method: "POST",
    body: {
      name: `阶段36真实计划-${suffix}`,
      goal: "验证计划确认后生成真实任务",
      draftTasks: [
        { title: `计划任务A-${suffix}`, estimatedMinutes: 15 },
        { title: `计划任务B-${suffix}`, estimatedMinutes: 20 },
      ],
    },
  });
  const plan = planResult.plan;
  const confirmed = await request(`/learning/plans/${plan.id}/confirm`, { method: "POST", body: {} });

  const reviewResult = await request("/learning/reviews", {
    method: "POST",
    body: { title: `阶段36复习-${suffix}`, feedback: "basic" },
  });
  const review = reviewResult.review || reviewResult;
  const reviewDone = await request(`/learning/reviews/${review.id}/complete`, {
    method: "POST",
    body: { feedback: "basic" },
  });

  const focus = await request("/learning/focus/complete", {
    method: "POST",
    body: { taskId: task.id, minutes: 3, startedAt: new Date(Date.now() - 180000).toISOString(), summary: "真实 HTTP 专注记录" },
  });

  const after = await request("/learning/snapshot");
  console.log(JSON.stringify({
    ok: true,
    taskId: task.id,
    completedRecord: completed.record?.id || "",
    planId: plan.id,
    confirmedTaskIds: confirmed.plan?.confirmedTaskIds || [],
    reviewId: review.id,
    reviewNextId: reviewDone.next?.id || "",
    focusRecord: focus.record?.id || "",
    snapshot: {
      tasks: after.tasks.length,
      plans: after.plans.length,
      reviews: after.reviews.length,
      records: after.records.length,
      minutes: after.stats.minutes,
    },
  }, null, 2));
}

main().catch((error) => {
  console.error("[FAIL]", error.message);
  process.exit(1);
});

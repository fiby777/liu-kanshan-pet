/**
 * 阶段二十一：内存任务状态存储。
 *
 * 不引入数据库。单个本地 Agent Core 进程内保存最近的任务快照，
 * 供前端轮询和取消。浏览器刷新不会清掉后端任务；后端重启会丢失，
 * 前端会把未完成状态显示为「服务已重启」，而不是假装仍在执行。
 */

import { randomUUID } from "node:crypto";

import { AGENT_LIMITS, AGENT_TERMINAL_STATUSES } from "./config.js";

function trimSources(sources) {
  const seen = new Set();
  const result = [];
  for (const item of sources) {
    const key = `${item.url || ""}|${item.title || ""}`.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= 20) break;
  }
  return result;
}

export function createTaskStore(options = {}) {
  const max = options.max || AGENT_LIMITS.maxStoredTasks;
  const maxAgeMs = options.maxAgeMs || 30 * 60 * 1000;
  const now = options.now || (() => Date.now());
  const tasks = new Map();
  const controllers = new Map();

  function prune() {
    const cutoff = now() - maxAgeMs;
    for (const [id, task] of tasks) {
      const updated = Date.parse(task.updated_at || task.created_at || 0);
      if (AGENT_TERMINAL_STATUSES.includes(task.status) && Number.isFinite(updated) && updated < cutoff) {
        tasks.delete(id);
      }
    }
    if (tasks.size <= max) return;
    const ordered = [...tasks.values()].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    for (const task of ordered) {
      if (tasks.size <= max) break;
      if (AGENT_TERMINAL_STATUSES.includes(task.status)) tasks.delete(task.id);
    }
  }

  function touch(task, patch = {}) {
    Object.assign(task, patch, { updated_at: new Date(now()).toISOString() });
    return task;
  }

  function create(input = {}) {
    prune();
    const timestamp = new Date(now()).toISOString();
    const task = {
      id: `agent_${randomUUID().replace(/-/g, "").slice(0, 18)}`,
      goal: input.goal || "",
      kind: input.kind || "chat",
      status: "pending",
      created_at: timestamp,
      updated_at: timestamp,
      finished_at: null,
      current_step: "",
      plan_source: "",
      plan: [],
      steps: [],
      sources: [],
      evaluation: null,
      reply: "",
      provider: "",
      fallback_level: 0,
      usage: [],
      error: null,
      contextSummary: input.contextSummary || {},
    };
    tasks.set(task.id, task);
    prune();
    return task;
  }

  function get(id) {
    return tasks.get(id) || null;
  }

  function update(id, patch = {}) {
    const task = tasks.get(id);
    if (!task) return null;
    touch(task, patch);
    if (AGENT_TERMINAL_STATUSES.includes(task.status)) {
      controllers.delete(id);
    }
    prune();
    return task;
  }

  function updateStep(id, stepId, patch = {}) {
    const task = tasks.get(id);
    if (!task) return null;
    const step = task.steps.find((item) => item.id === stepId);
    if (!step) return task;
    Object.assign(step, patch);
    touch(task);
    return task;
  }

  function addSources(id, items = []) {
    const task = tasks.get(id);
    if (!task) return null;
    const normalized = items
      .filter((item) => item && (item.title || item.url || item.content))
      .map((item) => ({
        title: String(item.title || item.content || "").slice(0, 180),
        url: String(item.url || "").slice(0, 500),
        author: String(item.author || "").slice(0, 60),
        summary: String(item.summary || item.content || "").slice(0, 600),
        kind: String(item.kind || item.contentType || "").slice(0, 30),
      }));
    task.sources = trimSources([...task.sources, ...normalized]);
    touch(task);
    return task;
  }

  function attachController(id) {
    const controller = new AbortController();
    controllers.set(id, controller);
    return controller;
  }

  function releaseController(id) {
    controllers.delete(id);
  }

  function cancel(id) {
    const task = tasks.get(id);
    if (!task) return null;
    if (AGENT_TERMINAL_STATUSES.includes(task.status)) return task;
    controllers.get(id)?.abort();
    touch(task, { status: "cancelled", finished_at: new Date(now()).toISOString() });
    controllers.delete(id);
    return task;
  }

  function list() {
    return [...tasks.values()].map((task) => ({
      id: task.id,
      goal: task.goal,
      kind: task.kind,
      status: task.status,
      created_at: task.created_at,
      updated_at: task.updated_at,
    }));
  }

  function clear() {
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
    tasks.clear();
  }

  return { create, get, update, updateStep, addSources, attachController, releaseController, cancel, list, clear, prune };
}

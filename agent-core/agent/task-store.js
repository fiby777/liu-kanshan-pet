/**
 * 阶段三十八：Agent 任务存储。
 *
 * 单进程本地持久化到 .data/agent/tasks.json，避免 Agent Core 重启后
 * 任务凭空消失。写入使用临时文件 + rename，任务数量/保留时间有硬上限。
 * 运行中的任务在重启后标记 interrupted，绝不伪装完成。
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { AGENT_LIMITS, AGENT_TERMINAL_STATUSES } from "./config.js";

const NON_TERMINAL = ["pending", "queued", "planning", "running", "waiting_tool", "observing", "verifying", "paused"];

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

function safeRead(file) {
  try {
    if (!file || !fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.tasks) ? parsed.tasks : [];
  } catch {
    return [];
  }
}

function writeJsonAtomic(file, data) {
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data), "utf8");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(error?.code) || attempt === 4) throw error;
      const until = Date.now() + 40;
      while (Date.now() < until) { /* bounded spin; local single-process writes only */ }
    }
  }
}

export function createTaskStore(options = {}) {
  const max = options.max || AGENT_LIMITS.maxStoredTasks;
  const maxAgeMs = options.maxAgeMs || 24 * 60 * 60 * 1000;
  const now = options.now || (() => Date.now());
  const file = options.file || "";
  const tasks = new Map();
  const controllers = new Map();
  let persistTimer = null;

  function persistNow() {
    if (!file) return;
    try {
      writeJsonAtomic(file, { version: 1, tasks: [...tasks.values()] });
    } catch {
      // 磁盘写入失败不能阻断对话；下一次 update 会再试。
    }
  }

  function persist() {
    if (!file) return;
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistNow();
    }, 80);
    persistTimer.unref?.();
  }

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
    persist();
    return task;
  }

  function load() {
    if (!file) return { loaded: 0, interrupted: 0 };
    const saved = safeRead(file);
    let interrupted = 0;
    for (const item of saved) {
      if (!item || typeof item.id !== "string") continue;
      const task = {
        ...item,
        sources: Array.isArray(item.sources) ? item.sources : [],
        steps: Array.isArray(item.steps) ? item.steps : [],
      };
      if (NON_TERMINAL.includes(task.status)) {
        task.status = "interrupted";
        task.error = { code: "AGENT_INTERRUPTED", message: "Agent Core 重启，任务执行已中断" };
        task.finished_at = new Date(now()).toISOString();
        interrupted += 1;
      }
      tasks.set(task.id, task);
    }
    prune();
    return { loaded: tasks.size, interrupted };
  }

  function create(input = {}) {
    prune();
    const timestamp = new Date(now()).toISOString();
    const task = {
      id: `agent_${randomUUID().replace(/-/g, "").slice(0, 18)}`,
      goal: input.goal || "",
      kind: input.kind || "chat",
      status: "queued",
      created_at: timestamp,
      updated_at: timestamp,
      last_progress_at: timestamp,
      timings: { request_received: timestamp },
      finished_at: null,
      current_step: "",
      plan_source: "",
      plan: [],
      steps: [],
      sources: [],
      evaluation: null,
      verification: null,
      reply: "",
      provider: "",
      fallback_level: 0,
      usage: [],
      error: null,
      contextSummary: input.contextSummary || {},
      budget: input.budget || {},
      queued_at: timestamp,
    };
    tasks.set(task.id, task);
    prune();
    persistNow();
    return task;
  }

  function get(id) {
    return tasks.get(id) || null;
  }

  function update(id, patch = {}) {
    const task = tasks.get(id);
    if (!task) return null;
    // 进入终态后禁止旧执行链把状态改回运行中；重试必须创建新任务。
    if (patch.status && patch.status !== task.status
      && AGENT_TERMINAL_STATUSES.includes(task.status)) {
      return task;
    }
    const next = { ...patch };
    if (next.status || next.current_step !== undefined) {
      next.last_progress_at = new Date(now()).toISOString();
    }
    touch(task, next);
    if (AGENT_TERMINAL_STATUSES.includes(task.status)) controllers.delete(id);
    prune();
    return task;
  }

  function updateStep(id, stepId, patch = {}) {
    const task = tasks.get(id);
    if (!task) return null;
    const step = task.steps.find((item) => item.id === stepId);
    if (!step) return task;
    Object.assign(step, patch);
    task.last_progress_at = new Date(now()).toISOString();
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

  function pause(id) {
    const task = tasks.get(id);
    if (!task || AGENT_TERMINAL_STATUSES.includes(task.status)) return task;
    if (task.status === "paused") return task;
    task.previous_status = ["queued", "pending"].includes(task.status) ? "queued" : "running";
    return touch(task, { status: "paused" });
  }

  function resume(id) {
    const task = tasks.get(id);
    if (!task || task.status !== "paused") return task;
    return touch(task, { status: task.previous_status === "queued" ? "queued" : "running" });
  }

  function cancel(id) {
    const task = tasks.get(id);
    if (!task) return null;
    if (AGENT_TERMINAL_STATUSES.includes(task.status)) return task;
    controllers.get(id)?.abort();
    touch(task, { status: "cancelled", finished_at: new Date(now()).toISOString() });
    controllers.delete(id);
    persistNow();
    return task;
  }

  function list() {
    return [...tasks.values()]
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      .map((task) => ({
        id: task.id,
        goal: task.goal,
        kind: task.kind,
        status: task.status,
        created_at: task.created_at,
        updated_at: task.updated_at,
        finished_at: task.finished_at,
        current_step: task.current_step,
        step_count: Array.isArray(task.steps) ? task.steps.length : 0,
        completed_steps: Array.isArray(task.steps) ? task.steps.filter((step) => step.status === "completed").length : 0,
        error: task.error || null,
        provider: task.provider || "",
        steps: Array.isArray(task.steps)
          ? task.steps.slice(0, 20).map((step) => ({
            id: step.id,
            title: step.title,
            tool: step.tool,
            status: step.status,
            depends_on: Array.isArray(step.depends_on) ? step.depends_on : [],
            blocked_reason: step.blocked_reason || "",
            error: step.error || "",
            started_at: step.started_at || null,
            finished_at: step.finished_at || null,
          }))
          : [],
        tool_calls: Array.isArray(task.steps) ? task.steps.filter((step) => step.tool).length : 0,
      }));
  }

  function clear() {
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
    tasks.clear();
    persistNow();
  }

  return {
    load, create, get, update, updateStep, addSources, attachController, releaseController,
    pause, resume, cancel, list, clear, prune, persistNow,
  };
}

/**
 * 阶段四十七：研究任务事件日志。
 *
 * 目标：给前端提供“增量、有序、可去重”的状态流，替代“每 1.8s 重新下载整个任务”。
 * 设计约束：
 * - 事件只来自真实状态变化（调用方决定何时 append），绝不由定时器生成。
 * - sequence 单调递增且跨重启不回退：持久化在 meta 文件里。
 * - 每条事件带唯一 eventId，前端可按 sequence 去重/判序。
 * - 日志有上限，超出后只保留最近事件，避免无限增长。
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const EVENT_TYPES = new Set([
  "task_created",
  "task_started",
  "task_paused",
  "task_resumed",
  "task_cancelled",
  "task_interrupted",
  "stage_changed",
  "step_started",
  "step_completed",
  "step_failed",
  "report_ready",
  "task_completed",
  "task_partial",
  "task_failed",
]);

const DEFAULT_LIMIT = 2000;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
    return null;
  }
}

export function createResearchEventStore({ dir, file, limit = DEFAULT_LIMIT, logger = console } = {}) {
  const eventsFile = file || path.join(dir || ".data", "research-events.jsonl");
  const metaFile = eventsFile.replace(/\.jsonl$/, "-meta.json");
  fs.mkdirSync(path.dirname(eventsFile), { recursive: true });

  let sequence = 0;
  let events = [];
  let loaded = false;

  function load() {
    if (loaded) return;
    loaded = true;
    const meta = readJson(metaFile);
    if (meta && Number.isFinite(Number(meta.sequence))) sequence = Number(meta.sequence);
    if (!fs.existsSync(eventsFile)) return;
    const lines = fs.readFileSync(eventsFile, "utf8").split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        const event = JSON.parse(line);
        if (!event || typeof event !== "object") continue;
        events.push(event);
        if (Number(event.sequence) > sequence) sequence = Number(event.sequence);
      } catch (_) {
        // 损坏的行直接跳过：事件流是“可重建的观测数据”，不影响任务本身。
      }
    }
    if (events.length > limit) {
      events = events.slice(-limit);
      rewrite();
    }
  }

  function rewrite() {
    const body = events.map((event) => JSON.stringify(event)).join("\n") + (events.length ? "\n" : "");
    fs.writeFileSync(eventsFile, body);
  }

  function persistMeta() {
    try {
      fs.writeFileSync(metaFile, JSON.stringify({ sequence, updatedAt: new Date().toISOString() }, null, 2));
    } catch (error) {
      logger?.warn?.("研究事件序号持久化失败", { message: error.message });
    }
  }

  /**
   * 追加一条事件。调用方必须保证它对应一次真实的状态变化。
   */
  function append(input = {}) {
    load();
    const eventType = String(input.eventType || "");
    if (!EVENT_TYPES.has(eventType)) {
      throw new Error("未知的研究事件类型：" + eventType);
    }
    sequence += 1;
    const event = {
      eventId: "evt_" + randomUUID().replace(/-/g, "").slice(0, 16),
      taskId: String(input.taskId || ""),
      sequence,
      eventType,
      timestamp: Number(input.timestamp) || Date.now(),
      taskStatus: String(input.taskStatus || ""),
      stepId: String(input.stepId || ""),
      stepStatus: String(input.stepStatus || ""),
      progress: {
        completed: Math.max(0, Number(input.progress?.completed) || 0),
        total: Math.max(0, Number(input.progress?.total) || 0),
      },
      message: String(input.message || ""),
    };
    events.push(event);
    // 同步落盘：事件流要能被“刚重启的下一个进程”立刻读到，异步会让序号回退。
    try {
      fs.appendFileSync(eventsFile, JSON.stringify(event) + "\n");
      persistMeta();
      if (events.length > limit * 1.2) {
        events = events.slice(-limit);
        rewrite();
      }
    } catch (error) {
      logger?.warn?.("研究事件写入失败", { message: error.message });
    }
    return event;
  }

  /**
   * 读取增量事件。since 为前端最后确认的 sequence。
   */
  function read(since = 0, { taskId = "", limit = 500 } = {}) {
    load();
    const after = Math.max(0, Number(since) || 0);
    const filtered = events.filter((event) => event.sequence > after && (!taskId || event.taskId === taskId));
    return {
      sequence: events.length ? events[events.length - 1].sequence : sequence,
      events: filtered.slice(-Math.max(1, Math.min(1000, Number(limit) || 500))),
      truncated: filtered.length > limit,
    };
  }

  function stats() {
    load();
    return { sequence, count: events.length, file: path.basename(eventsFile), limit };
  }

  return { append, read, stats, file: eventsFile, reset: () => { events = []; sequence = 0; loaded = true; rewrite(); persistMeta(); } };
}
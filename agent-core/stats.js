/**
 * 轻量调用统计（阶段八新增）。
 *
 * 原则：
 * 1. 统计本身绝不调用模型，也不阻塞聊天。
 * 2. 数据只保存在本地（默认 agent-core/.data/stats.json，已在 .gitignore 中）。
 * 3. 供应商没有返回真实 token 时，明确标记 unavailable，绝不估算冒充真实值。
 * 4. 写盘失败只记一条 warn，不影响聊天结果。
 */

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { STATS } from "./config.js";

export const STATS_VERSION = 1;

/** 统计文件默认位置（相对 agent-core 目录）。 */
export function defaultStatsPath() {
  return fileURLToPath(new URL(`./${STATS.file}`, import.meta.url));
}

function emptyProviders() {
  return { glm: 0, zhihu: 0, preset: 0, other: 0 };
}

function emptyTokens() {
  return {
    available: false,
    reason: "unavailable",
    samples: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
  };
}

/** 空的统计结构。 */
export function createEmptyStats() {
  return {
    version: STATS_VERSION,
    since: null,
    updatedAt: null,
    requests: { total: 0, success: 0, failure: 0, timeout: 0, degraded: 0 },
    providers: emptyProviders(),
    fallback_levels: { 1: 0, 2: 0, 3: 0 },
    latency: { count: 0, total_ms: 0, last_ms: 0, average_ms: 0 },
    tokens: emptyTokens(),
    summary: {
      total: 0,
      short: 0,
      medium: 0,
      long: 0,
      chunks: 0,
      completed_chunks: 0,
      failed_chunks: 0,
      calls: 0,
      success: 0,
      partial: 0,
      failure: 0,
      timeout: 0,
      total_ms: 0,
      providers: { glm: 0, zhihu: 0, local: 0, other: 0 },
    },
    intent: {
      total: 0,
      rule: 0,
      model: 0,
      high: 0,
      low: 0,
      unknown: 0,
      ambiguous: 0,
      routed: 0,
      route_failed: 0,
      total_ms: 0,
    },
  };
}

function toCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * 归一化磁盘上读到的统计（防止手改坏文件导致崩溃或数字异常）。
 * 任何不认识的字段都丢弃，只保留上面定义的结构。
 */
export function normalizeStats(value) {
  const stats = createEmptyStats();
  if (!value || typeof value !== "object" || Array.isArray(value)) return stats;

  stats.since = typeof value.since === "string" ? value.since : null;
  stats.updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;

  const requests = value.requests || {};
  stats.requests = {
    total: toCount(requests.total),
    success: toCount(requests.success),
    failure: toCount(requests.failure),
    timeout: toCount(requests.timeout),
    degraded: toCount(requests.degraded),
  };

  const providers = value.providers || {};
  stats.providers = {
    glm: toCount(providers.glm),
    zhihu: toCount(providers.zhihu),
    preset: toCount(providers.preset),
    other: toCount(providers.other),
  };

  const levels = value.fallback_levels || {};
  stats.fallback_levels = {
    1: toCount(levels[1] ?? levels["1"]),
    2: toCount(levels[2] ?? levels["2"]),
    3: toCount(levels[3] ?? levels["3"]),
  };

  const latency = value.latency || {};
  stats.latency = {
    count: toCount(latency.count),
    total_ms: toCount(latency.total_ms),
    last_ms: toCount(latency.last_ms),
    average_ms: 0,
  };
  stats.latency.average_ms =
    stats.latency.count > 0
      ? Math.round(stats.latency.total_ms / stats.latency.count)
      : 0;

  const tokens = value.tokens || {};
  stats.tokens = {
    available: tokens.available === true && toCount(tokens.samples) > 0,
    reason: tokens.available === true ? "reported" : "unavailable",
    samples: toCount(tokens.samples),
    prompt_tokens: toCount(tokens.prompt_tokens),
    completion_tokens: toCount(tokens.completion_tokens),
    total_tokens: toCount(tokens.total_tokens),
  };
  if (!stats.tokens.available) {
    stats.tokens.reason = "unavailable";
  }

  const summary = value.summary || {};
  stats.summary = {
    total: toCount(summary.total),
    short: toCount(summary.short),
    medium: toCount(summary.medium),
    long: toCount(summary.long),
    chunks: toCount(summary.chunks),
    completed_chunks: toCount(summary.completed_chunks),
    failed_chunks: toCount(summary.failed_chunks),
    calls: toCount(summary.calls),
    success: toCount(summary.success),
    partial: toCount(summary.partial),
    failure: toCount(summary.failure),
    timeout: toCount(summary.timeout),
    total_ms: toCount(summary.total_ms),
    providers: {
      glm: toCount(summary.providers?.glm),
      zhihu: toCount(summary.providers?.zhihu),
      local: toCount(summary.providers?.local),
      other: toCount(summary.providers?.other),
    },
  };

  const intent = value.intent || {};
  stats.intent = {
    total: toCount(intent.total),
    rule: toCount(intent.rule),
    model: toCount(intent.model),
    high: toCount(intent.high),
    low: toCount(intent.low),
    unknown: toCount(intent.unknown),
    ambiguous: toCount(intent.ambiguous),
    routed: toCount(intent.routed),
    route_failed: toCount(intent.route_failed),
    total_ms: toCount(intent.total_ms),
  };

  return stats;
}

/**
 * 统计记录器。
 *
 * @param {{filePath?:string, now?:Function, logger?:object, persist?:boolean}} [options]
 */
export function createStatsRecorder(options = {}) {
  const now = options.now ?? Date.now;
  const logger = options.logger ?? null;
  const persist = options.persist !== false;
  const filePath = options.filePath ?? defaultStatsPath();
  let stats = createEmptyStats();
  let writeChain = Promise.resolve();
  let flushChain = Promise.resolve();
  let pendingWrite = false;

  function touch() {
    stats.updatedAt = new Date(now()).toISOString();
    if (!stats.since) stats.since = stats.updatedAt;
  }

  function providerKey(provider) {
    return Object.prototype.hasOwnProperty.call(stats.providers, provider)
      ? provider
      : "other";
  }

  /** 记录一次聊天请求（在 /chat 结束时调用一次）。 */
  function record(outcome = {}) {
    const {
      provider = "other",
      fallback_level = null,
      ok = false,
      timed_out = false,
      duration_ms = 0,
      usage = null,
    } = outcome;

    stats.requests.total += 1;
    if (ok) stats.requests.success += 1;
    else stats.requests.failure += 1;
    if (timed_out) stats.requests.timeout += 1;
    if (fallback_level === 3) stats.requests.degraded += 1;

    stats.providers[providerKey(provider)] += 1;
    if ([1, 2, 3].includes(fallback_level)) {
      stats.fallback_levels[fallback_level] += 1;
    }

    const duration = Number.isFinite(duration_ms) && duration_ms > 0 ? Math.round(duration_ms) : 0;
    stats.latency.count += 1;
    stats.latency.total_ms += duration;
    stats.latency.last_ms = duration;
    stats.latency.average_ms =
      stats.latency.count > 0 ? Math.round(stats.latency.total_ms / stats.latency.count) : 0;

    // 只有供应商真的给了 usage 才累加；否则保持 unavailable。
    if (usage && usage.available === true) {
      stats.tokens.available = true;
      stats.tokens.reason = "reported";
      stats.tokens.samples += 1;
      stats.tokens.prompt_tokens += toCount(usage.prompt_tokens);
      stats.tokens.completion_tokens += toCount(usage.completion_tokens);
      stats.tokens.total_tokens += toCount(usage.total_tokens);
    }

    touch();
    scheduleFlush();
    return snapshot();
  }

  /**
   * 记录一次长文总结任务的维度数据。
   * 不重复累加 requests/providers（那部分仍由 record 负责）。
   */
  function recordSummary(outcome = {}) {
    const strategy = String(outcome.strategy || "");
    const status = String(outcome.status || "");
    stats.summary.total += 1;
    if (strategy.includes("direct") || strategy === "short") stats.summary.short += 1;
    else if (strategy.includes("medium")) stats.summary.medium += 1;
    else stats.summary.long += 1;
    stats.summary.chunks += toCount(outcome.chunks);
    stats.summary.completed_chunks += toCount(outcome.completed_chunks);
    stats.summary.failed_chunks += toCount(outcome.failed_chunks);
    stats.summary.calls += toCount(outcome.calls);
    if (status === "success") stats.summary.success += 1;
    else if (status === "partial") stats.summary.partial += 1;
    else stats.summary.failure += 1;
    if (outcome.timed_out) stats.summary.timeout += 1;
    const summaryProvider = String(outcome.provider || "other");
    if (summaryProvider in stats.summary.providers) {
      stats.summary.providers[summaryProvider] += 1;
    } else {
      stats.summary.providers.other += 1;
    }
    if (Number.isFinite(outcome.duration_ms) && outcome.duration_ms > 0) {
      stats.summary.total_ms += Math.round(outcome.duration_ms);
    }
    touch();
    scheduleFlush();
    return snapshot();
  }

  function snapshot() {
    return JSON.parse(JSON.stringify(stats));
  }

  /**
   * 记录一次意图识别与路由结果。不累加 requests/providers。
   * @param {{source?:string, confidence?:number, intent?:string,
   *          routed?:boolean, route_failed?:boolean, duration_ms?:number}} outcome
   */
  function recordIntent(outcome = {}) {
    const confidence = Number(outcome.confidence);
    const intentId = String(outcome.intent || "unknown");
    stats.intent.total += 1;
    if (outcome.source === "model") stats.intent.model += 1;
    else stats.intent.rule += 1;
    if (Number.isFinite(confidence) && confidence >= 0.75) stats.intent.high += 1;
    else if (!Number.isFinite(confidence) || confidence < 0.55) stats.intent.low += 1;
    if (intentId === "unknown") stats.intent.unknown += 1;
    if (intentId === "ambiguous" || outcome.ambiguous === true) {
      stats.intent.ambiguous += 1;
    }
    if (outcome.routed === true) stats.intent.routed += 1;
    if (outcome.route_failed === true) stats.intent.route_failed += 1;
    if (Number.isFinite(outcome.duration_ms) && outcome.duration_ms > 0) {
      stats.intent.total_ms += Math.round(outcome.duration_ms);
    }
    touch();
    scheduleFlush();
    return snapshot();
  }

  function scheduleFlush() {
    if (!persist) return;
    pendingWrite = true;
    writeChain = writeChain
      .then(() => {
        if (!pendingWrite) return undefined;
        pendingWrite = false;
        return flush();
      })
      .catch((error) => {
        logger?.warn?.("统计写盘失败", { message: error?.message ?? String(error) });
      });
  }

  /** 立即写盘（测试与优雅退出时调用）。所有写盘串行，避免共用 .tmp 互相覆盖。 */
  function flush() {
    if (!persist) return Promise.resolve(false);
    const target = filePath;
    const temp = `${target}.tmp`;
    const run = flushChain.then(async () => {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(temp, JSON.stringify(stats, null, 2), "utf8");
      await rename(temp, target);
      return true;
    });
    flushChain = run.catch(() => undefined);
    return run;
  }

  /** 从磁盘恢复；文件不存在或损坏时使用空统计，不抛错。 */
  async function load() {
    if (!persist) return snapshot();
    try {
      const raw = await readFile(filePath, "utf8");
      stats = normalizeStats(JSON.parse(raw));
    } catch (error) {
      if (error?.code !== "ENOENT") {
        logger?.warn?.("统计文件读取失败，使用空统计", {
          message: error?.message ?? String(error),
        });
      }
      stats = createEmptyStats();
    }
    return snapshot();
  }

  /** 清空统计（只清内存与文件，不影响聊天）。 */
  async function reset() {
    stats = createEmptyStats();
    pendingWrite = false;
    if (persist) await flush();
    return snapshot();
  }

  /** 等待所有排队中的写盘完成。 */
  async function drain() {
    await writeChain.catch(() => {});
  }

  return { record, recordSummary, recordIntent, snapshot, load, flush, reset, drain, filePath };
}

/**
 * 免费模型调用成本控制：统计模块测试（阶段八新增）。
 *
 * 关键点：
 * 1. 统计只做本地累加，不额外调用模型。
 * 2. 供应商没给 usage 时 tokens 必须保持 unavailable，不能伪造。
 * 3. 脏数据不能把统计搞崩。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  STATS_VERSION,
  createEmptyStats,
  createStatsRecorder,
  normalizeStats,
} from "../stats.js";

function recorderFile() {
  return mkdtemp(join(tmpdir(), "lks-stats-"));
}

test("createEmptyStats：初始结构完整且全为 0", () => {
  const stats = createEmptyStats();
  assert.equal(stats.version, STATS_VERSION);
  assert.deepEqual(stats.requests, {
    total: 0,
    success: 0,
    failure: 0,
    timeout: 0,
    degraded: 0,
  });
  assert.deepEqual(stats.providers, { glm: 0, zhihu: 0, preset: 0, other: 0 });
  assert.deepEqual(stats.fallback_levels, { 1: 0, 2: 0, 3: 0 });
  assert.equal(stats.tokens.available, false);
  assert.equal(stats.tokens.reason, "unavailable");
});

test("record：成功请求累加总数、成功数、provider、等级与耗时", () => {
  const recorder = createStatsRecorder({ persist: false, now: () => 1000 });
  recorder.record({
    provider: "glm",
    fallback_level: 1,
    ok: true,
    duration_ms: 120,
    usage: null,
  });

  const stats = recorder.snapshot();
  assert.equal(stats.requests.total, 1);
  assert.equal(stats.requests.success, 1);
  assert.equal(stats.requests.failure, 0);
  assert.equal(stats.providers.glm, 1);
  assert.equal(stats.fallback_levels[1], 1);
  assert.equal(stats.latency.last_ms, 120);
  assert.equal(stats.latency.average_ms, 120);
});

test("record：降级到本地预设时 degraded 与 fallback_levels[3] 同步增加", () => {
  const recorder = createStatsRecorder({ persist: false });
  recorder.record({ provider: "preset", fallback_level: 3, ok: true, duration_ms: 10 });

  const stats = recorder.snapshot();
  assert.equal(stats.requests.degraded, 1);
  assert.equal(stats.providers.preset, 1);
  assert.equal(stats.fallback_levels[3], 1);
});

test("record：失败与超时分别计数", () => {
  const recorder = createStatsRecorder({ persist: false });
  recorder.record({ provider: "glm", ok: false, timed_out: true, duration_ms: 30000 });
  recorder.record({ provider: "glm", ok: false, timed_out: false, duration_ms: 200 });

  const stats = recorder.snapshot();
  assert.equal(stats.requests.total, 2);
  assert.equal(stats.requests.failure, 2);
  assert.equal(stats.requests.timeout, 1);
});

test("record：未知 provider 归入 other，不会丢数据", () => {
  const recorder = createStatsRecorder({ persist: false });
  recorder.record({ provider: "spark", fallback_level: 1, ok: true });
  assert.equal(recorder.snapshot().providers.other, 1);
});

test("record：供应商给了 usage 才累加 token；没给就保持 unavailable", () => {
  const recorder = createStatsRecorder({ persist: false });
  recorder.record({ provider: "glm", fallback_level: 1, ok: true, usage: null });
  assert.equal(recorder.snapshot().tokens.available, false);

  recorder.record({
    provider: "glm",
    fallback_level: 1,
    ok: true,
    usage: { available: true, prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
  const stats = recorder.snapshot();
  assert.equal(stats.tokens.available, true);
  assert.equal(stats.tokens.samples, 1);
  assert.equal(stats.tokens.prompt_tokens, 10);
  assert.equal(stats.tokens.completion_tokens, 5);
  assert.equal(stats.tokens.total_tokens, 15);
});

test("record：平均耗时按四舍五入，不会出现小数", () => {
  const recorder = createStatsRecorder({ persist: false });
  recorder.record({ provider: "glm", ok: true, duration_ms: 10 });
  recorder.record({ provider: "glm", ok: true, duration_ms: 11 });
  assert.equal(recorder.snapshot().latency.average_ms, 11);
});

test("snapshot：返回副本，外部修改不影响内部统计", () => {
  const recorder = createStatsRecorder({ persist: false });
  recorder.record({ provider: "glm", ok: true, duration_ms: 5 });
  const snapshot = recorder.snapshot();
  snapshot.requests.total = 999;
  assert.equal(recorder.snapshot().requests.total, 1);
});

test("写盘与恢复：flush 后新实例 load 能读回同样的数字", async () => {
  const dir = await recorderFile();
  try {
    const filePath = join(dir, "stats.json");
    const first = createStatsRecorder({ filePath });
    first.record({ provider: "zhihu", fallback_level: 2, ok: true, duration_ms: 40 });
    await first.flush();

    const second = createStatsRecorder({ filePath });
    await second.load();
    const stats = second.snapshot();
    assert.equal(stats.requests.total, 1);
    assert.equal(stats.providers.zhihu, 1);
    assert.equal(stats.fallback_levels[2], 1);
    assert.equal(stats.tokens.available, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("load：文件不存在时返回空统计，不抛错", async () => {
  const dir = await recorderFile();
  try {
    const recorder = createStatsRecorder({ filePath: join(dir, "missing.json") });
    const stats = await recorder.load();
    assert.equal(stats.requests.total, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("reset：清空内存统计并写回空文件", async () => {
  const dir = await recorderFile();
  try {
    const recorder = createStatsRecorder({ filePath: join(dir, "stats.json") });
    recorder.record({ provider: "glm", ok: true, duration_ms: 5 });
    await recorder.flush();
    const stats = await recorder.reset();
    assert.equal(stats.requests.total, 0);
    assert.equal(recorder.snapshot().providers.glm, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("recordSummary：长文分块、状态与 provider 分别统计", () => {
  const recorder = createStatsRecorder({ persist: false });
  recorder.recordSummary({
    strategy: "chunked_long",
    status: "partial",
    provider: "zhihu",
    chunks: 3,
    completed_chunks: 2,
    failed_chunks: 1,
    calls: 4,
    duration_ms: 1200,
  });
  recorder.recordSummary({
    strategy: "direct",
    status: "success",
    provider: "glm",
    chunks: 0,
    completed_chunks: 0,
    failed_chunks: 0,
    calls: 1,
    duration_ms: 300,
  });
  const stats = recorder.snapshot();
  assert.equal(stats.summary.total, 2);
  assert.equal(stats.summary.long, 1);
  assert.equal(stats.summary.short, 1);
  assert.equal(stats.summary.chunks, 3);
  assert.equal(stats.summary.completed_chunks, 2);
  assert.equal(stats.summary.failed_chunks, 1);
  assert.equal(stats.summary.calls, 5);
  assert.equal(stats.summary.success, 1);
  assert.equal(stats.summary.partial, 1);
  assert.equal(stats.summary.providers.glm, 1);
  assert.equal(stats.summary.providers.zhihu, 1);
  assert.equal(stats.summary.total_ms, 1500);
});

test("normalizeStats：脏数据不会导致崩溃，且不会被当成真实 token", () => {  const stats = normalizeStats({
    requests: { total: "abc", success: -3 },
    providers: null,
    fallback_levels: { "1": 2 },
    latency: { count: 2, total_ms: 100 },
    tokens: { available: true, samples: 0, total_tokens: 50 },
  });
  assert.equal(stats.requests.total, 0);
  assert.equal(stats.requests.success, 0);
  assert.equal(stats.providers.glm, 0);
  assert.equal(stats.fallback_levels[1], 2);
  assert.equal(stats.latency.average_ms, 50);
  assert.equal(stats.tokens.available, false);
  assert.equal(stats.tokens.reason, "unavailable");
});

test("recordIntent：统计规则/模型、低置信度、模糊与路由结果", () => {
  const recorder = createStatsRecorder({ now: () => 1000, persist: false });
  recorder.recordIntent({ source: "rule", confidence: 0.96, intent: "greeting" });
  recorder.recordIntent({ source: "model", confidence: 0.62, intent: "task_query" });
  recorder.recordIntent({ source: "rule", confidence: 0.4, intent: "unknown", routed: false });
  recorder.recordIntent({
    source: "rule",
    confidence: 0.5,
    intent: "ambiguous",
    ambiguous: true,
    route_failed: true,
    duration_ms: 12,
  });
  recorder.recordIntent({ source: "rule", confidence: 0.8, intent: "task_create", routed: true });

  const stats = recorder.snapshot();
  assert.equal(stats.intent.total, 5);
  assert.equal(stats.intent.rule, 4);
  assert.equal(stats.intent.model, 1);
  assert.equal(stats.intent.high, 2);
  assert.equal(stats.intent.low, 2);
  assert.equal(stats.intent.unknown, 1);
  assert.equal(stats.intent.ambiguous, 1);
  assert.equal(stats.intent.routed, 1);
  assert.equal(stats.intent.route_failed, 1);
  assert.equal(stats.intent.total_ms, 12);
});

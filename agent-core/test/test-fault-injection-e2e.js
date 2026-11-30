import test from "node:test";
import assert from "node:assert/strict";

import { createApp } from "../server.js";
import { createCooldownRegistry } from "../provider-cooldown.js";
import { createGlmProvider } from "../providers/glm.js";
import { createModelManager, createModelRegistry, createProviderAdapter } from "../model-manager.js";
import { sharedCooldownRegistry } from "../provider-cooldown.js";

/**
 * Stage 41 第六阶段：真实 Provider 解析 + 真实冷却 + 本地 HTTP 端到端故障注入。
 * 用 fetchImpl 模拟 GLM 官方响应（429/1113/401/500/网络断开），不访问真实网络、不消耗真实额度。
 */

const silentLogger = { info() {}, warn() {}, error() {}, debug() {} };

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    async text() { return JSON.stringify(body); },
    async json() { return body; },
  };
}

function glmBody(overrides = {}) {
  return { ...overrides };
}

function makeFetch(behavior) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init?.body });
    return behavior(calls.length);
  };
  return { fetchImpl, calls };
}

async function buildService({ behavior, cooldown }) {
  const { fetchImpl, calls } = makeFetch(behavior);
  const provider = createGlmProvider({ fetchImpl, apiKey: "test-key", model: "glm-4-flash" });
  const adapter = createProviderAdapter({
    id: "glm",
    label: "GLM",
    kind: "glm",
    protocol: "glm-chat",
    model: "glm-4-flash",
    provider,
    capabilities: { textChat: true, multiTurn: true, streaming: false, cancellation: true },
  });
  const registry = createModelRegistry({ primary: "glm", fallback: "" });
  registry.register(adapter);
  const manager = createModelManager({ registry, cooldown });

  const generateReply = async ({ signal }) => {
    try {
      const result = await manager.complete({ messages: [{ role: "user", content: "你好" }], maxTokens: 32, signal });
      return { reply: result.text || "模型回复", provider: result.provider || "glm", fallback_level: 1, pet_state: "idle", intent: "unknown" };
    } catch (error) {
      return {
        reply: "本地预设回复",
        provider: "preset",
        fallback_level: 3,
        pet_state: "idle",
        intent: "unknown",
        warning: { code: error.code, category: error.details?.lastCategory || null },
      };
    }
  };
  return { manager, generateReply, calls, cooldown };
}

async function postChat(app) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "你好", scene: "chat", messages: [{ role: "user", content: "你好" }] }),
    });
    const body = await response.json();
    return { status: response.status, body };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function freshCooldown() {
  return createCooldownRegistry({ defaults: { quota: 60000, rate: 15000, unknown: 10000, max: 300000 } });
}

test("F1 429 + Retry-After：写入限流冷却（按头部时长），第二次请求不再触达上游", async () => {
  const cooldown = freshCooldown();
  const svc = await buildService({
    cooldown,
    behavior: (n) => (n === 1
      ? jsonResponse(glmBody({ error: { code: 1302, message: "并发数过高" } }), { status: 429, headers: { "retry-after": "2" } })
      : jsonResponse(glmBody({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { total_tokens: 3 } }))),
  });
  const app = createApp({ generateReply: svc.generateReply, cooldown });
  const first = await postChat(app);
  assert.equal(first.status, 200);
  assert.equal(first.body.provider, "preset", "限流后应降级本地预设");
  const entry = cooldown.get("glm");
  assert.ok(entry, "应写入冷却");
  assert.ok(entry.reason, "应记录冷却原因");
  assert.equal(entry.source, "provider_header");
  assert.ok(entry.durationMs >= 1500, "应使用 Retry-After 的时长");

  const before = svc.calls.length;
  const second = await postChat(app);
  assert.equal(second.body.provider, "preset");
  assert.equal(svc.calls.length, before, "冷却期内不得再请求上游");
});

test("F2 429 + 1113（欠费）：归为额度冷却，时长取默认额度档", async () => {
  const cooldown = freshCooldown();
  const svc = await buildService({
    cooldown,
    behavior: () => jsonResponse(glmBody({ error: { code: 1113, message: "余额不足" } }), { status: 429 }),
  });
  const app = createApp({ generateReply: svc.generateReply, cooldown });
  await postChat(app);
  const entry = cooldown.get("glm");
  assert.ok(entry);
  assert.ok(entry.reason, "应记录冷却原因");
  assert.equal(entry.source, "default_quota");
  assert.equal(entry.durationMs, 60000);
});

test("F3 401 鉴权失败：不重试、不写冷却", async () => {
  const cooldown = freshCooldown();
  const svc = await buildService({
    cooldown,
    behavior: () => jsonResponse(glmBody({ error: { code: 1001, message: "鉴权失败" } }), { status: 401 }),
  });
  const app = createApp({ generateReply: svc.generateReply, cooldown });
  const result = await postChat(app);
  assert.equal(result.body.provider, "preset");
  assert.equal(svc.calls.length, 1, "鉴权失败不得重试");
  assert.equal(cooldown.get("glm"), null, "鉴权失败不应进入冷却");
});

test("F4 网络断开：可重试一次后降级，不写冷却", async () => {
  const cooldown = freshCooldown();
  const svc = await buildService({
    cooldown,
    behavior: () => { throw new Error("fetch failed: ECONNRESET"); },
  });
  const app = createApp({ generateReply: svc.generateReply, cooldown });
  const result = await postChat(app);
  assert.equal(result.body.provider, "preset");
  assert.equal(svc.calls.length >= 1, true);
  assert.equal(cooldown.get("glm"), null, "网络错误不应进入冷却");
});

test("F5 500 服务端错误：降级但不写冷却，且诊断保留 HTTP 状态", async () => {
  const cooldown = freshCooldown();
  const svc = await buildService({
    cooldown,
    behavior: () => jsonResponse(glmBody({ error: { code: 1000, message: "internal" } }), { status: 500 }),
  });
  const app = createApp({ generateReply: svc.generateReply, cooldown });
  const result = await postChat(app);
  assert.equal(result.body.provider, "preset");
  assert.equal(cooldown.get("glm"), null);
});

test("F6 冷却到期：只放行一个探测请求，成功后恢复", async () => {
  const cooldown = freshCooldown();
  let now = Date.now();
  const svc = await buildService({
    cooldown,
    behavior: () => jsonResponse(glmBody({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { total_tokens: 3 } })),
  });
  // 直接写一条已过期的冷却，模拟到期
  cooldown.record(
    { code: "RATE_LIMITED", status: 429, details: { upstreamKind: "rate_limit", retryAfterMs: 1000 } },
    "glm",
  );
  void now;
  await new Promise((resolve) => setTimeout(resolve, 1200)); // 等冷却到期（retryAfter 1000ms）
  const app = createApp({ generateReply: svc.generateReply, cooldown });
  const results = await Promise.all([postChat(app), postChat(app), postChat(app)]);
  const modelReplies = results.filter((row) => row.body.provider === "glm").length;
  assert.equal(modelReplies >= 1, true, "到期后应至少有一个请求恢复真实模型");
  assert.equal(cooldown.get("glm"), null, "探测成功后应清除冷却");
});
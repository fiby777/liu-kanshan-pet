import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createApp } from "../server.js";
import { createModelCenter } from "../model-center.js";
import { createModelConfigStore } from "../model-config-store.js";
import { sharedCooldownRegistry } from "../provider-cooldown.js";

/**
 * Stage 42：分层健康检查。
 * `/health` 的 ok 只代表进程可用；模型配置、Provider 可用性、连接测试必须分层可见，
 * 且响应中不得出现密钥或请求头。
 */

const generateReply = async () => ({ reply: "本地预设", provider: "preset", fallback_level: 3, pet_state: "idle", intent: "unknown" });

function fakeCredentialStore() {
  const map = new Map();
  return {
    isAvailable: () => true,
    supported: () => true,
    hasCredential: (id) => map.has(id),
    getCredential: (id) => map.get(id) || null,
    findCredentialByModelId: () => null,
    saveCredential: () => "cred_000000000000000000000000",
    deleteCredential: (id) => map.delete(id),
    listCredentials: () => [],
  };
}

function makeApp({ withKey = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lks-stage42-health-"));
  const store = createModelConfigStore({ file: path.join(dir, "models.json") });
  const modelCenter = createModelCenter({ configStore: store, credentialStore: fakeCredentialStore(), fetchImpl: async () => { throw new Error("no network"); } });
  if (withKey) {
    // 直接注入运行时 Key，模拟“用户已保存”
    return { app: createApp({ generateReply, modelCenter }), dir };
  }
  return { app: createApp({ generateReply, modelCenter }), dir };
}

async function getJson(app, url) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}${url}`);
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const originalEnv = process.env.GLM_API_KEY;

test.beforeEach(() => {
  delete process.env.GLM_API_KEY;
  sharedCooldownRegistry.clear();
});

test.after(() => {
  if (originalEnv === undefined) delete process.env.GLM_API_KEY;
  else process.env.GLM_API_KEY = originalEnv;
  sharedCooldownRegistry.clear();
});

test("H1 /health 保留 ok 兼容字段，同时分层说明模型状态", async () => {
  const { app } = makeApp();
  const { status, body } = await getJson(app, "/health");
  assert.equal(status, 200);
  assert.equal(body.ok, true, "旧调用方仍靠 ok 判断进程存活");
  assert.equal(body.core.ok, true);
  assert.equal(typeof body.core.uptimeMs, "number");
  assert.equal(body.modelConfig.configured, false, "没有 Key 时不能报告已配置");
  assert.equal(body.modelConfig.apiKeyConfigured, false);
  assert.equal(body.modelConfig.defaultId, "glm");
  assert.equal(body.provider.cooling, false);
  assert.equal(body.provider.allowed, true);
  assert.equal(body.connectionTest.status, "NOT_TESTED");
  assert.equal(typeof body.dataDir.writable, "boolean");
});

test("H2 冷却中：Provider 层可见原因与剩余时间，且不允许新请求", async () => {
  const { app } = makeApp();
  sharedCooldownRegistry.record({ code: "RATE_LIMITED", status: 429, details: { upstreamKind: "rate_limit", retryAfterMs: 5000 } }, "glm");
  const { body } = await getJson(app, "/health");
  assert.equal(body.provider.cooling, true);
  assert.equal(body.provider.allowed, false);
  assert.ok(body.provider.cooldownReason, "应给出冷却原因");
  assert.ok(body.provider.cooldownRemainingMs > 0);
});

test("H3 /diagnostics 可导出：包含数据目录与冷却快照，不含任何密钥", async () => {
  const { app } = makeApp();
  const { status, body } = await getJson(app, "/diagnostics");
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(typeof body.generatedAt, "string");
  assert.equal(typeof body.dataDir.path, "string");
  assert.ok(body.dataDir.path.startsWith(path.resolve(process.cwd(), ".data")) || body.dataDir.path.includes(".data"));
  assert.ok(Array.isArray(body.cooldown?.entries), "冷却快照应为数组结构");
  const text = JSON.stringify(body);
  for (const forbidden of ["Authorization", "Bearer", "apiKey\":", "GLM_API_KEY", "sk-"]) {
    assert.equal(text.includes(forbidden), false, `诊断输出不得包含 ${forbidden}`);
  }
});

test("H4 配置缺失时错误可解释：/chat 降级到本地预设但仍可服务", async () => {
  const { app } = makeApp();
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scene: "chat", message: "你好", messages: [{ role: "user", content: "你好" }] }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.provider, "preset");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
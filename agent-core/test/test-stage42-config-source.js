import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createModelCenter } from "../model-center.js";
import { createModelConfigStore } from "../model-config-store.js";
import {
  createGlmProvider,
  hasRuntimeGlmApiKey,
  setRuntimeGlmApiKey,
} from "../providers/glm.js";

/** 默认 Provider 实例（无显式 Key），用于验证聊天路径的 Key 解析。 */
const defaultProvider = createGlmProvider();

/**
 * Stage 42：验证「UI 保存的 GLM Key」真正进入业务调用链。
 *
 * 背景：/chat 默认走 fallback.js 的默认 GLM Provider（模块级单例，按环境变量创建）。
 * 修复前，它在其他用户机器上永远读不到 UI 保存的 Key，于是“显示已连接、聊天仍失败”。
 */

const SECRET = "sk-stage42-ui-saved-key-0123456789";

function fakeCredentialStore() {
  const map = new Map();
  let seq = 0;
  return {
    isAvailable: () => true,
    supported: () => true,
    hasCredential: (id) => map.has(id),
    getCredential: (id) => map.get(id) || null,
    saveCredential: ({ secret }) => {
      const id = `cred_${String(++seq).padStart(24, "0")}`;
      map.set(id, secret);
      return id;
    },
    updateCredential: (id, secret) => (map.set(id, secret), id),
    deleteCredential: (id) => map.delete(id),
    listCredentials: () => [...map.keys()].map((credentialId) => ({ credentialId })),
  };
}

function fakeFetch() {
  const calls = [];
  const fn = async (url, options = {}) => {
    calls.push({ url, authorization: options.headers?.Authorization || "" });
    return new Response(JSON.stringify({
      id: "test",
      choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  fn.calls = calls;
  return fn;
}

function makeCenter() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lks-stage42-"));
  const store = createModelConfigStore({ file: path.join(dir, "models.json") });
  const credentials = fakeCredentialStore();
  const fetchImpl = fakeFetch();
  const center = createModelCenter({ configStore: store, credentialStore: credentials, fetchImpl });
  return { center, credentials, fetchImpl, dir };
}

const originalEnv = process.env.GLM_API_KEY;

test.beforeEach(() => {
  delete process.env.GLM_API_KEY;
  setRuntimeGlmApiKey("");
});

test.after(() => {
  if (originalEnv === undefined) delete process.env.GLM_API_KEY;
  else process.env.GLM_API_KEY = originalEnv;
  setRuntimeGlmApiKey("");
});

test("T1 无环境变量时，默认 GLM Provider 初始为未配置", () => {
  assert.equal(hasRuntimeGlmApiKey(), false);
  assert.equal(defaultProvider.isConfigured(), false, "没有 UI Key 也没有 env 时应未配置");
});

test("T2 UI 保存 Key 后：默认 Provider 立即变为已配置（聊天路径修复点）", async () => {
  const { center, credentials } = makeCenter();
  await center.setGlmKey(SECRET);
  assert.equal(credentials.listCredentials().length, 1, "Key 应写入凭证存储");
  assert.equal(hasRuntimeGlmApiKey(), true);
  assert.equal(defaultProvider.isConfigured(), true, "默认 Provider 必须能读到 UI 保存的 Key");
});

test("T3 默认 Provider 实际请求携带 UI 保存的 Key", async () => {
  const { center } = makeCenter();
  await center.setGlmKey(SECRET);
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push(options.headers?.Authorization || "");
    return new Response(JSON.stringify({
      choices: [{ message: { content: "OK" }, finish_reason: "stop" }],
      usage: { total_tokens: 3 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const provider = createGlmProvider({ fetchImpl });
  await provider.complete({ messages: [{ role: "user", content: "hi" }], maxTokens: 8 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0], `Bearer ${SECRET}`, "请求头必须使用 UI 保存的 Key");
});

test("T4 清除 UI Key 后回落到环境变量：两者都空则未配置", async () => {
  const { center } = makeCenter();
  await center.setGlmKey(SECRET);
  assert.equal(defaultProvider.isConfigured(), true);
  center.clearGlmKey();
  assert.equal(hasRuntimeGlmApiKey(), false);
  assert.equal(defaultProvider.isConfigured(), false, "清除后不应继续使用旧 Key");

  process.env.GLM_API_KEY = "env-key-for-test-123456";
  assert.equal(defaultProvider.isConfigured(), true, "环境变量兜底仍然有效");
  delete process.env.GLM_API_KEY;
});

test("T5 已保存凭证在初始化时被加载进默认 Provider（重启恢复）", async () => {
  const { center, credentials, dir } = makeCenter();
  await center.setGlmKey(SECRET);
  const savedId = credentials.listCredentials()[0].credentialId;

  setRuntimeGlmApiKey(""); // 模拟进程重启后的空内存
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "lks-stage42-restart-"));
  void dir; void dir2;
  const restarted = createModelCenter({
    configStore: createModelConfigStore({ file: path.join(dir, "models.json") }),
    credentialStore: {
      ...fakeCredentialStore(),
      findCredentialByModelId: (modelId) => (modelId === "glm" ? { credentialId: savedId, secret: credentials.getCredential(savedId) } : null),
      getCredential: (id) => credentials.getCredential(id),
    },
    fetchImpl: fakeFetch(),
  });
  restarted.init();
  assert.equal(hasRuntimeGlmApiKey(), true, "重启后应从凭证存储恢复 Key");
  assert.equal(defaultProvider.isConfigured(), true);
});
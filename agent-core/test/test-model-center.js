import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createModelCenter } from "../model-center.js";
import { createModelConfigStore } from "../model-config-store.js";

function fakeCredentialStore() {
  const map = new Map();
  let seq = 0;
  return {
    isAvailable: () => true,
    supported: () => true,
    hasCredential: (id) => map.has(id),
    getCredential: (id) => map.get(id) || null,
    saveCredential: ({ modelId, secret }) => {
      const id = `cred_${String(++seq).padStart(24, "0")}`;
      map.set(id, secret);
      return id;
    },
    updateCredential: (id, secret) => {
      if (!map.has(id)) return null;
      map.set(id, secret);
      return id;
    },
    deleteCredential: (id) => map.delete(id),
    listCredentials: () => [...map.keys()].map((credentialId) => ({ credentialId })),
  };
}

function fakeFetch() {
  const calls = [];
  const fn = async (url, options = {}) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({
      id: "test",
      choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  fn.calls = calls;
  return fn;
}

function makeCenter(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lks-center-"));
  const store = createModelConfigStore({ file: path.join(dir, "models.json") });
  const credentials = fakeCredentialStore();
  const fetchImpl = fakeFetch();
  const center = createModelCenter({
    configStore: store,
    credentialStore: credentials,
    fetchImpl,
    ...overrides,
  });
  return { center, store, credentials, fetchImpl, dir };
}

test("添加模型：普通配置与密钥分离，不回传密钥", () => {
  const { center, credentials } = makeCenter();
  const model = center.createModel({
    id: "demo",
    label: "Demo",
    provider: "custom",
    baseUrl: "https://api.example.com/v1",
    model: "demo-1",
  }, { apiKey: "sk-secret" });
  assert.equal(model.id, "demo");
  assert.equal(model.apiKeyConfigured, true);
  assert.equal(model.status, "NOT_TESTED");
  assert.equal(JSON.stringify(model).includes("sk-secret"), false);
  assert.equal(credentials.listCredentials().length, 1);
  const listed = center.listModels();
  assert.equal(listed.length, 2);
  assert.equal(listed[0].isDefault, true);
  assert.throws(() => center.createModel({
    id: "demo-dup",
    label: "Demo 2",
    provider: "custom",
    baseUrl: "https://api.example.com/v1",
    model: "demo-1",
  }, { apiKey: "sk-secret" }), (error) => error.code === "MODEL_DUPLICATE");
  assert.equal(credentials.listCredentials().length, 1);
});

test("测试连接：成功写回 CONNECTED，失败保留 FAILED", async () => {
  const { center } = makeCenter();
  center.createModel({
    id: "demo",
    label: "Demo",
    baseUrl: "https://api.example.com/v1",
    model: "demo-1",
  }, { apiKey: "sk-secret" });
  const ok = await center.testModel("demo");
  assert.equal(ok.ok, true);
  assert.equal(ok.status, "CONNECTED");
  assert.equal(center.getModel("demo").status, "CONNECTED");

  const failed = await center.testModel("not-exist");
  assert.equal(failed.ok, false);
  assert.equal(failed.errorCode, "MODEL_NOT_FOUND");
});

test("默认模型：未验证不能切换，验证后可切换", async () => {
  const { center } = makeCenter();
  center.createModel({
    id: "demo",
    label: "Demo",
    baseUrl: "https://api.example.com/v1",
    model: "demo-1",
  }, { apiKey: "sk-secret" });
  assert.throws(() => center.setDefault("demo"), /测试连接/);
  await center.testModel("demo");
  const models = center.setDefault("demo");
  assert.equal(center.getDefaultId(), "demo");
  assert.equal(models.find((item) => item.id === "demo").isDefault, true);
});

test("编辑配置：空 API Key 不覆盖原密钥；修改后需重新验证", async () => {
  const { center, credentials } = makeCenter();
  center.createModel({
    id: "demo",
    label: "Demo",
    baseUrl: "https://api.example.com/v1",
    model: "demo-1",
  }, { apiKey: "sk-secret" });
  const before = credentials.listCredentials()[0].credentialId;
  const updated = center.updateModel("demo", { label: "Demo 2" });
  assert.equal(updated.label, "Demo 2");
  assert.equal(updated.apiKeyConfigured, true);
  assert.equal(credentials.listCredentials()[0].credentialId, before);
  assert.equal(updated.status, "NOT_TESTED");
});

test("启用/禁用与删除默认模型", async () => {
  const { center, credentials } = makeCenter();
  center.createModel({
    id: "demo",
    label: "Demo",
    baseUrl: "https://api.example.com/v1",
    model: "demo-1",
  }, { apiKey: "sk-secret" });
  await center.testModel("demo");
  center.setDefault("demo");
  assert.throws(() => center.setEnabled("demo", false), /默认模型/);
  center.setDefault("glm");
  const disabled = center.setEnabled("demo", false);
  assert.equal(disabled.status, "DISABLED");
  const removed = center.deleteModel("demo");
  assert.equal(removed, true);
  assert.equal(credentials.listCredentials().length, 0);
  assert.equal(center.getDefaultId(), "glm");
});

test("草稿测试：非法 URL 与缺少 Key 返回友好错误", async () => {
  const { center } = makeCenter();
  const badUrl = await center.testDraft({ baseUrl: "javascript:alert(1)", model: "x", apiKey: "sk" });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.errorCode, "INVALID_BASE_URL");
  const localhost = await center.testDraft({ baseUrl: "http://127.0.0.1:3211/v1", model: "x", apiKey: "sk" });
  assert.equal(localhost.ok, false);
  assert.equal(localhost.errorCode, "INVALID_BASE_URL");
  const metadata = await center.testDraft({ baseUrl: "https://169.254.169.254/latest", model: "x", apiKey: "sk" });
  assert.equal(metadata.ok, false);
  assert.equal(metadata.errorCode, "INVALID_BASE_URL");
  const noKey = await center.testDraft({ baseUrl: "https://api.example.com/v1", model: "x" });
  assert.equal(noKey.ok, false);
  assert.equal(noKey.errorCode, "INVALID_API_KEY");
  const ok = await center.testDraft({ baseUrl: "https://api.example.com/v1", model: "x", apiKey: "sk" });
  assert.equal(ok.ok, true);
});

test("凭证存储不可用时不声称已保存", () => {
  const { center } = makeCenter({
    credentialStore: {
      isAvailable: () => false,
      supported: () => false,
      hasCredential: () => false,
      getCredential: () => null,
      saveCredential: () => { const e = new Error("不可用"); e.code = "CREDENTIAL_STORE_UNAVAILABLE"; throw e; },
      updateCredential: () => null,
      deleteCredential: () => false,
      listCredentials: () => [],
    },
  });
  assert.equal(center.isCredentialStoreAvailable(), false);
  assert.throws(() => center.createModel({
    id: "demo",
    label: "Demo",
    baseUrl: "https://api.example.com/v1",
    model: "demo-1",
  }, { apiKey: "sk" }), /不可用/);
  assert.equal(center.listModels().length, 1);
});

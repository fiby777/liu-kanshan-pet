import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createZhihuAssistant } from "../zhihu/assistant.js";
import {
  isRuntimeZhihuEnabled,
  setRuntimeZhihuEnabled,
  setRuntimeZhihuSecret,
} from "../providers/zhihu.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lks-zhihu-assistant-"));
}

function fakeStore(initial = {}) {
  const entries = new Map();
  const saved = [];
  let available = true;
  if (initial.secret) {
    entries.set("cred_zhihu0000000000000001", initial.secret);
  }
  return {
    saved,
    isAvailable: () => available,
    setAvailable: (value) => {
      available = value;
    },
    saveCredential({ modelId, secret, credentialId }) {
      const id = credentialId || "cred_zhihu0000000000000001";
      entries.set(id, secret);
      saved.push({ modelId, credentialId: id, secret });
      return id;
    },
    getCredential(id) {
      if (!available) {
        const error = new Error("凭证解密失败");
        error.code = "CREDENTIAL_STORE_UNAVAILABLE";
        throw error;
      }
      return entries.get(id) || null;
    },
    hasCredential: (id) => entries.has(id),
    deleteCredential: (id) => entries.delete(id),
  };
}

function fakeProvider(behaviour = {}) {
  return {
    calls: 0,
    async getQuota() {
      this.calls += 1;
      if (behaviour.error) throw behaviour.error;
      return { provider: "zhihu", remaining: 1234, total: 5000, used: 3766 };
    },
  };
}

test("未配置时状态为不可用，连接测试不伪造成功", async () => {
  setRuntimeZhihuSecret("");
  setRuntimeZhihuEnabled(true);
  const dir = tempDir();
  const provider = fakeProvider();
  const assistant = createZhihuAssistant({ dataDir: dir, credentialStore: fakeStore(), provider, envSecret: "" });
  assistant.init();
  const status = assistant.status();
  assert.equal(status.configured, false);
  assert.equal(status.available, false);
  assert.equal(status.source, "none");
  const result = await assistant.test();
  assert.equal(result.ok, false);
  assert.equal(result.status, "CONFIG_INCOMPLETE");
  assert.equal(provider.calls, 0, "未配置时不应发起网络请求");
});

test("保存密钥走凭证库、状态不再回显密钥", () => {
  setRuntimeZhihuSecret("");
  const dir = tempDir();
  const store = fakeStore();
  const assistant = createZhihuAssistant({ dataDir: dir, credentialStore: store, provider: fakeProvider(), envSecret: "" });
  assistant.init();
  const status = assistant.save({ accessSecret: "zhihu-secret-abcdef" });
  assert.equal(status.configured, true);
  assert.equal(status.source, "ui");
  assert.equal(status.available, true);
  assert.equal(store.saved.length, 1);
  assert.equal(store.saved[0].modelId, "zhihu");
  assert.equal(JSON.stringify(status).includes("zhihu-secret-abcdef"), false);
  const persisted = JSON.parse(fs.readFileSync(path.join(dir, "zhihu-assistant.json"), "utf8"));
  assert.equal(JSON.stringify(persisted).includes("zhihu-secret-abcdef"), false);
});

test("保存后重启仍可用，连接测试记录 lastTest", async () => {
  const dir = tempDir();
  const store = fakeStore();
  const provider = fakeProvider();
  const first = createZhihuAssistant({ dataDir: dir, credentialStore: store, provider, envSecret: "" });
  first.init();
  first.save({ accessSecret: "zhihu-secret-abcdef" });
  const result = await first.test();
  assert.equal(result.ok, true);
  assert.equal(result.status, "CONNECTED");
  assert.equal(result.remaining, 1234);
  assert.ok(result.latencyMs >= 0);

  setRuntimeZhihuSecret("");
  const second = createZhihuAssistant({ dataDir: dir, credentialStore: store, provider, envSecret: "" });
  second.init();
  const status = second.status();
  assert.equal(status.configured, true);
  assert.equal(status.source, "ui");
  assert.equal(status.lastTest?.status, "CONNECTED");
});

test("停用后可用性为 false，测试返回 DISABLED；重新启用恢复", async () => {
  const dir = tempDir();
  const assistant = createZhihuAssistant({ dataDir: dir, credentialStore: fakeStore(), provider: fakeProvider(), envSecret: "" });
  assistant.init();
  assistant.save({ accessSecret: "zhihu-secret-abcdef" });
  const disabled = assistant.disable();
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.available, false);
  assert.equal(isRuntimeZhihuEnabled(), false);
  const result = await assistant.test();
  assert.equal(result.ok, false);
  assert.equal(result.status, "DISABLED");
  const enabled = assistant.enable();
  assert.equal(enabled.available, true);
  assert.equal(isRuntimeZhihuEnabled(), true);
});

test("保留 .env 兼容：环境变量密钥在未配置 UI 时生效", () => {
  setRuntimeZhihuSecret("");
  const dir = tempDir();
  const assistant = createZhihuAssistant({ dataDir: dir, credentialStore: fakeStore(), provider: fakeProvider(), envSecret: "env-secret-value" });
  assistant.init();
  const status = assistant.status();
  assert.equal(status.configured, true);
  assert.equal(status.source, "env");
  assert.equal(status.envCompatible, true);
  assert.equal(status.available, true);
});

test("凭证读取失败时回退环境变量，不崩溃也不伪造", () => {
  setRuntimeZhihuSecret("");
  const dir = tempDir();
  const store = fakeStore();
  const assistant = createZhihuAssistant({ dataDir: dir, credentialStore: store, provider: fakeProvider(), envSecret: "env-secret-value" });
  assistant.init();
  // 伪造一个已保存但当前无法解密的凭证记录。
  fs.writeFileSync(path.join(dir, "zhihu-assistant.json"), JSON.stringify({ version: 1, enabled: true, credentialId: "cred_zhihu0000000000000001" }));
  const broken = createZhihuAssistant({ dataDir: dir, credentialStore: store, provider: fakeProvider(), envSecret: "" });
  store.setAvailable(false);
  const status = broken.init();
  assert.equal(status.configured, false);
  assert.equal(status.available, false);
});

test("进程内停用知乎后，GLM 仍是普通聊天第一顺位", async () => {
  const { createGenerateReply } = await import("../fallback.js");
  setRuntimeZhihuEnabled(false);
  const calls = [];
  const generate = createGenerateReply({
    providers: {
      glm: { chat: async () => { calls.push("glm"); return { reply: "你好，我是看山", pet_state: "idle" }; } },
      zhihu: { chat: async () => { calls.push("zhihu"); throw Object.assign(new Error("知乎直答已在模型中心停用"), { code: "PROVIDER_NOT_CONFIGURED" }); } },
    },
    quotaMonitor: { shouldUseZhihu: async () => true },
    presets: { default: ["本地"] },
  });
  const response = await generate({ messages: [{ role: "user", content: "你好" }], mode: "chat", scene: "chat" });
  assert.equal(response.provider, "glm");
  assert.deepEqual(calls, ["glm"]);
  setRuntimeZhihuEnabled(true);
});

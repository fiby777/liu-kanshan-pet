import test from "node:test";
import assert from "node:assert/strict";

import { createAgentCompleter } from "../agent/completer.js";
import { GLM } from "../config.js";
import {
  CAPABILITY_KEYS,
  createDefaultModelManager,
  createModelManager,
  createModelRegistry,
  createProviderAdapter,
  normalizeCapabilities,
} from "../model-manager.js";

function fakeProvider({ text = "hello", configured = true, fail = false } = {}) {
  const provider = {
    model: "fake-model",
    complete: async () => {
      if (fail) throw Object.assign(new Error("mock failure"), { code: "MOCK_FAIL" });
      return { text, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    },
    isConfigured: () => configured,
  };
  provider.chat = async () => ({ reply: "chat", pet_state: "idle" });
  return provider;
}

function managerWith({ primary = "glm", fallback = "", providers } = {}) {
  return createModelManager({ providers, primary, fallback });
}

test("能力归一化：三态、未知能力不默认支持、未知 Token 标记 unknown", () => {
  const caps = normalizeCapabilities({
    textChat: true,
    complete: "yes",
    streaming: "unknown",
    toolCalling: false,
    structuredOutput: true,
    contextTokens: "8192",
    maxOutputTokens: -1,
    apiKey: "should-not-survive",
  });
  assert.equal(caps.textChat, true);
  assert.equal(caps.complete, true);
  assert.equal(caps.streaming, "unknown");
  assert.equal(caps.toolCalling, false);
  assert.equal(caps.structuredOutput, true);
  assert.equal(caps.contextTokens, 8192);
  assert.equal(caps.maxOutputTokens, "unknown");
  assert.equal(Object.hasOwn(caps, "apiKey"), false);
  assert.equal(CAPABILITY_KEYS.includes("textChat"), true);
  assert.equal(CAPABILITY_KEYS.includes("contextTokens"), true);
  assert.equal(CAPABILITY_KEYS.includes("chat"), true);
});

test("Adapter：descriptor 可展示、不含密钥/请求信息", () => {
  const adapter = createProviderAdapter({
    id: "glm",
    label: "智谱",
    kind: "glm",
    protocol: "glm-chat",
    version: "1.2",
    model: "glm-4-flash",
    provider: fakeProvider(),
    capabilities: { toolCalling: "unknown", structuredOutput: false },
  });
  const descriptor = adapter.descriptor();
  assert.equal(descriptor.id, "glm");
  assert.equal(descriptor.model, "glm-4-flash");
  assert.equal(descriptor.protocol, "glm-chat");
  assert.equal(descriptor.configured, true);
  assert.equal(descriptor.capabilities.toolCalling, "unknown");
  assert.equal(JSON.stringify(descriptor).includes("apiKey"), false);
  assert.equal(JSON.stringify(descriptor).includes("Authorization"), false);
});

test("Adapter：缺少 complete/id、非法 kind/protocol 直接拒绝", () => {
  assert.throws(() => createProviderAdapter({ id: "", provider: fakeProvider() }), /需要 id/);
  assert.throws(
    () => createProviderAdapter({ id: "x", provider: { chat: async () => ({}) } }),
    /至少需要 complete/,
  );
  assert.throws(
    () => createProviderAdapter({ id: "x", kind: "zhihu", provider: fakeProvider() }),
    /未知 Provider kind/,
  );
  assert.throws(
    () => createProviderAdapter({ id: "x", protocol: "unknown", provider: fakeProvider() }),
    /未知 Provider protocol/,
  );
});

test("Registry：注册/去重/主备/按模型查找/启用停用", () => {
  const registry = createModelRegistry({ primary: "glm", fallback: "deepseek" });
  registry.register(
    createProviderAdapter({
      id: "glm",
      kind: "glm",
      protocol: "glm-chat",
      model: "glm-4-flash",
      provider: fakeProvider(),
    }),
  );
  registry.register(
    createProviderAdapter({
      id: "deepseek",
      kind: "deepseek",
      protocol: "openai-chat",
      model: "deepseek-chat",
      provider: fakeProvider(),
    }),
  );
  assert.throws(
    () =>
      registry.register(
        createProviderAdapter({
          id: "glm",
          kind: "glm",
          protocol: "glm-chat",
          provider: fakeProvider(),
        }),
      ),
    /已注册/,
  );
  assert.deepEqual(registry.resolve().map((item) => item.id), ["glm", "deepseek"]);
  assert.deepEqual(
    registry.resolve(["deepseek", "glm", "missing", "deepseek"]).map((item) => item.id),
    ["deepseek", "glm"],
  );
  assert.equal(registry.findModel("deepseek-chat")?.id, "deepseek");
  assert.equal(registry.findModel("missing"), null);
  assert.equal(registry.list().length, 2);
  assert.equal(registry.setEnabled("deepseek", false), true);
  assert.equal(registry.get("deepseek").enabled, false);
  assert.equal(registry.list({ includeDisabled: false }).length, 1);
});

test("Manager：主模型成功，统一响应字段", async () => {
  const manager = managerWith({
    providers: {
      glm: fakeProvider({ text: "primary" }),
      deepseek: fakeProvider({ text: "secondary" }),
    },
    fallback: "deepseek",
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.text, "primary");
  assert.equal(result.provider, "glm");
  assert.equal(result.providerId, "glm");
  assert.equal(result.fallback_level, 1);
  assert.equal(result.usage.total_tokens, 2);
  assert.equal(result.streamed, false);
});

test("Manager：主模型失败后使用备用模型", async () => {
  const manager = managerWith({
    providers: {
      glm: fakeProvider({ fail: true }),
      deepseek: fakeProvider({ text: "secondary" }),
    },
    fallback: "deepseek",
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.text, "secondary");
  assert.equal(result.provider, "deepseek");
  assert.equal(result.fallback_level, 2);
});

test("Manager：跳过未配置 Provider，仍可使用备用", async () => {
  const manager = managerWith({
    providers: {
      glm: fakeProvider({ configured: false }),
      deepseek: fakeProvider({ text: "secondary" }),
    },
    fallback: "deepseek",
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.provider, "deepseek");
  assert.equal(result.fallback_level, 2);
});

test("Manager：全部失败抛 MODEL_UNAVAILABLE，details 不含请求正文/密钥", async () => {
  const manager = managerWith({
    providers: {
      glm: fakeProvider({ fail: true }),
      deepseek: fakeProvider({ fail: true }),
    },
    fallback: "deepseek",
  });
  await assert.rejects(
    manager.complete({ messages: [{ role: "user", content: "secret prompt" }] }),
    (error) => {
      assert.equal(error.code, "MODEL_UNAVAILABLE");
      assert.equal(error.details.attemptCount, 2);
      assert.equal(error.details.failedProviders, "glm,deepseek");
      assert.equal(JSON.stringify(error.details).includes("secret prompt"), false);
      return true;
    },
  );
});

test("Manager：外部 abort 直接抛出，不继续尝试备用", async () => {
  let calls = 0;
  const manager = managerWith({
    providers: {
      glm: {
        model: "glm",
        complete: async () => {
          calls += 1;
          throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
        },
        isConfigured: () => true,
      },
      deepseek: {
        model: "deepseek",
        complete: async () => {
          calls += 1;
          return { text: "secondary" };
        },
        isConfigured: () => true,
      },
    },
    fallback: "deepseek",
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    manager.complete({ messages: [{ role: "user", content: "hi" }], signal: controller.signal }),
    /取消/,
  );
  assert.equal(calls, 0);
});

test("Manager：支持/未知/不支持能力区分；模型不存在明确报错", async () => {
  const manager = managerWith({
    providers: {
      glm: fakeProvider(),
      deepseek: fakeProvider(),
    },
    fallback: "deepseek",
  });
  assert.equal(manager.supports("glm", "complete"), true);
  assert.equal(manager.supports("glm", "structuredOutput"), false);
  assert.equal(manager.capability("glm", "streaming"), "unsupported");
  assert.equal(manager.capability("glm", "unknownCapability"), "unsupported");
  assert.equal(manager.supports("missing", "complete"), false);
  await assert.rejects(
    manager.complete({ messages: [{ role: "user", content: "hi" }], modelId: "nope" }),
    (error) => error.code === "MODEL_NOT_FOUND",
  );
});

test("Manager：invoke 返回统一 ok/error；describe 不含密钥", async () => {
  const manager = managerWith({
    providers: {
      glm: fakeProvider({ text: "ok" }),
    },
  });
  const success = await manager.invoke({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(success.ok, true);
  assert.equal(success.response.text, "ok");
  const failed = await manager.invoke({
    messages: [{ role: "user", content: "hi" }],
    modelId: "missing",
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, "MODEL_NOT_FOUND");
  assert.equal(JSON.stringify(manager.describe()).includes("apiKey"), false);
});

test("默认 Manager 只注册 GLM，不包含知乎", () => {
  const manager = createDefaultModelManager();
  const models = manager.listModels();
  assert.deepEqual(models.map((item) => item.id), ["glm"]);
  assert.equal(models[0].model, GLM.model);
  assert.equal(models[0].protocol, "glm-chat");
});

test("Manager 接收 providers 时显式排除知乎，保留其他兼容 Provider", () => {
  const manager = createModelManager({
    providers: {
      glm: fakeProvider(),
      zhihu: fakeProvider(),
      deepseek: fakeProvider(),
    },
    primary: "glm",
    fallback: "deepseek",
  });
  assert.deepEqual(manager.listModels().map((item) => item.id).sort(), ["deepseek", "glm"]);
});

test("Agent completer：优先使用 ModelManager，并保持返回结构", async () => {
  const calls = [];
  const manager = {
    complete: async (input) => {
      calls.push(input);
      return { text: "agent text", provider: "glm", fallback_level: 1, usage: null };
    },
  };
  const complete = createAgentCompleter({ modelManager: manager });
  const result = await complete({ messages: [{ role: "user", content: "plan" }], maxTokens: 100 });
  assert.equal(result.text, "agent text");
  assert.equal(result.provider, "glm");
  assert.equal(result.fallback_level, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 100);
});

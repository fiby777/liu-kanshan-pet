import test from "node:test";
import assert from "node:assert/strict";

import { createAgentCompleter } from "../agent/completer.js";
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
    complete: async () => {
      if (fail) throw Object.assign(new Error("mock failure"), { code: "MOCK_FAIL" });
      return { text, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    },
    isConfigured: () => configured,
  };
  provider.chat = async () => ({ reply: "chat", pet_state: "idle" });
  return provider;
}

test("能力归一化：只保留白名单，contextTokens 无效则为 null", () => {
  const caps = normalizeCapabilities({
    chat: true,
    complete: "yes",
    streaming: true,
    toolCalling: false,
    structuredOutput: true,
    contextTokens: "8192",
    apiKey: "should-not-survive",
  });
  assert.equal(caps.chat, true);
  assert.equal(caps.complete, true);
  assert.equal(caps.streaming, true);
  assert.equal(caps.toolCalling, false);
  assert.equal(caps.structuredOutput, true);
  assert.equal(caps.contextTokens, 8192);
  assert.equal(Object.hasOwn(caps, "apiKey"), false);
  assert.deepEqual(CAPABILITY_KEYS, ["chat", "complete", "streaming", "toolCalling", "structuredOutput"]);
});

test("Adapter：包装 Provider，descriptor 不含密钥/请求信息", () => {
  const adapter = createProviderAdapter({
    id: "glm",
    label: "智谱",
    kind: "glm",
    model: "glm-4-flash",
    provider: fakeProvider(),
    capabilities: { chat: true, complete: true, structuredOutput: true },
  });
  const descriptor = adapter.descriptor();
  assert.equal(descriptor.id, "glm");
  assert.equal(descriptor.configured, true);
  assert.equal(descriptor.capabilities.complete, true);
  assert.equal(JSON.stringify(descriptor).includes("apiKey"), false);
  assert.equal(JSON.stringify(descriptor).includes("Authorization"), false);
});

test("Adapter：缺少 complete 或 id 直接拒绝", () => {
  assert.throws(
    () => createProviderAdapter({ id: "", provider: fakeProvider() }),
    /需要 id/,
  );
  assert.throws(
    () => createProviderAdapter({ id: "x", provider: { chat: async () => ({}) } }),
    /至少需要 complete/,
  );
});

test("Registry：注册/去重/主备解析/列表面板", () => {
  const registry = createModelRegistry({ primary: "glm", fallback: "zhihu" });
  registry.register(createProviderAdapter({ id: "glm", provider: fakeProvider(), kind: "glm" }));
  registry.register(createProviderAdapter({ id: "zhihu", provider: fakeProvider(), kind: "zhihu" }));
  assert.throws(
    () => registry.register(createProviderAdapter({ id: "glm", provider: fakeProvider(), kind: "glm" })),
    /已注册/,
  );
  assert.deepEqual(registry.resolve().map((item) => item.id), ["glm", "zhihu"]);
  assert.deepEqual(registry.resolve(["zhihu", "glm", "missing", "zhihu"]).map((item) => item.id), ["zhihu", "glm"]);
  assert.equal(registry.list().length, 2);
});

test("Manager：主模型成功，返回 provider/level/usage", async () => {
  const manager = createModelManager({
    providers: {
      glm: fakeProvider({ text: "primary" }),
      zhihu: fakeProvider({ text: "secondary" }),
    },
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.text, "primary");
  assert.equal(result.provider, "glm");
  assert.equal(result.fallback_level, 1);
  assert.equal(result.usage.total_tokens, 2);
});

test("Manager：主模型失败后使用备用模型", async () => {
  const manager = createModelManager({
    providers: {
      glm: fakeProvider({ fail: true }),
      zhihu: fakeProvider({ text: "secondary" }),
    },
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.text, "secondary");
  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
});

test("Manager：跳过未配置 Provider，仍可使用备用", async () => {
  const manager = createModelManager({
    providers: {
      glm: fakeProvider({ configured: false }),
      zhihu: fakeProvider({ text: "secondary" }),
    },
  });
  const result = await manager.complete({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.provider, "zhihu");
  assert.equal(result.fallback_level, 2);
});

test("Manager：全部失败抛统一错误，attempts 不含请求正文/密钥", async () => {
  const manager = createModelManager({
    providers: {
      glm: fakeProvider({ fail: true }),
      zhihu: fakeProvider({ fail: true }),
    },
  });
  await assert.rejects(
    manager.complete({ messages: [{ role: "user", content: "secret prompt" }] }),
    (error) => {
      assert.equal(error.code, "INTERNAL_ERROR");
      assert.equal(error.details.attemptCount, 2);
      assert.equal(error.details.failedProviders, "glm,zhihu");
      assert.equal(JSON.stringify(error.details).includes("secret prompt"), false);
      return true;
    },
  );
});

test("Manager：外部 abort 直接抛出，不继续尝试备用", async () => {
  let calls = 0;
  const manager = createModelManager({
    providers: {
      glm: {
        complete: async () => {
          calls += 1;
          throw Object.assign(new Error("timeout"), { code: "TIMEOUT" });
        },
        isConfigured: () => true,
      },
      zhihu: {
        complete: async () => {
          calls += 1;
          return { text: "secondary" };
        },
        isConfigured: () => true,
      },
    },
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    manager.complete({ messages: [{ role: "user", content: "hi" }], signal: controller.signal }),
    /取消/,
  );
  assert.equal(calls, 0);
});

test("Manager：supports 只返回声明能力，未知模型 false", () => {
  const manager = createModelManager({
    providers: {
      glm: fakeProvider(),
      zhihu: fakeProvider(),
    },
  });
  assert.equal(manager.supports("glm", "complete"), true);
  assert.equal(manager.supports("glm", "structuredOutput"), false);
  assert.equal(manager.supports("glm", "unknownCapability"), false);
  assert.equal(manager.supports("missing", "complete"), false);
  assert.equal(manager.listModels().every((item) => !("apiKey" in item)), true);
});

test("默认 Manager 只注册 GLM 与知乎，不新增供应商", () => {
  const manager = createDefaultModelManager();
  assert.deepEqual(manager.listModels().map((item) => item.id).sort(), ["glm", "zhihu"]);
});

test("Agent completer：默认优先使用 ModelManager，并保持返回结构", async () => {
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

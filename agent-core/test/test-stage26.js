import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../server.js";
import { classifyTask, selectModel } from "../model-router.js";
import { buildPersonalization } from "../personalization.js";
import { createModelRoutingStore } from "../model-routing-store.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const ALLOWED = ["https://www.zhihu.com"];

function fakeCenter(overrides = {}) {
  const models = [
    {
      id: "glm", label: "智谱 GLM", enabled: true, status: "CONNECTED", isDefault: true,
      capabilities: { textChat: true, contextTokens: 8192 }, priority: 50, tags: [],
    },
    {
      id: "demo", label: "Demo", enabled: true, status: "CONNECTED",
      capabilities: { textChat: true, code: "supported", contextTokens: 32000 }, priority: 80, tags: ["coding"],
    },
  ];
  for (const model of overrides.models || []) {
    const index = models.findIndex((item) => item.id === model.id);
    if (index >= 0) models[index] = { ...models[index], ...model };
    else models.push(model);
  }
  let defaultId = overrides.defaultId || "glm";
  return {
    models,
    listModels: () => models.map((model) => ({ ...model, isDefault: model.id === defaultId })),
    getDefaultId: () => defaultId,
    setDefault: (id) => { defaultId = id; return models; },
    getModel: (id) => models.find((model) => model.id === id) || null,
    presets: {},
    isCredentialStoreAvailable: () => true,
  };
}

function memoryRouting(initial = {}) {
  let state = { version: 1, mode: "default", manualModelId: "", allowFallback: true, updatedAt: null, ...initial };
  return {
    get: () => ({ ...state }),
    save: (patch) => { state = { ...state, ...patch }; return { ...state }; },
  };
}

function fakeManager() {
  return {
    complete: async () => ({ text: "ok", provider: "glm", usage: { available: false } }),
    chat: async ({ order }) => {
      const provider = order?.[0] || "glm";
      return {
        reply: JSON.stringify({ reply: `来自 ${provider} 的回答`, pet_state: "idle" }),
        provider,
        usage: { available: false },
      };
    },
  };
}

async function withApp(options, fn) {
  const app = createApp({
    logger: silentLogger,
    allowedOrigins: ALLOWED,
    generateReply: async ({ scene, messages }) => ({
      reply: `${scene}/${messages.length}`,
      pet_state: "idle",
      provider: "glm",
      fallback_level: 1,
    }),
    ...options,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn({ base: `http://127.0.0.1:${port}` });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function chat(base, body) {
  const res = await fetch(`${base}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scene: "chat", messages: [{ role: "user", content: "你好" }], ...body }),
  });
  return { status: res.status, body: await res.json() };
}

test("任务分类：代码/数学/长文本与默认聊天", () => {
  assert.equal(classifyTask({ message: "帮我写一个 Node 接口并修 bug" }).task, "coding");
  assert.equal(classifyTask({ message: "证明这个高数定理" }).task, "math");
  assert.equal(classifyTask({ message: `总结这篇长文：${"内容".repeat(500)}` }).task, "long_text");
  assert.equal(classifyTask({ message: "你好呀" }).task, "chat");
});

test("模型选择：手动、默认、自动、禁用与上下文不足", () => {
  const models = fakeCenter().listModels();
  const manual = selectModel({ task: "coding", models, mode: "manual", manualId: "demo" });
  assert.equal(manual.ok, true);
  assert.equal(manual.modelId, "demo");

  const missing = selectModel({ task: "coding", models, mode: "manual", manualId: "missing" });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "MODEL_NOT_FOUND");

  const auto = selectModel({ task: "coding", models, mode: "auto", defaultId: "glm" });
  assert.equal(auto.ok, true);
  assert.equal(auto.modelId, "demo");
  assert.match(auto.reason, /自动选择/);

  const disabled = models.map((model) => model.id === "demo" ? { ...model, enabled: false } : model);
  const fallback = selectModel({ task: "coding", models: disabled, mode: "auto", defaultId: "glm" });
  assert.equal(fallback.modelId, "glm");
  assert.notEqual(fallback.modelId, "demo");

  const tooLarge = selectModel({
    task: "long_text", models, mode: "auto", defaultId: "glm", estimatedTokens: 40000,
  });
  assert.equal(tooLarge.modelId, "glm");
  assert.ok(tooLarge.warnings.some((item) => item.includes("上下文窗口不足")));
});

test("个性化：当前指令覆盖历史偏好，关闭时完全禁用", () => {
  const memories = [{ category: "preference", content: "用户喜欢详细展开的回答" }];
  const explicit = buildPersonalization({ message: "只给结论，别解释", memories });
  assert.equal(explicit.style, "concise");
  assert.equal(explicit.source, "current_instruction");

  const disabled = buildPersonalization({ message: "详细解释", memories, settings: { personalize: false } });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.promptText, "");
});

test("调度配置 Store：默认值、保存与损坏回退", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lks-routing-"));
  const file = path.join(dir, "routing.json");
  try {
    const store = createModelRoutingStore({ file, logger: silentLogger });
    assert.equal(store.get().mode, "default");
    store.save({ mode: "manual", manualModelId: "demo", allowFallback: false });
    const loaded = createModelRoutingStore({ file, logger: silentLogger });
    assert.equal(loaded.get().mode, "manual");
    assert.equal(loaded.get().manualModelId, "demo");
    assert.equal(loaded.get().allowFallback, false);
    fs.writeFileSync(file, "{broken");
    const recovered = createModelRoutingStore({ file, logger: silentLogger });
    assert.equal(recovered.get().mode, "default");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("GET/PUT /models/routing：列出模式与模型，保存前校验", async () => {
  const center = fakeCenter();
  const routing = memoryRouting();
  await withApp({ modelCenter: center, modelRouting: routing }, async ({ base }) => {
    const get = await fetch(`${base}/models/routing`);
    assert.equal(get.status, 200);
    const getJson = await get.json();
    assert.equal(getJson.success, true);
    assert.deepEqual(getJson.data.availableModes, ["manual", "default", "auto"]);
    assert.equal(getJson.data.models.length, 2);

    const save = await fetch(`${base}/models/routing`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "auto", allowFallback: false }),
    });
    assert.equal(save.status, 200);
    assert.equal(routing.get().mode, "auto");
    assert.equal(routing.get().allowFallback, false);

    const missing = await fetch(`${base}/models/routing`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "manual", manualModelId: "nope" }),
    });
    assert.equal(missing.status, 404);
    const missingJson = await missing.json();
    assert.equal(missingJson.success, false);
    assert.equal(missingJson.error.code, "MODEL_NOT_FOUND");
  });
});

test("POST /chat：默认模式仍显示 model_info，手动模式可指定模型", async () => {
  const center = fakeCenter();
  const routing = memoryRouting();
  await withApp({
    modelCenter: center,
    modelRouting: routing,
    modelManager: fakeManager(),
  }, async ({ base }) => {
    const normal = await chat(base);
    assert.equal(normal.status, 200);
    assert.equal(normal.body.model_info.mode, "default");
    assert.equal(normal.body.model_info.selected_model_id, "glm");
    assert.equal(normal.body.model_info.final_provider, "glm");

    const manual = await chat(base, { model_mode: "manual", model_id: "demo", allow_model_fallback: false });
    assert.equal(manual.status, 200);
    assert.equal(manual.body.model_info.mode, "manual");
    assert.equal(manual.body.model_info.selected_model_id, "demo");
    assert.equal(manual.body.model_info.final_provider, "demo");
    assert.match(manual.body.reply, /来自 demo/);
  });
});

test("POST /chat：手动指定不存在且禁止降级时明确报错", async () => {
  const center = fakeCenter();
  const routing = memoryRouting();
  await withApp({ modelCenter: center, modelRouting: routing, modelManager: fakeManager() }, async ({ base }) => {
    const result = await chat(base, { model_mode: "manual", model_id: "nope", allow_model_fallback: false });
    assert.equal(result.status, 409);
    assert.equal(result.body.success ?? false, false);
    assert.equal(result.body.error.code, "MODEL_UNAVAILABLE");
  });
});

test("POST /learn：复用调度并返回 model_info，不改变默认学习链", async () => {
  const center = fakeCenter();
  const routing = memoryRouting({ mode: "manual", manualModelId: "demo" });
  let seenPrimary = "";
  await withApp({
    modelCenter: center,
    modelRouting: routing,
    modelManager: fakeManager(),
    learningGenerator: async ({ primaryLabel }) => {
      seenPrimary = primaryLabel || "";
      return { result: { title: "讲解" }, provider: "demo", fallback_level: 1, warnings: [] };
    },
  }, async ({ base }) => {
    const response = await fetch(`${base}/learn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://www.zhihu.com" },
      body: JSON.stringify({
        action: "explain",
        mode: "compare",
        subject: "math",
        question: "比较罗尔定理和拉格朗日中值定理",
      }),
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.model_info.mode, "manual");
    assert.equal(body.model_info.selected_model_id, "demo");
    assert.equal(body.model_info.task, "math");
    assert.equal(seenPrimary, "demo");
    assert.equal(body.provider, "demo");
  });
});

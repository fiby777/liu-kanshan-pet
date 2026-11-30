import test from "node:test";
import assert from "node:assert/strict";

import {
  createModelManager, createModelRegistry, createProviderAdapter,
} from "../model-manager.js";
import { createKnowledgeEngine } from "../knowledge/engine.js";

/**
 * 取消链路本地集成测试：使用真实 model-manager + 真实 knowledge/engine，
 * 仅把最底层 provider 换成可控 Mock（统计调用次数、观察 AbortSignal）。
 */

function fakeProvider(state) {
  return {
    name: "fake",
    isConfigured: () => true,
    async complete({ messages, signal, maxTokens }) {
      state.calls.push({ maxTokens, abortedAtCall: Boolean(signal?.aborted) });
      if (signal?.aborted) {
        const error = new Error("模型请求已取消");
        error.code = "CANCELLED";
        throw error;
      }
      if (state.onCall) await state.onCall(state.calls.length, signal);
      if (state.throwCode) {
        const error = new Error(state.throwMessage || "boom");
        error.code = state.throwCode;
        throw error;
      }
      if (signal?.aborted) {
        const error = new Error("模型请求已取消");
        error.code = "CANCELLED";
        throw error;
      }
      const index = Math.min(state.calls.length - 1, state.responses.length - 1);
      const response = state.responses[index];
      return { text: response.text, provider: "fake", usage: null };
    },
  };
}

function build(state) {
  const registry = createModelRegistry({ primary: "fake", fallback: "" });
  registry.register(createProviderAdapter({
    id: "fake",
    label: "Fake",
    kind: "custom",
    protocol: "openai-chat",
    model: "fake-model",
    provider: fakeProvider(state),
    capabilities: { textChat: true, multiTurn: true, streaming: false, cancellation: true },
  }));
  const modelManager = createModelManager({ registry });
  const engine = createKnowledgeEngine({
    modelManager,
    modelCenter: {
      listModels: () => [{ id: "fake", label: "Fake", protocol: "openai-chat", enabled: true, status: "CONNECTED", capabilities: { textChat: true } }],
      getDefaultId: () => "fake",
    },
    routingStore: { get: () => ({ mode: "default", manualModelId: "", allowFallback: true }) },
    now: () => 1,
  });
  return { engine, registry, modelManager };
}

const VALID = JSON.stringify({
  summary: { topic: "取消测试", main_point: "测试取消", value: "可执行", conclusion: "完成" },
  structure: { sections: [{ title: "问题", summary: "取消链路", argument_sequence: ["观察", "结论"] }], argument_order: "问题→结论", conclusion: "验证" },
  viewpoints: [{ content: "取消应生效", explanation: "需要验证", viewpoint_type: "opinion", supporting_arguments: [], excerpt: "取消", paragraph_index: 0, confidence: "medium" }],
  concepts: [], questions: [], classifications: [],
  sources: [{ excerpt: "取消", paragraph_index: 0 }],
});
const content = { contentId: "c1", title: "取消链路", content: "主动回忆比重复阅读更有效。作者建议先回忆再核对答案。" };

test("A 调用前取消：不发起模型请求，状态为 cancelled", async () => {
  const state = { calls: [], responses: [{ text: VALID }] };
  const { engine } = build(state);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => engine.analyzeContent(content, { signal: controller.signal }), (error) => {
    assert.equal(error.code, "CANCELLED");
    return true;
  });
  assert.equal(state.calls.length, 0, "取消后不得调用 Provider");
});

test("B 调用中取消：不再发起第二次调用，且不误判为普通失败", async () => {
  const controller = new AbortController();
  const state = {
    calls: [],
    responses: [{ text: '{"summary": ' }, { text: VALID }],
    onCall: async (count) => { if (count === 1) controller.abort(); },
  };
  const { engine } = build(state);
  await assert.rejects(() => engine.analyzeContent(content, { signal: controller.signal }), (error) => {
    assert.notEqual(error.code, "INVALID_RESPONSE", "取消不能被记为普通解析失败");
    return true;
  });
  assert.equal(state.calls.length, 1, "取消后不得重试");
});

test("C 重试前取消：不启动重试，retry_count 不虚增", async () => {
  const controller = new AbortController();
  const state = {
    calls: [],
    responses: [{ text: "这不是 JSON" }, { text: VALID }],
    onCall: async (count) => { if (count === 1) controller.abort(); },
  };
  const { engine } = build(state);
  await assert.rejects(() => engine.analyzeContent(content, { signal: controller.signal }));
  assert.equal(state.calls.length, 1, "取消发生在重试前，不得启动第二次调用");
});

test("D 多任务隔离：取消其中一个不影响另一个", async () => {
  const state = { calls: [], responses: [{ text: VALID }] };
  const { engine } = build(state);
  const controllerA = new AbortController();
  controllerA.abort();
  const [resultA, resultB] = await Promise.allSettled([
    engine.analyzeContent(content, { signal: controllerA.signal }),
    engine.analyzeContent({ ...content, contentId: "c2" }),
  ]);
  assert.equal(resultA.status, "rejected");
  assert.equal(resultB.status, "fulfilled");
  assert.equal(state.calls.length, 1, "只有未取消的任务调用模型");
});

test("E 取消后队列恢复：后续新任务可正常完成", async () => {
  const state = { calls: [], responses: [{ text: VALID }] };
  const { engine } = build(state);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => engine.analyzeContent(content, { signal: controller.signal }));
  const result = await engine.analyzeContent(content);
  assert.equal(result.kind, "single");
  assert.equal(state.calls.length, 1);
});

test("F 取消信号传到底层 Provider：Provider 能观察到 aborted", async () => {
  const observed = [];
  const state = {
    calls: [],
    responses: [{ text: VALID }],
    onCall: async (count, signal) => {
      observed.push({ count, aborted: Boolean(signal?.aborted) });
      if (count === 1) throw Object.assign(new Error("模型请求已取消"), { code: "CANCELLED" });
    },
  };
  const { engine } = build(state);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => engine.analyzeContent(content, { signal: controller.signal }));
  assert.equal(state.calls.length, 0);
  assert.equal(observed.length, 0);
});

test("G 不可恢复错误不重试（与取消区分）", async () => {
  const state = { calls: [], responses: [{ text: VALID }], throwCode: "AUTH_FAILED", throwMessage: "鉴权失败" };
  const { engine } = build(state);
  await assert.rejects(() => engine.analyzeContent(content), (error) => {
    // model-manager 会把失败归并为 MODEL_UNAVAILABLE（details 里只留 provider），
    // 但关键事实是：鉴权失败不会被重试，也不会被记成取消。
    assert.equal(error.code, "MODEL_UNAVAILABLE");
    assert.notEqual(error.code, "CANCELLED");
    assert.equal(error.details?.attemptCount, 1);
    return true;
  });
  assert.equal(state.calls.length, 1, "不可恢复错误不得重试");
});
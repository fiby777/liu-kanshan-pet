import test from "node:test";
import assert from "node:assert/strict";

import { createOpenAiCompatibleProvider } from "../providers/openai-compatible.js";
import { validateModelBaseUrl, buildChatCompletionsUrl } from "../model-url.js";

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    body: null,
  };
}

function streamResponse(text) {
  const encoder = new TextEncoder();
  const chunks = [
    'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}\n\n',
    "data: [DONE]\n\n",
  ].map((line) => encoder.encode(line));
  return {
    ok: true,
    status: 200,
    text: async () => "",
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
  };
}

function providerWith(fetchImpl, overrides = {}) {
  return createOpenAiCompatibleProvider({
    id: "mock-openai",
    baseUrl: "https://api.example.com/v1",
    apiKey: "test-key",
    model: "mock-model",
    fetchImpl,
    ...overrides,
  });
}

test("URL 校验：仅 https、拒绝凭据/私网/元数据，localhost 显式允许", () => {
  assert.equal(validateModelBaseUrl("https://api.example.com/v1"), "https://api.example.com/v1");
  assert.equal(validateModelBaseUrl("http://127.0.0.1:9000/v1", { allowLocalhost: true }), "http://127.0.0.1:9000/v1");
  assert.throws(() => validateModelBaseUrl("http://api.example.com/v1"), /http/i);
  assert.throws(() => validateModelBaseUrl("https://user:pass@api.example.com/v1"), /凭据|user|密码/i);
  assert.throws(() => validateModelBaseUrl("https://169.254.169.254/v1"), /受限主机|metadata|169\.254/i);
  assert.throws(() => validateModelBaseUrl("https://192.168.1.2/v1"), /私网|private/i);
  assert.equal(
    buildChatCompletionsUrl("https://api.example.com/v1"),
    "https://api.example.com/v1/chat/completions",
  );
});

test("complete：正常响应、Bearer 认证、多轮消息与统一字段", async () => {
  let request = null;
  const provider = providerWith(async (url, init) => {
    request = { url, init };
    return jsonResponse(200, {
      id: "resp_1",
      model: "mock-model-2026",
      choices: [{ message: { content: "你好" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    });
  });
  const result = await provider.complete({
    messages: [
      { role: "system", content: "你是助手" },
      { role: "user", content: "你好" },
    ],
    temperature: 3,
    maxTokens: 64,
  });
  assert.equal(request.url, "https://api.example.com/v1/chat/completions");
  assert.equal(request.init.headers.Authorization, "Bearer test-key");
  const body = JSON.parse(request.init.body);
  assert.equal(body.messages.length, 2);
  assert.equal(body.temperature, 2);
  assert.equal(body.max_tokens, 64);
  assert.equal(result.text, "你好");
  assert.equal(result.providerId, "mock-openai");
  assert.equal(result.modelId, "mock-model-2026");
  assert.equal(result.usage.total_tokens, 5);
  assert.equal(result.streamed, false);
});

test("complete：解析 tool_calls 并保留参数对象", async () => {
  const provider = providerWith(async () =>
    jsonResponse(200, {
      choices: [
        {
          message: {
            content: "",
            tool_calls: [
              {
                id: "call_1",
                function: { name: "zhihu_search", arguments: '{"query":"AI","count":3}' },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    }),
  );
  const result = await provider.complete({ messages: [{ role: "user", content: "搜索" }] });
  assert.equal(result.text, "");
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, "zhihu_search");
  assert.deepEqual(result.toolCalls[0].arguments, { query: "AI", count: 3 });
});

test("错误映射：401/404/429/402", async () => {
  const cases = [
    [401, { error: { message: "bad key" } }, "INVALID_API_KEY"],
    [404, { error: { message: "no model" } }, "MODEL_NOT_FOUND"],
    [429, { error: { message: "slow down" } }, "RATE_LIMITED"],
    [402, { error: { message: "quota" } }, "QUOTA_EXCEEDED"],
  ];
  for (const [status, body, code] of cases) {
    const provider = providerWith(async () => jsonResponse(status, body));
    await assert.rejects(
      provider.complete({ messages: [{ role: "user", content: "hi" }] }),
      (error) => {
        assert.equal(error.code, code);
        assert.equal(error.status, status);
        assert.equal(JSON.stringify(error).includes("bad key"), false);
        return true;
      },
    );
  }
});

test("错误映射：空响应与非法 JSON", async () => {
  const empty = providerWith(async () => jsonResponse(200, ""));
  await assert.rejects(
    empty.complete({ messages: [{ role: "user", content: "hi" }] }),
    (error) => error.code === "INVALID_RESPONSE",
  );
  const invalid = providerWith(async () => jsonResponse(200, "not-json"));
  await assert.rejects(
    invalid.complete({ messages: [{ role: "user", content: "hi" }] }),
    (error) => error.code === "INVALID_RESPONSE",
  );
});

test("超时：AbortSignal 触发 TIMEOUT", async () => {
  const provider = providerWith(
    async (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
        );
      }),
    { timeoutMs: 30 },
  );
  await assert.rejects(
    provider.complete({ messages: [{ role: "user", content: "hi" }] }),
    (error) => error.code === "TIMEOUT",
  );
});

test("取消：外部 signal 返回 CANCELLED", async () => {
  const provider = providerWith(async (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () =>
        reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
      );
    }),
  );
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(
    provider.complete({ messages: [{ role: "user", content: "hi" }], signal: controller.signal }),
    (error) => error.code === "CANCELLED",
  );
});

test("流式：解析 SSE delta 并返回 done 事件", async () => {
  const provider = providerWith(async () => streamResponse());
  const events = [];
  for await (const event of provider.stream({ messages: [{ role: "user", content: "hi" }] })) {
    events.push(event);
  }
  assert.equal(events.filter((item) => item.type === "delta").length, 2);
  assert.equal(events[0].text, "你");
  assert.equal(events[1].text, "好");
  const done = events.find((item) => item.type === "done");
  assert.equal(done.response.text, "你好");
  assert.equal(done.response.streamed, true);
  assert.equal(done.response.finishReason, "stop");
});

test("chat：兼容 reply/pet_state 形状", async () => {
  const provider = providerWith(async () =>
    jsonResponse(200, {
      choices: [{ message: { content: "回复" }, finish_reason: "stop" }],
    }),
  );
  const result = await provider.chat({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(result.reply, "回复");
  assert.equal(result.pet_state, "idle");
  assert.equal(result.provider, "mock-openai");
});

test("构造：缺少 Key/model/非法 URL 拒绝", () => {
  assert.throws(
    () => createOpenAiCompatibleProvider({ baseUrl: "https://api.example.com/v1", model: "m" }),
    /API Key/,
  );
  assert.throws(
    () =>
      createOpenAiCompatibleProvider({
        baseUrl: "https://api.example.com/v1",
        apiKey: "k",
        model: "",
      }),
    /model/,
  );
  assert.throws(
    () =>
      createOpenAiCompatibleProvider({
        baseUrl: "not-a-url",
        apiKey: "k",
        model: "m",
      }),
    /地址|URL/i,
  );
});

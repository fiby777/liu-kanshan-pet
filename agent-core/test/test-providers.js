/**
 * 6A-5 Provider 测试（全部 Mock，不请求真实 API，不需要 API Key）
 *
 * 覆盖：HTTP 状态、网络错误、超时、缺密钥、响应解析、知乎时间戳、
 *       Spark 并发限制、QPS 限制、队列等待超时与取消、执行中超时。
 *
 * 运行：npm test
 */

import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import PQueue from "p-queue";

import { AppError, ERROR_CODES } from "../providers/errors.js";
import { createZhihuProvider } from "../providers/zhihu.js";
import { createSparkProvider } from "../providers/spark.js";
import { SPARK } from "../config.js";

/** 模型按协议应输出的文本。 */
const MODEL_TEXT = JSON.stringify({ reply: "先休息一会儿吧。", pet_state: "tired" });

/** OpenAI 兼容的正常响应体。 */
function chatBody(content = MODEL_TEXT) {
  return {
    code: 0,
    message: "Success",
    choices: [{ index: 0, message: { role: "assistant", content } }],
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** 记录调用的 fetch Mock。 */
function mockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return handler({ ...call, index: calls.length });
  };
  return { fetchImpl, calls };
}

/** 永不返回、只在 abort 时 reject 的 fetch，用来模拟真实超时。 */
function hangingFetch() {
  return (url, init = {}) =>
    new Promise((_, reject) => {
      const signal = init.signal;
      if (!signal) return; // 没有 signal 就永远挂起
      signal.addEventListener(
        "abort",
        () => {
          const error = new Error("The operation was aborted.");
          error.name = "AbortError";
          reject(error);
        },
        { once: true },
      );
    });
}

/** 延迟返回的 fetch，支持记录开始/结束时间与并发数。 */
function delayedFetch(delays, body = chatBody()) {
  const stats = { active: 0, maxActive: 0, starts: [], finished: 0 };
  const fetchImpl = async (url, init = {}) => {
    const index = stats.starts.length;
    const ms = Array.isArray(delays) ? (delays[index] ?? delays.at(-1)) : delays;
    stats.starts.push(performance.now());
    stats.active += 1;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    try {
      if (ms > 0) {
        await delay(ms, undefined, { signal: init.signal });
      }
      stats.finished += 1;
      return jsonResponse(body);
    } finally {
      stats.active -= 1;
    }
  };
  return { fetchImpl, stats };
}

/** 断言 Promise 以指定 code 的 AppError 失败。 */
async function assertRejectsCode(promise, code) {
  let caught;
  await assert.rejects(promise, (error) => {
    caught = error;
    assert.ok(error instanceof AppError, `应抛出 AppError，实际是 ${error?.constructor?.name}`);
    assert.equal(error.code, code, `错误 code 应为 ${code}，实际是 ${error.code}`);
    return true;
  });
  return caught;
}

const USER_MESSAGE = [{ role: "user", content: "今天有点累" }];

// ============================ 知乎 ============================

test("知乎：正常请求的地址、请求头、请求体与返回结构", async () => {
  const { fetchImpl, calls } = mockFetch(() => jsonResponse(chatBody()));
  const provider = createZhihuProvider({
    fetchImpl,
    accessSecret: "test-secret",
    now: () => 1_700_000_123_456,
  });

  const result = await provider.chat({ messages: USER_MESSAGE, scene: "chat" });

  assert.deepEqual(result, { reply: "先休息一会儿吧。", pet_state: "tired", provider: "zhihu" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://developer.zhihu.com/v1/chat/completions");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer test-secret");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.equal(calls[0].init.headers["X-Request-Timestamp"], "1700000123");

  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, "zhida-fast-1p5");
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages, USER_MESSAGE);
});

test("知乎：X-Request-Timestamp 每次请求都重新生成，且是秒级", async () => {
  let clock = 1_700_000_000_000;
  const { fetchImpl, calls } = mockFetch(() => jsonResponse(chatBody()));
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s", now: () => clock });

  await provider.chat({ messages: USER_MESSAGE });
  clock += 60_000;
  await provider.chat({ messages: USER_MESSAGE });

  const first = calls[0].init.headers["X-Request-Timestamp"];
  const second = calls[1].init.headers["X-Request-Timestamp"];
  assert.match(first, /^\d{10}$/);
  assert.match(second, /^\d{10}$/);
  assert.equal(Number(second) - Number(first), 60);
});

test("知乎：HTTP 429 → QUOTA_EXCEEDED", async () => {
  const { fetchImpl } = mockFetch(() =>
    jsonResponse({ error: { code: "rate_limit_exceeded", message: "too many requests" } }, 429),
  );
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.QUOTA_EXCEEDED);
});

test("知乎：HTTP 500 → PROVIDER_HTTP_ERROR（带状态码）", async () => {
  const { fetchImpl } = mockFetch(() => jsonResponse({ error: { message: "内部错误" } }, 500));
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });

  await assert.rejects(provider.chat({ messages: USER_MESSAGE }), (error) => {
    assert.equal(error.code, ERROR_CODES.PROVIDER_HTTP_ERROR);
    assert.equal(error.status, 500);
    assert.equal(error.provider, "zhihu");
    return true;
  });
});

test("知乎：HTTP 200 + 错误体（model_not_found）→ PROVIDER_HTTP_ERROR", async () => {
  const { fetchImpl } = mockFetch(() =>
    jsonResponse({ error: { code: "model_not_found", message: "模型不存在" } }, 200),
  );
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.PROVIDER_HTTP_ERROR);
});

test("知乎：网络错误 → NETWORK_ERROR", async () => {
  const { fetchImpl } = mockFetch(() => {
    throw new TypeError("fetch failed");
  });
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.NETWORK_ERROR);
});

test("知乎：请求超时 → TIMEOUT", async () => {
  const provider = createZhihuProvider({
    fetchImpl: hangingFetch(),
    accessSecret: "s",
    timeoutMs: 30,
  });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.TIMEOUT);
});

test("知乎：缺少 API Key → PROVIDER_NOT_CONFIGURED，且不会发请求", async () => {
  const { fetchImpl, calls } = mockFetch(() => jsonResponse(chatBody()));
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "" });

  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.PROVIDER_NOT_CONFIGURED);
  assert.equal(calls.length, 0);
  assert.equal(provider.isConfigured(), false);
});

test("知乎：HTTP 200 但响应不是 JSON → INVALID_RESPONSE", async () => {
  const { fetchImpl } = mockFetch(() => new Response("<html>网关错误</html>", { status: 200 }));
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.INVALID_RESPONSE);
});

test("知乎：响应缺少 choices → INVALID_RESPONSE", async () => {
  const { fetchImpl } = mockFetch(() => jsonResponse({ code: 0 }));
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.INVALID_RESPONSE);
});

test("知乎：模型输出非法 pet_state → INVALID_RESPONSE（不自动改 idle）", async () => {
  const { fetchImpl } = mockFetch(() =>
    jsonResponse(chatBody(JSON.stringify({ reply: "你好", pet_state: "angry" }))),
  );
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.INVALID_RESPONSE);
});

test("知乎额度：正常返回剩余次数", async () => {
  const payload = {
    Code: 0,
    Message: "success",
    Data: [{ APIID: "zhida_openai", APIName: "直答", TotalQuota: 1000, TotalUsed: 958, RemainingQuota: 42 }],
  };
  const { fetchImpl, calls } = mockFetch(() => jsonResponse(payload));
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });

  const quota = await provider.getQuota();

  assert.deepEqual(quota, {
    provider: "zhihu",
    apiId: "zhida_openai",
    name: "直答",
    remaining: 42,
    total: 1000,
    used: 958,
  });
  assert.equal(calls[0].url, "https://developer.zhihu.com/api/v1/quota?APIIDs=zhida_openai");
  assert.equal(calls[0].init.method, "GET");
  assert.match(calls[0].init.headers["X-Request-Timestamp"], /^\d{10}$/);
});

test("知乎额度：数据中缺少 zhida_openai 项 → INVALID_RESPONSE（不猜测）", async () => {
  const payload = { Code: 0, Message: "success", Data: [{ APIID: "other", RemainingQuota: 999 }] };
  const { fetchImpl } = mockFetch(() => jsonResponse(payload));
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "s" });
  await assertRejectsCode(provider.getQuota(), ERROR_CODES.INVALID_RESPONSE);
});

test("知乎额度：Code=20001 鉴权失败 → PROVIDER_HTTP_ERROR", async () => {
  const { fetchImpl } = mockFetch(() =>
    jsonResponse({ Code: 20001, Message: "鉴权失败", Data: [] }),
  );
  const provider = createZhihuProvider({ fetchImpl, accessSecret: "bad" });
  await assertRejectsCode(provider.getQuota(), ERROR_CODES.PROVIDER_HTTP_ERROR);
});

// ============================ 讯飞 Spark ============================

test("Spark：正常请求的地址、请求头、请求体与返回结构", async () => {
  const { fetchImpl, calls } = mockFetch(() => jsonResponse(chatBody()));
  const provider = createSparkProvider({ fetchImpl, apiKey: "test-key" });

  const result = await provider.chat({ messages: USER_MESSAGE, scene: "emotion" });

  assert.deepEqual(result, { reply: "先休息一会儿吧。", pet_state: "tired", provider: "spark" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://spark-api-open.xf-yun.com/v1/chat/completions");
  assert.equal(calls[0].init.headers.Authorization, "Bearer test-key");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, "lite");
  assert.deepEqual(body.messages, USER_MESSAGE);
});

test("Spark：缺少 API Key → PROVIDER_NOT_CONFIGURED，且不会发请求", async () => {
  const { fetchImpl, calls } = mockFetch(() => jsonResponse(chatBody()));
  const provider = createSparkProvider({ fetchImpl, apiKey: "" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.PROVIDER_NOT_CONFIGURED);
  assert.equal(calls.length, 0);
});

test("Spark：APIKey:APISecret 形态的密钥 → PROVIDER_NOT_CONFIGURED，且不会发请求", async () => {
  const { fetchImpl, calls } = mockFetch(() => jsonResponse(chatBody()));
  const provider = createSparkProvider({ fetchImpl, apiKey: "0123456789abcdef0123:0123456789abcdef0123" });
  const error = await assertRejectsCode(
    provider.chat({ messages: USER_MESSAGE }),
    ERROR_CODES.PROVIDER_NOT_CONFIGURED,
  );
  assert.equal(error.details?.reason, "invalid_key_format");
  assert.equal(calls.length, 0);
});

test("Spark：HTTP 200 + code 11201（日额度）→ QUOTA_EXCEEDED", async () => {
  const { fetchImpl } = mockFetch(() =>
    jsonResponse({ code: 11201, message: "daily limit exceeded", choices: [] }),
  );
  const provider = createSparkProvider({ fetchImpl, apiKey: "k" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.QUOTA_EXCEEDED);
});

test("Spark：HTTP 429 → QUOTA_EXCEEDED", async () => {
  const { fetchImpl } = mockFetch(() => jsonResponse({ error: { message: "too many requests" } }, 429));
  const provider = createSparkProvider({ fetchImpl, apiKey: "k" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.QUOTA_EXCEEDED);
});

test("Spark：HTTP 200 + code 11202（秒级流控）→ PROVIDER_HTTP_ERROR", async () => {
  const { fetchImpl } = mockFetch(() =>
    jsonResponse({ code: 11202, message: "rate limit", choices: [] }),
  );
  const provider = createSparkProvider({ fetchImpl, apiKey: "k" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.PROVIDER_HTTP_ERROR);
});

test("Spark：HTTP 500 → PROVIDER_HTTP_ERROR", async () => {
  const { fetchImpl } = mockFetch(() => jsonResponse({ code: 10000, message: "server error" }, 500));
  const provider = createSparkProvider({ fetchImpl, apiKey: "k" });

  await assert.rejects(provider.chat({ messages: USER_MESSAGE }), (error) => {
    assert.equal(error.code, ERROR_CODES.PROVIDER_HTTP_ERROR);
    assert.equal(error.status, 500);
    assert.equal(error.provider, "spark");
    return true;
  });
});

test("Spark：请求超时 → TIMEOUT", async () => {
  const provider = createSparkProvider({
    fetchImpl: hangingFetch(),
    apiKey: "k",
    requestTimeoutMs: 30,
  });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.TIMEOUT);
});

test("Spark：网络错误 → NETWORK_ERROR", async () => {
  const { fetchImpl } = mockFetch(() => {
    throw new TypeError("fetch failed");
  });
  const provider = createSparkProvider({ fetchImpl, apiKey: "k" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.NETWORK_ERROR);
});

test("Spark：HTTP 200 但响应不是 JSON → INVALID_RESPONSE", async () => {
  const { fetchImpl } = mockFetch(() => new Response("not json", { status: 200 }));
  const provider = createSparkProvider({ fetchImpl, apiKey: "k" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.INVALID_RESPONSE);
});

test("Spark：模型输出非法 pet_state → INVALID_RESPONSE", async () => {
  const { fetchImpl } = mockFetch(() =>
    jsonResponse(chatBody(JSON.stringify({ reply: "你好", pet_state: "dance" }))),
  );
  const provider = createSparkProvider({ fetchImpl, apiKey: "k" });
  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.INVALID_RESPONSE);
});

test("Spark 队列：并发上限为 1", async () => {
  const queue = new PQueue({ concurrency: 1, intervalCap: 100, interval: 10, strict: true });
  const { fetchImpl, stats } = delayedFetch(40);
  const provider = createSparkProvider({ fetchImpl, apiKey: "k", queue });

  const results = await Promise.all([
    provider.chat({ messages: USER_MESSAGE }),
    provider.chat({ messages: USER_MESSAGE }),
    provider.chat({ messages: USER_MESSAGE }),
  ]);

  assert.equal(results.length, 3);
  assert.equal(stats.maxActive, 1, "同时执行的请求不能超过 1 个");
});

test("Spark 队列：每秒最多启动 2 个请求（间隔窗口）", async () => {
  const queue = new PQueue({ concurrency: 1, intervalCap: 2, interval: 150, strict: true });
  const { fetchImpl, stats } = delayedFetch(0);
  const provider = createSparkProvider({ fetchImpl, apiKey: "k", queue });

  await Promise.all([
    provider.chat({ messages: USER_MESSAGE }),
    provider.chat({ messages: USER_MESSAGE }),
    provider.chat({ messages: USER_MESSAGE }),
  ]);

  assert.equal(stats.starts.length, 3);
  const gap1 = stats.starts[1] - stats.starts[0];
  const gap2 = stats.starts[2] - stats.starts[1];
  assert.ok(gap1 < 100, `前两个请求应在同一窗口内启动，实际间隔 ${gap1}ms`);
  assert.ok(gap2 >= 120, `第三个请求必须等下一个窗口，实际间隔 ${gap2}ms`);
});

test("Spark 队列：排队等待超时 → QUEUE_TIMEOUT，且被取消的任务不会执行", async () => {
  const queue = new PQueue({ concurrency: 1, intervalCap: 10, interval: 10, strict: true });
  const { fetchImpl, stats } = delayedFetch(150);
  const provider = createSparkProvider({ fetchImpl, apiKey: "k", queue, queueTimeoutMs: 20 });

  const first = provider.chat({ messages: USER_MESSAGE });
  await delay(10);
  const second = provider.chat({ messages: USER_MESSAGE });

  await assertRejectsCode(second, ERROR_CODES.QUEUE_TIMEOUT);
  assert.equal((await first).provider, "spark");
  assert.equal(stats.starts.length, 1, "被取消的排队任务不能发出请求");
});

test("Spark 队列：排队超时不会阻塞后续任务", async () => {
  const queue = new PQueue({ concurrency: 1, intervalCap: 10, interval: 10, strict: true });
  const { fetchImpl, stats } = delayedFetch(60);
  const provider = createSparkProvider({ fetchImpl, apiKey: "k", queue, queueTimeoutMs: 15 });

  const first = provider.chat({ messages: USER_MESSAGE });
  await delay(5);
  const second = provider.chat({ messages: USER_MESSAGE });
  await assertRejectsCode(second, ERROR_CODES.QUEUE_TIMEOUT);
  await first;

  // 队列已空，后续任务必须正常执行
  const third = await provider.chat({ messages: USER_MESSAGE });
  assert.equal(third.provider, "spark");
  assert.equal(stats.starts.length, 2);
});

test("Spark：执行中 API 超时 → TIMEOUT，且后续任务仍可执行", async () => {
  const queue = new PQueue({ concurrency: 1, intervalCap: 10, interval: 10, strict: true });
  // 第一次请求 100ms（超过 30ms 超时），第二次立即返回
  const { fetchImpl, stats } = delayedFetch([100, 0]);
  const provider = createSparkProvider({
    fetchImpl,
    apiKey: "k",
    queue,
    requestTimeoutMs: 30,
  });

  await assertRejectsCode(provider.chat({ messages: USER_MESSAGE }), ERROR_CODES.TIMEOUT);

  const second = await provider.chat({ messages: USER_MESSAGE });
  assert.equal(second.provider, "spark");
  assert.equal(stats.starts.length, 2);
});

test("Spark：生产队列配置为并发 1、每 1000ms 最多 2 个、strict 计时", () => {
  assert.equal(SPARK.concurrency, 1);
  assert.equal(SPARK.intervalCap, 2);
  assert.equal(SPARK.intervalMs, 1000);

  const provider = createSparkProvider({ fetchImpl: async () => jsonResponse(chatBody()), apiKey: "k" });
  // p-queue 8.x 只公开 concurrency；限流窗口本身由上面的 QPS 行为测试验证。
  assert.equal(provider.queue.concurrency, 1);
  assert.equal(provider.queue.isPaused, false);
});

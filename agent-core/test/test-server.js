/**
 * Express HTTP 服务测试（全部 Mock，不调用真实模型）。
 *
 * 覆盖：/health、/chat 正常与各类非法输入、请求体超限、错误脱敏、
 * CORS 白名单、OPTIONS 预检、Host 校验、404、端口监听地址。
 */

import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createApp, createSemanticAnalyzer, startServer } from "../server.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const ALLOWED = ["https://www.zhihu.com"];

function defaultReply({ scene, messages }) {
  return {
    reply: `收到 ${scene} / ${messages.length} 条`,
    pet_state: "idle",
    provider: "glm",
    fallback_level: 1,
  };
}

/** 启动一个临时 HTTP 服务，测试结束后关闭。 */
async function withApp(options, fn) {
  const app = createApp({ logger: silentLogger, allowedOrigins: ALLOWED, ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn({ base: `http://127.0.0.1:${port}`, port, server });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function postJson(base, body, extraHeaders = {}) {
  return fetch(`${base}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** 直接发原始 HTTP 请求，用于测试 fetch 不允许自定义的 Host 头。 */
function rawRequest(port, { path = "/health", method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on("error", reject);
    req.end();
  });
}

function assertErrorShape(body, expectedCode) {
  assert.deepEqual(Object.keys(body).sort(), ["error"]);
  assert.deepEqual(Object.keys(body.error).sort(), ["code", "message"]);
  assert.equal(body.error.code, expectedCode);
  assert.equal(typeof body.error.message, "string");
  assert.equal("stack" in body.error, false);
  assert.equal("cause" in body.error, false);
}

const VALID_BODY = {
  scene: "emotion",
  messages: [{ role: "user", content: "今天有点累" }],
};

test("GET /health 返回分层状态：ok 兼容字段 + 模型/Provider/连接测试，且不暴露密钥", async () => {
  await withApp({}, async ({ base }) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    // 阶段四十二契约变更：ok 只代表进程可用，模型状态必须分层可见。
    assert.equal(body.ok, true);
    assert.equal(body.core?.ok, true);
    assert.equal(typeof body.modelConfig, "object");
    assert.equal(typeof body.provider, "object");
    assert.equal(typeof body.connectionTest, "object");
    const raw = JSON.stringify(body);
    for (const needle of ["apiKey\"", "Authorization", "Bearer ", "GLM_API_KEY"]) {
      assert.equal(raw.includes(needle), false, `健康检查不应出现 ${needle}`);
    }
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    assert.equal(res.headers.get("x-powered-by"), null);
  });
});

test("POST /chat 正常请求返回统一结构，并传入规范化后的参数", async () => {
  let received = null;
  await withApp(
    {
      generateReply: async (args) => {
        received = args;
        return defaultReply(args);
      },
    },
    async ({ base }) => {
      const body = {
        scene: "  emotion  ",
        messages: [
          { role: "user", content: "今天有点累", apiKey: "should-drop" },
          { role: "assistant", content: "那就先歇会儿。" },
        ],
      };
      const res = await postJson(base, body);
      assert.equal(res.status, 200);
      const json = await res.json();
      // 阶段八起返回统一结构：四个旧字段 + intent / metadata.request_id / usage。
      assert.deepEqual(
        {
          reply: json.reply,
          pet_state: json.pet_state,
          provider: json.provider,
          fallback_level: json.fallback_level,
        },
        {
          reply: "收到 emotion / 2 条",
          pet_state: "idle",
          provider: "glm",
          fallback_level: 1,
        },
      );
      // generateReply 没有给 metadata 时，服务端补上自己生成的 request_id。
      assert.equal(typeof json.metadata.request_id, "string");
      assert.ok(json.metadata.request_id.length > 0);
      assert.equal(json.intent, "unknown");
      assert.equal(json.usage.available, false);

      assert.equal(received.scene, "emotion");
      assert.deepEqual(received.messages, [
        { role: "user", content: "今天有点累" },
        { role: "assistant", content: "那就先歇会儿。" },
      ]);
    },
  );
});

test("POST /chat 注入长期记忆与短期摘要前先清洗", async () => {
  let received = null;
  await withApp(
    {
      generateReply: async (args) => {
        received = args;
        return defaultReply(args);
      },
    },
    async ({ base }) => {
      const res = await postJson(base, {
        scene: "chat",
        messages: [{ role: "user", content: "我在学什么？" }],
        context_summary: "  较早对话：用户在复习高等数学。  ",
        memories: [
          { category: "learning", content: "  用户正在学习高等数学  ", importance: 0.9 },
          { category: "unknown", content: "应被丢弃" },
          { category: "preference", content: "   " },
        ],
      });
      assert.equal(res.status, 200);
      assert.deepEqual(received.memories, [
        {
          category: "learning",
          content: "用户正在学习高等数学",
          summary: "用户正在学习高等数学",
          importance: 0.9,
        },
      ]);
      assert.equal(
        received.context.conversation_summary,
        "较早对话：用户在复习高等数学。",
      );
    },
  );
});

test("POST /chat 支持未知场景（由 router 安全默认）", async () => {  await withApp(
    {
      generateReply: async ({ scene }) => ({
        reply: `场景 ${scene}`,
        pet_state: "idle",
        provider: "zhihu",
        fallback_level: 1,
      }),
    },
    async ({ base }) => {
      const res = await postJson(base, { scene: "brand-new", messages: VALID_BODY.messages });
      assert.equal(res.status, 200);
    },
  );
});

test("缺少 scene → 400 INVALID_REQUEST", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, { messages: VALID_BODY.messages });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("scene 类型错误或为空 → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    for (const scene of [123, null, {}, "   "]) {
      const res = await postJson(base, { scene, messages: VALID_BODY.messages });
      assert.equal(res.status, 400, `scene=${JSON.stringify(scene)} 应被拒绝`);
      assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
    }
  });
});

test("缺少 messages → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, { scene: "chat" });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("messages 不是数组 → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, { scene: "chat", messages: "你好" });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("messages 为空数组 → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, { scene: "chat", messages: [] });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("消息 content 为空 → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, {
      scene: "chat",
      messages: [{ role: "user", content: "   " }],
    });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("非法 role → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, {
      scene: "chat",
      messages: [{ role: "tool", content: "x" }],
    });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("超过 20 条消息 → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const messages = Array.from({ length: 21 }, () => ({ role: "user", content: "hi" }));
    const res = await postJson(base, { scene: "chat", messages });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("单条消息超过 8000 字 → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, {
      scene: "chat",
      messages: [{ role: "user", content: "a".repeat(8001) }],
    });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("消息内容总量超过 20000 字 → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const messages = Array.from({ length: 3 }, () => ({ role: "user", content: "a".repeat(7000) }));
    const res = await postJson(base, { scene: "chat", messages });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("请求体超过 64KB → 413，且不返回堆栈", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const body = JSON.stringify({
      scene: "chat",
      messages: [{ role: "user", content: "a".repeat(70_000) }],
    });
    const res = await postJson(base, body);
    assert.equal(res.status, 413);
    const json = await res.json();
    assertErrorShape(json, ERROR_CODES.INVALID_REQUEST);
    assert.match(json.error.message, /大小限制/);
  });
});

test("请求体不是合法 JSON → 400，且不回显原始内容", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, "{ 这不是 JSON ");
    assert.equal(res.status, 400);
    const text = await res.text();
    assert.doesNotMatch(text, /不是 JSON/);
    assertErrorShape(JSON.parse(text), ERROR_CODES.INVALID_REQUEST);
  });
});

test("Content-Type 不是 application/json → 400", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/chat`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(VALID_BODY),
    });
    assert.equal(res.status, 400);
    assertErrorShape(await res.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("模型层意外异常 → 500 INTERNAL_ERROR，不泄露错误细节", async () => {
  await withApp(
    {
      generateReply: async () => {
        throw new Error("boom secret sk-test-123456 at internal.js:42");
      },
    },
    async ({ base }) => {
      const res = await postJson(base, VALID_BODY);
      assert.equal(res.status, 500);
      const text = await res.text();
      assert.doesNotMatch(text, /boom/);
      assert.doesNotMatch(text, /sk-test/);
      assert.doesNotMatch(text, /internal\.js/);
      assert.doesNotMatch(text, /at /);
      assertErrorShape(JSON.parse(text), ERROR_CODES.INTERNAL_ERROR);
    },
  );
});

test("模型层抛出 INVALID_REQUEST → 400 且保留安全提示", async () => {
  await withApp(
    {
      generateReply: async () => {
        throw new AppError("输入不合法", ERROR_CODES.INVALID_REQUEST);
      },
    },
    async ({ base }) => {
      const res = await postJson(base, VALID_BODY);
      assert.equal(res.status, 400);
      const json = await res.json();
      assertErrorShape(json, ERROR_CODES.INVALID_REQUEST);
      assert.equal(json.error.message, "输入不合法");
    },
  );
});

test("模型层返回非法姿态 → 回退 idle 并正常返回（不 500、不透传坏结构）", async () => {
  await withApp(
    {
      generateReply: async () => ({
        reply: "x",
        pet_state: "dancing",
        provider: "glm",
        fallback_level: 1,
      }),
    },
    async ({ base }) => {
      const res = await postJson(base, VALID_BODY);
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.pet_state, "idle");
      assert.equal(json.reply, "x");
      assert.equal(json.intent, "unknown");
    },
  );
});

test("本地预设兜底的结果可以正常返回（fallback_level=3）", async () => {
  await withApp(
    {
      generateReply: async () => ({
        reply: "嗯，我在。",
        pet_state: "idle",
        provider: "preset",
        fallback_level: 3,
      }),
    },
    async ({ base }) => {
      const res = await postJson(base, VALID_BODY);
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.reply, "嗯，我在。");
      assert.equal(json.pet_state, "idle");
      assert.equal(json.provider, "preset");
      assert.equal(json.fallback_level, 3);
      // 预设回复没有真实 token 用量，必须标记 unavailable。
      assert.equal(json.usage.available, false);
      assert.equal(json.usage.reason, "unavailable");
    },
  );
});

test("CORS：白名单来源返回对应头，且不是 *", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/health`, { headers: { Origin: "https://www.zhihu.com" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://www.zhihu.com");
    assert.equal(res.headers.get("vary"), "Origin");
  });
});

test("CORS：OPTIONS 预检返回 204 与允许的方法/头", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/chat`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://www.zhihu.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://www.zhihu.com");
    assert.match(res.headers.get("access-control-allow-methods"), /POST/);
    assert.match(res.headers.get("access-control-allow-headers"), /Content-Type/i);
  });
});

test("CORS：扩展 Service Worker 的 chrome-extension 来源被精确回显", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
    const res = await fetch(`${base}/health`, { headers: { Origin: origin } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), origin);
    assert.notEqual(res.headers.get("access-control-allow-origin"), "*");
  });
});

test("CORS：配置扩展 ID 白名单后只允许指定扩展", async () => {
  const allowedId = "abcdefghijklmnopabcdefghijklmnop";
  await withApp(
    { generateReply: defaultReply, allowedExtensionIds: [allowedId] },
    async ({ base }) => {
      const allowed = await fetch(`${base}/health`, {
        headers: { Origin: `chrome-extension://${allowedId}` },
      });
      assert.equal(allowed.status, 200);
      assert.equal(
        allowed.headers.get("access-control-allow-origin"),
        `chrome-extension://${allowedId}`,
      );

      const denied = await fetch(`${base}/health`, {
        headers: { Origin: "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba" },
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get("access-control-allow-origin"), null);
    },
  );
});

test("CORS：关闭扩展来源后 chrome-extension 请求被拒绝", async () => {
  await withApp(
    { generateReply: defaultReply, allowExtensionOrigins: false },
    async ({ base }) => {
      const res = await fetch(`${base}/health`, {
        headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
      });
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("access-control-allow-origin"), null);
    },
  );
});

test("CORS：不在白名单的来源一律 403，且不返回 ACAO: *", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify(VALID_BODY),
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    const text = await res.text();
    assert.doesNotMatch(text, /\*/);
    assertErrorShape(JSON.parse(text), ERROR_CODES.INVALID_REQUEST);
  });
});

test("CORS：非法来源的 OPTIONS 预检也被拒绝", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/chat`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(res.status, 403);
  });
});

test("Host 头不是本机地址 → 403（缓解 DNS 重绑定）", async () => {
  await withApp({ generateReply: defaultReply }, async ({ port }) => {
    const res = await rawRequest(port, { path: "/health", headers: { Host: "evil.example.com" } });
    assert.equal(res.status, 403);
    assertErrorShape(JSON.parse(res.body), ERROR_CODES.INVALID_REQUEST);
  });
});

test("Host 头为 localhost 时正常放行", async () => {
  await withApp({ generateReply: defaultReply }, async ({ port }) => {
    const res = await rawRequest(port, {
      path: "/health",
      headers: { Host: `localhost:${port}` },
    });
    assert.equal(res.status, 200);
    // 阶段四十二：健康检查返回分层结构，兼容字段 ok 仍为 true。
    assert.equal(JSON.parse(res.body).ok, true);
  });
});

test("没有 Origin 的本机请求（curl 等）正常放行", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
  });
});

test("未知路由 → 404 且使用统一错误格式", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/nope`);
    assert.equal(res.status, 404);
    const text = await res.text();
    assertErrorShape(JSON.parse(text), ERROR_CODES.INVALID_REQUEST);
  });
});

test("ALLOWED_ORIGINS 带末尾斜杠也能规范匹配", async () => {
  await withApp(
    { generateReply: defaultReply, allowedOrigins: ["https://www.zhihu.com/"] },
    async ({ base }) => {
      const res = await fetch(`${base}/health`, { headers: { Origin: "https://www.zhihu.com" } });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("access-control-allow-origin"), "https://www.zhihu.com");
    },
  );
});

test("CORS 配置为通配符 * 时创建应用直接失败", () => {
  assert.throws(
    () => createApp({ generateReply: defaultReply, logger: silentLogger, allowedOrigins: ["*"] }),
    (error) => error.code === ERROR_CODES.INTERNAL_ERROR,
  );
});

test("CORS 白名单为空时创建应用直接失败", () => {
  assert.throws(
    () => createApp({ generateReply: defaultReply, logger: silentLogger, allowedOrigins: [] }),
    (error) => error.code === ERROR_CODES.INTERNAL_ERROR,
  );
});

test("startServer 只监听 127.0.0.1", async () => {
  const app = createApp({ generateReply: defaultReply, logger: silentLogger, allowedOrigins: ALLOWED });
  const server = startServer({ port: 0, logger: silentLogger, app });
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    const address = server.address();
    assert.equal(address.address, "127.0.0.1");
    const res = await fetch(`http://127.0.0.1:${address.port}/health`);
    assert.equal(res.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("POST /chat 透传前端带来的 request_id", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await postJson(base, { ...VALID_BODY, request_id: "lks-test-1" });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).metadata.request_id, "lks-test-1");
  });
});

test("POST /chat 短时间重复提交同一条消息时复用结果，不重复调用模型", async () => {
  let calls = 0;
  await withApp(
    {
      generateReply: async (args) => {
        calls += 1;
        return defaultReply(args);
      },
    },
    async ({ base }) => {
      const first = await postJson(base, { ...VALID_BODY, session_id: "s1" });
      const second = await postJson(base, { ...VALID_BODY, session_id: "s1" });
      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.deepEqual(await first.json(), await second.json());
      assert.equal(calls, 1, "去重命中时不应再次调用模型");
    },
  );
});

test("POST /chat 不同会话的相同消息不会被去重", async () => {
  let calls = 0;
  await withApp(
    {
      generateReply: async (args) => {
        calls += 1;
        return defaultReply(args);
      },
    },
    async ({ base }) => {
      await postJson(base, { ...VALID_BODY, session_id: "a" });
      await postJson(base, { ...VALID_BODY, session_id: "b" });
      assert.equal(calls, 2);
    },
  );
});

test("POST /chat 超过总时限 → 504，并返回安全文案", async () => {
  await withApp(
    {
      deadlineMs: 20,
      generateReply: () =>
        new Promise((resolve) => {
          // 故意比总时限慢，模拟模型卡住不返回。
          setTimeout(() => resolve(defaultReply({ scene: "chat", messages: [] })), 150);
        }),
    },
    async ({ base }) => {
      const res = await postJson(base, VALID_BODY);
      assert.equal(res.status, 504);
      const json = await res.json();
      assertErrorShape(json, ERROR_CODES.TIMEOUT);
      assert.match(json.error.message, /等待太久/);
    },
  );
});

test("GET /stats 返回本地统计快照，且不暴露密钥", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    await postJson(base, { ...VALID_BODY, session_id: "stats-1" });
    const res = await fetch(`${base}/stats`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.requests.total, 1);
    assert.equal(json.requests.success, 1);
    assert.equal(json.providers.glm, 1);
    assert.equal(json.fallback_levels[1], 1);
    assert.equal(json.tokens.available, false);
    assert.equal(JSON.stringify(json).includes("API_KEY"), false);
  });
});


test("POST /intent：规则高置信度直接返回，不调用模型辅助", async () => {
  let assisted = 0;
  await withApp(
    {
      generateReply: defaultReply,
      intentAssist: async () => {
        assisted += 1;
        return null;
      },
    },
    async ({ base }) => {
      const res = await fetch(`${base}/intent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "帮我创建一个任务：复习高数" }),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.source, "rule");
      assert.equal(json.intent.intent, "task_create");
      assert.equal(json.intent.entities.text, "复习高数");
      assert.equal(assisted, 0);
    },
  );
});

test("POST /intent：低置信度使用模型辅助，且只返回白名单结果", async () => {
  await withApp(
    {
      generateReply: defaultReply,
      intentAssist: async () => ({
        intent: "task_query",
        category: "local_tasks",
        label: "查看任务",
        confidence: 0.82,
        target_module: "local.tasks",
        scene: "task",
        requires_model: false,
        requires_context: false,
        requires_confirmation: false,
        entities: {},
        ambiguous: false,
        unknown: false,
        legacy_intent: "task",
        source: "model",
      }),
    },
    async ({ base }) => {
      const res = await fetch(`${base}/intent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "看看那个" }),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.source, "model");
      assert.equal(json.intent.intent, "task_query");
    },
  );
});

test("POST /intent：空文本返回 400，不执行任何功能", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const res = await fetch(`${base}/intent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "   " }),
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assertErrorShape(json, ERROR_CODES.INVALID_REQUEST);
  });
});

test("POST /memory/analyze：返回候选与更新，不写正式记忆", async () => {
  let captured = null;
  await withApp(
    {
      generateReply: defaultReply,
      semanticAnalyzer: async (input) => {
        captured = input;
        return {
          candidates: [
            {
              id: "cand_1",
              category: "learning",
              content: "用户偏好循序渐进的数学讲解。",
              confidence: 0.9,
              source: "semantic_model",
            },
          ],
          updates: [
            {
              id: "upd_1",
              action: "replace",
              target_memory_id: "mem_1",
              old_content: "当前主模型是 Spark。",
              new_content: "当前主模型是 GLM-4-Flash。",
            },
          ],
          warnings: [],
          usage: { available: false },
        };
      },
    },
    async ({ base }) => {
      const res = await fetch(`${base}/memory/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "以后讲数学先给提示",
          recent_messages: [{ role: "user", content: "不要直接给答案" }],
          memories: [{ id: "mem_1", category: "project", content: "当前主模型是 Spark。" }],
        }),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.ok, true);
      assert.equal(json.source, "semantic_model");
      assert.equal(json.candidates.length, 1);
      assert.equal(json.updates[0].target_memory_id, "mem_1");
      assert.equal(captured.text, "以后讲数学先给提示");
      assert.equal(captured.recentMessages.length, 1);
      assert.equal(captured.memories.length, 1);
    },
  );
});

test("generateSemanticAnalyzer：GLM 失败时使用知乎直答兜底", async () => {
  const calls = [];
  const analyzer = createSemanticAnalyzer({
    primary: async () => {
      calls.push("glm");
      throw new Error("glm down");
    },
    secondary: async () => {
      calls.push("zhihu");
      return {
        text: JSON.stringify({
          candidates: [
            {
              category: "learning",
              content: "用户偏好逐步引导的数学讲解。",
              source_text: "一步一步引导我",
              confidence: 0.9,
              relation: "add",
            },
          ],
        }),
      };
    },
  });
  const result = await analyzer({ text: "一步一步引导我", recentMessages: [], memories: [] });
  assert.deepEqual(calls, ["glm", "zhihu"]);
  assert.equal(result.source, "semantic_model");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].category, "learning");
});

test("POST /memory/analyze：模型失败返回可降级结果而不是 500", async () => {
  await withApp(
    {
      generateReply: defaultReply,
      semanticAnalyzer: async () => {
        throw new Error("provider down");
      },
    },
    async ({ base }) => {
      const res = await fetch(`${base}/memory/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "以后尽量详细一点" }),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.ok, false);
      assert.equal(json.code, "SEMANTIC_UNAVAILABLE");
      assert.equal(json.fallback, "local_rule");
    },
  );
});

test("POST /memory/analyze：空文本 400，超长文本 413", async () => {
  await withApp({ generateReply: defaultReply }, async ({ base }) => {
    const empty = await fetch(`${base}/memory/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "   " }),
    });
    assert.equal(empty.status, 400);
    assertErrorShape(await empty.json(), ERROR_CODES.INVALID_REQUEST);

    const long = await fetch(`${base}/memory/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "字".repeat(1001) }),
    });
    assert.equal(long.status, 413);
  });
});

test("POST /learn：正常返回结构化结果与真实 provider", async () => {
  const learningGenerator = async ({ request }) => ({
    provider: "glm",
    fallback_level: 1,
    duration_ms: 12,
    warnings: [],
    result: { title: request.topic || "讲解", sections: [] },
  });
  await withApp({ generateReply: defaultReply, learningGenerator }, async ({ base }) => {
    const res = await fetch(`${base}/learn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "explain", topic: "矩阵的秩", question: "是什么" }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.action, "explain");
    assert.equal(json.provider, "glm");
    assert.equal(json.fallback_level, 1);
    assert.equal(json.result.title, "矩阵的秩");
    assert.equal(typeof json.request_id, "string");
  });
});

test("POST /learn：空问题 400，模型异常返回可降级结果", async () => {
  await withApp(
    {
      generateReply: defaultReply,
      learningGenerator: async () => {
        throw new Error("boom");
      },
    },
    async ({ base }) => {
      const empty = await fetch(`${base}/learn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "explain" }),
      });
      assert.equal(empty.status, 400);
      assertErrorShape(await empty.json(), ERROR_CODES.INVALID_REQUEST);

      const failed = await fetch(`${base}/learn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "explain", topic: "导数" }),
      });
      assert.equal(failed.status, 200);
      const json = await failed.json();
      assert.equal(json.ok, false);
      assert.equal(json.code, "LEARNING_UNAVAILABLE");
      assert.equal(json.fallback, "local");
    },
  );
});

test("POST /agent/run：立即返回任务快照，GET 可轮询，非法 goal 400", async () => {
  const task = {
    id: "agent_test",
    goal: "搜索知乎 AI",
    kind: "tool_task",
    status: "pending",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    finished_at: null,
    steps: [],
    sources: [],
    reply: "",
    provider: "",
    fallback_level: 0,
    usage: [],
  };
  const agentRuntime = {
    run({ onTaskCreated }) {
      onTaskCreated(task);
      return new Promise(() => {});
    },
    getTask(id) {
      return id === task.id ? task : null;
    },
    cancel(id) {
      if (id !== task.id) return null;
      task.status = "cancelled";
      return task;
    },
    listTasks() { return [task]; },
    pause(id) {
      if (id !== task.id) return null;
      task.status = "paused";
      return task;
    },
    resume(id) {
      if (id !== task.id) return null;
      task.status = "queued";
      return task;
    },
    retry(id) {
      if (id !== task.id) return null;
      task.status = "queued";
      return task;
    },
    listTools() {
      return [{ name: "zhihu_search", permission: "read" }];
    },
  };
  await withApp({ generateReply: defaultReply, agentRuntime }, async ({ base }) => {
    const res = await fetch(`${base}/agent/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "agent", goal: "搜索知乎 AI Agent" }),
    });
    assert.equal(res.status, 202);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.mode, "agent");
    assert.equal(json.task_id, "agent_test");
    assert.equal(json.task.status, "pending");

    const polled = await fetch(`${base}/agent/tasks/agent_test`);
    assert.equal(polled.status, 200);
    assert.equal((await polled.json()).task.goal, "搜索知乎 AI");

    const cancelled = await fetch(`${base}/agent/tasks/agent_test/cancel`, { method: "POST" });
    assert.equal(cancelled.status, 200);
    assert.equal((await cancelled.json()).task.status, "cancelled");

    const listed = await fetch(`${base}/agent/tasks`);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).tasks.length, 1);

    const paused = await fetch(`${base}/agent/tasks/agent_test/pause`, { method: "POST" });
    assert.equal((await paused.json()).task.status, "paused");
    const resumed = await fetch(`${base}/agent/tasks/agent_test/resume`, { method: "POST" });
    assert.equal((await resumed.json()).task.status, "queued");
    const retried = await fetch(`${base}/agent/tasks/agent_test/retry`, { method: "POST" });
    assert.equal((await retried.json()).task.status, "queued");

    const missing = await fetch(`${base}/agent/tasks/nope`);
    assert.equal(missing.status, 404);

    const empty = await fetch(`${base}/agent/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goal: "   " }),
    });
    assert.equal(empty.status, 400);
    assertErrorShape(await empty.json(), ERROR_CODES.INVALID_REQUEST);

    const wrongMode = await fetch(`${base}/agent/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "chat", goal: "搜索知乎 AI Agent" }),
    });
    assert.equal(wrongMode.status, 409);
    assertErrorShape(await wrongMode.json(), ERROR_CODES.MODE_MISMATCH);
  });
});

test("POST /chat：只接受 chat 模式，默认安全走 chat", async () => {
  await withApp({ generateReply: async (args) => defaultReply(args) }, async ({ base }) => {
    const normal = await postJson(base, { ...VALID_BODY, mode: "chat" });
    assert.equal(normal.status, 200);
    assert.equal((await normal.json()).mode, "chat");

    const legacy = await postJson(base, { ...VALID_BODY });
    assert.equal(legacy.status, 200);

    const agent = await postJson(base, { ...VALID_BODY, mode: "agent" });
    assert.equal(agent.status, 409);
    assertErrorShape(await agent.json(), ERROR_CODES.MODE_MISMATCH);

    const invalid = await postJson(base, { ...VALID_BODY, mode: "unknown" });
    assert.equal(invalid.status, 400);
    assertErrorShape(await invalid.json(), ERROR_CODES.INVALID_REQUEST);
  });
});

test("GET /agent/tools：只读工具清单", async () => {
  const agentRuntime = {
    run() { return Promise.resolve({}); },
    getTask() { return null; },
    cancel() { return null; },
    listTools() { return [{ name: "zhihu_search", permission: "read" }]; },
  };
  await withApp({ generateReply: defaultReply, agentRuntime }, async ({ base }) => {
    const res = await fetch(`${base}/agent/tools`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.tools[0].name, "zhihu_search");
  });
});

// ---- 阶段二十三：模型管理接口（Mock ModelCenter，不访问真实供应商） ----
function fakeModelCenter() {
  const state = {
    defaultId: "glm",
    models: [{ id: "glm", label: "智谱 GLM", isDefault: true, apiKeyConfigured: true, status: "NOT_TESTED" }],
    creates: [],
    updates: [],
    tests: [],
  };
  return {
    state,
    init() {},
    presets: { custom: { label: "自定义 API" } },
    listModels: () => state.models,
    getDefaultId: () => state.defaultId,
    isCredentialStoreAvailable: () => true,
    getModel: (id) => state.models.find((item) => item.id === id) || null,
    createModel: (body, extra) => {
      state.creates.push({ body, extra });
      const model = { id: body.id || "demo", label: body.label, status: "NOT_TESTED", apiKeyConfigured: true };
      state.models.push(model);
      return model;
    },
    updateModel: (id, body, extra) => {
      state.updates.push({ id, body, extra });
      return { id, label: body.label || id };
    },
    deleteModel: (id) => {
      if (id === "missing") return false;
      return true;
    },
    testModel: async (id) => ({ ok: id !== "bad", status: id === "bad" ? "FAILED" : "CONNECTED", errorCode: id === "bad" ? "INVALID_API_KEY" : null }),
    testDraft: async () => ({ ok: true, status: "CONNECTED", message: "连接成功" }),
    setDefault: (id) => { state.defaultId = id; return state.models; },
    setEnabled: (id, enabled) => ({ id, enabled }),
  };
}

test("GET /models：返回模型列表与默认模型，不返回密钥", async () => {
  const center = fakeModelCenter();
  await withApp({ modelCenter: center }, async ({ base }) => {
    const res = await fetch(`${base}/models`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.data.defaultId, "glm");
    assert.equal(json.data.models.length, 1);
    assert.equal(JSON.stringify(json).includes("sk-"), false);
  });
});

test("POST /models 与 /models/:id/test：配置和测试均走 Mock ModelCenter", async () => {
  const center = fakeModelCenter();
  await withApp({ modelCenter: center }, async ({ base }) => {
    const created = await fetch(`${base}/models`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "demo", label: "Demo", baseUrl: "https://api.example.com/v1", model: "demo-1", apiKey: "sk-secret" }),
    });
    assert.equal(created.status, 201);
    const createdJson = await created.json();
    assert.equal(createdJson.success, true);
    assert.equal(JSON.stringify(createdJson).includes("sk-secret"), false);
    assert.equal(center.state.creates.length, 1);
    assert.equal(center.state.creates[0].extra.apiKey, "sk-secret");

    const tested = await fetch(`${base}/models/demo/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(tested.status, 200);
    const testedJson = await tested.json();
    assert.equal(testedJson.success, true);
    assert.equal(testedJson.data.ok, true);

    const setDefault = await fetch(`${base}/models/demo/default`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(setDefault.status, 200);
    const setDefaultJson = await setDefault.json();
    assert.equal(setDefaultJson.data.defaultId, "demo");
    assert.equal(center.getDefaultId(), "demo");
  });
});

test("模型管理接口：缺少 Key、未知模型与错误形状", async () => {
  const center = fakeModelCenter();
  await withApp({ modelCenter: center }, async ({ base }) => {
    const missing = await fetch(`${base}/models`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Demo", baseUrl: "https://api.example.com/v1", model: "demo-1" }),
    });
    assert.equal(missing.status, 400);
    const missingJson = await missing.json();
    assert.equal(missingJson.success, false);
    assert.equal(missingJson.error.code, "INVALID_API_KEY");

    const unknown = await fetch(`${base}/models/nope`, { method: "GET" });
    assert.equal(unknown.status, 404);
    const unknownJson = await unknown.json();
    assert.equal(unknownJson.success, false);
    assert.equal(unknownJson.error.code, "MODEL_NOT_FOUND");
  });
});

import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createApp } from "../server.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const ALLOWED = ["https://www.zhihu.com"];

function reply({ messages }) {
  return {
    reply: `收到 ${messages.length} 条`,
    pet_state: "idle",
    provider: "glm",
    fallback_level: 1,
  };
}

async function withApp(options, fn) {
  const app = createApp({ logger: silentLogger, allowedOrigins: ALLOWED, ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn({ base: `http://127.0.0.1:${port}` });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function post(base, body) {
  return fetch(`${base}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function fakeManager(overrides = {}) {
  const calls = { prepare: 0, commit: 0 };
  return {
    calls,
    async init() {},
    async prepare(args) {
      calls.prepare += 1;
      return {
        conversationId: args.conversationId,
        currentUser: args.messages[args.messages.length - 1],
        messages: [args.messages[args.messages.length - 1]],
        droppedCount: 7,
        summaryVersion: 2,
        summaryDue: true,
        budget: { estimated: true, contextTokens: 8192, historyBudget: 3000, currentTokens: 20, systemTokens: 900 },
        contextPatch: { rolling_summary: "早期摘要", active_task: "继续学习" },
        ...overrides.prepare,
      };
    },
    async commit(args) {
      calls.commit += 1;
      if (overrides.commitError) throw overrides.commitError;
      return { conversationId: args.conversationId };
    },
    async flushSummary() {},
    async getStatus() {
      return null;
    },
  };
}

test("有 conversation_id 时使用 ContextManager，返回上下文信息并提交本轮", async () => {
  const manager = fakeManager();
  let received = null;
  await withApp(
    {
      contextManager: manager,
      generateReply: async (args) => {
        received = args;
        return reply(args);
      },
    },
    async ({ base }) => {
      const res = await post(base, {
        scene: "chat",
        conversation_id: "conv_server_001",
        messages: [{ role: "user", content: "继续之前的计划" }],
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.conversation_id, "conv_server_001");
      assert.equal(json.context_info.managed, true);
      assert.equal(json.context_info.persisted, true);
      assert.equal(json.context_info.summary_version, 2);
      assert.equal(json.context_info.dropped_messages, 7);
      assert.equal(manager.calls.prepare, 1);
      assert.equal(manager.calls.commit, 1);
      assert.equal(received.context.rolling_summary, "早期摘要");
      assert.equal(received.context.active_task, "继续学习");
    },
  );
});

test("ContextManager 装配失败时回退旧裁剪，不阻断聊天", async () => {
  const manager = fakeManager({ prepare: { __throw: true } });
  manager.prepare = async () => {
    throw new AppError("上下文读取失败", ERROR_CODES.INTERNAL_ERROR);
  };
  let received = null;
  await withApp(
    {
      contextManager: manager,
      generateReply: async (args) => {
        received = args;
        return reply(args);
      },
    },
    async ({ base }) => {
      const res = await post(base, {
        scene: "chat",
        conversation_id: "conv_server_002",
        messages: [{ role: "user", content: "你好" }],
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.context_info, undefined);
      assert.equal(manager.calls.commit, 0);
      assert.equal(received.messages.at(-1).content, "你好");
    },
  );
});

test("当前消息超出预算时返回 413，而不是静默截断", async () => {
  const manager = fakeManager();
  manager.prepare = async () => {
    throw new AppError("当前消息超过模型上下文预算", ERROR_CODES.INVALID_REQUEST, {
      status: 413,
      details: { budget: 3000 },
    });
  };
  await withApp({ contextManager: manager }, async ({ base }) => {
    const res = await post(base, {
      scene: "chat",
      conversation_id: "conv_server_003",
      messages: [{ role: "user", content: "很长" }],
    });
    assert.equal(res.status, 413);
    const json = await res.json();
    assert.equal(json.error.code, "INVALID_REQUEST");
  });
});

test("提交失败仍返回本轮回复，并明确标记未持久化", async () => {
  const manager = fakeManager({ commitError: new Error("disk full") });
  await withApp(
    {
      contextManager: manager,
      generateReply: async (args) => reply(args),
    },
    async ({ base }) => {
      const res = await post(base, {
        scene: "chat",
        conversation_id: "conv_server_004",
        messages: [{ role: "user", content: "你好" }],
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.context_info.persisted, false);
      assert.equal(json.reply.length > 0, true);
    },
  );
});

test("没有 conversation_id 的旧客户端仍走旧路径", async () => {
  let prepared = 0;
  const manager = fakeManager();
  manager.prepare = async () => {
    prepared += 1;
    return null;
  };
  await withApp(
    {
      contextManager: manager,
      generateReply: async (args) => reply(args),
    },
    async ({ base }) => {
      const res = await post(base, {
        scene: "chat",
        messages: [{ role: "user", content: "旧客户端" }],
      });
      assert.equal(res.status, 200);
      assert.equal(prepared, 0);
      const json = await res.json();
      assert.equal(json.context_info, undefined);
    },
  );
});

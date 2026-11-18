/** 阶段二十八 /reading 路由测试（Mock，不调用真实模型）。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { createApp } from "../server.js";

const logger = { info() {}, warn() {}, error() {} };

async function withApp(options, fn) {
  const app = createApp({ logger, allowedOrigins: ["https://www.zhihu.com"], ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function post(base, body) {
  return fetch(`${base}/reading`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const engine = {
  calls: [],
  async analyze(input) {
    this.calls.push(["analyze", input]);
    return { one_sentence: "一句话", model_info: { final_provider: "glm" } };
  },
  async ask(input) {
    this.calls.push(["ask", input]);
    return { answer: "原文回答", sources: [{ chapter: "第一章" }] };
  },
  async study(input) {
    this.calls.push(["study", input]);
    return { knowledge_points: [] };
  },
};

test("/reading analyze 返回结果并保留元数据", async () => {
  engine.calls.length = 0;
  await withApp({ readingEngine: engine }, async (base) => {
    const response = await post(base, {
      action: "analyze",
      title: "文章",
      url: "https://example.com/a",
      content: "这是一段足够长的正文内容。".repeat(20),
      mode: "detailed",
      sections: [{ title: "第一章", char_start: 0, char_end: 100 }],
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.action, "analyze");
    assert.ok(body.request_id);
    assert.equal(body.one_sentence, "一句话");
    assert.equal(engine.calls[0][1].mode, "detailed");
  });
});

test("/reading ask 传递问题与历史", async () => {
  engine.calls.length = 0;
  await withApp({ readingEngine: engine }, async (base) => {
    const response = await post(base, {
      action: "ask",
      content: "正文".repeat(100),
      question: "作者观点是什么？",
      history: [{ role: "user", content: "前一个问题" }],
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).answer, "原文回答");
    assert.equal(engine.calls[0][0], "ask");
    assert.equal(engine.calls[0][1].question, "作者观点是什么？");
    assert.equal(engine.calls[0][1].history.length, 1);
  });
});

test("/reading 拒绝空正文与超长正文", async () => {
  await withApp({ readingEngine: engine }, async (base) => {
    const empty = await post(base, { action: "analyze", content: "" });
    assert.equal(empty.status, 400);
    const tooLong = await post(base, { action: "analyze", content: "x".repeat(60001) });
    assert.equal(tooLong.status, 413);
  });
});

test("/reading 模型失败返回可识别错误", async () => {
  const failing = {
    async analyze() {
      const error = new Error("没有可用模型");
      error.code = "MODEL_UNAVAILABLE";
      throw error;
    },
  };
  await withApp({ readingEngine: failing }, async (base) => {
    const response = await post(base, { action: "analyze", content: "正文".repeat(100) });
    assert.ok(response.status >= 400);
    const body = await response.json();
    assert.ok(body.error && body.error.code);
  });
});

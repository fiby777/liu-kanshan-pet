/** 阶段三十三 /knowledge 路由测试（Mock，不调用真实模型）。 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "../server.js";

const logger = { info() {}, warn() {}, error() {} };
async function withApp(options, fn) {
  const app = createApp({ logger, allowedOrigins: ["https://www.zhihu.com"], ...options });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}
function post(base, path, body) {
  return fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
const engine = {
  calls: [],
  async analyzeContent(input) { this.calls.push(["single", input]); return { kind: "single", summary: { topic: "主题" }, sources: [] }; },
  async compareContents(sources, opts) { this.calls.push(["compare", sources, opts]); return { kind: "compare", comparison: { rows: [] }, sources: [] }; },
  async generateReport(sources, opts) { this.calls.push(["report", sources, opts]); return { kind: "report", summary: "报告", sources: [] }; },
  async analyzeEvidence(sources) { this.calls.push(["evidence", sources]); return { evidence: [], sources: [] }; },
};

test("/knowledge/analyze 返回结构化结果", async () => {
  engine.calls.length = 0;
  await withApp({ knowledgeEngine: engine }, async (base) => {
    const response = await post(base, "/knowledge/analyze", { title: "文章", content: "正文".repeat(50), content_id: "c1" });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.kind, "single");
    assert.equal(engine.calls[0][0], "single");
  });
});

test("/knowledge/compare 保留来源", async () => {
  engine.calls.length = 0;
  await withApp({ knowledgeEngine: engine }, async (base) => {
    const response = await post(base, "/knowledge/compare", {
      question: "哪个更好", sources: [{ content: "回答 A", contentId: "a" }, { content: "回答 B", contentId: "b" }],
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.kind, "compare");
    assert.equal(engine.calls[0][1].length, 2);
  });
});

test("/knowledge/report 和 evidence 路由可用", async () => {
  await withApp({ knowledgeEngine: engine }, async (base) => {
    const report = await post(base, "/knowledge/report", { sources: [{ content: "A" }, { content: "B" }] });
    assert.equal(report.status, 200);
    const ev = await post(base, "/knowledge/evidence", { sources: [{ content: "A" }] });
    assert.equal(ev.status, 200);
  });
});

test("/knowledge 拒绝空正文和超长正文", async () => {
  await withApp({ knowledgeEngine: engine }, async (base) => {
    assert.equal((await post(base, "/knowledge/analyze", { content: "" })).status, 400);
    assert.equal((await post(base, "/knowledge/analyze", { content: "x".repeat(20001) })).status, 400);
    assert.equal((await post(base, "/knowledge/compare", { sources: [] })).status, 400);
  });
});

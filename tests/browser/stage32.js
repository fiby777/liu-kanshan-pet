/* 阶段三十二浏览器测试：知乎发现、搜索/热榜、来源与交给聊天。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");

const OUT = path.join(__dirname, "results-stage32.json");
const RESULTS = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message });
    console.log("FAIL: " + error.message);
  }
}

let api;
let mockAgent;

(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  try {
    await api.goto("https://www.zhihu.com/question/2094390233919926767?case=" + Date.now(), 1800);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1200);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);

    await test("聊天工具栏提供知乎发现入口", async () => {
      assert(await api.evalPage('Boolean(document.getElementById("lks-zhihu-open"))'), "缺少发现按钮");
      await api.click("#lks-zhihu-open");
      await api.waitFor('document.getElementById("lks-zhihu-explore")?.hidden === false', 2500);
    });

    await test("搜索知乎并显示类型、来源与原文链接", async () => {
      await api.setInput("#lks-zhihu-explore .lks-zhihu-input", "AI Agent");
      await api.submit("#lks-zhihu-explore .lks-zhihu-searchrow");
      await api.waitFor(
        'document.querySelectorAll("#lks-zhihu-explore .lks-zhihu-item").length >= 2',
        8000
      );
      const text = await api.evalPage('document.getElementById("lks-zhihu-explore").innerText');
      assert(text.includes("如何看待 AI Agent 的发展"), "缺少回答结果");
      assert(text.includes("构建可持续的阅读系统"), "缺少文章结果");
      assert(text.includes("回答") && text.includes("专栏文章"), "缺少类型");
      assert(text.includes("打开原文") && text.includes("交给刘看山"), "缺少来源/分析操作");
      const requests = mockAgent.requests.filter((item) => item.url.startsWith("/zhihu/search"));
      assert(requests.length >= 1, "未调用 /zhihu/search");
      await api.screenshot(path.join(__dirname, "shots/32-zhihu-search.png"));
    });

    await test("热榜显示排名且可从卡片交给聊天", async () => {
      await api.click('#lks-zhihu-explore [data-tab="hot"]');
      await api.waitFor(
        'document.querySelectorAll("#lks-zhihu-explore .lks-zhihu-item").length >= 2',
        8000
      );
      const text = await api.evalPage('document.getElementById("lks-zhihu-explore").innerText');
      assert(text.includes("AI 会如何改变知识工作"), "缺少热榜内容");
      await api.click("#lks-zhihu-explore .lks-zhihu-item .lks-zhihu-analyze");
      await sleep(200);
      const input = await api.evalPage('document.querySelector(".lks-chat-input")?.value || ""');
      assert(input.includes("知乎摘要") && input.includes("AI 会如何改变知识工作"), "未将内容放入聊天输入框");
      assert(await api.evalPage('document.getElementById("lks-zhihu-explore").hidden'), "分析后未关闭发现面板");
    });

    await test("未授权错误明确显示，不伪装成空结果", async () => {
      mockAgent.setZhihuMode("error");
      await api.click("#lks-zhihu-open");
      await api.click('#lks-zhihu-explore [data-tab="hot"]');
      await api.waitFor(
        'document.querySelector("#lks-zhihu-explore .lks-zhihu-status")?.textContent.includes("未授权")',
        8000
      );
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS }, null, 2));
    await close(api);
    await mockAgent.close();
    console.log("\n" + RESULTS.filter((r) => r.status === "PASS").length + "/" + RESULTS.length + " PASS");
    process.exit(RESULTS.every((r) => r.status === "PASS") ? 0 : 1);
  }
})();

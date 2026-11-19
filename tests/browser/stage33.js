/* 阶段三十三浏览器测试：单篇理解、多观点比较、来源与报告保存。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage33.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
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
    for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://www.zhihu.com/question/1001?case=" + Date.now(), 1600);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1200);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);

    await test("聊天工具栏提供知识分析入口", async () => {
      assert(await api.evalPage('Boolean(document.getElementById("lks-knowledge-open"))'), "缺少知识入口");
      await api.click("#lks-knowledge-open");
      await api.waitFor('document.getElementById("lks-knowledge")?.hidden === false', 2500);
    });

    await test("单篇理解展示观点、证据与来源", async () => {
      await api.click("#lks-knowledge .lks-knowledge-single .lks-knowledge-primary");
      await sleep(2500);
      await api.waitFor('document.querySelector("#lks-knowledge .lks-knowledge-body")?.innerText.includes("阅读系统")', 12000);
      const text = await api.evalPage('document.querySelector("#lks-knowledge .lks-knowledge-body").innerText');
      assert(text.includes("核心观点"), "缺少观点");
      assert(text.includes("回顾"), "缺少观点内容");
      assert(text.includes("证据与分类"), "缺少证据分类");
      assert(text.includes("来源"), "缺少来源");
      assert((await mockAgent.requests.filter((item) => item.url === "/knowledge/analyze").length) >= 1, "未调用 /knowledge/analyze");
      await api.screenshot(path.join(__dirname, "shots/33-knowledge-single.png"));
    });

    await test("多观点比较展示比较表、共识与争议", async () => {
      await api.click("#lks-knowledge [data-ktab=multi]");
      await api.setInput("#lks-knowledge .lks-knowledge-urls", "https://www.zhihu.com/question/1/answer/a1\nhttps://www.zhihu.com/question/1/answer/a2");
      await api.click("#lks-knowledge .lks-knowledge-multi .lks-knowledge-primary");
      await api.waitFor('document.querySelector("#lks-knowledge .lks-knowledge-body")?.innerText.includes("未提供")', 12000);
      const text = await api.evalPage('document.querySelector("#lks-knowledge .lks-knowledge-body").innerText');
      assert(text.includes("观点比较"), "缺少比较表");
      assert(text.includes("共同观点") && text.includes("争议"), "缺少共识/争议");
      assert(text.includes("AI 综合分析"), "缺少 AI 综合分析");
      assert((await mockAgent.requests.filter((item) => item.url === "/knowledge/compare").length) >= 1, "未调用 /knowledge/compare");
      await api.screenshot(path.join(__dirname, "shots/33-knowledge-compare.png"));
    });

    await test("保存报告只存本地且不保存正文/Key", async () => {
      await api.click("#lks-knowledge .lks-knowledge-save");
      await api.waitFor('document.querySelector("#lks-knowledge .lks-knowledge-save")?.textContent.includes("已保存")', 2500);
      const stored = await api.storageGet("knowledgeReports");
      assert(Array.isArray(stored.knowledgeReports) && stored.knowledgeReports.length >= 1, "未保存报告");
      const text = JSON.stringify(stored);
      assert(!/apiKey|Authorization|sk-/.test(text), "报告中出现敏感字段");
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS }, null, 2));
    await close(api);
    await mockAgent.close();
    console.log("\n" + RESULTS.filter((r) => r.status === "PASS").length + "/" + RESULTS.length + " PASS");
    process.exit(RESULTS.every((r) => r.status === "PASS") ? 0 : 1);
  }
})();

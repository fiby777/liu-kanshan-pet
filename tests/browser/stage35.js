/* 阶段三十五浏览器测试：知识空间入口、资产、检索、专题/标签与图谱。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage35.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try { await fn(); RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started }); console.log("PASS (" + (Date.now() - started) + "ms)"); }
  catch (error) { RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message }); console.log("FAIL: " + error.message); }
}

let api; let mockAgent;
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

    await test("知识分析入口可打开个人知识空间", async () => {
      await api.click("#lks-knowledge-open");
      await api.waitFor('document.getElementById("lks-knowledge")?.hidden === false', 2500);
      await api.click("#lks-knowledge-library");
      await api.waitFor('document.getElementById("lks-knowledge-space")?.hidden === false', 3000);
      try { await api.waitFor('document.getElementById("lks-knowledge-space")?.innerText.includes("资产")', 25000); } catch (error) { await api.screenshot(path.join(__dirname, "shots", "tmp35-first-fail.png")); console.log("DEBUG", await api.evalPage('document.getElementById("lks-knowledge-space")?.innerText || ""'), api.consoleErrors, api.exceptions); throw error; }
      const text = await api.evalPage('document.getElementById("lks-knowledge-space")?.innerText || ""');
      assert(text.includes("个人知识空间"), "缺少知识空间标题");
      assert(text.includes("资产"), "缺少统计");
    });

    await test("保存知识资产后立即出现在列表并可查看详情", async () => {
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(1)", "Agent 架构笔记");
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(2)", "分层与工具调用");
      await api.setInput("#lks-knowledge-space .lks-kb-create textarea", "Agent 分为理解、规划、执行与评估四层。");
      await api.click("#lks-knowledge-space .lks-kb-create .lks-kb-primary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")?.innerText.includes("Agent 架构笔记")', 5000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")?.innerText.includes("Agent 架构笔记")', 4000);
      const detail = await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-detail")?.innerText || ""');
      assert(detail.includes("Agent 分为理解"), "详情缺少正文");
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="home"]');
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(1)", "知识图谱笔记");
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(2)", "关系与专题");
      await api.setInput("#lks-knowledge-space .lks-kb-create textarea", "知识图谱把资产与关系组织成网络。");
      await api.click("#lks-knowledge-space .lks-kb-create .lks-kb-primary");
      await api.waitFor('document.querySelectorAll("#lks-knowledge-space .lks-kb-asset").length >= 2', 5000);
      await api.screenshot(path.join(__dirname, "shots", "35-knowledge-home.png"));
    });

    await test("知识检索与无结果状态", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-search input")', 4000);
      await api.setInput("#lks-knowledge-space .lks-kb-search input", "Agent");
      await api.click("#lks-knowledge-space .lks-kb-search .lks-kb-secondary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("找到")', 3000);
      await api.setInput("#lks-knowledge-space .lks-kb-search input", "不存在的知识词");
      await api.click("#lks-knowledge-space .lks-kb-search .lks-kb-secondary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-content")?.innerText.includes("没有匹配")', 3000);
    });

    await test("专题、标签与图谱关系可用", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="topics"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("新建专题")', 2000);
      await api.setInput("#lks-knowledge-space .lks-kb-topics .lks-kb-actions input", "AI Agent");
      await api.click("#lks-knowledge-space .lks-kb-topics .lks-kb-actions .lks-kb-primary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("AI Agent")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="tags"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-tags")?.innerText.includes("新建标签")', 2000);
      await api.setInput("#lks-knowledge-space .lks-kb-tags .lks-kb-actions input", "架构");
      await api.click("#lks-knowledge-space .lks-kb-tags .lks-kb-actions .lks-kb-primary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-tags")?.innerText.includes("架构")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")', 4000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-relate")', 3000);
      await api.click("#lks-knowledge-space .lks-kb-relate .lks-kb-secondary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("关联已建立")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="graph"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-map")', 3000);
      const nodes = await api.evalPage('document.querySelectorAll("#lks-knowledge-space .lks-kb-node").length');
      const edges = await api.evalPage('document.querySelectorAll("#lks-knowledge-space .lks-kb-edge").length');
      assert(nodes >= 2, "图谱节点不足");
      assert(edges >= 1, "图谱缺少关系连线");
      await api.screenshot(path.join(__dirname, "shots", "35-knowledge-space.png"));
    });

    await test("知识可编辑并加入专题与标签", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")', 4000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")', 10000);
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "编辑");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-edit")', 3000);
      await api.setInput("#lks-knowledge-space .lks-kb-edit input", "Agent 架构笔记（已编辑）");
      await api.clickByText("#lks-knowledge-space .lks-kb-edit", "保存修改");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail h3")?.innerText.includes("已编辑")', 4000);
      const selects = await api.evalPage('document.querySelectorAll("#lks-knowledge-space .lks-kb-detail select").length');
      assert(selects >= 4, "缺少专题/标签/关联选择器");
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "加入专题");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("已加入专题")', 3000);
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "添加标签");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("已添加标签")', 3000);
      await api.screenshot(path.join(__dirname, "shots", "35-knowledge-detail.png"));
    });

    await test("删除专题内知识后概览专题计数立即更新", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="topics"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("1 条知识")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")', 4000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")', 10000);
      await api.cdp.send("Page.enable");
      api.cdp.on("Page.javascriptDialogOpening", () => api.cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}));
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "删除");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("知识已删除")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="topics"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("0 条知识")', 3000);
      await api.screenshot(path.join(__dirname, "shots", "35-topic-count-after-delete.png"));
    });
  } catch (error) {
    RESULTS.push({ name: "fatal", status: "FAIL", detail: error.message });
    console.error(error);
  } finally {
    fs.writeFileSync(OUT, JSON.stringify(RESULTS, null, 2));
    await close(api); await mockAgent.close();
    const pass = RESULTS.filter((item) => item.status === "PASS").length;
    console.log(`\nPASS=${pass} FAIL=${RESULTS.length - pass}`);
    process.exitCode = pass === RESULTS.length ? 0 : 1;
  }
})();

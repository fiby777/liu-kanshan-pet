/* 阶段四十七：研究实时状态同步、自动报告与暂停/继续。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage47.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try { await fn(); RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started }); console.log("PASS (" + (Date.now() - started) + "ms)"); }
  catch (error) { RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message }); console.log("FAIL: " + error.message); }
}
async function clickText(selector, text) {
  const ok = await api.evalPage(`(() => { const item = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.includes(${JSON.stringify(text)})); if (!item) return false; item.click(); return true; })()`);
  assert(ok, "找不到文本按钮：" + text);
}
async function openWorkspace() {
  await api.click(".lks-pet");
  await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
  await api.evalPage('document.querySelector(\'[data-primary="explore"]\').click()');
  await api.waitFor('document.getElementById("lks-view-explore")?.hidden === false', 2000);
  await api.click("#lks-explore-workspace");
  await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 3000);
  await sleep(250);
}
const CARD = 'document.getElementById("lks-ws-active-card")';

let api;
let mockAgent;
(async () => {
  mockAgent = await startMockAgentCore({ researchProgressive: true });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  let taskId = "";
  try {
    await api.goto("https://www.zhihu.com/question/4701?stage47=" + Date.now(), 1400);
    await api.waitForPet();
    await api.storageClear();
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1500);
    await api.waitForPet();

    await test("创建研究后立即显示运行状态（不需要刷新）", async () => {
      await openWorkspace();
      await api.evalPage('document.getElementById("lks-ws-research-input").value = "Agent 实时状态同步 测试"');
      await api.click("#lks-ws-start-research");
      await api.waitFor(`${CARD}?.innerText.includes("检索内容")`, 6000);
      const card = await api.evalPage(`${CARD}.innerText`);
      assert(card.includes("Agent 实时状态同步"), "任务标题未显示：" + card.slice(0, 120));
      assert(card.includes("running") || card.includes("检索内容"), "当前步骤未显示运行中");
      taskId = await api.evalPage('document.querySelector(".lks-ws-task-row strong")?.textContent ? "" : ""');
      await api.screenshot(path.join(__dirname, "shots", "47-realtime-running.png"));
    });

    await test("步骤完成与下一步开始会实时推送", async () => {
      const beforeSeq = mockAgent.getResearchSequence();
      assert(beforeSeq > 0, "Mock 未产生事件");
      const advancedAt = Date.now();
      mockAgent.advanceResearch(Array.from(mockAgent.getResearchEvents()).pop().taskId);
      await api.waitFor(`${CARD}?.innerText.includes("步骤完成") || document.querySelectorAll("#lks-ws-active-card .lks-ws-timeline-item[data-tone='ok']").length >= 1`, 5000);
      assert(mockAgent.getResearchSequence() > beforeSeq, "事件序号未增长");
      RESULTS.push({ name: "step_sync_latency", status: "PASS", stepLatencyMs: Date.now() - advancedAt });
      await api.screenshot(path.join(__dirname, "shots", "47-realtime-step.png"));
    });

    await test("暂停与继续：按钮状态与真实任务状态一致", async () => {
      await clickText("#lks-ws-active-card button", "暂停");
      await api.waitFor(`${CARD}?.innerText.includes("已暂停")`, 5000);
      const paused = mockAgent.getResearchEvents().filter((event) => event.eventType === "task_paused").length;
      assert(paused === 1, "暂停事件数量不正确：" + paused);
      await clickText("#lks-ws-active-card button", "继续");
      await api.waitFor(`${CARD}?.innerText.includes("检索内容") || ${CARD}?.innerText.includes("恢复中")`, 5000);
      assert(mockAgent.getResearchEvents().some((event) => event.eventType === "task_resumed"), "缺少恢复事件");
    });

    await test("报告生成后自动展示正文（不刷新页面）", async () => {
      const events = mockAgent.getResearchEvents();
      const id = events[events.length - 1].taskId;
      for (let i = 0; i < 4; i += 1) {
        mockAgent.advanceResearch(id);
        await sleep(400);
      }
      await api.waitFor('document.getElementById("lks-ws-report-detail")?.hidden === false', 8000);
      const detail = await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText || ""');
      assert(detail.includes("测试研究报告") && detail.includes("研究摘要"), "报告正文未展开：" + detail.slice(0, 160));
      assert(await api.evalPage('document.getElementById("lks-ws-report-detail")?.dataset.reportId === ' + JSON.stringify(id)), "详情不是刚完成的任务");
      assert(await api.evalPage('document.body.innerText.includes("研究报告已生成")'), "缺少自动打开提示");
      await api.screenshot(path.join(__dirname, "shots", "47-report-auto-open.png"));
    });

    await test("刷新后从后端恢复真实状态，不靠前端缓存", async () => {
      await api.reload(1500);
      await api.waitForPet();
      await openWorkspace();
      await api.waitFor('document.getElementById("lks-ws-recent-list")?.innerText.includes("Agent 实时状态同步")', 8000);
      const recent = await api.evalPage('document.getElementById("lks-ws-recent-list")?.innerText || ""');
      assert(/已完成|部分完成/.test(recent), "最近任务状态不正确：" + recent.slice(0, 160));
      await api.screenshot(path.join(__dirname, "shots", "47-after-reload.png"));
    });

    await test("没有控制台错误", async () => {
      const errors = api.consoleErrors.filter((item) => !/favicon/i.test(item));
      assert(errors.length === 0, "控制台错误：" + errors.join(" | "));
    });
  } catch (error) {
    RESULTS.push({ name: "fatal", status: "FAIL", detail: error.message });
    console.log("FATAL: " + error.message);
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS }, null, 2));
    const pass = RESULTS.filter((item) => item.status === "PASS").length;
    const fail = RESULTS.filter((item) => item.status !== "PASS").length;
    console.log("\n================ SUMMARY ================");
    for (const item of RESULTS) console.log((item.status === "PASS" ? "PASS  " : "FAIL  ") + item.name + (item.detail ? " :: " + item.detail : ""));
    console.log(`PASS=${pass} FAIL=${fail}`);
    await close(api);
    await mockAgent.close();
    process.exit(fail ? 1 : 0);
  }
})();
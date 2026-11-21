/* 阶段三十八：Agent 多任务列表、真实步骤与控制测试。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage38.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try { await fn(); RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started }); console.log("PASS (" + (Date.now() - started) + "ms)"); }
  catch (error) { RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message }); console.log("FAIL: " + error.message); }
}
async function openAgentTab() {
  await api.click(".lks-pet");
  await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
  await api.evalPage('document.querySelector(\'[data-primary="explore"]\').click()');
  await api.waitFor('document.getElementById("lks-view-explore")?.hidden === false', 2000);
  await api.click("#lks-explore-workspace");
  await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 3000);
  await api.evalPage('document.querySelector(\'#lks-knowledge-workspace [data-tab="agent"]\').click()');
  await api.waitFor('document.querySelector("#lks-ws-agent-list .lks-ws-agent-task")', 3000);
}

let api;
let mockAgent;
(async () => {
  mockAgent = await startMockAgentCore();
  mockAgent.seedAgentTasks([
    { id: "agent_done", goal: "整理 AI Agent 的主要争议", status: "completed" },
    { id: "agent_failed", goal: "读取一篇无法访问的专栏", status: "failed" },
    { id: "agent_running", goal: "研究大学生使用 AI 学习的利弊", status: "running" },
    { id: "agent_cancel", goal: "取消测试中的长任务", status: "running" },
  ]);
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://www.zhihu.com/question/1001?stage38=" + Date.now(), 1400);
    await api.waitForPet();
    await api.storageClear();
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1500);
    await api.waitForPet();

    await test("Agent tab 展示真实多任务、步骤与工具", async () => {
      await openAgentTab();
      const tabs = await api.evalPage('[...document.querySelectorAll("#lks-knowledge-workspace .lks-ws-nav-btn")].map((node) => node.dataset.tab)');
      assert(tabs.includes("agent"), "缺少 Agent 导航：" + JSON.stringify(tabs));
      const count = await api.evalPage('document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task").length');
      assert(count === 4, "任务数量不正确：" + count);
      const text = await api.evalPage('document.getElementById("lks-ws-agent-list").innerText');
      assert(text.includes("已完成") && text.includes("失败") && text.includes("执行中"), "任务状态未展示：" + text);
      assert(text.includes("执行步骤"), "步骤未展示");
      await api.evalPage('document.querySelector("#lks-ws-agent-list details")?.setAttribute("open", "")');
      const dagText = await api.evalPage('document.querySelector("#lks-ws-agent-list details")?.innerText || ""');
      assert(/依赖/.test(dagText), "未展示 DAG 依赖状态：" + dagText.slice(0, 200));
      await api.screenshot(path.join(__dirname, "shots", "38-agent-dag.png"));
      assert(await api.evalPage('document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-step code").length >= 3'), "工具调用未展示");
      await api.screenshot(path.join(__dirname, "shots", "38-agent-tasks.png"));
    });

    await test("暂停、继续与重试调用真实任务控制接口", async () => {
      const running = await api.evalPage(`(() => {
        const card = [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].find((node) => node.dataset.status === "running");
        const btn = card && [...card.querySelectorAll("button")].find((node) => node.textContent === "暂停");
        if (!btn) return false; btn.click(); return true;
      })()`);
      assert(running, "运行任务没有暂停按钮");
      await api.waitFor('(() => [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].some((node) => node.dataset.status === "paused"))()', 4000);
      await api.evalPage(`(() => {
        const card = [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].find((node) => node.dataset.status === "paused");
        const btn = card && [...card.querySelectorAll("button")].find((node) => node.textContent === "继续");
        if (!btn) return false; btn.click(); return true;
      })()`);
      await api.waitFor('(() => [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].some((node) => node.dataset.status === "queued"))()', 4000);
      await api.evalPage(`(() => {
        const card = [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].find((node) => node.dataset.status === "failed");
        const btn = card && [...card.querySelectorAll("button")].find((node) => node.textContent === "重试");
        if (!btn) return false; btn.click(); return true;
      })()`);
      await api.waitFor('(() => [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].filter((node) => node.dataset.status === "queued").length >= 2)()', 4000);
      const statuses = mockAgent.getAgentTasks().map((task) => task.status);
      assert(statuses.includes("queued"), "控制接口未更新任务状态：" + JSON.stringify(statuses));
      await api.screenshot(path.join(__dirname, "shots", "38-agent-controls.png"));
    });


    await test("运行中任务可取消且刷新后保持 cancelled", async () => {
      const clicked = await api.evalPage(`(() => {
        const card = [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].find((node) => node.innerText.includes("取消测试中的长任务"));
        const btn = card && [...card.querySelectorAll("button")].find((node) => node.textContent === "取消");
        if (!btn) return false; btn.click(); return true;
      })()`);
      assert(clicked, "运行任务没有取消按钮");
      await api.waitFor('(() => [...document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task")].some((node) => node.dataset.status === "cancelled"))()', 4000);
      assert(mockAgent.getAgentTasks().find((task) => task.id === "agent_cancel")?.status === "cancelled", "取消未落到后端任务");
      await api.reload(1200);
      await api.waitForPet();
      await openAgentTab();
      const text = await api.evalPage('document.getElementById("lks-ws-agent-list").innerText');
      assert(text.includes("取消测试中的长任务") && text.includes("已取消"), "刷新后取消状态丢失");
    });

    const failed = RESULTS.filter((item) => item.status === "FAIL");
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS, consoleErrors: api.consoleErrors, exceptions: api.exceptions }, null, 2));
    console.log("\n================ SUMMARY ================");
    RESULTS.forEach((item) => console.log(`${item.status}  ${item.name}${item.detail ? " — " + item.detail : ""}`));
    console.log("PASS=" + (RESULTS.length - failed.length) + " FAIL=" + failed.length);
    await close(api);
    if (mockAgent) await mockAgent.close();
    process.exit(failed.length ? 1 : 0);
  } catch (error) {
    console.error("[FATAL]", error);
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS, fatal: error.message }, null, 2));
    if (api) await close(api);
    if (mockAgent) await mockAgent.close();
    process.exit(1);
  }
})();

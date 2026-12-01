/* 阶段四十五：竞赛演示流程排练（Mock Agent Core，验证交互链路，不代表真实模型）。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage45-demo.json");
const RESULTS = [];
const SHOTS = path.join(__dirname, "shots");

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
const stepTimes = [];

async function shot(name) {
  try {
    await api.screenshot(path.join(SHOTS, name));
  } catch {
    // 截图失败不影响断言
  }
}

(async () => {
  mockAgent = await startMockAgentCore();
  mockAgent.seedAgentTasks([
    {
      id: "agent_demo_done",
      goal: "研究 AI Agent 对软件开发模式的影响",
      status: "completed",
      reply: "已整理 2 个来源与 1 条证据。",
      steps: [
        { id: "s1", title: "检索来源", tool: "web_search", status: "completed" },
        { id: "s2", title: "生成报告", tool: "research_report", status: "completed" },
      ],
    },
    { id: "agent_demo_running", goal: "整理 AI Agent 的主要争议", status: "running" },
  ]);
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await api.goto("https://www.zhihu.com/question/4400?stage45=" + Date.now(), 1600);
    await api.waitForPet(15000);

    await test("演示步骤 1-2：启动桌宠并打开主界面（已配置模型不弹引导）", async () => {
      const started = Date.now();
      await api.waitFor('!document.getElementById("lks-firstrun") || document.getElementById("lks-firstrun").hidden === true', 5000);
      await api.click(".lks-pet");
      await api.waitFor('document.getElementById("lks-panel")?.classList.contains("is-open")', 4000);
      const overlayShown = await api.evalPage('document.getElementById("lks-firstrun")?.hidden === false');
      assert(!overlayShown, "已配置用户不应弹配置引导");
      stepTimes.push({ step: "pet+panel", ms: Date.now() - started });
      await shot("45-demo-01-panel.png");
    });

    await test("演示步骤 3：普通聊天返回真实渲染消息", async () => {
      const started = Date.now();
      await api.click("#lks-tab-chat");
      await api.waitFor('document.getElementById("lks-view-chat")?.hidden === false', 3000);
      await sleep(150);
      await api.evalPage(`(() => {
        const input = document.querySelector("#lks-view-chat .lks-chat-input");
        input.value = "帮我用一句话解释什么是 AI Agent。";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`);
      await api.evalPage('document.querySelector("#lks-view-chat .lks-send").click()');
      await api.waitFor('Array.from(document.querySelectorAll("#lks-view-chat .lks-msg--pet .lks-source")).length >= 1', 15000);
      const text = await api.evalPage('document.querySelector("#lks-view-chat").innerText');
      assert(text.length > 5, "聊天消息为空");
      stepTimes.push({ step: "chat", ms: Date.now() - started });
      await shot("45-demo-02-chat.png");
    });

    await test("演示步骤 4-5：对话内进入研究入口并展示 Agent 工作台", async () => {
      const started = Date.now();
      await api.click("#lks-chat-research");
      await api.waitFor('(document.querySelector("#lks-knowledge-workspace")?.getBoundingClientRect().width || 0) > 0', 5000);
      await api.evalPage('document.querySelector(".lks-ws-nav-btn[data-tab=\\"agent\\"]").click()');
      await api.waitFor('!!document.querySelector("#lks-ws-agent-list")', 4000);
      await api.waitFor('document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task").length >= 1', 8000);
      stepTimes.push({ step: "agent_open", ms: Date.now() - started });
      await shot("45-demo-03-agent.png");
    });

    await test("演示步骤 6-7：任务列表展示步骤与状态", async () => {
      const text = await api.evalPage('document.getElementById("lks-ws-agent-list").innerText');
      assert(text.trim().length > 0, "Agent 任务列表为空");
      await api.evalPage('document.querySelector("#lks-ws-agent-list details")?.setAttribute("open", "")');
      await sleep(150);
      const steps = await api.evalPage('document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-step, #lks-ws-agent-list .lks-ws-agent-step-item, #lks-ws-agent-list .lks-ws-agent-step li").length');
      const cardCount = await api.evalPage('document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task").length');
      assert(cardCount >= 1, "Agent 任务卡缺失");
      assert(steps >= 1 || /步骤|step/i.test(text), "缺少步骤信息");
      await shot("45-demo-04-agent-done.png");
    });

    await test("演示步骤 8-9：知识库使用真实统计与列表", async () => {
      await api.evalPage('document.querySelector(".lks-ws-nav-btn[data-tab=\\"kb\\"]").click()');
      await api.waitFor('(document.querySelector("#lks-ws-kb-stats")?.innerText.trim().length || 0) > 0', 6000);
      const stats = await api.evalPage('document.querySelector("#lks-ws-kb-stats").innerText');
      assert(stats.length > 0, "知识库统计为空");
      await shot("45-demo-05-kb.png");
    });

    await test("演示步骤 10：360 宽窗口不横向溢出", async () => {
      await api.cdp.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      const overflow = await api.evalPage(
        '(() => { const el = document.getElementById("lks-knowledge-workspace"); if (!el) return -1; return el.scrollWidth - el.clientWidth; })()'
      );
      assert(overflow <= 2, "工作台横向溢出 " + overflow + "px");
      await shot("45-demo-06-small.png");
      await api.cdp.send("Emulation.clearDeviceMetricsOverride");
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS, stepTimes }, null, 2));
    const pass = RESULTS.filter((item) => item.status === "PASS").length;
    console.log("\n================ SUMMARY ================");
    for (const item of RESULTS) {
      console.log(item.status.padEnd(5) + " " + item.name + (item.detail ? " | " + item.detail : ""));
    }
    console.log("PASS=" + pass + " FAIL=" + (RESULTS.length - pass));
    await close(api);
    await mockAgent.stop?.();
    process.exit(pass === RESULTS.length ? 0 : 1);
  }
})().catch(async (error) => {
  console.error("FATAL", error);
  try {
    await close(api);
    await mockAgent?.stop?.();
  } catch {}
  process.exit(2);
});
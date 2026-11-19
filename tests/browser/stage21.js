/* 阶段二十一测试：Agent 任务启动、真实进度、取消、失败与普通聊天隔离（Mock Agent Core）。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage21.json");
const RESULTS = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(message + "（期望 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual) + "）");
  }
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

async function fresh() {
  await api.goto(ORIGIN + "/question/1002", 1200);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1500);
  await api.waitForPet();
  await sleep(250);
}

async function openChat() {
  const open = await api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
  if (!open) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      2500
    );
  }
  await api.click("#lks-tab-chat");
  await api.waitFor('document.getElementById("lks-view-chat")?.hidden === false', 2000);
  await sleep(150);
}

async function setMode(mode) {
  await api.click(mode === "agent" ? "#lks-mode-agent" : "#lks-mode-chat");
  await api.waitFor(
    `document.querySelector("#lks-mode-${mode}")?.classList.contains("is-active") === true`,
    2500
  );
  await sleep(80);
}

async function send(text) {
  await api.setInput("#lks-view-chat .lks-chat-input", text);
  await api.submit("#lks-view-chat .lks-form");
}

async function badgeState() {
  return api.evalPage(
    'document.querySelector("#lks-agent-progress .lks-agent-badge")?.dataset.state || ""'
  );
}

async function lastPetText() {
  return api.evalPage(`(() => {
    const list = document.querySelectorAll(".lks-msg--pet");
    const last = list[list.length - 1];
    return last ? last.innerText : "";
  })()`);
}

async function agentRequests() {
  return mockAgent.requests.filter((item) => String(item.url || "").startsWith("/agent/"));
}

async function run() {
  mockAgent = await startMockAgentCore({ mode: "glm", agentMode: "ok" });
  api = await launch({ extensionDir: path.resolve(__dirname, "../.."), routes });
  try {
    await test("Agent 启动：真实进度卡、工具步骤与完成回复", async () => {
      await fresh();
      await openChat();
      await setMode("agent");
      const before = (await agentRequests()).length;
      await send("帮我搜索知乎上关于 AI Agent 的讨论并整理学习路线");
      await api.waitFor('!!document.getElementById("lks-agent-progress")', 4000);
      await api.waitFor(
        'document.querySelector("#lks-agent-progress .lks-agent-badge")?.dataset.state === "running"',
        6000
      );
      assert((await agentRequests()).length > before, "应调用 /agent 接口");
      const badge = await badgeState();
      assert(["planning", "running"].includes(badge), "进度应来自任务状态：" + badge);
      const card = await api.evalPage('document.getElementById("lks-agent-progress").innerText');
      assert(card.includes("任务目标") || card.includes("理解"), "应展示步骤");
      await api.evalPage('document.getElementById("lks-agent-progress").scrollIntoView({block:"center"})');
      await sleep(250);
      await api.screenshot("tests/browser/shots/21-agent-progress.png");
      await api.waitFor(
        'document.querySelector("#lks-agent-progress .lks-agent-badge")?.dataset.state === "completed"',
        10000
      );
      const text = await lastPetText();
      assert(text.includes("Mock Agent 已完成"), "应展示 Agent 最终回复：" + text);
      assert(text.includes("Agent · GLM"), "应标记 Agent 链路：" + text);
      const sourceLinks = await api.evalPage('Array.from(document.querySelectorAll(".lks-agent-source")).map(a=>({text:a.textContent,href:a.getAttribute("href"),target:a.getAttribute("target")}))');
      assert(sourceLinks.length === 2, "应展示 2 条来源链接，实际 " + sourceLinks.length);
      assert(sourceLinks.every(s => s.href.startsWith("https://")), "来源必须仅 http(s)");
      await sleep(2200);
      await api.screenshot("tests/browser/shots/21-agent-complete.png");
    });

    await test("取消任务：后端状态变为 cancelled，界面可恢复", async () => {
      await fresh();
      mockAgent.setAgentMode("ok");
      await openChat();
      await setMode("agent");
      await send("帮我搜索知乎上关于 AI Agent 的讨论并整理学习路线");
      await api.waitFor('!!document.getElementById("lks-agent-progress")', 4000);
      await api.waitFor(
        'document.querySelector("#lks-agent-progress .lks-agent-badge")?.dataset.state === "running"',
        6000
      );
      await api.click("#lks-agent-progress .lks-agent-cancel");
      await api.waitFor(
        'document.querySelector("#lks-agent-progress .lks-agent-badge")?.dataset.state === "cancelled"',
        8000
      );
      const text = await lastPetText();
      assert(text.includes("已取消"), "应提示取消：" + text);
    });

    await test("任务失败：显示后端真实错误，不伪造完成", async () => {
      await fresh();
      mockAgent.setAgentMode("fail");
      await openChat();
      await setMode("agent");
      await send("帮我搜索知乎上关于 Agent 的资料");
      await api.waitFor(
        'document.querySelector("#lks-agent-progress .lks-agent-badge")?.dataset.state === "failed"',
        10000
      );
      const card = await api.evalPage('document.getElementById("lks-agent-progress").innerText');
      assert(card.includes("没有检索到有效结果"), "应展示真实错误：" + card);
      const text = await lastPetText();
      assert(text.includes("没有检索到有效结果"), "应追加失败说明：" + text);
      mockAgent.setAgentMode("ok");
    });

    await test("启动失败：不保留伪造进度，提示 Agent 服务异常", async () => {
      await fresh();
      mockAgent.setAgentMode("error");
      await openChat();
      await setMode("agent");
      await send("帮我研究一下 AI Agent 的最新进展");
      await api.waitFor(
        'document.querySelectorAll(".lks-msg--pet.lks-msg--error").length > 0',
        6000
      );
      const text = await lastPetText();
      assert(text.includes("Agent 服务异常"), "应显示启动错误：" + text);
      mockAgent.setAgentMode("ok");
    });

    await test("普通聊天：问候不启动 Agent，仍走 /chat", async () => {
      await fresh();
      mockAgent.setAgentMode("ok");
      const chatBefore = mockAgent.requests.filter((item) => item.url === "/chat").length;
      const agentBefore = (await agentRequests()).length;
      await openChat();
      await setMode("chat");
      await send("你好，今天怎么样？");
      await api.waitFor(
        'document.querySelectorAll(".lks-msg--pet .lks-source").length > 0',
        5000
      );
      const agentCount = (await agentRequests()).length;
      const chatCount = mockAgent.requests.filter((item) => item.url === "/chat").length;
      eq(agentCount, agentBefore, "普通问候不应启动 Agent");
      assert(chatCount > chatBefore, "普通问候应走 /chat");
      assert(!(await api.evalPage('!!document.getElementById("lks-agent-progress")')), "不应出现 Agent 卡");
    });

    await test("九标签与阶段二十 UI 未破坏", async () => {
      const tabs = await api.evalPage('document.querySelectorAll(".lks-tab").length');
      eq(tabs, 9, "应保持 9 个标签");
      const overflow = await api.evalPage(
        'document.querySelector(".lks-tabs").scrollWidth > document.querySelector(".lks-tabs").clientWidth + 2'
      );
      assert(!overflow, "标签栏不应横向溢出");
    });
  } finally {
    await close(api);
    await new Promise((resolve) => mockAgent.server.close(resolve));
    fs.writeFileSync(OUT, JSON.stringify(RESULTS, null, 2));
    const pass = RESULTS.filter((item) => item.status === "PASS").length;
    console.log("\n================ SUMMARY ================");
    RESULTS.forEach((item) => console.log(item.status + "  " + item.name));
    console.log("PASS=" + pass + " FAIL=" + (RESULTS.length - pass));
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

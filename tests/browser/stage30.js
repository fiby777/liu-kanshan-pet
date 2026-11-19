/* 阶段三十：普通聊天 / Agent 双模式、独立入口与上下文隔离。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage30.json");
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

async function fresh() {
  await api.goto(ORIGIN + "/question/1002", 1200);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1500);
  await api.waitForPet();
  await sleep(250);
}

async function openChat() {
  const open = await api.evalPage('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"');
  if (!open) {
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 2500);
  }
  await api.click("#lks-tab-chat");
  await api.waitFor('document.getElementById("lks-view-chat")?.hidden === false', 2000);
  await sleep(120);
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

async function chats() {
  return mockAgent.requests.filter((item) => item.url === "/chat");
}
async function agentRuns() {
  return mockAgent.requests.filter((item) => item.url === "/agent/run");
}
async function lastReply() {
  return api.evalPage(`(() => {
    const rows = document.querySelectorAll(".lks-msg--pet");
    return rows.length ? rows[rows.length - 1].innerText : "";
  })()`);
}

async function run() {
  mockAgent = await startMockAgentCore({ mode: "glm", agentMode: "ok" });
  api = await launch({ extensionDir: path.resolve(__dirname, "../.."), routes });
  try {
    await fresh();
    await openChat();

    await test("模式栏默认普通聊天，切换后视觉与持久化正确", async () => {
      const bar = await api.evalPage('!!document.querySelector(".lks-chat-modes")');
      assert(bar, "缺少模式栏");
      assert(await api.evalPage('document.getElementById("lks-mode-chat").classList.contains("is-active")'), "默认应为普通聊天");
      await setMode("agent");
      assert(await api.evalPage('document.getElementById("lks-mode-agent").getAttribute("aria-pressed") === "true"'), "Agent 模式未选中");
      await sleep(150);
      await api.screenshot(path.join(__dirname, "shots/30-dual-mode.png"));
      const saved = await api.storageGet("chatMode");
      assert(saved.chatMode === "agent", "模式未持久化");
      await api.reload(1200);
      await api.waitForPet();
      await openChat();
      assert(await api.evalPage('document.getElementById("lks-mode-agent").classList.contains("is-active")'), "刷新后模式未恢复");
      await setMode("chat");
    });

    await test("普通聊天请求桌宠操作时不修改数据、不启动 Agent", async () => {
      const taskBefore = await api.storageGet("tasks");
      const chatBefore = (await chats()).length;
      const agentBefore = (await agentRuns()).length;
      await send("帮我创建一个今日任务：复习中值定理。");
      await api.waitFor('document.getElementById("lks-chat-status")?.textContent.includes("回复")', 6000);
      const taskAfter = await api.storageGet("tasks");
      assert(JSON.stringify(taskBefore) === JSON.stringify(taskAfter), "普通聊天修改了任务数据");
      assert((await agentRuns()).length === agentBefore, "普通聊天启动了 Agent");
      assert((await chats()).length === chatBefore, "本地写请求不应进入模型聊天");
      const reply = await lastReply();
      assert(reply.includes("Agent"), "应提示切换 Agent：" + reply);
    });

    await test("普通聊天可讨论功能用法但不执行", async () => {
      await setMode("chat");
      const taskBefore = await api.storageGet("tasks");
      const agentBefore = (await agentRuns()).length;
      await send("怎么创建今日任务？");
      await api.waitFor('document.getElementById("lks-chat-status")?.textContent.includes("回复")', 6000);
      assert(JSON.stringify(await api.storageGet("tasks")) === JSON.stringify(taskBefore), "功能咨询不应修改任务");
      assert((await agentRuns()).length === agentBefore, "功能咨询不应启动 Agent");
    });

    await test("普通聊天问候携带 mode=chat 并保持上下文", async () => {
      await setMode("chat");
      const before = (await chats()).length;
      await send("你好，今天怎么样？");
      await api.waitFor('document.getElementById("lks-chat-status")?.textContent.includes("回复")', 6000);
      await send("那给我讲一个短的笑话。");
      await api.waitFor('document.getElementById("lks-chat-status")?.textContent.includes("回复")', 6000);
      const list = await chats();
      assert(list.length >= before + 2, "普通聊天未调用 /chat");
      const last = list[list.length - 1].body || {};
      assert(last.mode === "chat", "普通聊天缺 mode=chat");
      assert(Array.isArray(last.messages) && last.messages.length >= 2, "普通聊天未携带上下文");
      assert((await agentRuns()).length === 0, "普通聊天不应启动 Agent");
    });

    await test("Agent 模式使用独立入口、上下文与任务状态", async () => {
      await setMode("agent");
      const chatBefore = (await chats()).length;
      const agentBefore = (await agentRuns()).length;
      await send("帮我搜索知乎上关于 AI Agent 的讨论并整理学习路线");
      await api.waitFor('!!document.getElementById("lks-agent-progress")', 4000);
      const runs = await agentRuns();
      assert(runs.length > agentBefore, "Agent 模式未调用 /agent/run");
      assert(runs[runs.length - 1].body.mode === "agent", "Agent 请求缺 mode=agent");
      await api.waitFor(
        'document.querySelector("#lks-agent-progress .lks-agent-badge")?.dataset.state === "completed"',
        10000
      );
      assert((await chats()).length === chatBefore, "Agent 模式不应调用 /chat");
      const reply = await lastReply();
      assert(reply.includes("Agent ·"), "Agent 回复缺少模式标识：" + reply);
      await api.screenshot(path.join(__dirname, "shots/30-agent-mode.png"));
      const saved = await api.storageGet();
      assert(Array.isArray(saved.agentContext) && saved.agentContext.length >= 2, "Agent 上下文未独立保存");
      const chatContext = Array.isArray(saved.chatContext) ? saved.chatContext : [];
      assert(!chatContext.some((item) => String(item.content).includes("AI Agent")), "Agent 内容污染普通上下文");
      const agentId = saved.agentConversationId;
      const chatId = saved.chatConversationId;
      assert(agentId && chatId && agentId !== chatId, "两种模式应使用不同会话");
    });

    await test("切换模式保留展示记录，快速切换不重复执行", async () => {
      await setMode("chat");
      const before = await api.evalPage('document.querySelectorAll(".lks-msg").length');
      for (let i = 0; i < 8; i += 1) {
        await api.click(i % 2 ? "#lks-mode-chat" : "#lks-mode-agent");
      }
      await setMode("chat");
      const after = await api.evalPage('document.querySelectorAll(".lks-msg").length');
      assert(after === before, "切换模式丢失聊天记录");
      const runsBefore = (await agentRuns()).length;
      await sleep(300);
      assert((await agentRuns()).length === runsBefore, "切换模式意外触发 Agent");
    });

    await test("旧版无 mode 的聊天记录可兼容读取", async () => {
      await api.storageSet({
        chatDisplay: [
          { role: "user", text: "旧消息", at: new Date().toISOString() },
          { role: "assistant", text: "旧回复", at: new Date().toISOString() },
        ],
        chatContext: [{ role: "user", content: "旧消息" }],
      });
      await api.reload(1200);
      await api.waitForPet();
      await openChat();
      const text = await api.evalPage('document.querySelector("#lks-view-chat .lks-messages").innerText');
      assert(text.includes("旧消息") && text.includes("旧回复"), "旧聊天记录未恢复");
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ stage: 30, results: RESULTS }, null, 2));
    try {
      await close(api);
    } catch (error) {
      console.warn("[teardown] 浏览器关闭异常：" + error.message);
    }
    await mockAgent.close();
  }

  const passed = RESULTS.filter((item) => item.status === "PASS").length;
  console.log("\n" + passed + "/" + RESULTS.length + " PASS");
  process.exitCode = passed === RESULTS.length ? 0 : 1;
  setTimeout(() => process.exit(process.exitCode), 200);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

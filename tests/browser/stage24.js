/* 阶段二十四浏览器测试：对话 ID 持久化、连续对话与清空会话隔离（Mock Agent Core）。 */
"use strict";

const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage24.json");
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
  await sleep(120);
}

async function send(text) {
  await api.setInput("#lks-view-chat .lks-chat-input", text);
  await api.submit("#lks-view-chat .lks-form");
}

async function waitReply(count, timeoutMs = 5000) {
  await api.waitFor(
    'Array.from(document.querySelectorAll(".lks-msg--pet .lks-source")).length >= ' + count,
    timeoutMs
  );
  await sleep(80);
}

async function chatRequests() {
  return mockAgent.requests.filter((request) => request.url === "/chat");
}

async function run() {
  mockAgent = await startMockAgentCore({ mode: "glm" });
  api = await launch();
  for (const [pathname, html] of Object.entries(routes)) {
    api.setRoute(pathname, html);
  }

  await test("连续两轮使用同一 conversation_id", async () => {
    await fresh();
    await openChat();
    await send("第一轮：我在学习高等数学");
    await waitReply(1);
    await send("第二轮：继续刚才的内容");
    await waitReply(2);
    const requests = await chatRequests();
    assert(requests.length === 2, "请求数量异常：" + requests.length);
    const ids = requests.map((request) => request.body.conversation_id);
    assert(ids.every((id) => typeof id === "string" && /^conv_/.test(id)), "conversation_id 缺失：" + JSON.stringify(ids));
    assert(ids[0] === ids[1], "两轮 conversation_id 不一致：" + JSON.stringify(ids));
  });

  await test("刷新后 conversation_id 持久，不被重新生成", async () => {
    const before = (await chatRequests()).at(-1).body.conversation_id;
    const stored = await api.storageGet("chatConversationId");
    assert(stored.chatConversationId === before, "storage 中的 conversation_id 与请求不一致");
    await api.reload(1500);
    await api.waitForPet();
    await openChat();
    await send("第三轮：刷新后继续");
    await waitReply(3);
    const after = (await chatRequests()).at(-1).body.conversation_id;
    assert(after === before, "刷新后 conversation_id 被重新生成：" + before + " -> " + after);
  });

  await test("连续十五轮保持同一会话并保留聊天上下文", async () => {
    await fresh();
    await openChat();
    const startIndex = (await chatRequests()).length;
    for (let index = 1; index <= 15; index += 1) {
      await send("连续对话第 " + index + " 轮：继续学习");
      await waitReply(index);
    }
    const requests = (await chatRequests()).slice(startIndex);
    const ids = new Set(requests.map((request) => request.body.conversation_id));
    assert(requests.length === 15, "请求数量异常：" + requests.length);
    assert(ids.size === 1, "连续对话出现多个 conversation_id：" + Array.from(ids).join(","));
    const context = await api.evalPage(
      'Array.from(document.querySelectorAll(".lks-msg--error .lks-source")).length'
    );
    assert(context === 0, "不应产生额外错误回复");
  });

  await test("清空聊天后生成新的 conversation_id", async () => {
    const before = (await chatRequests()).at(-1).body.conversation_id;
    await api.click("#lks-chat-clear");
    await sleep(120);
    await api.click("#lks-chat-clear");
    await sleep(300);
    await send("清空后的新会话");
    await waitReply(1);
    const after = (await chatRequests()).at(-1).body.conversation_id;
    assert(after !== before, "清空后 conversation_id 没有更新");
    assert(/^conv_/.test(after), "清空后 conversation_id 格式异常");
  });

  await mockAgent.close();
  await close(api);
  const payload = { stage: 24, total: RESULTS.length, pass: RESULTS.filter((item) => item.status === "PASS").length, fail: RESULTS.filter((item) => item.status === "FAIL").length, results: RESULTS };
  require("node:fs").writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log("\n================ SUMMARY ================");
  for (const item of RESULTS) console.log(item.status + "  " + item.name);
  console.log("PASS=" + payload.pass + " FAIL=" + payload.fail);
  if (payload.fail) process.exitCode = 1;
}

run().catch(async (error) => {
  console.error(error);
  try { await close(api); } catch {}
  process.exitCode = 1;
});

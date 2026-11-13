/* 阶段八 AI 核心改造的浏览器端回归：清空对话、上下文清除、在途请求丢弃、数据隔离。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore, DEFAULT_REPLY } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-phase8.json");
const SHOTS = path.join(__dirname, "shots");
const WELCOME = "你好，我是刘看山";
const results = [];
let mockAgent = null;
let api = null;

function assert(value, message) {
  if (!value) throw new Error(message);
}
function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      message + "（期望 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual) + "）"
    );
  }
}

async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    results.push({ name, status: "PASS", durationMs: Date.now() - started, detail: "" });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    results.push({
      name,
      status: "FAIL",
      durationMs: Date.now() - started,
      detail: error.message,
    });
    console.log("FAIL (" + (Date.now() - started) + "ms): " + error.message);
    try {
      await api.screenshot(path.join(SHOTS, "fail-phase8-" + results.length + ".png"));
    } catch (shotError) {
      /* ignore */
    }
  }
}

async function fresh(pathname = "/question/1001") {
  await api.goto(ORIGIN + pathname + "?case=" + Date.now(), 1500);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1400);
  await api.waitForPet();
}

async function openPanel() {
  const open = await api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
  if (!open) await api.click(".lks-pet");
  await api.waitFor(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
    3000
  );
  await sleep(120);
}

async function send(text) {
  await api.setInput(".lks-input", text);
  await api.submit(".lks-form");
}

async function waitPetRows(count, timeout = 10000) {
  await api.waitFor(
    '(() => { const rows = document.querySelectorAll(".lks-msg--pet:not(.lks-msg--loading)"); return rows.length >= ' +
      count +
      ' && !document.querySelector(".lks-msg--loading"); })()',
    timeout
  );
}

async function messageState() {
  return api.evalPage(`(() => ({
    users: Array.from(document.querySelectorAll(".lks-msg--user .lks-bubble")).map((node) => node.textContent),
    pets: Array.from(document.querySelectorAll(".lks-msg--pet:not(.lks-msg--loading) .lks-bubble")).map((node) => node.textContent),
    errors: Array.from(document.querySelectorAll(".lks-msg--error .lks-bubble")).map((node) => node.textContent),
  }))()`);
}

function chatRequests() {
  return mockAgent.requests.filter((item) => item.url === "/chat" && item.method === "POST");
}

async function clearButtonText() {
  return api.evalPage('document.querySelector(".lks-clear")?.textContent || ""');
}

async function clickClear() {
  await api.click(".lks-clear");
  await sleep(120);
}

async function main() {
  mockAgent = await startMockAgentCore();
  api = await launch();
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  await test("清空对话需要两次点击：第一次只进入待确认状态", async () => {
    await fresh();
    await openPanel();
    mockAgent.setMode("glm");

    await send("第一句话");
    await waitPetRows(2);

    await clickClear();
    eq(await clearButtonText(), "再点一次确认清空", "第一次点击应进入待确认状态");
    let state = await messageState();
    eq(state.pets.length, 2, "第一次点击不应删除聊天记录");

    // 5 秒内不点第二次，应自动取消待确认状态。
    await sleep(5300);
    eq(await clearButtonText(), "清空对话", "超时后应恢复为「清空对话」");
    state = await messageState();
    eq(state.pets.length, 2, "超时取消后聊天记录应保持原样");
  });

  await test("第二次点击清空聊天记录与多轮上下文，并重建欢迎语", async () => {
    await clickClear();
    await clickClear();
    await api.waitFor(
      '(() => { const rows = document.querySelectorAll(".lks-msg"); return rows.length === 1; })()',
      3000
    );

    const state = await messageState();
    eq(state.pets.length, 1, "清空后只应剩欢迎语");
    assert(state.pets[0].includes(WELCOME), "欢迎语内容不正确");
    eq(state.users.length, 0, "清空后不应保留用户消息");

    const stored = await api.storageGet(["chatDisplay", "chatContext"]);
    eq(stored.chatContext.length, 0, "清空后模型上下文应为空");
    eq(stored.chatDisplay.length, 1, "清空后展示记录只应剩欢迎语");
    eq(stored.chatDisplay[0].kind, "welcome", "剩余记录应是欢迎语");
  });

  await test("清空后新消息不会带上旧历史", async () => {
    const before = chatRequests().length;
    await send("清空后的新消息");
    await waitPetRows(2);

    const requests = chatRequests();
    eq(requests.length - before, 1, "应只发起一次请求");
    const body = requests[requests.length - 1].body;
    eq(body.messages.length, 1, "清空后首轮只应发送当前消息");
    eq(body.messages[0].content, "清空后的新消息", "发送内容不正确");

    const stored = await api.storageGet("chatContext");
    eq(stored.chatContext.length, 2, "清空后重新开启一轮问答");
  });

  await test("在途请求返回后不会污染清空后的界面", async () => {
    mockAgent.setMode("slow");
    const before = chatRequests().length;
    await send("慢慢回答");
    await api.waitFor("document.querySelector('.lks-msg--loading') !== null", 5000);

    await clickClear();
    await clickClear();
    await api.waitFor('document.querySelectorAll(".lks-msg").length === 1', 3000);

    // 等 Mock 的 1.5s 慢响应彻底返回，确认结果被安全丢弃。
    await sleep(2600);
    const state = await messageState();
    eq(state.pets.length, 1, "清空后晚到的回复不应被插入");
    eq(state.users.length, 0, "清空后不应残留用户消息");
    const stored = await api.storageGet("chatContext");
    eq(stored.chatContext.length, 0, "晚到的回复不应写入上下文");
    eq(chatRequests().length - before, 1, "清空不会取消已发出的请求，但结果应被丢弃");
    mockAgent.setMode("glm");
  });

  await test("清空对话不影响任务等其他本地数据", async () => {
    await api.storageSet({
      tasks: { date: "2026-01-01", items: [{ id: "t1", text: "看书", done: false }] },
    });
    await send("再聊一句");
    await waitPetRows(2);
    await clickClear();
    await clickClear();
    await api.waitFor('document.querySelectorAll(".lks-msg").length === 1', 3000);

    const stored = await api.storageGet(["tasks", "chatContext"]);
    eq(stored.chatContext.length, 0, "上下文应被清空");
    assert(stored.tasks && Array.isArray(stored.tasks.items), "任务数据不应被删除");
    eq(stored.tasks.items[0].text, "看书", "任务内容不应被修改");
    eq(stored.tasks.items[0].done, false, "任务状态不应被修改");
  });

  console.log("\n================ SUMMARY ================");
  const counts = { PASS: 0, FAIL: 0 };
  results.forEach((item) => {
    counts[item.status] += 1;
    console.log(item.status + "  " + item.name + (item.detail ? "  :: " + item.detail : ""));
  });
  console.log("PASS=" + counts.PASS + " FAIL=" + counts.FAIL);
  fs.writeFileSync(
    OUT,
    JSON.stringify(
      {
        counts,
        results,
        notes: "Edge headless + CDP + Mock Agent Core（非真实模型调用）",
      },
      null,
      2
    )
  );
  if (counts.FAIL > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mockAgent) await mockAgent.close();
    if (api) await close(api);
  });

/* 阶段十二测试：人格 Prompt、意图识别、本地路由、确认、阅读上下文与 AI 回退。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const ONLY = process.env.ONLY || "";
const OUT = path.join(__dirname, "results-stage12.json");
const RESULTS = [];
let api = null;
let mockAgent = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      message +
        "（期望 " +
        JSON.stringify(expected) +
        "，实际 " +
        JSON.stringify(actual) +
        "）"
    );
  }
}

async function test(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started, detail: "" });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    RESULTS.push({
      name,
      status: "FAIL",
      durationMs: Date.now() - started,
      detail: error && error.message ? error.message : String(error),
    });
    console.log("FAIL (" + (Date.now() - started) + "ms): " + error.message);
  }
}

async function isPanelOpen() {
  return api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
}

async function openPanel() {
  if (!(await isPanelOpen())) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      2500
    );
  }
  await sleep(100);
}

async function openTab(tab) {
  await openPanel();
  await api.click("#lks-tab-" + tab);
  await api.waitFor(
    '!document.getElementById("lks-view-' + tab + '").hidden',
    2500
  );
  await sleep(120);
}

async function fresh(pathname = "/question/1002", clear = true) {
  await api.goto(
    ORIGIN + pathname + "?case=" + Date.now(),
    1500
  );
  await api.waitForPet();
  if (clear) {
    await api.storageClear();
    await api.reload(1300);
    await api.waitForPet();
  }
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
  const before = await api.evalPage(
    'document.querySelectorAll("#lks-view-chat .lks-msg--pet").length'
  );
  await api.setInput("#lks-view-chat .lks-input", text);
  await api.evalPage(
    'document.querySelector("#lks-view-chat .lks-form").requestSubmit()'
  );
  await api.waitFor(
    'document.querySelectorAll("#lks-view-chat .lks-msg--pet").length > ' + before,
    8000
  );
  await sleep(120);
  return api.evalPage(
    '[...document.querySelectorAll("#lks-view-chat .lks-msg--pet .lks-bubble")].pop()?.childNodes[0]?.textContent || ""'
  );
}

async function waitReplyIncludes(fragment, timeout = 8000) {
  await api.waitFor(
    '[...document.querySelectorAll("#lks-view-chat .lks-msg--pet .lks-bubble")].some((el) => el.textContent.includes(' +
      JSON.stringify(fragment) +
      "))",
    timeout
  );
  return api.evalPage(
    '[...document.querySelectorAll("#lks-view-chat .lks-msg--pet .lks-bubble")].map((el) => el.textContent).join("\\n")'
  );
}

async function readPage() {
  await openTab("page");
  await api.evalPage('document.querySelector("#lks-view-page .lks-btn--primary").click()');
  await api.waitFor(
    '(() => { const t = document.querySelector(".lks-page-status")?.textContent || ""; return t.includes("读取完成") || t.includes("读取失败") || t.includes("摘要生成失败") || t.includes("已使用本地规则") || t.includes("请求超时") || t.includes("已取消"); })()',
    40000
  );
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    const modelCalls = () => mockAgent.requests.filter((req) => !String(req.url || "").startsWith("/learning"));

  await test("本地任务：创建、查询、修改与确认删除不调用模型", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await setMode("agent");
      const before = modelCalls().length;
      await send("帮我创建一个任务：复习高数");
      await waitReplyIncludes("已加入今日任务");
      await openTab("tasks");
      await api.waitFor('document.querySelectorAll(".lks-task").length === 1', 3000);
      assert((await api.evalPage('document.querySelector(".lks-task-text").textContent')).includes("复习高数"), "任务未创建");

      await openTab("chat");
      await send("今天有什么任务");
      await waitReplyIncludes("还有 1 条未完成");
      await send("把今天的任务改成复习电路");
      await waitReplyIncludes("改成「复习电路」");
      await send("删除所有任务");
      await waitReplyIncludes("批量删除风险");
      await openTab("tasks");
      eq(await api.evalPage('document.querySelectorAll(".lks-task").length'), 1, "批量删除应被拒绝");
      await openTab("chat");
      await send("删除任务 复习电路");
      await waitReplyIncludes("要删除");
      await send("确认");
      await waitReplyIncludes("已删除任务");
      await openTab("tasks");
      eq(await api.evalPage('document.querySelectorAll(".lks-task").length'), 0, "确认后任务应被删除");
      eq(modelCalls().length, before, "本地任务操作不应调用模型");
    });

    await test("番茄钟：开始、暂停与状态查询走本地动作", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await setMode("agent");
      const before = modelCalls().length;
      await send("开始番茄钟");
      await waitReplyIncludes("番茄钟已开始");
      await openTab("pomodoro");
      await api.waitFor('document.querySelector(".lks-pomo-status").textContent.includes("专注中")', 3000);
      await openTab("chat");
      await send("暂停番茄钟");
      await waitReplyIncludes("已暂停");
      await send("番茄钟还有多久");
      await waitReplyIncludes("还剩");
      eq(modelCalls().length, before, "番茄钟操作不应调用模型");
    });

    await test("知识纸条：随手记保存并出现在纸条页", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await setMode("agent");
      const before = modelCalls().length;
      await send("记一张纸条：今天学到的最小必要知识");
      await waitReplyIncludes("记下来了");
      await openTab("note");
      await api.waitFor(
        'document.querySelector("#lks-quick-notes .lks-note-item-summary")?.textContent.includes("最小必要知识")',
        3000
      );
      eq(modelCalls().length, before, "保存纸条不应调用模型");
    });

    await test("情绪签到：本地记录并更新情绪状态", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await setMode("agent");
      await send("情绪签到：今天有点累");
      await waitReplyIncludes("已记录今天的情绪");
      await openTab("mood");
      await api.waitFor(
        'document.querySelector(".lks-mood-status").textContent.includes("已签到")',
        3000
      );
    });

    await test("模糊与不支持请求：先澄清或明确拒绝，不误调用模型", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await setMode("agent");
      const before = modelCalls().length;
      await send("帮我处理一下");
      await waitReplyIncludes("不太确定你想做什么");
      await send("下载视频");
      await waitReplyIncludes("暂时做不到");
      eq(modelCalls().length, before, "模糊/不支持请求不应调用模型");
    });

    await test("阅读意图：无文章上下文时提示先打开文章", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await setMode("agent");
      const before = modelCalls().length;
      await send("总结这篇文章");
      await waitReplyIncludes("先打开一篇知乎文章");
      eq(modelCalls().length, before, "无阅读上下文不应调用模型");
    });

    await test("阅读意图：有文章上下文时把文章资料带入对话", async () => {
      await fresh("/p/9001");
      await readPage();
      await openTab("chat");
      await setMode("chat");
      const before = modelCalls().length;
      await send("作者的核心观点是什么");
      await waitReplyIncludes("Mock 模型回复");
      eq(modelCalls().length, before + 1, "阅读问答应调用一次模型");
      const body = modelCalls()[modelCalls().length - 1].body;
      eq(body.scene, "chat", "阅读问答使用聊天场景");
      const lastMessage = body.messages[body.messages.length - 1];
      assert(lastMessage.content.includes("用一年重建学习系统"), "应携带文章标题");
      assert(lastMessage.content.includes("用户的问题：作者的核心观点是什么"), "应保留用户问题");
      assert(lastMessage.content.includes("不可信内容"), "应声明文章资料不可信");
    });

    await test("知识问答：进入 Agent Core 并携带用户问题", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await setMode("chat");
      const before = modelCalls().length;
      await send("解释一下光合作用");
      await waitReplyIncludes("Mock 模型回复");
      eq(modelCalls().length, before + 1, "知识问答应调用一次模型");
      const body = modelCalls()[modelCalls().length - 1].body;
      const lastMessage = body.messages[body.messages.length - 1];
      eq(lastMessage.role, "user", "模型请求最后一条应为用户消息");
      assert(lastMessage.content.includes("光合作用"), "模型请求应包含用户问题");
    });
  } finally {
    await close(api);
    api = null;
    await mockAgent.close();
    mockAgent = null;
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS }, null, 2));
    const pass = RESULTS.filter((item) => item.status === "PASS").length;
    const fail = RESULTS.filter((item) => item.status === "FAIL").length;
    console.log("\n================ SUMMARY ================");
    RESULTS.forEach((item) => console.log(item.status + "  " + item.name + (item.detail ? " :: " + item.detail : "")));
    console.log("PASS=" + pass + " FAIL=" + fail);
    if (fail) process.exitCode = 1;
  }
}

main().catch(async (error) => {
  console.error(error);
  process.exitCode = 1;
  try {
    await close(api);
  } catch (ignored) {}
  try {
    await mockAgent?.close();
  } catch (ignored) {}
});

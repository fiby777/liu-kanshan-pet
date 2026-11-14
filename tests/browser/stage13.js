/* 阶段十三测试：短期上下文、长期记忆候选/确认、记忆管理、注入与关闭。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const ONLY = process.env.ONLY || "";
const OUT = path.join(__dirname, "results-stage13.json");
const RESULTS = [];
let api = null;
let mockAgent = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      message + "（期望 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual) + "）"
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
  await api.waitFor('!document.getElementById("lks-view-' + tab + '").hidden', 2500);
  await sleep(120);
}

async function fresh(pathname = "/question/1002", clear = true) {
  await api.goto(ORIGIN + pathname + "?case=" + Date.now(), 1500);
  await api.waitForPet();
  if (clear) {
    await api.storageClear();
    await api.reload(1300);
    await api.waitForPet();
  }
}

async function send(text) {
  const before = await api.evalPage(
    'document.querySelectorAll("#lks-view-chat .lks-msg--pet").length'
  );
  await api.setInput("#lks-view-chat .lks-input", text);
  await api.evalPage('document.querySelector("#lks-view-chat .lks-form").requestSubmit()');
  await api.waitFor(
    'document.querySelectorAll("#lks-view-chat .lks-msg--pet").length > ' + before,
    10000
  );
  await sleep(150);
}

async function openMemory() {
  await openTab("chat");
  await api.click("#lks-memory-open");
  await api.waitFor('!document.getElementById("lks-memory-center").hidden', 2500);
  await sleep(80);
}

async function memoryCount() {
  return api.evalPage('document.querySelectorAll("#lks-memory-list .lks-memory-item").length');
}

async function addMemory(text, category = "preference") {
  await openMemory();
  await api.setInput("#lks-memory-input", text);
  await api.evalPage(
    'document.getElementById("lks-memory-category").value = ' +
      JSON.stringify(category) +
      '; document.getElementById("lks-memory-category").dispatchEvent(new Event("change", { bubbles: true }));'
  );
  await api.evalPage('document.getElementById("lks-memory-form").requestSubmit()');
  await sleep(150);
}

async function candidateVisible() {
  return api.evalPage('!document.getElementById("lks-memory-candidate").hidden');
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm", memoryMode: "error" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await test("记忆中心：手动新增、编辑、删除、清空与刷新持久化", async () => {
      await fresh("/question/1002");
      await openMemory();
      eq(await memoryCount(), 0, "初始应为空");
      assert(
        await api.evalPage('document.getElementById("lks-memory-empty").hidden === false'),
        "空态应可见"
      );

      await addMemory("用户偏好中文交流", "preference");
      eq(await memoryCount(), 1, "新增后应有 1 条");
      await api.screenshot(path.join(__dirname, "shots", "13-memory-center.png"));
      assert(
        await api.evalPage(
          'document.querySelector("#lks-memory-list .lks-memory-text").textContent.includes("用户偏好中文交流")'
        ),
        "记忆内容应显示"
      );

      await api.evalPage(
        'document.querySelector("#lks-memory-list .lks-memory-item .lks-btn:not(.lks-btn--danger)").click()'
      );
      await sleep(100);
      eq(await api.evalPage('document.getElementById("lks-memory-input").value'), "用户偏好中文交流", "编辑应回填");
      await api.setInput("#lks-memory-input", "用户喜欢详细解释");
      await api.evalPage(
        'const select = document.getElementById("lks-memory-category"); select.value = "learning"; select.dispatchEvent(new Event("change", { bubbles: true }));'
      );
      await api.evalPage('document.getElementById("lks-memory-form").requestSubmit()');
      await sleep(150);
      assert(
        await api.evalPage(
          'document.querySelector("#lks-memory-list .lks-memory-text").textContent.includes("用户喜欢详细解释")'
        ),
        "编辑后内容应更新"
      );
      eq(
        await api.evalPage(
          'document.querySelector("#lks-memory-list .lks-memory-category").textContent.trim()'
        ),
        "学习记忆",
        "编辑后分类应更新"
      );

      await api.setInput("#lks-memory-input", "用户喜欢详细解释");
      await api.evalPage('document.getElementById("lks-memory-form").requestSubmit()');
      await sleep(150);
      eq(await memoryCount(), 1, "相似记忆不应重复保存");
      assert(
        await api.evalPage(
          'document.getElementById("lks-memory-status").textContent.includes("相似")'
        ),
        "重复保存应提示相似记忆"
      );

      await addMemory("正在开发刘看山桌宠", "project");
      eq(await memoryCount(), 2, "应有 2 条");
      await api.evalPage(
        '[...document.querySelectorAll("#lks-memory-list .lks-memory-item")].find((el) => el.textContent.includes("正在开发刘看山桌宠")).querySelector(".lks-btn--danger").click()'
      );
      await sleep(100);
      await api.evalPage(
        '[...document.querySelectorAll("#lks-memory-list .lks-memory-item")].find((el) => el.textContent.includes("正在开发刘看山桌宠")).querySelector(".lks-btn--danger").click()'
      );
      await sleep(150);
      eq(await memoryCount(), 1, "删除后应剩 1 条");

      await api.reload(1400);
      await api.waitForPet();
      await openMemory();
      eq(await memoryCount(), 1, "刷新后记忆应保留");
      assert(
        await api.evalPage(
          'document.querySelector("#lks-memory-list .lks-memory-text").textContent.includes("用户喜欢详细解释")'
        ),
        "刷新后内容应保留"
      );

      await api.evalPage('document.getElementById("lks-memory-clear").click()');
      await sleep(80);
      await api.evalPage('document.getElementById("lks-memory-clear").click()');
      await sleep(150);
      eq(await memoryCount(), 0, "清空后应为空");
    });

    await test("记忆候选：确认保存，拒绝不保存", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await send("记住：我学习时喜欢先看思路再看答案");
      await api.waitFor('!document.getElementById("lks-memory-candidate").hidden', 3000);
      assert(await candidateVisible(), "应出现记忆候选");
      await api.screenshot(path.join(__dirname, "shots", "13-memory-candidate.png"));
      await api.click("#lks-memory-candidate .lks-btn--primary");
      await sleep(150);
      assert(!(await candidateVisible()), "保存后候选应消失");
      eq((await api.storageGet("memories")).memories.length, 1, "应保存 1 条记忆");

      await send("记住：我周末通常去爬山");
      await api.waitFor('!document.getElementById("lks-memory-candidate").hidden', 3000);
      await api.evalPage(
        '[...document.querySelectorAll("#lks-memory-candidate button")].find((el) => el.textContent === "忽略").click()'
      );
      await sleep(150);
      assert(!(await candidateVisible()), "忽略后候选应消失");
      eq((await api.storageGet("memories")).memories.length, 1, "拒绝后不应保存");
    });

    await test("记忆安全：敏感信息与“不要记住”不生成候选", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      await send("记住我的银行卡密码是 123456");
      await sleep(200);
      assert(!(await candidateVisible()), "敏感信息不应生成候选");
      await send("不要记住：我的家庭住址是某个小区");
      await sleep(200);
      assert(!(await candidateVisible()), "明确拒绝不应生成候选");
      const stored = await api.storageGet("memories");
      eq(stored.memories ? stored.memories.length : 0, 0, "不应写入长期记忆");
    });

    await test("记忆注入：相关记忆进入 /chat，关闭调用后不再注入", async () => {
      await fresh("/question/1002");
      await addMemory("用户正在学习高等数学，喜欢先看思路。", "learning");
      await api.evalPage('document.querySelector("#lks-memory-center .lks-memory-close").click()');
      await openTab("chat");
      await send("我在学什么？");
      const chatCalls = mockAgent.requests.filter((item) => item.url === "/chat");
      const last = chatCalls[chatCalls.length - 1];
      const storedMemories = (await api.storageGet("memories")).memories || [];
      assert(
        last && Array.isArray(last.body.memories) && last.body.memories.length >= 1,
        "应注入记忆：calls=" +
          chatCalls.length +
          " stored=" +
          storedMemories.length +
          " body=" +
          JSON.stringify(last && last.body)
      );
      assert(
        last.body.memories.some((item) => String(item.content).includes("高等数学")),
        "应注入相关记忆内容"
      );

      await openMemory();
      await api.evalPage(
        'const toggle = document.getElementById("lks-memory-use"); toggle.checked = false; toggle.dispatchEvent(new Event("change", { bubbles: true }));'
      );
      await sleep(120);
      await api.evalPage('document.querySelector("#lks-memory-center .lks-memory-close").click()');
      const before = mockAgent.requests.filter((item) => item.url === "/chat").length;
      await send("我在学什么？");
      const after = mockAgent.requests.filter((item) => item.url === "/chat").length;
      const call = mockAgent.requests.filter((item) => item.url === "/chat")[after - 1];
      assert(after === before + 1, "关闭调用后仍应正常聊天");
      assert(!call.body.memories || call.body.memories.length === 0, "关闭后不应注入记忆");
    });

    await test("记忆开关：关闭自动记忆后不再生成候选", async () => {
      await fresh("/question/1002");
      await openMemory();
      await api.evalPage(
        'const toggle = document.getElementById("lks-memory-auto"); toggle.checked = false; toggle.dispatchEvent(new Event("change", { bubbles: true }));'
      );
      await sleep(120);
      await api.evalPage('document.querySelector("#lks-memory-center .lks-memory-close").click()');
      await openTab("chat");
      await send("记住：我通常晚上学习");
      await sleep(200);
      assert(!(await candidateVisible()), "关闭自动记忆后不应生成候选");
      eq((await api.storageGet("memoryCandidates")).memoryCandidates.length, 0, "候选存储应为空");
      eq((await api.storageGet("memorySettings")).memorySettings.autoCapture, false, "开关状态应持久化");
    });

    await test("短期上下文：较长对话生成摘要，清空对话不删除长期记忆", async () => {
      await fresh("/question/1002");
      await addMemory("用户偏好分步骤讲解", "preference");
      await api.evalPage('document.querySelector("#lks-memory-center .lks-memory-close").click()');
      await openTab("chat");
      for (let index = 0; index < 7; index += 1) {
        await send("继续讲第 " + (index + 1) + " 步");
      }
      const summary = (await api.storageGet("chatSummary")).chatSummary || "";
      assert(summary.length > 0, "较长对话应生成短期摘要");
      assert(summary.length <= 600, "摘要不应超过 600 字");

      await send("继续讲下一步");
      const lastChat = mockAgent.requests.filter((item) => item.url === "/chat").pop();
      assert(lastChat, "应捕获到 /chat 请求");
      assert(
        String(lastChat.body.context_summary || "").length > 0,
        "后续 /chat 请求应携带短期摘要"
      );

      await api.evalPage('document.getElementById("lks-chat-clear").click()');
      await sleep(80);
      await api.evalPage('document.getElementById("lks-chat-clear").click()');
      await sleep(250);
      eq((await api.storageGet("chatSummary")).chatSummary || "", "", "清空对话应清空摘要");
      eq((await api.storageGet("memories")).memories.length, 1, "清空对话不应删除长期记忆");
    });
  } finally {
    fs.writeFileSync(
      OUT,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          results: RESULTS,
          counts: {
            PASS: RESULTS.filter((item) => item.status === "PASS").length,
            FAIL: RESULTS.filter((item) => item.status === "FAIL").length,
            BLOCKED: RESULTS.filter((item) => item.status === "BLOCKED").length,
          },
        },
        null,
        2
      )
    );
    await close(api);
    await mockAgent.close();
  }

  const failed = RESULTS.filter((item) => item.status !== "PASS");
  console.log("\n================ SUMMARY ================");
  RESULTS.forEach((item) => console.log(item.status + "  " + item.name));
  console.log(
    "PASS=" +
      RESULTS.filter((item) => item.status === "PASS").length +
      " FAIL=" +
      failed.length
  );
  if (failed.length) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(error);
  try {
    await close(api);
  } catch (_) {}
  try {
    await mockAgent.close();
  } catch (_) {}
  process.exitCode = 1;
});

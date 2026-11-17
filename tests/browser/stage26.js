/* 阶段二十六浏览器测试：模型调度 UI、聊天调度信息、记忆个性化与批量操作。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage26.json");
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

async function openPanel() {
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
}

async function openCenter() {
  await openPanel();
  await api.click("#lks-model-open");
  await api.waitFor('!document.getElementById("lks-model-center").hidden', 3000);
  await api.waitFor('!document.getElementById("lks-model-routing").hidden', 3000);
  await sleep(100);
}

async function closeCenter() {
  const visible = await api.evalPage('!document.getElementById("lks-model-center").hidden');
  if (visible) await api.click("#lks-model-center .lks-model-close");
  await sleep(100);
}

async function openMemoryCenter() {
  await openPanel();
  await api.click("#lks-memory-open");
  await api.waitFor('!document.getElementById("lks-memory-center").hidden', 2500);
  await sleep(100);
}

async function setRouting(mode, manualId = "", allowFallback = true) {
  const changed = await api.evalPage(`(() => {
    const mode = document.getElementById("lks-routing-mode");
    if (!mode) return false;
    mode.value = ${JSON.stringify(mode)};
    mode.dispatchEvent(new Event("change", { bubbles: true }));
    const manual = document.getElementById("lks-routing-manual");
    if (manual) {
      manual.value = ${JSON.stringify(manualId)};
      manual.dispatchEvent(new Event("change", { bubbles: true }));
      if (manual.disabled) return false;
    }
    const fallback = document.getElementById("lks-routing-fallback");
    if (fallback) {
      fallback.checked = ${allowFallback ? "true" : "false"};
      fallback.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  })()`);
  assert(changed, "无法填写调度表单");
  await sleep(100);
  await api.click('[data-role="save-routing"]');
  await api.waitFor('document.getElementById("lks-routing-status")?.textContent.includes("已保存")', 3000);
}

async function sendChat(text) {
  await api.click("#lks-tab-chat");
  await api.setInput(".lks-chat-input", text);
  await api.submit(".lks-form");
  await api.waitFor(
    'document.querySelectorAll(".lks-msg--pet .lks-bubble").length >= 1 && document.getElementById("lks-chat-status")?.textContent.includes("回复")',
    10000
  );
  await sleep(300);
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await api.goto(ORIGIN + "/question/1002?case=" + Date.now(), 1500);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1500);
    await api.waitForPet();

    await test("模型中心显示调度模式与三种模式", async () => {
      await openCenter();
      const text = await api.evalPage('document.getElementById("lks-model-routing").innerText');
      assert(text.includes("智能调度"), "缺少调度设置区域");
      const modes = await api.evalPage(
        '[...document.querySelectorAll("#lks-routing-mode option")].map((item) => item.value)'
      );
      assert(JSON.stringify(modes) === JSON.stringify(["default", "auto", "manual"]), "调度模式不完整");
      const selected = await api.evalPage('document.getElementById("lks-routing-mode").value');
      assert(selected === "default", "初始调度模式应为默认");
    });

    await test("手动调度保存并在重开后保持", async () => {
      await setRouting("manual", "glm", false);
      await closeCenter();
      await openCenter();
      const mode = await api.evalPage('document.getElementById("lks-routing-mode").value');
      const manual = await api.evalPage('document.getElementById("lks-routing-manual").value');
      const fallback = await api.evalPage('document.getElementById("lks-routing-fallback").checked');
      assert(mode === "manual", "重开后调度模式未保持");
      assert(manual === "glm", "重开后手动模型未保持");
      assert(fallback === false, "重开后降级开关未保持");
      await api.evalPage(
        '(() => { const el = document.getElementById("lks-model-routing"); if (el) el.scrollIntoView({ block: "center" }); return true; })()'
      );
      await sleep(150);
      await api.screenshot(path.join(__dirname, "shots/26-model-routing.png"));
    });

    await test("聊天显示实际调度信息且不伪造来源", async () => {
      await closeCenter();
      await sendChat("你好，测试调度信息");
      const note = await api.evalPage(
        'document.querySelector(".lks-msg--pet .lks-model-note")?.innerText || ""'
      );
      assert(note.includes("手动"), "聊天卡片缺少手动调度说明: " + note);
      assert(note.includes("普通聊天"), "聊天卡片缺少任务类型: " + note);
      assert(note.includes("智谱 GLM"), "聊天卡片缺少实际模型: " + note);
      const source = await api.evalPage(
        'document.querySelector(".lks-msg--pet .lks-source")?.innerText || ""'
      );
      assert(source.includes("GLM"), "原有模型来源标签丢失");
    });

    await test("记忆中心支持个性化开关与风格并持久化", async () => {
      await openMemoryCenter();
      const toggle = await api.evalPage('!!document.getElementById("lks-memory-personalize")');
      const style = await api.evalPage('!!document.getElementById("lks-memory-personal-style")');
      assert(toggle && style, "缺少个性化设置");
      await api.evalPage(`(() => {
        const el = document.getElementById("lks-memory-personal-style");
        el.value = "concise";
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`);
      await sleep(150);
      const stored = await api.storageGet("memorySettings");
      assert(stored.memorySettings.personalStyle === "concise", "个性化风格未持久化");
    });

    await test("添加记忆后可批量删除选中项", async () => {
      await api.setInput("#lks-memory-input", "阶段二十六批量删除测试记忆");
      await api.submit("#lks-memory-form");
      await api.waitFor(
        'document.getElementById("lks-memory-list")?.innerText.includes("阶段二十六批量删除测试记忆")',
        2500
      );
      const checked = await api.evalPage(`(() => {
        const box = document.querySelector(".lks-memory-selectbox");
        if (!box) return false;
        box.checked = true;
        box.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`);
      assert(checked, "缺少批量选择框");
      await api.click("#lks-memory-batch-delete");
      await api.waitFor('document.getElementById("lks-memory-batch-delete")?.textContent.includes("确认")', 2000);
      await api.click("#lks-memory-batch-delete");
      await api.evalPage('(() => { const el = document.getElementById("lks-memory-close"); if (el) el.click(); return true; })()');
    });

    await test("长期记忆可跨新会话检索并进入聊天", async () => {
      await openMemoryCenter();
      await api.setInput("#lks-memory-input", "比较学习方案时请用表格");
      await api.submit("#lks-memory-form");
      await api.waitFor(
        'document.getElementById("lks-memory-list")?.innerText.includes("比较学习方案时请用表格")',
        2500
      );
      await api.click("#lks-memory-close");
      const before = await api.storageGet("chatConversationId");
      await sendChat("比较两个学习方案时，请按我的偏好来。");
      await api.click("#lks-chat-clear");
      await api.click("#lks-chat-clear");
      await api.waitFor('document.getElementById("lks-chat-status")?.textContent.includes("清空")', 2500).catch(() => {});
      const after = await api.storageGet("chatConversationId");
      assert(after.chatConversationId && after.chatConversationId !== before.chatConversationId, "清空后未生成新会话");
      await sendChat("请再次比较两个学习方案。");
      const chats = mockAgent.requests.filter((item) => item.url === "/chat");
      const last = chats[chats.length - 1].body || {};
      assert(last.conversation_id === after.chatConversationId, "新会话 id 未用于请求");
      assert(
        Array.isArray(last.memories) && last.memories.some((item) => String(item.content).includes("比较学习方案时请用表格")),
        "跨会话未携带相关长期记忆"
      );
    });

    await test("调度设置与记忆设置不进入普通聊天 payload 的敏感字段", async () => {
      await sendChat("请再简短回答一次");
      const chatRequests = mockAgent.requests.filter((item) => item.url === "/chat");
      assert(chatRequests.length >= 1, "没有聊天请求");
      const body = chatRequests[chatRequests.length - 1].body || {};
      assert(body.model_mode === "manual", "聊天未携带调度模式");
      assert(body.model_id === "glm", "聊天未携带手动模型");
      assert(!JSON.stringify(body).includes("test-key-123"), "聊天请求泄露 API Key");
      assert(body.memory_settings && body.memory_settings.personalStyle === "concise", "聊天未携带个性化风格");
    });

    await api.click("#lks-memory-open");
    await sleep(250);
    await api.screenshot(path.join(__dirname, "shots/26-memory-personalization.png"));
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ testedAt: new Date().toISOString(), results: RESULTS }, null, 2));
    if (mockAgent) await mockAgent.close();
    if (api) await close(api);
  }

  const failed = RESULTS.filter((item) => item.status === "FAIL");
  console.log("\n" + (RESULTS.length - failed.length) + "/" + RESULTS.length + " PASS");
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

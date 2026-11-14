/* 阶段十三语义记忆专项：模型候选、更新确认、安全降级与幂等。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const ONLY = process.env.ONLY || "";
const OUT = path.join(__dirname, "results-stage13-semantic.json");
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
    12000
  );
  await sleep(120);
}

async function openMemory() {
  await openTab("chat");
  await api.click("#lks-memory-open");
  await api.waitFor('!document.getElementById("lks-memory-center").hidden', 2500);
  await sleep(80);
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
  await sleep(180);
  await api.click("#lks-memory-close");
  await api.waitFor('document.getElementById("lks-memory-center").hidden', 2000);
}

async function analyzeRequests() {
  return mockAgent.requests.filter(
    (item) => item.method === "POST" && item.url === "/memory/analyze"
  );
}

async function waitCandidate() {
  await api.waitFor('!document.getElementById("lks-memory-candidate").hidden', 5000);
}

async function waitUpdate() {
  await api.waitFor('!document.getElementById("lks-memory-update").hidden', 5000);
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm", memoryMode: "ok" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await test("语义提取：含蓄表达生成候选，确认后写入正式记忆", async () => {
      await fresh("/question/1002");
      await openTab("chat");
      const text = "我学习时喜欢一步一步引导，而不是直接给答案";
      await send(text);
      await waitCandidate();
      const candidate = await api.storageGet("memoryCandidates");
      assert(candidate.memoryCandidates.length >= 1, "应存候选");
      assert(
        candidate.memoryCandidates[0].source === "semantic_model",
        "候选来源应为 semantic_model"
      );
      const requests = await analyzeRequests();
      assert(
        requests.some((item) => item.body && item.body.text === text),
        "应把原文发送到 /memory/analyze"
      );
      await api.click("#lks-memory-candidate .lks-btn--primary");
      await sleep(200);
      const state = await api.storageGet("memories");
      assert(
        state.memories.some((item) => item.content.includes("循序渐进")),
        "确认后应写入语义候选内容"
      );
    });

    await test("更新检测：替换候选确认后保留旧内容历史", async () => {
      await fresh("/question/1002");
      await addMemory("当前主模型是 Spark。", "project");
      await openTab("chat");
      await send("我已经换成 GLM-4-Flash 作为主模型了");
      await waitUpdate();
      await api.screenshot(path.join(__dirname, "shots", "13-memory-update.png"));
      const oldText = await api.evalPage(
        'document.querySelector(".lks-memory-update-old .lks-memory-update-text").textContent'
      );
      assert(oldText.includes("Spark"), "应展示旧记忆");
      await api.setInput("#lks-memory-update-input", "当前主模型为 GLM-4.7-Flash。");
      await api.click("#lks-memory-update .lks-btn--primary");
      await sleep(250);
      const state = await api.storageGet("memories");
      const target = state.memories.find((item) => item.content.includes("GLM-4.7-Flash"));
      assert(target, "确认后应使用修改后的内容");
      assert(target.history && target.history.length === 1, "应保留旧内容历史");
      assert(target.history[0].content.includes("Spark"), "历史应保存旧内容");
      const updates = await api.storageGet("memoryUpdates");
      eq(updates.memoryUpdates.length, 0, "确认后更新候选应移除");
      await api.reload(1300);
      await api.waitForPet();
      const saved = await api.storageGet("memories");
      assert(saved.memories.some((item) => item.history && item.history.length === 1), "刷新后历史应保留");
    });

    await test("冲突候选：保持旧记忆后不修改且不再提示", async () => {
      await fresh("/question/1002");
      await addMemory("用户偏好简洁回答。", "preference");
      const state = await api.storageGet("memories");
      const target = state.memories[0];
      mockAgent.setMemoryResponse({
        updates: [
          {
            id: "upd_mock_conflict",
            relation: "conflict",
            target_memory_id: target.id,
            old_content: target.content,
            new_content: "用户偏好详细回答。",
            reason: "新旧偏好存在冲突，等待用户判断",
            confidence: 0.7,
            evidence: ["我现在觉得详细回答更好"],
          },
        ],
      });
      await openTab("chat");
      await send("我现在觉得详细回答更好");
      await waitUpdate();
      const label = await api.evalPage(
        'document.querySelector("#lks-memory-update .lks-btn--primary").textContent'
      );
      assert(label.includes("确认改为新内容"), "冲突候选应要求明确确认");
      await api.click("#lks-memory-update .lks-btn:last-child");
      await sleep(250);
      const after = await api.storageGet("memories");
      eq(after.memories[0].content, "用户偏好简洁回答。", "保持旧记忆时不得修改");
      const updates = await api.storageGet("memoryUpdates");
      eq(updates.memoryUpdates.length, 0, "忽略后应移除更新候选");
      await send("我现在觉得详细回答更好");
      await sleep(600);
      assert(
        await api.evalPage('document.getElementById("lks-memory-update").hidden'),
        "同一表达不应重复提示"
      );
      mockAgent.setMemoryResponse(null);
    });

    await test("模型失败：保留本地规则候选并标记来源", async () => {
      await fresh("/question/1002");
      mockAgent.setMemoryMode("error");
      await openTab("chat");
      await send("记住：我学习时喜欢先看思路再看答案");
      await waitCandidate();
      const candidate = await api.storageGet("memoryCandidates");
      assert(candidate.memoryCandidates.length >= 1, "失败时应生成本地候选");
      eq(candidate.memoryCandidates[0].source, "local_rule", "应标记本地规则来源");
    });

    await test("安全过滤：敏感信息不调用语义分析", async () => {
      await fresh("/question/1002");
      mockAgent.setMemoryMode("ok"
);
      const before = (await analyzeRequests()).length;
      await openTab("chat");
      await send("记住：我的银行卡密码是 123456");
      await sleep(700);
      eq((await analyzeRequests()).length, before, "敏感信息不应触发模型分析");
      assert(
        await api.evalPage('document.getElementById("lks-memory-candidate").hidden'),
        "敏感信息不应生成候选"
      );
    });

    await test("幂等与范围：同文不重复分析，本地任务不触发模型", async () => {
      await fresh("/question/1002");
      mockAgent.setMemoryMode("ok");
      const text = "我平时喜欢一步一步先看例题再看总结";
      await openTab("chat");
      await send(text);
      await waitCandidate();
      const firstCount = (await analyzeRequests()).filter(
        (item) => item.body && item.body.text === text
      ).length;
      eq(firstCount, 1, "同一表达只应分析一次");
      const beforeLocal = (await analyzeRequests()).length;
      await send("帮我创建一个任务：复习高数");
      await sleep(700);
      eq((await analyzeRequests()).length, beforeLocal, "本地任务不应触发记忆模型");
    });
  } finally {
    fs.writeFileSync(
      OUT,
      JSON.stringify({ at: new Date().toISOString(), results: RESULTS }, null, 2)
    );
    await close(api);
    await mockAgent.close();
    const pass = RESULTS.filter((item) => item.status === "PASS").length;
    const fail = RESULTS.filter((item) => item.status === "FAIL").length;
    console.log("\n================ SUMMARY ================");
    RESULTS.forEach((item) => console.log(item.status + "  " + item.name));
    console.log("PASS=" + pass + " FAIL=" + fail);
    if (fail > 0) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

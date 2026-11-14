/* 阶段十五测试：学习助手入口、讲解/练习/整理/计划与本地持久化（Mock Agent Core）。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage15.json");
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
  await api.goto(ORIGIN + "/question/1002?case=" + Date.now(), 1500);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1500);
  await api.waitForPet();
}

async function openLearning() {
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
  await api.click("#lks-tab-learning");
  await api.waitFor('!document.getElementById("lks-view-learning").hidden', 2500);
  await api.waitFor('!!document.querySelector(".lks-learning-question")', 2500);
  await sleep(120);
}

async function setMode(mode) {
  await api.click(`.lks-learning-mode[data-mode="${mode}"]`);
  await sleep(100);
}

async function ask(question, context = "") {
  await api.setInput(".lks-learning-question", question);
  if (context) await api.setInput(".lks-learning-context", context);
  await api.click(".lks-learning-submit");
  await api.waitFor(
    'document.querySelector(".lks-learning-result") && !document.querySelector(".lks-learning-result").hidden',
    8000
  );
  await sleep(150);
}

async function resultText() {
  return api.evalPage('document.querySelector(".lks-learning-result")?.innerText || ""');
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm", memoryMode: "empty" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await test("文本摘要入口：摘要与学习两个入口同时可见", async () => {
      await fresh();
      await api.click(".lks-pet");
      await api.waitFor(
        'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
        2500
      );
      const geometry = await api.evalPage(`(() => {
        const strip = document.querySelector(".lks-tabs");
        const bounds = strip.getBoundingClientRect();
        return {
          clientWidth: strip.clientWidth,
          scrollWidth: strip.scrollWidth,
          tabs: [...document.querySelectorAll(".lks-tabs .lks-tab")].map((tab) => {
            const rect = tab.getBoundingClientRect();
            return {
              id: tab.id,
              label: tab.textContent.trim(),
              visible: rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom
            };
          })
        };
      })()`);
      assert(geometry.tabs.length === 9, "应有 9 个功能标签");
      assert(geometry.scrollWidth <= geometry.clientWidth + 1, "标签栏不应横向溢出");
      assert(geometry.tabs.every((tab) => tab.visible), "9 个入口必须全部直接可见");
      const summaryTab = geometry.tabs.find((tab) => tab.id === "lks-tab-page");
      assert(summaryTab && summaryTab.label === "页面辅助", "页面辅助入口文案不正确");

      await api.click("#lks-tab-page");
      await api.waitFor('!document.getElementById("lks-view-page").hidden', 2500);
      const actions = await api.evalPage(
        'document.querySelectorAll("#lks-view-page .lks-page-actions button").length'
      );
      assert(actions >= 3, "原摘要界面操作按钮未恢复");

      await api.click("#lks-tab-learning");
      await api.waitFor('!document.getElementById("lks-view-learning").hidden', 2500);
      await api.screenshot("tests/browser/shots/15-summary-entry.png");
    });

    await test("学习入口：第 8 个标签、六种方式与讲解结果", async () => {
      await fresh();
      await openLearning();
      const tabs = await api.evalPage('document.querySelectorAll(".lks-tabs .lks-tab").length');
      assert(tabs === 9, "应有 9 个功能标签，实际 " + tabs);
      const modes = await api.evalPage('document.querySelectorAll(".lks-learning-mode").length');
      assert(modes === 6, "应有 6 种学习方式，实际 " + modes);
      await ask("什么是隐函数求导？");
      const text = await resultText();
      assert(text.includes("隐函数求导"), "讲解结果缺少知识点标题");
      assert(text.includes("核心思路"), "讲解结果缺少章节");
      assert(text.includes("GLM 主模型"), "未显示真实 provider 来源");
      const calls = mockAgent.requests.filter((r) => r.url === "/learn");
      assert(calls.length === 1, "应只调用一次 /learn");
      assert(calls[0].body.action === "explain", "action 应为 explain");
      await api.screenshot("tests/browser/shots/15-learning.png");
    });

    await test("循序渐进辅导：只给提示并等待学生", async () => {
      await openLearning();
      await setMode("tutor");
      await api.evalPage("document.querySelector('select[aria-label=\"讲解或辅导方式\"]').value = 'hint'");
      await ask("这道隐函数求导题先给我一个提示");
      const text = await resultText();
      assert(text.includes("轮到你了"), "辅导结果未显示等待学生的问题");
      assert(text.includes("提示"), "辅导结果未显示提示");
      const calls = mockAgent.requests.filter((r) => r.url === "/learn");
      const last = calls[calls.length - 1];
      assert(last.body.action === "tutor", "action 应为 tutor");
      assert(last.body.mode === "hint", "应使用 hint 模式");
    });

    await test("专项练习：生成、提交批改与薄弱点证据", async () => {
      await openLearning();
      await setMode("practice");
      await ask("给我两道隐函数求导练习");
      await api.waitFor('!!document.querySelector(".lks-learning-practice")', 5000);
      const questions = await api.evalPage('document.querySelectorAll(".lks-learning-practice .lks-learning-question").length');
      assert(questions === 2, "应显示两道题，实际 " + questions);
      await api.setInput(".lks-learning-answer", "我先两边求导");
      await api.click('.lks-learning-practice + .lks-learning-submit');
      await api.waitFor(
        'document.querySelector(".lks-learning-result")?.innerText.includes("部分正确")',
        6000
      );
      const text = await resultText();
      assert(text.includes("漏掉"), "未显示错误分析");
      await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-learning-secondary")).find((b) => b.textContent.includes("薄弱点"))?.click()'
      );
      await sleep(150);
      const state = await api.evalExt("window.LiuKanshanLearning.getState()");
      assert(state.weaknesses.length >= 1, "未记录薄弱点证据");
    });

    await test("知识整理：保存笔记与刷新持久化", async () => {
      await openLearning();
      await setMode("organize");
      await ask("整理隐函数求导的核心内容");
      await api.waitFor(
        'Array.from(document.querySelectorAll(".lks-learning-submit")).some((b) => b.textContent.includes("知识卡片"))',
        5000
      );
      const before = await api.evalExt("window.LiuKanshanLearning.getState().notes.length");
      await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-learning-submit")).find((b) => b.textContent.includes("知识卡片"))?.click()'
      );
      await sleep(200);
      const after = await api.evalExt("window.LiuKanshanLearning.getState().notes.length");
      assert(after === before + 1, "保存知识卡片后笔记数量未增加");
      await api.reload(1600);
      await api.waitForPet();
      await openLearning();
      const persisted = await api.evalExt("window.LiuKanshanLearning.getState().notes.length");
      assert(persisted === after, "刷新后知识笔记丢失");
    });

    await test("学习计划：候选任务确认后加入今日任务", async () => {
      await openLearning();
      await setMode("plan");
      await ask("帮我安排今天的高数学习任务");
      await api.waitFor('document.querySelectorAll(".lks-learning-plan-item").length >= 1', 5000);
      const before = await api.evalPage(
        'document.querySelectorAll("#lks-view-tasks .lks-task").length'
      );
      await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-learning-plan-item input[type=checkbox]")).forEach((c) => { c.checked = true; })'
      );
      await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-learning-submit")).find((b) => b.textContent.includes("加入今日任务"))?.click()'
      );
      await sleep(250);
      await api.click("#lks-tab-tasks");
      await api.waitFor('!document.getElementById("lks-view-tasks").hidden', 2500);
      const after = await api.evalPage(
        'document.querySelectorAll("#lks-view-tasks .lks-task").length'
      );
      assert(after === before + 2, "应将两个计划任务加入今日任务，实际 " + after);
      const metadata = await api.evalPage(`(() => {
        const task = window.LiuKanshanStorage ? null : null;
        return document.querySelector("#lks-view-tasks .lks-task")?.innerText || "";
      })()`);
      assert(metadata.includes("复习"), "今日任务未显示计划内容");
    });

    await test("服务失败：显示失败状态且不伪造学习结果", async () => {
      await openLearning();
      await setMode("explain");
      mockAgent.setLearningMode("error");
      await api.setInput(".lks-learning-question", "解释矩阵的秩");
      await api.click(".lks-learning-submit");
      await api.waitFor(
        '(() => { const t = document.querySelector(".lks-learning-status")?.textContent || ""; return (t.includes("失败") || t.includes("异常")); })()',
        8000
      );
      const text = await api.evalPage('document.querySelector(".lks-learning-status").textContent');
      assert(text.includes("失败") || text.includes("异常"), "未显示失败状态");
      const result = await api.evalPage('document.querySelector(".lks-learning-result").hidden');
      assert(result === true, "服务失败时不应展示伪造结果");
      mockAgent.setLearningMode("ok");
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), results: RESULTS }, null, 2));
    if (api) await close(api);
    if (mockAgent) await mockAgent.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

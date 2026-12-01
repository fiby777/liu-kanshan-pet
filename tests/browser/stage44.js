/* 阶段四十四：首次启动模型配置引导（P0）浏览器专项。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage44.json");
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

const OVERLAY_VISIBLE = 'document.getElementById("lks-firstrun") && document.getElementById("lks-firstrun").hidden === false';
const OVERLAY_HIDDEN = '!document.getElementById("lks-firstrun") || document.getElementById("lks-firstrun").hidden === true';

let api;
let mockAgent;

async function openPetPanel() {
  await api.click(".lks-pet");
  await sleep(400);
}

async function closePanelIfOpen() {
  const open = await api.evalPage('document.getElementById("lks-panel")?.classList.contains("is-open") === true');
  if (open) {
    await api.click(".lks-pet");
    await sleep(250);
  }
}

async function setKeyAndSave(key) {
  await api.evalPage(`(() => {
    const input = document.querySelector('#lks-firstrun [data-role="key"]');
    if (!input) return false;
    input.value = ${JSON.stringify(key)};
    return true;
  })()`);
  await api.click('#lks-firstrun [data-role="save"]');
}

(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://www.zhihu.com/question/4400?stage44=" + Date.now(), 1400);
    await api.waitForPet();

    await test("全新用户未配置模型：首次点击桌宠直接进入配置引导", async () => {
      mockAgent.setModelConfigured(false);
      await api.storageClear();
      await api.storageSet({ lks_workspace_onboarded_v1: false });
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await api.waitFor(OVERLAY_VISIBLE, 6000);
      const title = await api.evalPage('document.querySelector("#lks-firstrun [data-role=\'title\']")?.textContent || ""');
      assert(title.includes("连接 AI 大脑") || title.includes("AI 大脑"), "引导标题不正确：" + title);
      const hasKey = await api.evalPage('Boolean(document.querySelector("#lks-firstrun [data-role=\'key\']"))');
      assert(hasKey, "缺少 API Key 输入框");
      const workspaceOpen = await api.evalPage('document.getElementById("lks-knowledge-workspace")?.hidden === false');
      assert(workspaceOpen === false, "不应需要打开知识工作台");
      await api.screenshot(path.join(__dirname, "shots", "44-first-run-unconfigured.png"));
    });

    await test("短 Key 被拦下并给出可操作提示", async () => {
      await setKeyAndSave("123");
      await api.waitFor('document.querySelector("#lks-firstrun [data-role=\'status\']")?.textContent.includes("至少 8")', 3000);
      const stored = await api.storageGet("lks_model_setup_v1");
      assert(!stored || !stored.lks_model_setup_v1 || stored.lks_model_setup_v1.completed !== true, "短 Key 不应被标记完成");
    });

    await test("保存并测试成功后关闭引导并记住完成状态", async () => {
      await setKeyAndSave("sk-stage44-mock-key-1234567890");
      await api.waitFor(OVERLAY_HIDDEN, 12000);
      const raw = await api.storageGet("lks_model_setup_v1");
      const stored = raw ? raw.lks_model_setup_v1 || null : null;
      assert(stored && stored.completed === true, "完成后未写入 completed=true：" + JSON.stringify(stored));
      const hintHidden = await api.evalPage('document.getElementById("lks-firstrun-hintbar")?.hidden !== false');
      assert(hintHidden, "完成后不应再显示提示条");
      await api.screenshot(path.join(__dirname, "shots", "44-first-run-completed.png"));
    });

    await test("完成后刷新页面不会重复弹出引导", async () => {
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await sleep(900);
      const visible = await api.evalPage(OVERLAY_VISIBLE);
      assert(visible === false, "刷新后不应再次弹出引导");
      await closePanelIfOpen();
    });

    await test("选择稍后配置：关闭引导并保留可再次进入的入口", async () => {
      mockAgent.setModelConfigured(false);
      await api.storageClear();
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await api.waitFor(OVERLAY_VISIBLE, 6000);
      await api.click('#lks-firstrun [data-role="skip"]');
      await api.waitFor(OVERLAY_HIDDEN, 3000);
      await api.waitFor('document.getElementById("lks-firstrun-hintbar")?.hidden === false', 3000);
      const label = await api.evalPage('document.querySelector("#lks-firstrun-hintbar [data-role=\'configure\']")?.textContent || ""');
      assert(label.includes("配置"), "提示条按钮应为配置模型：" + label);
      const raw = await api.storageGet("lks_model_setup_v1");
      const stored = raw ? raw.lks_model_setup_v1 || null : null;
      assert(stored && stored.completed === false && stored.skippedAt > 0, "跳过状态未记录：" + JSON.stringify(stored));
      await api.screenshot(path.join(__dirname, "shots", "44-first-run-skipped.png"));
    });

    await test("跳过后再次点击桌宠不再自动弹窗，提示条可手动打开", async () => {
      await closePanelIfOpen();
      await openPetPanel();
      await sleep(900);
      const visible = await api.evalPage(OVERLAY_VISIBLE);
      assert(visible === false, "跳过后不应自动弹出");
      await api.click('#lks-firstrun-hintbar [data-role="configure"]');
      await api.waitFor(OVERLAY_VISIBLE, 3000);
      await api.click('#lks-firstrun [data-role="skip"]');
      await api.waitFor(OVERLAY_HIDDEN, 3000);
    });

    await test("老用户已连接：直接进入桌面，不打扰", async () => {
      mockAgent.setModelConfigured(true);
      mockAgent.setModelStatus("CONNECTED");
      await api.storageClear();
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await sleep(1000);
      const visible = await api.evalPage(OVERLAY_VISIBLE);
      assert(visible === false, "老用户不应看到引导");
      const hint = await api.evalPage('document.getElementById("lks-firstrun-hintbar")?.hidden !== false');
      assert(hint, "老用户不应看到提示条");
      const raw = await api.storageGet("lks_model_setup_v1");
      const stored = raw ? raw.lks_model_setup_v1 || null : null;
      assert(stored && stored.completed === true, "老用户应被静默标记完成：" + JSON.stringify(stored));
      await closePanelIfOpen();
    });

    await test("已配置但未测试：提示条提供测试入口，测试后关闭", async () => {
      mockAgent.setModelConfigured(true);
      mockAgent.setModelStatus("NOT_TESTED");
      await api.storageClear();
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await sleep(1000);
      const autoOpened = await api.evalPage(OVERLAY_VISIBLE);
      assert(autoOpened === false, "未测试状态不应强制弹窗");
      await api.waitFor('document.getElementById("lks-firstrun-hintbar")?.hidden === false', 4000);
      const text = await api.evalPage('document.querySelector("#lks-firstrun-hintbar .lks-firstrun-hintbar-text")?.textContent || ""');
      assert(text.includes("没有测试") || text.includes("测试"), "提示文案不正确：" + text);
      await api.click('#lks-firstrun-hintbar [data-role="configure"]');
      await api.waitFor(OVERLAY_VISIBLE, 3000);
      const keyHidden = await api.evalPage('document.querySelector("#lks-firstrun [data-role=\'key-row\']")?.hidden === true');
      assert(keyHidden, "已有配置时不应要求重新输入 Key");
      const label = await api.evalPage('document.querySelector("#lks-firstrun [data-role=\'save\']")?.textContent || ""');
      assert(label.includes("测试"), "按钮应为测试连接：" + label);
      await api.click('#lks-firstrun [data-role="save"]');
      await api.waitFor(OVERLAY_HIDDEN, 12000);
    });

    await test("上次测试失败：自动进入引导并允许重新测试", async () => {
      mockAgent.setModelConfigured(true);
      mockAgent.setModelStatus("FAILED");
      await api.storageClear();
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await api.waitFor(OVERLAY_VISIBLE, 6000);
      const title = await api.evalPage('document.querySelector("#lks-firstrun [data-role=\'title\']")?.textContent || ""');
      assert(title.includes("需要处理"), "失败态标题不正确：" + title);
      const label = await api.evalPage('document.querySelector("#lks-firstrun [data-role=\'save\']")?.textContent || ""');
      assert(label.includes("重新测试"), "失败态按钮不正确：" + label);
      await api.click('#lks-firstrun [data-role="skip"]');
      await api.waitFor(OVERLAY_HIDDEN, 3000);
    });

    await test("对话内提供深度研究入口并打开工作台 Agent", async () => {
      await api.storageClear();
      mockAgent.setModelConfigured(true);
      mockAgent.setModelStatus("CONNECTED");
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await api.waitFor('document.getElementById("lks-chat-research")', 5000);
      const label = await api.evalPage('document.getElementById("lks-chat-research")?.textContent || ""');
      assert(label.includes("深度研究"), "对话研究入口文案不正确：" + label);
      await api.evalPage('document.getElementById("lks-chat-research").click()');
      await api.waitFor('document.getElementById("lks-knowledge-workspace") && !document.getElementById("lks-knowledge-workspace").hidden', 8000);
      await api.waitFor('document.querySelector(".lks-ws-nav-btn[data-tab=\'agent\']")?.classList.contains("is-active")', 8000);
      assert(await api.evalPage('document.querySelector(".lks-ws-nav-btn[data-tab=\'agent\']").classList.contains("is-active")'), "未打开 Agent 标签");
      await api.evalPage('document.getElementById("lks-knowledge-workspace").hidden = true');
      await api.evalPage('document.body.classList.remove("lks-workspace-open")');
    });

    await test("本地 Agent Core 未连接：给出服务未连接提示而非模型错误", async () => {
      await api.storageClear();
      await mockAgent.close();
      await api.reload(1600);
      await api.waitForPet();
      await openPetPanel();
      await api.waitFor(OVERLAY_VISIBLE, 8000);
      await api.waitFor('document.querySelector("#lks-firstrun [data-role=\'status\']")?.textContent.includes("Agent Core")', 8000);
      const status = await api.evalPage('document.querySelector("#lks-firstrun [data-role=\'status\']")?.textContent || ""');
      assert(status.includes("未连接"), "离线提示不正确：" + status);
      await api.screenshot(path.join(__dirname, "shots", "44-first-run-offline.png"));
    });
  } finally {
    const summary = {
      total: RESULTS.length,
      pass: RESULTS.filter((item) => item.status === "PASS").length,
      fail: RESULTS.filter((item) => item.status === "FAIL").length,
      results: RESULTS,
    };
    console.log("\n================ SUMMARY ================");
    for (const item of RESULTS) {
      console.log(item.status.padEnd(6) + item.name + (item.detail ? " :: " + item.detail : ""));
    }
    console.log("PASS=" + summary.pass + " FAIL=" + summary.fail);
    fs.writeFileSync(OUT, JSON.stringify(summary, null, 2), "utf8");
    try {
      if (mockAgent) await mockAgent.close();
    } catch (error) {
      void error;
    }
    await close(api);
    process.exit(summary.fail > 0 ? 1 : 0);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
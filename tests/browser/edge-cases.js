/* 阶段五异常与兼容性测试：重复注入、快速点击、小窗口、扩展重载、损坏存储。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep, ROOT } = require("./lib");
const { routes } = require("./mock-pages");
const { startMockAgentCore } = require("./mock-agent-core");

const OUT = path.join(__dirname, "results-edge.json");
const SHOTS = path.join(__dirname, "shots");
const results = [];
let mockAgent = null;

function assert(value, message) {
  if (!value) throw new Error(message);
}
function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
  }
}

async function main() {
  mockAgent = await startMockAgentCore();
  const api = await launch();
  let failed = 0;

  async function test(name, fn) {
    const started = Date.now();
    try {
      await fn();
      results.push({ name, status: "PASS", durationMs: Date.now() - started, detail: "" });
      console.log(`\n[TEST] ${name} ... PASS (${Date.now() - started}ms)`);
    } catch (error) {
      failed += 1;
      results.push({
        name,
        status: "FAIL",
        durationMs: Date.now() - started,
        detail: error.message,
      });
      console.log(`\n[TEST] ${name} ... FAIL (${Date.now() - started}ms): ${error.message}`);
      try {
        await api.screenshot(path.join(SHOTS, "fail-edge-" + results.length + ".png"));
      } catch (shotError) {
        /* ignore */
      }
    }
  }

  async function setup(url) {
    for (const [routePath, html] of Object.entries(routes)) api.setRoute(routePath, html);
    await api.goto(url, 1500);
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

  await test("重复注入不会创建第二个桌宠或面板", async () => {
    await setup("https://www.zhihu.com/question/1001");
    await api.waitFor('document.querySelectorAll(".lks-msg").length >= 1', 3000);
    const before = await api.evalPage(`(() => ({
      hosts: document.querySelectorAll("#liu-kanshan-pet").length,
      panels: document.querySelectorAll(".lks-panel").length,
      messages: document.querySelectorAll(".lks-msg").length,
    }))()`);
    eq(before.hosts, 1, "初始桌宠应只有一个");
    eq(before.panels, 1, "初始面板应只有一个");

    const source = fs.readFileSync(path.join(ROOT, "js", "content.js"), "utf8");
    const context = await api.findExtContext();
    await api.cdp.send("Runtime.evaluate", {
      expression: source,
      contextId: context.id,
      returnByValue: true,
      awaitPromise: false,
    });
    await sleep(500);
    const after = await api.evalPage(`(() => ({
      hosts: document.querySelectorAll("#liu-kanshan-pet").length,
      panels: document.querySelectorAll(".lks-panel").length,
      messages: document.querySelectorAll(".lks-msg").length,
    }))()`);
    eq(after.hosts, 1, "重复执行内容脚本后桌宠仍应只有一个");
    eq(after.panels, 1, "重复执行内容脚本后面板仍应只有一个");
    eq(after.messages, before.messages, "重复执行内容脚本不应重复欢迎消息");
    eq(api.consoleErrors.length, 0, "重复注入不应产生控制台错误");
  });

  await test("快速连续点击桌宠不重复创建节点", async () => {
    await setup("https://www.zhihu.com/question/1001");
    for (let index = 0; index < 11; index += 1) {
      await api.evalPage('document.querySelector(".lks-pet").click()');
      await sleep(40);
    }
    await sleep(250);
    const state = await api.evalPage(`(() => ({
      hosts: document.querySelectorAll("#liu-kanshan-pet").length,
      panels: document.querySelectorAll(".lks-panel").length,
      open: document.querySelector(".lks-panel").getAttribute("aria-hidden") === "false",
      messages: document.querySelectorAll(".lks-msg").length,
    }))()`);
    eq(state.hosts, 1, "快速点击后桌宠应只有一个");
    eq(state.panels, 1, "快速点击后面板应只有一个");
    eq(state.open, true, "奇数次点击后应打开");
    eq(state.messages, 1, "快速点击不应重复创建欢迎消息");
  });

  await test("多次开关面板后发送消息不重复", async () => {
    await setup("https://www.zhihu.com/question/1001");
    for (let index = 0; index < 5; index += 1) {
      await openPanel();
      await api.click(".lks-close");
      await sleep(80);
    }
    await openPanel();
    await api.setInput(".lks-input", "你好");
    await api.submit(".lks-form");
    await api.waitFor(
      '(() => { const rows = document.querySelectorAll(".lks-msg--pet:not(.lks-msg--loading)"); return rows.length >= 2 && !document.querySelector(".lks-msg--loading"); })()',
      9000
    );
    const state = await api.evalPage(`(() => ({
      user: document.querySelectorAll(".lks-msg--user").length,
      pet: document.querySelectorAll(".lks-msg--pet").length,
      hosts: document.querySelectorAll("#liu-kanshan-pet").length,
    }))()`);
    eq(state.user, 1, "一条输入应只产生一条用户消息");
    eq(state.pet, 2, "应有欢迎语和一条回复");
    eq(state.hosts, 1, "多次开关后桌宠应只有一个");
  });

  await test("360×640 小窗口面板与桌宠保持在视口内", async () => {
    await setup("https://www.zhihu.com/question/1001");
    await api.cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 640,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await api.reload(1200);
    await api.waitForPet();
    await openPanel();
    await sleep(250);
    const layout = await api.evalPage(`(() => {
      const panel = document.querySelector(".lks-panel").getBoundingClientRect();
      const pet = document.querySelector(".lks-pet").getBoundingClientRect();
      return {
        innerWidth,
        innerHeight,
        panel: { left: panel.left, right: panel.right, top: panel.top, bottom: panel.bottom, width: panel.width, height: panel.height },
        pet: { left: pet.left, right: pet.right, top: pet.top, bottom: pet.bottom },
      };
    })()`);
    eq(layout.innerWidth, 360, "视口宽度应为 360");
    assert(layout.panel.width > 0 && layout.panel.height > 0, "面板应有尺寸");
    assert(layout.panel.left >= -1, "面板左侧不应超出视口");
    assert(layout.panel.right <= 361, "面板右侧不应超出视口");
    assert(layout.panel.top >= -1, "面板顶部不应超出视口");
    assert(layout.panel.bottom <= 641, "面板底部不应超出视口");
    assert(layout.pet.left >= -1 && layout.pet.right <= 361, "桌宠应保持在视口内");
    await api.cdp.send("Emulation.clearDeviceMetricsOverride");
  });

  await test("640×400（200% 等效视口）面板不溢出", async () => {
    await setup("https://www.zhihu.com/question/1001");
    await api.cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 640,
      height: 400,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await api.reload(1200);
    await api.waitForPet();
    await openPanel();
    await sleep(250);
    const layout = await api.evalPage(`(() => {
      const panel = document.querySelector(".lks-panel").getBoundingClientRect();
      return {
        innerWidth,
        innerHeight,
        left: panel.left,
        right: panel.right,
        top: panel.top,
        bottom: panel.bottom,
        height: panel.height,
      };
    })()`);
    eq(layout.innerWidth, 640, "视口宽度应为 640");
    assert(layout.height > 0, "面板应有高度");
    assert(layout.left >= -1 && layout.right <= 641, "面板水平方向不应溢出");
    assert(layout.top >= -1 && layout.bottom <= 401, "面板垂直方向不应溢出");
    await api.cdp.send("Emulation.clearDeviceMetricsOverride");
  });

  await test("扩展重新加载后页面仍可恢复桌宠", async () => {
    await setup("https://www.zhihu.com/question/1001");
    await api.goto("chrome://extensions/", 1800);
    const clicked = await api.evalPage(`(() => {
      let found = false;
      function walk(root) {
        if (found || !root) return;
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) walk(el.shadowRoot);
          if (found) return;
          if (el.tagName === "FLUENT-BUTTON" && el.textContent.trim() === "重新加载") {
            el.click();
            found = true;
            return;
          }
        }
      }
      walk(document);
      return found;
    })()`);
    assert(clicked, "应在扩展管理页找到“重新加载”按钮");
    await sleep(1800);
    await api.goto("https://www.zhihu.com/question/1001", 1800);
    await api.waitForPet(10000);
    await sleep(300);
    const state = await api.evalPage(`(() => ({
      hosts: document.querySelectorAll("#liu-kanshan-pet").length,
      panels: document.querySelectorAll(".lks-panel").length,
    }))()`);
    eq(state.hosts, 1, "扩展重载后桌宠应恢复且只有一个");
    eq(state.panels, 1, "扩展重载后面板应只有一个");
  });

  await test("损坏的本地存储不阻止扩展启动", async () => {
    await setup("https://www.zhihu.com/question/1001");
    const today = await api.evalExt("LiuKanshanStorage.getDateKey()");
    await api.storageSet({
      tasks: {
        date: today,
        items: [null, { text: 123 }, { text: "保留任务" }, { text: "   " }],
      },
      pomodoro: { focusMinutes: "abc" },
      mood: { date: "2020-01-01", mood: "unknown" },
      usage: "bad",
    });
    await api.reload(1600);
    await api.waitForPet();
    await openPanel();
    await api.click("#lks-tab-tasks");
    await sleep(250);
    const state = await api.evalPage(`(() => ({
      tasks: Array.from(document.querySelectorAll(".lks-task-text")).map((node) => node.textContent),
      meta: document.querySelector(".lks-task-meta").textContent,
      focus: document.getElementById("lks-pomo-focus-minutes").value,
      moodStatus: document.querySelector(".lks-mood-status").textContent,
      errors: document.querySelectorAll(".lks-status").length,
    }))()`);
    assert(state.tasks.includes("保留任务"), "有效任务应保留");
    assert(!state.tasks.includes("123"), "非字符串任务应被过滤");
    eq(state.focus, "25", "非法番茄钟设置应回退到 25");
    assert(state.moodStatus.length > 0, "损坏情绪数据不应阻止界面渲染");
    eq(api.consoleErrors.length, 0, "损坏数据不应产生控制台错误");

    await api.setInput(".lks-task-input", "损坏后新增");
    await api.submit(".lks-task-form");
    await sleep(300);
    const saved = await api.storageGet("tasks");
    assert(
      saved.tasks.items.some((item) => item.text === "损坏后新增"),
      "损坏数据恢复后新增任务应可保存"
    );
  });

  await close(api);
  if (mockAgent) {
    await mockAgent.close();
    mockAgent = null;
  }
  const counts = { PASS: 0, FAIL: 0 };
  results.forEach((item) => {
    counts[item.status] += 1;
  });
  fs.writeFileSync(
    OUT,
    JSON.stringify({ counts, results, notes: "Edge headless + CDP；非 Chrome 实测" }, null, 2)
  );
  console.log("\n================ SUMMARY ================");
  results.forEach((item) => console.log(`${item.status}  ${item.name}`));
  console.log(`PASS=${counts.PASS} FAIL=${counts.FAIL}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  if (mockAgent) await mockAgent.close();
});

/* 阶段二十：统一设计系统、主要页面布局、响应式与阶段十九兼容。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage20.json");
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
let mock;

async function fresh() {
  await api.goto(ORIGIN + "/question/1001", 1200);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1400);
  await api.waitForPet();
  await sleep(350);
}

async function openPanel() {
  const open = await api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
  if (!open) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      3000
    );
  }
  await sleep(250);
}

async function tab(id) {
  await openPanel();
  await api.click("#lks-tab-" + id);
  await api.waitFor(
    `document.getElementById("lks-view-${id}")?.hidden === false`,
    2500
  );
  await sleep(220);
}

(async () => {
  mock = await startMockAgentCore({ mode: "glm", routes });
  api = await launch();
  try {
    await test("设计系统：变量、面板、五入口与旧标签隐藏", async () => {
      await fresh();
      const token = await api.evalPage(
        'getComputedStyle(document.getElementById("liu-kanshan-pet")).getPropertyValue("--lks-bg").trim()'
      );
      assert(token, "设计变量 --lks-bg 未应用");
      await openPanel();
      const m = JSON.parse(await api.evalPage(`(() => {
        const panel = document.querySelector(".lks-panel");
        const style = getComputedStyle(panel);
        const tabs = document.querySelector(".lks-tabs");
        const nav = document.querySelector(".lks-primary-nav");
        return JSON.stringify({
          width: panel.getBoundingClientRect().width,
          radius: style.borderRadius,
          overflowX: panel.scrollWidth > panel.clientWidth + 1,
          tabs: document.querySelectorAll(".lks-tab").length,
          tabsHidden: tabs.hidden,
          primary: document.querySelectorAll(".lks-primary-btn").length,
          navCols: getComputedStyle(nav).gridTemplateColumns.split(" ").length,
          navOverflow: nav.scrollWidth > nav.clientWidth + 1,
          avatar: getComputedStyle(document.querySelector(".lks-header"), "::before").content,
        });
      })()`));
      assert(m.tabs === 9, "旧标签 DOM 应保留 9 个，实际 " + m.tabs);
      assert(m.tabsHidden, "旧标签栏应隐藏");
      assert(m.primary === 5, "一级入口应为 5 个，实际 " + m.primary);
      assert(m.navCols === 5, "一级入口应为 5 列，实际 " + m.navCols);
      assert(!m.navOverflow, "一级入口不应横向溢出");
      assert(m.radius === "20px", "面板圆角应为 20px，实际 " + m.radius);
      assert(m.width >= 330 && m.width <= 350, "面板宽度应约 344px，实际 " + m.width);
      assert(!m.overflowX, "面板不应横向溢出");
      await api.screenshot("tests/browser/shots/20-panel.png");
    });

    await test("聊天：气泡宽度、时间、Markdown 与输入区", async () => {
      await tab("chat");
      await api.setInput(".lks-chat-input", "**阶段二十** 检查");
      await api.submit("#lks-view-chat .lks-form");
      await api.waitFor(
        'document.querySelectorAll(".lks-msg--pet .lks-source").length > 0',
        8000
      );
      const chat = JSON.parse(await api.evalPage(`(() => {
        const rows = document.querySelectorAll(".lks-msg--pet");
        const row = rows[rows.length - 1];
        const bubble = row.querySelector(".lks-bubble");
        const input = document.querySelector(".lks-chat-input");
        const view = document.querySelector(".lks-view--chat");
        return JSON.stringify({
          hasTime: !!row.querySelector("time"),
          markdown: !!bubble.querySelector(".lks-md"),
          bubbleWidth: bubble.getBoundingClientRect().width,
          panelWidth: document.querySelector(".lks-panel").getBoundingClientRect().width,
          inputHeight: input.getBoundingClientRect().height,
          overflowX: view ? view.scrollWidth > view.clientWidth + 1 : false,
          status: document.getElementById("lks-chat-status")?.textContent || "",
        });
      })()`));
      assert(chat.hasTime && chat.markdown, "消息应含时间与 Markdown 容器");
      assert(chat.bubbleWidth <= chat.panelWidth * 0.9, "AI 气泡宽度应受控");
      assert(chat.inputHeight >= 38, "输入框高度不应过小");
      assert(chat.status.includes("已回复"), "回复状态应可见");
      assert(!chat.overflowX, "聊天区不应横向溢出");
      await sleep(2400);
      await api.screenshot("tests/browser/shots/20-chat.png");
    });

    await test("任务与番茄钟：布局、控件与计时展示", async () => {
      await tab("tasks");
      await api.waitFor('!document.querySelector(".lks-task-input").disabled', 3000);
      await api.setInput(".lks-task-input", "阶段二十 UI 检查");
      await api.click(".lks-task-form .lks-btn--primary");
      await api.waitFor('document.querySelectorAll(".lks-task").length === 1', 2500);
      const task = JSON.parse(await api.evalPage(`(() => {
        const input = document.querySelector(".lks-task-input");
        const row = document.querySelector(".lks-task");
        return JSON.stringify({
          inputHeight: input.getBoundingClientRect().height,
          rowWidth: row.getBoundingClientRect().width,
          panelWidth: document.querySelector(".lks-panel").getBoundingClientRect().width,
        });
      })()`));
      assert(task.inputHeight >= 34, "任务输入框过小");
      assert(task.rowWidth <= task.panelWidth, "任务行不应溢出");
      await api.screenshot("tests/browser/shots/20-tasks.png");
      await tab("pomodoro");
      const pomo = JSON.parse(await api.evalPage(`(() => {
        const time = document.querySelector(".lks-pomo-time");
        return JSON.stringify({
          text: time.textContent,
          size: parseFloat(getComputedStyle(time).fontSize),
          buttons: document.querySelectorAll(".lks-pomo-controls button").length,
        });
      })()`));
      assert(pomo.text === "25:00", "默认番茄钟应为 25:00，实际 " + pomo.text);
      assert(pomo.size >= 38, "番茄钟数字应足够大");
      assert(pomo.buttons >= 3, "番茄钟应有开始/暂停/重置");
      await api.screenshot("tests/browser/shots/20-pomodoro.png");
    });

    await test("阅读/学习/设置：面板与设置控件可用", async () => {
      await tab("page");
      await api.screenshot("tests/browser/shots/20-page.png");
      await tab("learning");
      assert(
        await api.evalPage('document.querySelectorAll(".lks-learning-mode").length === 8'),
        "学习应有八种方式"
      );
      await api.screenshot("tests/browser/shots/20-learning.png");
      await tab("emotion");
      assert(
        await api.evalPage(
          'document.querySelectorAll(".lks-idle-settings input, .lks-idle-settings select").length >= 4'
        ),
        "自然待机设置缺失"
      );
      await api.screenshot("tests/browser/shots/20-settings.png");
    });

    await test("记忆中心：文字对比度与边界", async () => {
      await openPanel();
      await api.click("#lks-memory-open");
      await api.waitFor(
        'document.querySelector(".lks-memory-center") && !document.querySelector(".lks-memory-center").hidden',
        2500
      );
      const memory = JSON.parse(await api.evalPage(`(() => {
        const el = document.querySelector(".lks-memory-center");
        const s = getComputedStyle(el);
        return JSON.stringify({
          color: s.color,
          background: s.backgroundColor,
          overflowX: el.scrollWidth > el.clientWidth + 1,
        });
      })()`));
      assert(memory.color !== memory.background, "记忆中心文字与背景不应同色");
      assert(!memory.overflowX, "记忆中心不应横向溢出");
      await api.screenshot("tests/browser/shots/20-memory.png");
    });

    await test("响应式：360×640 下不溢出且输入可用", async () => {
      await api.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 360,
        height: 640,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await sleep(300);
      await fresh();
      await openPanel();
      const m = JSON.parse(await api.evalPage(`(() => {
        const panel = document.querySelector(".lks-panel").getBoundingClientRect();
        const nav = document.querySelector(".lks-primary-nav");
        const input = document.querySelector(".lks-chat-input")?.getBoundingClientRect();
        return JSON.stringify({
          left: panel.left,
          right: panel.right,
          top: panel.top,
          bottom: panel.bottom,
          winW: innerWidth,
          winH: innerHeight,
          navOverflow: nav.scrollWidth > nav.clientWidth + 1,
          inputVisible: !!input && input.bottom <= innerHeight,
          viewOverflow: document.body.scrollWidth > innerWidth + 1,
        });
      })()`));
      assert(m.left >= 0 && m.right <= m.winW, "面板横向越界");
      assert(m.top >= 0 && m.bottom <= m.winH, "面板纵向越界");
      assert(!m.navOverflow && !m.viewOverflow, "小屏不应横向溢出");
      assert(m.inputVisible, "小屏输入框应可见");
      await api.screenshot("tests/browser/shots/20-small.png");
      await api.cdp.send("Emulation.clearDeviceMetricsOverride");
    });

    await test("阶段十九兼容：九姿态图片、待机与点击反馈", async () => {
      await fresh();
      const state = JSON.parse(await api.evalExt(`JSON.stringify({
        count: LiuKanshanState.STATE_ORDER.length,
        images: Array.from(document.querySelectorAll(".lks-pet img")).every((img) => img.complete && img.naturalWidth > 0),
        idle: !!window.__lksIdleTest,
        tabs: document.querySelectorAll(".lks-tab").length,
      })`));
      assert(state.count === 9, "九姿态数量变化");
      assert(state.images, "角色图片未加载");
      assert(state.idle, "自然待机控制器未初始化");
      assert(state.tabs === 9, "标签数量变化");
      await api.click(".lks-pet");
      await sleep(120);
      const anim = await api.evalPage('document.querySelector(".lks-pet-float").className');
      assert(anim.includes("lks-anim-"), "点击后应有轻量动画反馈");
      await sleep(1400);
      const clean = await api.evalPage(
        '!document.querySelector(".lks-pet-float").className.includes("lks-anim-")'
      );
      assert(clean, "动画类应清理");
    });

    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS }, null, 2));
  } finally {
    await close(api);
    await mock.close();
    const fails = RESULTS.filter((r) => r.status !== "PASS");
    console.log("\n================ SUMMARY ================");
    for (const r of RESULTS) {
      console.log((r.status === "PASS" ? "PASS" : "FAIL") + "  " + r.name);
    }
    console.log("PASS=" + (RESULTS.length - fails.length) + " FAIL=" + fails.length);
    process.exitCode = fails.length ? 1 : 0;
  }
})();

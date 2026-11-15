/* 阶段十七测试：桌宠自由拖动、边界、持久化、默认位置与点击区分（Mock Agent Core）。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage17.json");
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
  await api.reload(1600);
  await api.waitForPet();
  await sleep(350);
}

async function petRect() {
  return api.evalPage(`(() => {
    const el = document.getElementById("liu-kanshan-pet");
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
  })()`);
}

async function panelOpen() {
  return api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
}

async function mouse(type, x, y, buttons) {
  await api.cdp.send("Input.dispatchMouseEvent", {
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: type === "mouseMoved" ? "none" : "left",
    buttons: buttons ? 1 : 0,
    clickCount: type === "mousePressed" ? 1 : 0,
  });
  await sleep(12);
}

async function drag(fromX, fromY, dx, dy) {
  await mouse("mouseMoved", fromX, fromY, 0);
  await mouse("mousePressed", fromX, fromY, 0);
  await mouse("mouseMoved", fromX + dx * 0.35, fromY + dy * 0.35, 1);
  await mouse("mouseMoved", fromX + dx * 0.7, fromY + dy * 0.7, 1);
  await mouse("mouseMoved", fromX + dx, fromY + dy, 1);
  await mouse("mouseReleased", fromX + dx, fromY + dy, 0);
  await sleep(420);
}

async function openTab(id) {
  if (!(await panelOpen())) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      2500
    );
    await sleep(160);
  }
  await api.click("#lks-tab-" + id);
  await api.waitFor('document.getElementById("lks-view-' + id + '")?.hidden === false', 2500);
  await sleep(160);
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm", memoryMode: "empty" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await test("默认位置：右下角，尺寸 128", async () => {
      await fresh();
      const rect = await petRect();
      const vp = await api.evalPage("({w:innerWidth,h:innerHeight})");
      assert(rect.width === 128 && rect.height === 128, "桌宠尺寸异常：" + JSON.stringify(rect));
      assert(Math.abs(vp.w - rect.right - 24) <= 2, "默认右边距不是 24：" + JSON.stringify({rect, vp}));
      assert(Math.abs(vp.h - rect.bottom - 24) <= 2, "默认下边距不是 24：" + JSON.stringify({rect, vp}));
    });

    await test("基础拖动：保持鼠标相对偏移并停在新位置", async () => {
      await fresh();
      const before = await petRect();
      const startX = before.x + before.width / 2;
      const startY = before.y + before.height / 2;
      await drag(startX, startY, -160, -90);
      const after = await petRect();
      assert(Math.abs(after.x - (before.x - 160)) <= 2, "X 坐标未按拖动距离移动：" + JSON.stringify({before, after}));
      assert(Math.abs(after.y - (before.y - 90)) <= 2, "Y 坐标未按拖动距离移动：" + JSON.stringify({before, after}));
      assert(!(await panelOpen()), "拖动结束误打开了聊天面板");
      await api.screenshot("tests/browser/shots/17-dragged.png");
    });

    await test("拖动与点击区分：短按仍打开，拖动后点击不误开", async () => {
      await fresh();
      const rect = await petRect();
      const startX = rect.x + rect.width / 2;
      const startY = rect.y + rect.height / 2;
      await mouse("mouseMoved", startX, startY, 0);
      await mouse("mousePressed", startX, startY, 0);
      await mouse("mouseMoved", startX + 2, startY + 1, 1);
      await mouse("mouseReleased", startX + 2, startY + 1, 0);
      await sleep(150);
      assert(await panelOpen(), "短按轻微移动应视为点击并打开面板");
      await api.click(".lks-header .lks-close");
      await sleep(180);
      await drag(startX, startY, -70, -50);
      assert(!(await panelOpen()), "拖动后不应打开面板");
    });

    await test("边界限制：四个方向都不完整移出视口", async () => {
      await fresh();
      const rect = await petRect();
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const vp = await api.evalPage("({w:innerWidth,h:innerHeight})");
      await drag(cx, cy, 10 - cx, 10 - cy);
      let pos = await petRect();
      assert(pos.x >= 7 && pos.y >= 7, "左上边界未限制：" + JSON.stringify(pos));
      assert(pos.right <= vp.w - 7 && pos.bottom <= vp.h - 7, "拖到左上角后仍应在视口内：" + JSON.stringify({pos, vp}));
      await drag(pos.x + 40, pos.y + 40, vp.w - 10 - (pos.x + 40), vp.h - 10 - (pos.y + 40));
      pos = await petRect();
      assert(pos.right <= vp.w - 7 && pos.bottom <= vp.h - 7, "右下边界未限制：" + JSON.stringify({pos, vp}));
      assert(pos.x >= 7 && pos.y >= 7, "右下拖动后仍应在视口内：" + JSON.stringify(pos));
    });

    await test("位置持久化：刷新后恢复自定义位置", async () => {
      await fresh();
      const before = await petRect();
      await drag(before.x + 64, before.y + 64, -210, -130);
      const moved = await petRect();
      await api.reload(1700);
      await api.waitForPet();
      await sleep(700);
      const restored = await petRect();
      assert(Math.abs(restored.x - moved.x) <= 2 && Math.abs(restored.y - moved.y) <= 2,
        "刷新后位置未恢复：" + JSON.stringify({moved, restored}));
    });

    await test("恢复默认位置：清空位置并刷新回右下角", async () => {
      await fresh();
      const before = await petRect();
      await drag(before.x + 64, before.y + 64, -220, -145);
      await openTab("emotion");
      await api.click("#lks-pet-position-reset");
      await api.waitFor('document.getElementById("lks-pet-position-status").textContent.includes("已恢复")', 2500);
      let rect = await petRect();
      let vp = await api.evalPage("({w:innerWidth,h:innerHeight})");
      assert(Math.abs(vp.w - rect.right - 24) <= 2 && Math.abs(vp.h - rect.bottom - 24) <= 2,
        "恢复后未回右下角：" + JSON.stringify({rect, vp}));
      await api.reload(1700);
      await api.waitForPet();
      await sleep(500);
      rect = await petRect();
      vp = await api.evalPage("({w:innerWidth,h:innerHeight})");
      assert(Math.abs(vp.w - rect.right - 24) <= 2 && Math.abs(vp.h - rect.bottom - 24) <= 2,
        "刷新后又回到自定义位置：" + JSON.stringify({rect, vp}));
    });

    await test("面板重排：拖到左上角后面板仍完整在视口内", async () => {
      await fresh();
      const rect = await petRect();
      await api.click(".lks-pet");
      await api.waitFor(
        'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
        2500
      );
      await sleep(220);
      await drag(rect.x + 64, rect.y + 64, -rect.x - 40, -rect.y - 40);
      const panel = await api.evalPage(`(() => {
        const r = document.querySelector(".lks-panel").getBoundingClientRect();
        return {x:r.left,y:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
      })()`);
      const vp = await api.evalPage("({w:innerWidth,h:innerHeight})");
      assert(panel.x >= 0 && panel.y >= 0 && panel.right <= vp.w && panel.bottom <= vp.h,
        "面板拖到左上后出界：" + JSON.stringify({panel, vp}));
      assert(await panelOpen(), "拖动后面板不应关闭");
    });

    await test("窗口缩放：自定义位置越界自动修正且仍可见", async () => {
      await fresh();
      await api.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 900, height: 720, deviceScaleFactor: 1, mobile: false,
      });
      await sleep(250);
      const rect = await petRect();
      await drag(rect.x + 64, rect.y + 64, 3000, 3000);
      await api.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 480, height: 460, deviceScaleFactor: 1, mobile: false,
      });
      await sleep(450);
      const pos = await petRect();
      const vp = await api.evalPage("({w:innerWidth,h:innerHeight})");
      assert(pos.x >= 7 && pos.y >= 7 && pos.right <= vp.w - 7 && pos.bottom <= vp.h - 7,
        "缩放后桌宠未修正到视口内：" + JSON.stringify({pos, vp}));
      await api.cdp.send("Emulation.clearDeviceMetricsOverride");
      await sleep(350);
    });

    await test("气泡跟随：拖到左上角后主动提示仍在视口内", async () => {
      await fresh();
      const rect = await petRect();
      await drag(rect.x + 64, rect.y + 64, 10 - (rect.x + 64), 10 - (rect.y + 64));
      await api.evalExt(`window.__lksProactiveTest.submit({
        eventId: "drag-bubble-" + Date.now(),
        eventType: "task_completed",
        payload: { title: "拖动气泡测试" },
        priority: "immediate",
        source: "test"
      }, { immediateFlush: true })`);
      await api.waitFor(
        '(() => { const b = document.getElementById("lks-proactive-bubble"); return b && !b.hidden; })()',
        2500
      );
      const bubble = await api.evalPage(`(() => {
        const r = document.getElementById("lks-proactive-bubble").getBoundingClientRect();
        return {x:r.left,y:r.top,right:r.right,bottom:r.bottom};
      })()`);
      const vp = await api.evalPage("({w:innerWidth,h:innerHeight})");
      assert(bubble.x >= 0 && bubble.y >= 0 && bubble.right <= vp.w && bubble.bottom <= vp.h,
        "气泡拖到左上后出界：" + JSON.stringify({bubble, vp}));
      await api.screenshot("tests/browser/shots/17-bubble-corner.png");
    });

    await test("原功能回归：九姿态图片与聊天入口仍可用", async () => {
      await fresh();
      const states = await api.evalExt(
        "LiuKanshanState.STATE_ORDER.map((key) => ({key, src: (LiuKanshanState.getStateConfig(key)||{}).image}))"
      );
      assert(states.length === 9, "九姿态数量异常：" + states.length);
      const images = await api.evalPage(`(() => {
        const img = document.querySelector("#liu-kanshan-pet .lks-pet img");
        return {src: img && img.getAttribute("src"), complete: img && img.complete};
      })()`);
      assert(images.complete && images.src, "桌宠图片未正常加载：" + JSON.stringify(images));
      await api.click(".lks-pet");
      await api.waitFor(
        'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
        2500
      );
      const tabs = await api.evalPage('document.querySelectorAll(".lks-tab").length');
      assert(tabs === 9, "功能标签数量异常：" + tabs);
      await api.click(".lks-header .lks-close");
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

/* 阶段十九：自然待机、点击反馈、设置持久化与资源回退。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage19.json");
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
  await api.goto(ORIGIN + "/question/1002", 1200);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1500);
  await api.waitForPet();
  await sleep(300);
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
}

async function closePanel() {
  const open = await api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
  if (open) {
    await api.click(".lks-close");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "true"',
      2000
    );
  }
  await sleep(250);
}

async function openEmotionTab() {
  await openPanel();
  await api.click("#lks-tab-emotion");
  await api.waitFor('document.getElementById("lks-view-emotion")?.hidden === false', 2000);
  await sleep(150);
}

(async () => {
  mock = await startMockAgentCore({ mode: "glm", routes });
  api = await launch();
  try {
    await test("资源：九姿态图片完整、note_push 尺寸兼容", async () => {
      await fresh();
      const assets = await api.evalExt(`(() => {
        const order = window.LiuKanshanState.STATE_ORDER;
        return order.map((name) => {
          const config = window.LiuKanshanState.getStateConfig(name);
          const image = new Image();
          image.src = chrome.runtime.getURL(config.image);
          return { name, src: image.src, configured: config.image };
        });
      })()`);
      assert(assets.length === 9, "姿态数量不是 9");
      const loaded = await api.evalExt(`(async () => {
        const order = window.LiuKanshanState.STATE_ORDER;
        const out = [];
        for (const name of order) {
          const config = window.LiuKanshanState.getStateConfig(name);
          const image = new Image();
          image.src = chrome.runtime.getURL(config.image);
          if (!image.complete) {
            await new Promise((resolve) => {
              image.onload = resolve;
              image.onerror = resolve;
            });
          }
          out.push({ name, width: image.naturalWidth, height: image.naturalHeight });
        }
        return out;
      })()`);
      loaded.forEach((item) => {
        assert(item.width > 0, item.name + " 未加载");
      });
      const note = loaded.find((item) => item.name === "note_push");
      assert(note.width === 1254 && note.height === 1254, "note_push 尺寸异常");
    });

    await test("设置：待机开关/强度/频率持久化，呼吸幅度生效", async () => {
      await openEmotionTab();
      const controls = await api.evalPage(`(() => ({
        enabled: !!document.getElementById("lks-idle-enabled"),
        random: !!document.getElementById("lks-idle-random"),
        intensity: !!document.getElementById("lks-idle-intensity"),
        frequency: !!document.getElementById("lks-idle-frequency"),
        status: document.getElementById("lks-idle-status")?.textContent || ""
      }))()`);
      assert(controls.enabled && controls.random && controls.intensity && controls.frequency, "待机设置控件不完整");
      await api.evalPage(`(() => {
        const select = document.getElementById("lks-idle-intensity");
        select.value = "high";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        const freq = document.getElementById("lks-idle-frequency");
        freq.value = "low";
        freq.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await sleep(350);
      const saved = await api.storageGet("idleSettings");
      assert(saved && saved.idleSettings, "未写入 idleSettings");
      assert(saved.idleSettings.intensity === "high", "强度未保存");
      assert(saved.idleSettings.frequency === "low", "频率未保存");
      const amplitude = await api.evalPage(
        'getComputedStyle(document.getElementById("liu-kanshan-pet")).getPropertyValue("--lks-breath-amplitude").trim()'
      );
      assert(amplitude === "5.5px", "呼吸幅度未随强度更新：" + amplitude);
      await api.evalPage('document.getElementById("lks-idle-enabled").scrollIntoView({ block: "center" })');
      await sleep(250);
      await api.screenshot(path.join(__dirname, "shots", "19-idle-settings.png"));
      await api.reload(1500);
      await api.waitForPet();
      await openEmotionTab();
      const persisted = await api.evalPage(`(() => ({
        intensity: document.getElementById("lks-idle-intensity").value,
        frequency: document.getElementById("lks-idle-frequency").value,
        status: document.getElementById("lks-idle-status").textContent
      }))()`);
      assert(persisted.intensity === "high", "刷新后强度未保留");
      assert(persisted.frequency === "low", "刷新后频率未保留");
      await closePanel();
    });

    await test("调度：随机动作执行、动画类出现并在结束后清理", async () => {
      await fresh();
      const result = await api.evalExt(`(() => {
        const manager = window.__lksIdleTest;
        if (!manager) return { error: "no manager" };
        manager.configure({ enabled: true, randomEnabled: true, intensity: "standard", frequency: "normal" });
        manager.stop();
        manager.setScene("active");
        manager.start();
        const before = manager.getSnapshot().stats.played;
        const next = manager.runNext();
        return {
          before,
          next,
          snapshot: manager.getSnapshot(),
          classes: document.querySelector(".lks-pet-float")?.className || ""
        };
      })()`);
      assert(!result.error, result.error || "");
      assert(result.next.played === true, "待机动作未执行：" + JSON.stringify(result.next));
      assert(result.snapshot.stats.played > result.before, "统计未增加");
      assert(/lks-anim-(sway|tilt|look|nod|settle|perk)/.test(result.classes), "未添加动画类：" + result.classes);
      await api.screenshot(path.join(__dirname, "shots", "19-idle-action.png"));
      await sleep(3400);
      const after = await api.evalPage(
        'document.querySelector(".lks-pet-float")?.className || ""'
      );
      assert(!/lks-anim-(sway|tilt|look|nod|settle|perk)/.test(after), "动画类未清理：" + after);
      await api.evalExt('window.__lksIdleTest.setScene("")');
    });

    await test("场景：专注时不调度，恢复后允许", async () => {
      const result = await api.evalExt(`(() => {
        const manager = window.__lksIdleTest;
        manager.stop();
        manager.setScene("focus");
        manager.start();
        const focus = { active: manager.isActive(), next: manager.runNext() };
        manager.setScene("");
        manager.setScene("active");
        manager.start();
        const normal = { active: manager.isActive(), next: manager.runNext() };
        return { focus, normal };
      })()`);
      assert(result.focus.active === false, "专注场景仍允许待机动作");
      assert(result.focus.next.played === false, "专注场景执行了动作");
      assert(result.normal.active === true, "普通场景不应被禁用");
      assert(result.normal.next.played === true || result.normal.next.reason === "cooldown", "普通场景未恢复调度：" + JSON.stringify(result));
      await sleep(1600);
    });

    await test("点击：即时反馈、面板仍可打开、拖后点击不重复", async () => {
      await fresh();
      await api.click(".lks-pet");
      await sleep(120);
      const clickState = await api.evalPage(`(() => ({
        open: document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false",
        classes: document.querySelector(".lks-pet-float")?.className || ""
      }))()`);
      assert(clickState.open, "点击后未打开面板");
      assert(clickState.classes.includes("lks-anim-perk"), "点击未播放即时反馈：" + clickState.classes);
      await closePanel();
      await sleep(900);
      const after = await api.evalPage(
        'document.querySelector(".lks-pet-float")?.className || ""'
      );
      assert(!after.includes("lks-anim-perk"), "点击动画未清理");
    });

    await test("开关：关闭随机动作后不调度，重新开启可恢复", async () => {
      await openEmotionTab();
      await api.click("#lks-idle-random");
      await sleep(250);
      const off = await api.evalExt(`(() => {
        const manager = window.__lksIdleTest;
        manager.stop();
        manager.setScene("active");
        manager.start();
        return { active: manager.isActive(), next: manager.runNext() };
      })()`);
      assert(off.active === false, "关闭随机动作后仍允许调度");
      assert(off.next.played === false, "关闭随机动作后仍执行动作");
      await api.click("#lks-idle-random");
      await sleep(3300);
      const on = await api.evalExt(`(() => {
        const manager = window.__lksIdleTest;
        manager.stop();
        manager.setScene("active");
        manager.start();
        const settings = manager.getSettings();
        const next = manager.runNext();
        return { active: manager.isActive(), next, settings, snapshot: manager.getSnapshot() };
      })()`);
      assert(on.settings.randomEnabled === true, "界面未将随机动作重新开启：" + JSON.stringify(on.settings));
      assert(on.active === true, "重新开启后未恢复调度");
      assert(on.next.played === true || on.next.reason === "cooldown", "重新开启后未执行动作：" + JSON.stringify({ next: on.next, scene: on.snapshot.scene, cooldowns: on.snapshot.cooldowns, settings: on.snapshot.settings, stats: on.snapshot.stats, actions: on.snapshot.actions.map(a=>({id:a.actionId,scenes:a.scenes,cooldown:a.cooldown})), lastRun: on.snapshot.lastRun }));
      await closePanel();
      await sleep(1200);
    });

    await test("降级：图片加载失败回退到待机图", async () => {
      await fresh();
      const fallback = await api.evalExt(`(async () => {
        const img = document.querySelector(".lks-pet img");
        const original = img.src;
        img.dispatchEvent(new Event("error"));
        await new Promise((resolve) => setTimeout(resolve, 500));
        return {
          original,
          current: img.src,
          width: img.naturalWidth,
          height: img.naturalHeight
        };
      })()`);
      assert(fallback.width > 0, "图片失败后没有回退图");
      assert(fallback.current !== fallback.original || fallback.width === 418, "回退图尺寸异常");
    });

    await test("回归：九姿态、九标签与聊天入口仍在", async () => {
      await fresh();
      await openPanel();
      const tabs = await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-tab")).map((el) => el.textContent.trim())'
      );
      assert(tabs.length === 9, "标签数量异常：" + tabs.length);
      assert(tabs.includes("页面辅助"), "页面辅助缺失");
      assert(tabs.includes("学习"), "学习缺失");
      await api.click("#lks-tab-chat");
      const poseButtons = await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-state-btn")).map((el) => el.dataset.state)'
      );
      assert(poseButtons.length === 9, "九姿态按钮数量异常：" + poseButtons.length);
      const images = await api.evalPage(`(async () => {
        const out = [];
        for (const button of document.querySelectorAll(".lks-state-btn")) {
          button.click();
          await new Promise((resolve) => setTimeout(resolve, 180));
          const img = document.querySelector(".lks-pet img");
          out.push({ state: button.dataset.state, width: img.naturalWidth });
        }
        return out;
      })()`);
      assert(images.every((item) => item.width > 0), "姿态切换后图片未加载");
    });
  } finally {
    await close(api);
    await mock.close();
    fs.writeFileSync(OUT, JSON.stringify(RESULTS, null, 2));
    const failed = RESULTS.filter((item) => item.status === "FAIL").length;
    console.log("\nPASS=" + (RESULTS.length - failed) + " FAIL=" + failed);
    process.exitCode = failed ? 1 : 0;
  }
})();

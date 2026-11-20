/* 阶段五功能测试：Edge headless + 真实扩展注入 + mock 知乎页面。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore, DEFAULT_REPLY } = require("./mock-agent-core");
const {
  routes,
  questionPage,
  articlePage,
  longPage,
  emptyPage,
  homePage,
} = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const ONLY = process.env.ONLY || "";
const RESULTS = [];
let api = null;
let mockAgent = null;

class BlockedError extends Error {}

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
  const errorCount = api ? api.consoleErrors.length : 0;
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    RESULTS.push({
      name,
      status: "PASS",
      durationMs: Date.now() - started,
      detail: "",
    });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    const status = error instanceof BlockedError ? "BLOCKED" : "FAIL";
    RESULTS.push({
      name,
      status,
      durationMs: Date.now() - started,
      detail: error && error.message ? error.message : String(error),
      consoleErrors: api ? api.consoleErrors.slice(errorCount) : [],
    });
    console.log(status + " (" + (Date.now() - started) + "ms): " + error.message);
    try {
      await api.screenshot(
        path.join(__dirname, "shots", "fail-" + RESULTS.length + ".png")
      );
    } catch (shotError) {
      /* ignore */
    }
  }
}

async function shot(name) {
  await api.screenshot(path.join(__dirname, "shots", name + ".png"));
}

async function fresh(pathname = "/question/1001", clear = true) {
  await api.goto(ORIGIN + pathname + "?case=" + Date.now(), 1500);
  await api.waitForPet();
  if (clear) {
    await api.storageClear();
    await api.reload(1400);
    await api.waitForPet();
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
  await sleep(120);
}

async function closePanel() {
  if (await isPanelOpen()) {
    await api.click(".lks-close");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "true"',
      2500
    );
  }
}

async function openTab(tab) {
  await openPanel();
  await api.click("#lks-tab-" + tab);
  await api.waitFor(
    '!document.getElementById("lks-view-' + tab + '").hidden',
    2500
  );
  await sleep(100);
}

async function text(selector) {
  return api.evalPage(
    'document.querySelector(' + JSON.stringify(selector) + ')?.textContent.trim() ?? ""'
  );
}

async function count(selector) {
  return api.evalPage(
    'document.querySelectorAll(' + JSON.stringify(selector) + ").length"
  );
}

async function petState() {
  return api.evalExt("LiuKanshanState.getCurrentState()");
}

async function waitEnabled(selector, timeout = 4000) {
  await api.waitFor(
    '(() => { const el = document.querySelector(' +
      JSON.stringify(selector) +
      "); return !!el && !el.disabled; })()",
    timeout
  );
}

async function readPage() {
  await openTab("page");
  await api.clickByText("#lks-view-page", "帮我看看当前页面");
}

async function waitReadDone(timeout = 9000) {
  await api.waitFor(
    '(() => { const t = document.querySelector(".lks-page-status")?.textContent || ""; return t.indexOf("读取完成") !== -1 || t.indexOf("读取失败") !== -1 || t.indexOf("摘要生成失败") !== -1 || t.indexOf("AI 分析暂时不可用") !== -1; })()',
    timeout
  );
  await sleep(120);
}

async function main() {
  mockAgent = await startMockAgentCore();
  api = await launch();
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  await test("扩展加载与桌宠注入", async () => {
    await fresh();
    const info = await api.evalPage(`(() => {
      const host = document.getElementById("liu-kanshan-pet");
      const img = host.querySelector(".lks-pet img");
      const rect = host.getBoundingClientRect();
      const style = getComputedStyle(host);
      return {
        hostCount: document.querySelectorAll("#liu-kanshan-pet").length,
        position: style.position,
        zIndex: style.zIndex,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        imgComplete: img.complete,
        imgWidth: img.naturalWidth,
        imgHeight: img.naturalHeight,
        imgAlt: img.alt,
        panelHidden: document.querySelector(".lks-panel").getAttribute("aria-hidden"),
      };
    })()`);
    eq(info.hostCount, 1, "桌宠宿主节点数量应为 1");
    eq(info.position, "fixed", "桌宠应为 fixed 定位");
    eq(info.zIndex, "2147483646", "桌宠 z-index 不符合预期");
    assert(info.left >= 0 && info.top >= 0, "桌宠位置不应为负");
    assert(info.right <= info.viewportWidth + 1, "桌宠不应超出右边界");
    assert(info.bottom <= info.viewportHeight + 1, "桌宠不应超出下边界");
    eq(Math.round(info.width), 128, "桌宠宽度应为 128px");
    assert(info.imgComplete && info.imgWidth === 418, "初始图片应加载成功（418×418）");
    eq(info.imgAlt, "刘看山 - 待机", "初始图片 alt 不正确");
    eq(info.panelHidden, "true", "初始面板应关闭");
    eq(await petState(), "idle", "初始姿态应为 idle");
    eq(api.consoleErrors.length, 0, "初始加载不应有 console error");
    eq(api.exceptions.length, 0, "初始加载不应有未捕获异常");
    await shot("01-initial");
  });

  await test("点击桌宠打开/关闭面板与 Escape", async () => {
    await openPanel();
    eq(await petState(), "observing", "打开面板后应为 observing");
    eq(await text(".lks-subtitle"), "AI 桌宠 · 观察", "副标题不正确");
    assert((await text(".lks-panel")).includes("你好，我是刘看山。今天有什么想做的？"), "缺少欢迎语");
    const expanded = await api.evalPage(
      'document.querySelector(".lks-pet").getAttribute("aria-expanded")'
    );
    eq(expanded, "true", "aria-expanded 应为 true");
    await shot("02-panel-open");

    await closePanel();
    eq(await petState(), "idle", "关闭面板后应回到 idle");
    eq(
      await api.evalPage('document.querySelector(".lks-pet").getAttribute("aria-expanded")'),
      "false",
      "关闭后 aria-expanded 应为 false"
    );

    await openPanel();
    await api.evalPage(`document.getElementById("liu-kanshan-pet").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    )`);
    await api.waitFor(
      'document.querySelector(".lks-panel").getAttribute("aria-hidden") === "true"',
      2000
    );
    eq(await petState(), "idle", "Escape 关闭后应回到 idle");
  });

  await test("九种姿态切换、图片与装饰", async () => {
    await fresh();
    await openPanel();
    await api.evalPage('document.querySelector(".lks-debug").open = true');
    const states = await api.evalExt(`JSON.stringify(
      LiuKanshanState.STATE_ORDER.map((key) => {
        const config = LiuKanshanState.getStateConfig(key);
        return { key, label: config.label, image: config.image };
      })
    )`);
    const list = JSON.parse(states);
    eq(list.length, 9, "状态数量应为 9");
    for (const item of list) {
      await api.evalPage(
        `document.querySelector('.lks-state-btn[data-state="${item.key}"]').click()`
      );
      await sleep(420);
      eq(await petState(), item.key, "切换后状态应为 " + item.key);
      const rendered = await api.evalPage(`(() => {
        const img = document.querySelector(".lks-pet img");
        const button = document.querySelector(".lks-state-btn[data-state=${item.key}]");
        const deco = document.querySelector(".lks-deco");
        return {
          src: decodeURIComponent(img.src.split("/").pop()),
          alt: img.alt,
          naturalWidth: img.naturalWidth,
          active: button.classList.contains("is-active"),
          pressed: button.getAttribute("aria-pressed"),
          subtitle: document.querySelector(".lks-subtitle").textContent,
          decoHidden: deco.hidden,
          decoText: deco.textContent,
          decoClass: deco.className,
          eyelidHidden: document.querySelector(".lks-eyelid").hidden,
        };
      })()`);
      eq(rendered.src, item.image.split("/").pop(), "图片文件名应为 " + item.image);
      eq(rendered.alt, "刘看山 - " + item.label, "图片 alt 不正确");
      assert(rendered.naturalWidth > 0, "图片应加载成功: " + item.key);
      assert(rendered.active, "状态按钮应高亮: " + item.key);
      eq(rendered.pressed, "true", "状态按钮 aria-pressed 应为 true");
      eq(rendered.subtitle, "AI 桌宠 · " + item.label, "副标题不正确: " + item.key);
      if (item.key === "rest") {
        assert(rendered.decoClass.includes("is-visible"), "rest 应显示 Zzz 装饰");
        eq(rendered.decoText, "Zzz", "rest 装饰文字应为 Zzz");
      } else {
        assert(
          !rendered.decoClass.includes("is-visible"),
          "非 rest 状态不应显示装饰: " + item.key
        );
        eq(rendered.decoText, "", "非 rest 状态装饰应为空: " + item.key);
      }
      if (item.key === "tired" || item.key === "rest") {
        assert(rendered.eyelidHidden, "tired/rest 不应显示眨眼遮盖: " + item.key);
      } else {
        assert(!rendered.eyelidHidden, "普通状态应显示眨眼遮盖: " + item.key);
      }
    }
    await api.evalPage(
      'document.querySelector(".lks-state-btn[data-state=happy_wave]").click()'
    );
    await sleep(400);
    await shot("03-state-happy");
  });

  await test("呼吸动画、眨眼与 reduced-motion", async () => {
    await fresh();
    const duration = await api.evalPage(
      'getComputedStyle(document.querySelector(".lks-pet-float")).animationDuration'
    );
    eq(duration, "4.2s", "idle 呼吸周期应为 4.2s");
    const blinked = await api.waitFor(
      'document.querySelector(".lks-eyelid").classList.contains("is-blinking")',
      8000,
      40
    );
    assert(blinked, "8 秒内应观察到至少一次眨眼");

    await api.cdp.send("Emulation.setEmulatedMedia", {
      media: "",
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await api.reload(1500);
    await api.waitForPet();
    await openPanel();
    const reduced = await api.evalPage(`(() => {
      const float = document.querySelector(".lks-pet-float");
      return {
        matches: matchMedia("(prefers-reduced-motion: reduce)").matches,
        animationName: getComputedStyle(float).animationName,
      };
    })()`);
    assert(reduced.matches, "浏览器应匹配 reduced-motion");
    eq(reduced.animationName, "none", "reduced-motion 下不应播放呼吸动画");
    await api.cdp.send("Emulation.setEmulatedMedia", { media: "", features: [] });
    await api.reload(1400);
    await api.waitForPet();
  });

  await test("状态图片加载失败降级", async () => {
    await fresh();
    await api.cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await api.cdp.send("Network.setBlockedURLs", {
      urls: ["*assets/character/*"],
    });
    api.consoleWarnings.length = 0;
    await api.reload(1500);
    await api.waitForPet();
    await sleep(600);
    const failed = await api.evalPage(`(() => {
      const img = document.querySelector(".lks-pet img");
      return {
        naturalWidth: img.naturalWidth,
        alt: img.alt,
        hostExists: !!document.getElementById("liu-kanshan-pet"),
        petVisible: document.querySelector(".lks-pet").getBoundingClientRect().width > 0,
      };
    })()`);
    eq(failed.naturalWidth, 0, "被拦截的图片不应加载成功");
    assert(failed.hostExists && failed.petVisible, "图片失败时桌宠仍应存在");

    api.consoleWarnings.length = 0;
    await openPanel();
    await sleep(700);
    assert(
      api.consoleWarnings.some((warning) => warning.includes("状态图片加载失败")),
      "切换状态失败时应输出状态图片加载失败警告，实际: " + JSON.stringify(api.consoleWarnings)
    );
    await api.cdp.send("Network.setBlockedURLs", { urls: [] });
    await api.cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
    await openPanel();
    await api.evalPage(
      'document.querySelector(".lks-state-btn[data-state=thinking]").click()'
    );
    await sleep(500);
    const recovered = await api.evalPage(
      'document.querySelector(".lks-pet img").naturalWidth'
    );
    assert(recovered === 418, "解除拦截并切换状态后图片应恢复");
  });

  await test("聊天欢迎语、Agent Core 回复与姿态联动", async () => {
    await fresh();
    await openPanel();
    await waitEnabled(".lks-input");
    await api.setInput(".lks-input", "你好");
    await api.submit(".lks-form");
    await api.waitFor(
      'document.querySelectorAll(".lks-msg:not(.lks-msg--loading)").length >= 3',
      8000
    );
    const messages = await api.evalPage(
      'Array.from(document.querySelectorAll(".lks-msg:not(.lks-msg--loading)")).map((row) => ({ sender: row.className, text: (row.querySelector(".lks-bubble") || row).textContent.trim() }))'
    );
    eq(messages.length, 3, "应有欢迎语、用户消息、桌宠回复三条");
    eq(messages[1].text, "你好", "用户消息不正确");
    assert(messages[2].text.includes(DEFAULT_REPLY), "Agent Core 回复不正确: " + messages[2].text);
    eq(await text(".lks-msg--pet .lks-source"), "GLM 主模型", "模型来源标签不正确");
    eq(await petState(), "happy_wave", "回复后应切换 happy_wave");
    await sleep(1800);
    eq(await petState(), "observing", "回复动画结束后应回到面板观察基础态");
  });

  await test("聊天空输入与不可信文本安全处理", async () => {
    await fresh();
    await openPanel();
    await waitEnabled(".lks-input");
    const before = await count(".lks-msg");
    await api.setInput(".lks-input", "   ");
    await api.submit(".lks-form");
    await sleep(400);
    eq(await count(".lks-msg"), before, "空输入不应产生消息");

    const payload = '<img src=x onerror="window.__lks_xss=1">';
    await api.setInput(".lks-input", payload);
    await api.submit(".lks-form");
    await api.waitFor(
      'document.querySelectorAll(".lks-msg:not(.lks-msg--loading)").length >= 3',
      8000
    );
    const result = await api.evalPage(`(() => {
      const bubbles = Array.from(document.querySelectorAll(".lks-msg--user .lks-bubble"));
      const last = bubbles[bubbles.length - 1];
      return {
        text: last ? last.textContent : "",
        hasImg: !!(last && last.querySelector("img")),
        xss: Boolean(window.__lks_xss),
      };
    })()`);
    eq(result.text, payload, "不可信文本应按原文显示");
    assert(!result.hasImg, "不可信文本不应被解析为 img");
    assert(!result.xss, "不可信文本不应执行脚本");
  });

  await test("今日任务添加/完成/删除/刷新持久化", async () => {
    await fresh();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    for (const value of ["买牛奶", "整理笔记"]) {
      await api.setInput(".lks-task-input", value);
      await api.submit(".lks-task-form");
      await sleep(150);
    }
    eq(await count(".lks-task"), 2, "应有 2 条任务");
    eq(await text(".lks-task-meta"), "完成 0 / 2", "任务统计不正确");
    eq(await text(".lks-tab-badge"), "0/2", "标签角标不正确");

    await api.click(".lks-task-check");
    await sleep(250);
    eq(await text(".lks-task-meta"), "完成 1 / 2", "勾选后统计不正确");
    eq(
      await api.evalPage(
        'document.querySelector(".lks-task-text").classList.contains("is-done")'
      ),
      true,
      "完成任务应加 is-done"
    );

    await api.reload(1500);
    await api.waitForPet();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    eq(await count(".lks-task"), 2, "刷新后任务数量应保留");
    eq(
      await api.evalPage('document.querySelector(".lks-task-check").checked'),
      true,
      "刷新后完成状态应保留"
    );

    await api.click(".lks-task:last-child .lks-task-del");
    await sleep(250);
    eq(await count(".lks-task"), 1, "删除后应剩 1 条");
    await api.reload(1500);
    await api.waitForPet();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    eq(await count(".lks-task"), 1, "删除结果应持久化");
    const stored = await api.storageGet("tasks");
    eq(stored.tasks.items.length, 1, "存储中应保留 1 条任务");
    eq(stored.tasks.items[0].done, true, "存储中完成状态应保留");
    await shot("04-tasks");
  });

  await test("今日任务文本编辑：保存/取消/空值/完成状态/持久化", async () => {
    await fresh();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    for (const value of ["数学作业", "英语阅读", "整理笔记"]) {
      await api.setInput(".lks-task-input", value);
      await api.submit(".lks-task-form");
      await sleep(120);
    }

    const before = await api.storageGet("tasks");
    const beforeIds = before.tasks.items.map((item) => item.id);

    // A. 基本编辑：原文本回填，保存后只改文本。
    await api.click(".lks-task:first-child .lks-task-edit");
    await api.waitFor('document.querySelector(".lks-task-edit-input") !== null', 2000);
    eq(
      await api.evalPage('document.querySelector(".lks-task-edit-input").value'),
      "数学作业",
      "编辑框应回填原任务文本"
    );
    await shot("06-task-edit");
    await api.setInput(".lks-task-edit-input", "高等数学作业");
    await api.click(".lks-task:first-child .lks-task-save");
    await sleep(220);
    eq(
      await text(".lks-task:first-child .lks-task-text"),
      "高等数学作业",
      "保存后应显示新任务文本"
    );

    // D. 完成状态保留。
    await api.click(".lks-task:first-child .lks-task-check");
    await sleep(180);
    await api.click(".lks-task:first-child .lks-task-edit");
    await api.waitFor('document.querySelector(".lks-task-edit-input") !== null', 2000);
    await api.setInput(".lks-task-edit-input", "完成高等数学作业");
    await api.click(".lks-task:first-child .lks-task-save");
    await sleep(220);
    eq(
      await text(".lks-task:first-child .lks-task-text"),
      "完成高等数学作业",
      "完成状态下也应能修改文本"
    );
    eq(await text(".lks-task-meta"), "完成 1 / 3", "编辑不应改变完成统计");
    const afterDone = await api.storageGet("tasks");
    eq(afterDone.tasks.items[0].done, true, "编辑后完成状态应保留");

    // B. 取消编辑：不写存储、不改变原文本。
    await api.click(".lks-task:nth-child(2) .lks-task-edit");
    await api.waitFor('document.querySelector(".lks-task-edit-input") !== null', 2000);
    await api.setInput(".lks-task-edit-input", "英语听力");
    await api.click(".lks-task:nth-child(2) .lks-task-cancel");
    await sleep(180);
    eq(
      await text(".lks-task:nth-child(2) .lks-task-text"),
      "英语阅读",
      "取消后应恢复原文本"
    );
    const afterCancel = await api.storageGet("tasks");
    eq(afterCancel.tasks.items[1].text, "英语阅读", "取消编辑不应写入存储");

    // C. 空文本：阻止保存并提示，仍停留在编辑态。
    await api.click(".lks-task:nth-child(3) .lks-task-edit");
    await api.waitFor('document.querySelector(".lks-task-edit-input") !== null', 2000);
    await api.setInput(".lks-task-edit-input", "   ");
    await api.click(".lks-task:nth-child(3) .lks-task-save");
    await sleep(150);
    eq((await text(".lks-status")).includes("不能为空"), true, "空白文本应提示不能为空");
    eq(
      await api.evalPage('document.querySelectorAll(".lks-task-edit-input").length'),
      1,
      "编辑态不应出现多个输入框"
    );
    await api.click(".lks-task:nth-child(3) .lks-task-cancel");
    await sleep(150);
    eq(
      await text(".lks-task:nth-child(3) .lks-task-text"),
      "整理笔记",
      "空文本取消后应保留原文本"
    );

    // F. 多任务独立编辑。
    await api.click(".lks-task:nth-child(3) .lks-task-edit");
    await api.waitFor('document.querySelector(".lks-task-edit-input") !== null', 2000);
    await api.setInput(".lks-task-edit-input", "整理房间");
    await api.click(".lks-task:nth-child(3) .lks-task-save");
    await sleep(220);
    eq(await text(".lks-task:first-child .lks-task-text"), "完成高等数学作业", "第一条不应被误改");
    eq(await text(".lks-task:nth-child(2) .lks-task-text"), "英语阅读", "第二条不应被误改");
    eq(await text(".lks-task:nth-child(3) .lks-task-text"), "整理房间", "第三条应被修改");

    // 长文本：输入框与存储都按 80 字符上限处理。
    const longText = "长".repeat(100);
    await api.click(".lks-task:nth-child(3) .lks-task-edit");
    await api.waitFor('document.querySelector(".lks-task-edit-input") !== null', 2000);
    await api.setInput(".lks-task-edit-input", longText);
    await api.click(".lks-task:nth-child(3) .lks-task-save");
    await sleep(220);
    eq(
      await api.evalPage('document.querySelector(".lks-task:nth-child(3) .lks-task-text").textContent.length'),
      80,
      "超长任务文本应截到 80 字符且不破坏布局"
    );

    // E. 刷新持久化与 ID 保持。
    await api.reload(1500);
    await api.waitForPet();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    eq(await text(".lks-task:first-child .lks-task-text"), "完成高等数学作业", "刷新后第一条修改应保留");
    eq(await text(".lks-task:nth-child(2) .lks-task-text"), "英语阅读", "刷新后第二条应保留");
    eq(
      await api.evalPage('document.querySelector(".lks-task:first-child .lks-task-check").checked'),
      true,
      "刷新后完成状态应保留"
    );
    const afterReload = await api.storageGet("tasks");
    eq(
      afterReload.tasks.items.map((item) => item.id).join(","),
      beforeIds.join(","),
      "编辑不应重建任务或改变任务 ID"
    );
  });

  await test("任务输入边界与 50 条上限", async () => {
    await fresh();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    const emptyBefore = await count(".lks-task");
    await api.setInput(".lks-task-input", "   ");
    await api.submit(".lks-task-form");
    await sleep(200);
    eq(await count(".lks-task"), emptyBefore, "空白任务不应添加");

    const longText = "学".repeat(100);
    await api.setInput(".lks-task-input", longText);
    await api.submit(".lks-task-form");
    await sleep(250);
    const firstLength = await api.evalPage(
      'document.querySelector(".lks-task-text").textContent.length'
    );
    eq(firstLength, 80, "任务文本应截断到 80 字");

    for (let index = 1; index < 50; index += 1) {
      await api.setInput(".lks-task-input", "任务" + index);
      await api.submit(".lks-task-form");
      await sleep(35);
    }
    eq(await count(".lks-task"), 50, "应能保存 50 条任务");
    await api.setInput(".lks-task-input", "第 51 条");
    await api.submit(".lks-task-form");
    await sleep(250);
    eq(await text(".lks-status"), "最多保存 50 条任务。", "超过上限提示不正确");
    eq(await count(".lks-task"), 50, "超过上限后不应新增");
  });

  await test("任务文本修改能力", async () => {
    await fresh();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    await api.setInput(".lks-task-input", "需要修改的任务");
    await api.submit(".lks-task-form");
    await sleep(200);
    await api.evalPage(
      'document.querySelector(".lks-task-text").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))'
    );
    await sleep(250);
    const hasEditor = await api.evalPage(
      '!!document.querySelector(".lks-task input.lks-input, .lks-task textarea")'
    );
    assert(
      hasEditor,
      "未提供任务文本编辑入口（双击无编辑框、无编辑按钮）；阶段 3 计划只要求添加/删除/标记完成，阶段五清单要求“修改”，按现状记为 FAIL"
    );
  });

  await test("跨天任务重置与损坏数据容错", async () => {
    await fresh();
    await api.storageSet({
      tasks: {
        date: "2000-01-01",
        items: [{ id: "old", text: "旧任务", done: false }],
      },
    });
    await api.reload(1500);
    await api.waitForPet();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    eq(await count(".lks-task"), 0, "跨天后旧任务应清空");
    eq(await text(".lks-task-meta"), "今天还没有任务，先加一件小事吧。", "空任务文案不正确");
    const key = await api.evalExt("LiuKanshanStorage.getDateKey()");
    eq((await api.storageGet("tasks")).tasks.date, key, "存储日期应更新为今天");

    await api.storageSet({
      tasks: {
        date: key,
        items: [
          { id: 1, text: "   ", done: "yes" },
          { id: 2, done: 0 },
          { id: 3, text: "有效任务", done: 1 },
        ],
      },
      mood: { date: "bad-date", mood: "unknown" },
      pomodoro: { focusMinutes: "abc" },
      usage: { dates: ["bad", "2026-01-01", null] },
    });
    await api.reload(1500);
    await api.waitForPet();
    await openTab("tasks");
    await waitEnabled(".lks-task-input");
    eq(await count(".lks-task"), 1, "损坏任务项应被过滤，仅保留有效项");
    eq(await text(".lks-task-text"), "有效任务", "有效任务文本不正确");
  });

  await test("番茄钟开始/暂停/继续/重置", async () => {
    await fresh();
    await openTab("pomodoro");
    await waitEnabled("#lks-view-pomodoro .lks-select");
    await api.evalPage(`(() => {
      const select = document.querySelector("#lks-view-pomodoro .lks-select");
      select.value = "custom";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(200);
    await waitEnabled(".lks-pomo-custom-input");
    await api.setInput(".lks-pomo-custom-input", "1");
    await api.clickByText(".lks-pomo-custom", "应用");
    await sleep(250);
    eq(await text(".lks-pomo-time"), "01:00", "自定义 1 分钟后应显示 01:00");
    eq((await api.storageGet("pomodoro")).pomodoro.focusMinutes, 1, "设置应保存为 1 分钟");

    await api.clickByText(".lks-pomo-controls", "开始");
    await sleep(1300);
    const runningTime = await text(".lks-pomo-time");
    assert(runningTime !== "01:00", "开始后倒计时应减少，实际 " + runningTime);
    eq(await petState(), "focus", "专注中应为 focus");

    await api.clickByText(".lks-pomo-controls", "暂停");
    await sleep(250);
    const pausedTime = await text(".lks-pomo-time");
    eq(await petState(), "idle", "暂停后应回到 idle");
    await sleep(1300);
    eq(await text(".lks-pomo-time"), pausedTime, "暂停期间倒计时应冻结");
    eq(await text(".lks-pomo-controls button"), "继续", "暂停后按钮应显示“继续”");

    await api.clickByText(".lks-pomo-controls", "继续");
    await sleep(1300);
    assert((await text(".lks-pomo-time")) !== pausedTime, "继续后倒计时应恢复");
    eq(await petState(), "focus", "继续后应为 focus");

    await api.clickByText(".lks-pomo-controls", "重置");
    await sleep(250);
    eq(await text(".lks-pomo-time"), "01:00", "重置后应回到 01:00");
    eq(await petState(), "idle", "重置后应回到 idle");
    eq(await text(".lks-pomo-status"), "已重置。", "重置提示不正确");
  });

  await test("番茄钟设置持久化与非法值", async () => {
    await fresh();
    await openTab("pomodoro");
    await waitEnabled("#lks-view-pomodoro .lks-select");
    await api.evalPage(`(() => {
      const select = document.querySelector("#lks-view-pomodoro .lks-select");
      select.value = "custom";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(200);
    await waitEnabled(".lks-pomo-custom-input");
    for (const value of ["0", "121", ""]) {
      await api.setInput(".lks-pomo-custom-input", value);
      await api.clickByText(".lks-pomo-custom", "应用");
      await sleep(150);
      eq(
        await text(".lks-pomo-status"),
        "请输入 1–120 之间的整数分钟。",
        "非法值 " + JSON.stringify(value) + " 应被拒绝"
      );
    }

    await api.evalPage(`(() => {
      const select = document.querySelector("#lks-view-pomodoro .lks-select");
      select.value = "5";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(300);
    eq(await text(".lks-pomo-time"), "05:00", "选择 5 分钟后应显示 05:00");
    await api.reload(1500);
    await api.waitForPet();
    await openTab("pomodoro");
    await waitEnabled("#lks-view-pomodoro .lks-select");
    eq(
      await api.evalPage('document.querySelector("#lks-view-pomodoro .lks-select").value'),
      "5",
      "刷新后应恢复 5 分钟设置"
    );
    eq(await text(".lks-pomo-time"), "05:00", "刷新后倒计时应为 05:00");
  });

  await test("番茄钟阶段结束与休眠恢复（模块级）", async () => {
    await fresh();
    const result = await api.evalExt(`(() => {
      const realNow = Date.now;
      let fakeNow = realNow();
      const events = [];
      const pomodoro = LiuKanshanPomodoro.createPomodoro({
        focusMinutes: 1,
        onPhaseEnd: (phase, snapshot) => events.push({ phase, snapshot }),
      });
      Date.now = () => fakeNow;
      try {
        pomodoro.start();
        fakeNow += 61000;
        const afterFocus = pomodoro.sync();
        pomodoro.start();
        fakeNow += 301000;
        const afterBreak = pomodoro.sync();
        return {
          events: events.map((entry) => entry.phase),
          afterFocus,
          afterBreak,
          final: pomodoro.getSnapshot(),
        };
      } finally {
        Date.now = realNow;
        pomodoro.destroy();
      }
    })()`);
    eq(result.events.join(","), "focus,break", "应依次结束专注与休息阶段");
    eq(result.afterFocus.phase, "break", "专注结束后应切到休息");
    eq(result.afterFocus.remaining, 300, "休息阶段应为 300 秒");
    eq(result.afterBreak.phase, "focus", "休息结束后应切回专注");
    eq(result.final.status, "idle", "阶段切换后应为 idle");
  });

  await test("番茄钟整分钟端到端结束", async () => {
    await fresh();
    await openTab("pomodoro");
    await waitEnabled("#lks-view-pomodoro .lks-select");
    await api.evalPage(`(() => {
      const select = document.querySelector("#lks-view-pomodoro .lks-select");
      select.value = "custom";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(200);
    await waitEnabled(".lks-pomo-custom-input");
    await api.setInput(".lks-pomo-custom-input", "1");
    await api.clickByText(".lks-pomo-custom", "应用");
    await sleep(200);
    await api.clickByText(".lks-pomo-controls", "开始");
    await sleep(62000);
    const after = await api.evalPage(`(() => ({
      time: document.querySelector(".lks-pomo-time").textContent,
      phase: document.querySelector(".lks-pomo-phase").textContent,
      messages: Array.from(document.querySelectorAll(".lks-bubble")).map((b) => b.textContent),
      state: null,
    }))()`);
    eq(after.phase, "休息时间", "专注结束后应显示休息时间");
    eq(after.time, "05:00", "休息倒计时应为 05:00");
    assert(
      after.messages.some((message) => message.includes("专注结束啦")),
      "应追加专注结束消息"
    );
    await api.clickByText(".lks-pomo-controls", "重置");
    await sleep(200);
    eq(await petState(), "idle", "重置后应回到 idle");
  });

  await test("知识纸条打开/切换/关闭/重开", async () => {
    await fresh();
    const initial = await api.evalPage(`(() => ({
      cardHidden: document.querySelector(".lks-note-card").hidden,
      emptyHidden: document.querySelector(".lks-note-empty").hidden,
      emptyText: document.querySelector(".lks-note-empty-text").textContent,
    }))()`);
    eq(initial.cardHidden, true, "初始纸条应隐藏");
    eq(initial.emptyHidden, false, "初始应显示空状态");
    eq(initial.emptyText, "纸条收起来了。", "空状态文案不正确");

    await openTab("note");
    const first = await text(".lks-note-text");
    assert(first.length > 0, "纸条应有内容");
    eq(
      await api.evalPage('document.querySelector(".lks-note-card").hidden'),
      false,
      "进入纸条标签后应自动显示纸条"
    );
    eq(await petState(), "note_push", "打开纸条应为 note_push");
    await api.clickByText(".lks-note-actions", "换一条");
    await sleep(250);
    const second = await text(".lks-note-text");
    assert(second !== first, "换一条后内容应变化");
    eq(await petState(), "note_push", "切换纸条应保持 note_push");

    await api.clickByText(".lks-note-actions", "关闭");
    await sleep(250);
    eq(
      await api.evalPage('document.querySelector(".lks-note-card").hidden'),
      true,
      "关闭后纸条应隐藏"
    );
    eq(
      await api.evalPage('document.querySelector(".lks-note-empty").hidden'),
      false,
      "关闭后应显示空状态"
    );
    eq(await petState(), "observing", "关闭纸条应回到面板观察基础态");

    await api.clickByText(".lks-note-empty", "打开纸条");
    await sleep(250);
    eq(await text(".lks-note-text"), second, "重新打开应保留当前纸条");
    await api.clickByText(".lks-note-actions", "关闭");
    await openTab("chat");
    await openTab("note");
    eq(
      await api.evalPage('document.querySelector(".lks-note-card").hidden'),
      true,
      "切换标签后纸条应保持关闭"
    );
  });

  await test("情绪签到四种选择、姿态与持久化", async () => {
    await fresh();
    await openTab("mood");
    await waitEnabled(".lks-mood-btn");
    eq(await text(".lks-mood-status"), "今天感觉怎么样？", "初始签到文案不正确");
    const expectations = [
      ["happy", "开心", "happy_wave"],
      ["calm", "平静", "idle"],
      ["tired", "有点累", "tired"],
      ["worried", "有点烦恼", "worried_hold"],
    ];
    for (const [mood, label, state] of expectations) {
      await api.click('.lks-mood-btn[data-mood="' + mood + '"]');
      await sleep(250);
      eq(await petState(), state, mood + " 应联动 " + state);
      eq(await text(".lks-mood-status"), "今天已签到：" + label + "。", mood + " 签到文案不正确");
      eq(
        await api.evalPage(
          `document.querySelector('.lks-mood-btn[data-mood="${mood}"]').classList.contains("is-active")`
        ),
        true,
        mood + " 按钮应高亮"
      );
    }
    const stored = await api.storageGet(["mood", "usage"]);
    eq(stored.mood.mood, "worried", "存储应保存最后一次情绪");
    const todayKey = await api.evalExt("LiuKanshanStorage.getDateKey()");
    assert(stored.usage.dates.includes(todayKey), "usage 应记录今天");

    await api.reload(1500);
    await api.waitForPet();
    await openTab("mood");
    await waitEnabled(".lks-mood-btn");
    eq(await text(".lks-mood-status"), "今天已签到：有点烦恼。", "刷新后签到状态不正确");
    eq(
      await api.evalPage(
        'document.querySelector(".lks-mood-btn[data-mood=worried]").classList.contains("is-active")'
      ),
      true,
      "刷新后应高亮最后选择的情绪"
    );
  });

  await test("情绪历史显示与损坏数据", async () => {
    await fresh();
    await api.storageSet({ mood: { date: "2000-01-01", mood: "happy" } });
    await api.reload(1500);
    await api.waitForPet();
    await openTab("mood");
    await waitEnabled(".lks-mood-btn");
    eq(await text(".lks-mood-status"), "上次签到：1月1日 · 开心。", "历史签到文案不正确");
    await api.click('.lks-mood-btn[data-mood="calm"]');
    await sleep(250);
    eq(await text(".lks-mood-status"), "今天已签到：平静。", "重新签到后文案不正确");
    const mood = (await api.storageGet("mood")).mood;
    eq(Object.keys(mood).sort().join(","), "date,mood", "只应保存最近一次情绪，不保存完整历史");

    await api.storageSet({ mood: { date: "bad-date", mood: "unknown" } });
    await api.reload(1500);
    await api.waitForPet();
    await openTab("mood");
    await waitEnabled(".lks-mood-btn");
    eq(await text(".lks-mood-status"), "今天感觉怎么样？", "损坏情绪应回退到初始文案");
  });

  await test("文章页面读取与 AI 摘要卡片", async () => {
    await fresh("/p/2001");
    await readPage();
    await waitReadDone();
    eq(await text(".lks-page-status"), "读取完成，AI 分析已生成。", "读取状态不正确");
    const card = await api.evalPage(`(() => {
      const card = document.querySelector(".lks-knowledge-card");
      return {
        hidden: card.hidden,
        title: document.querySelector(".lks-kc-title").textContent,
        meta: document.querySelector(".lks-kc-meta").textContent,
        paragraphs: document.querySelectorAll(".lks-kc-paragraphs .lks-kc-p").length,
        points: document.querySelectorAll(".lks-kc-points .lks-kc-point").length,
        tip: document.querySelector(".lks-kc-tip").textContent,
        text: card.textContent,
      };
    })()`);
    eq(card.hidden, false, "读取成功后卡片应显示");
    assert(card.title.includes("把学习变成习惯"), "卡片标题不正确: " + card.title);
    assert(card.meta.startsWith("文章"), "来源标签应为文章: " + card.meta);
    assert(card.meta.includes("GLM 主模型"), "卡片 meta 应显示模型来源: " + card.meta);
    assert(card.paragraphs >= 1, "核心内容段落不应为空");
    assert(card.points >= 1, "关键观点不应为空");
    assert(card.tip.length > 0, "学习提示不应为空");
    eq(await petState(), "note_push", "读取成功后应为 note_push");
    const storage = await api.storageGet(null);
    assert(!JSON.stringify(storage).includes("降低开始的阻力"), "正文不应写入本地存储");
    await shot("05-page-article");
  });

  await test("回答读取与问题描述兜底", async () => {
    await fresh("/question/1001");
    await readPage();
    await waitReadDone();
    assert((await text(".lks-page-status")).includes("读取完成"), "回答页应读取成功");
    const card = await api.evalPage(`(() => ({
      title: document.querySelector(".lks-kc-title").textContent,
      meta: document.querySelector(".lks-kc-meta").textContent,
      text: document.querySelector(".lks-knowledge-card").textContent,
    }))()`);
    assert(card.title.includes("如何高效学习"), "回答页标题不正确: " + card.title);
    assert(card.meta.startsWith("回答"), "来源标签应为回答: " + card.meta);
    assert(!card.text.includes("评论区内容不应进入摘要"), "评论区不应进入摘要");

    await fresh("/question/1002");
    await readPage();
    await waitReadDone();
    assert((await text(".lks-page-status")).includes("读取完成"), "只有问题描述的页面也应读取成功");
    assert((await text(".lks-kc-meta")).startsWith("问题描述"), "来源标签应为问题描述");
    assert((await text(".lks-kc-title")).includes("如何高效学习"), "问题描述标题不正确");
  });

  await test("无正文页面读取失败", async () => {
    await fresh("/question/1003");
    await readPage();
    await waitReadDone();
    assert((await text(".lks-page-status")).includes("读取失败"), "空页面应读取失败");
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      true,
      "失败时不应显示摘要卡片"
    );
    eq(await petState(), "worried_hold", "失败时应为 worried_hold");

    await fresh("/");
    await readPage();
    await waitReadDone();
    assert((await text(".lks-page-status")).includes("读取失败"), "首页应读取失败");
    assert(
      (await api.evalPage('!!document.getElementById("liu-kanshan-pet")')),
      "读取失败后桌宠仍应存在"
    );
  });

  await test("长文分段总结与完整性", async () => {
    await fresh("/p/3001");
    await readPage();
    await waitReadDone();
    assert(
      (await text(".lks-page-status")).includes("长文总结已生成"),
      "长文应走分段总结: " + (await text(".lks-page-status"))
    );
    assert((await text(".lks-kc-meta")).includes("分 3 段"), "卡片 meta 应包含分段数");
    assert((await text(".lks-kc-eyebrow")).includes("AI 长文总结"), "卡片应标记长文总结");
    assert((await count(".lks-kc-chapter")) >= 1, "长文应渲染章节总结");
    const truncated = await api.evalPage(
      'document.querySelector(".lks-kc-truncated").hidden'
    );
    eq(truncated, true, "未超过 8000 字符时不应显示截断提示");
  });

  await test("取消读取后不产生迟到结果", async () => {
    await fresh("/p/2001");
    await openTab("page");
    const cancelClick = await api.evalPage(`(() => {
      const root = document.querySelector(".lks-page-actions");
      const buttons = Array.from(root.querySelectorAll("button"));
      const read = buttons.find((button) => button.textContent.trim() === "帮我看看当前页面");
      const cancel = buttons.find((button) => button.textContent.trim() === "取消");
      read.click();
      const cancelVisible = !cancel.hidden;
      cancel.click();
      return { cancelVisible, status: document.querySelector(".lks-page-status").textContent };
    })()`);
    assert(cancelClick.cancelVisible, "读取开始后取消按钮应可见");
    await sleep(300);
    eq(await text(".lks-page-status"), "已取消读取，本次临时内容已清除。", "取消提示不正确");
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      true,
      "取消后卡片应隐藏"
    );
    await sleep(1000);
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      true,
      "取消后不应出现迟到的摘要卡片"
    );
    eq(await petState(), "observing", "取消后应回到面板打开时的观察姿态");
  });

  await test("SPA 跳转清除旧摘要", async () => {
    await fresh("/p/2001");
    await readPage();
    await waitReadDone();
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      false,
      "前置条件：卡片应显示"
    );
    await api.evalPage(`(() => {
      history.pushState({}, "", "/question/1002");
      window.dispatchEvent(new PopStateEvent("popstate"));
    })()`);
    await sleep(500);
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      true,
      "SPA 跳转后旧卡片应清除"
    );
    assert(
      (await text(".lks-page-status")).includes("页面已切换"),
      "应提示页面已切换: " + (await text(".lks-page-status"))
    );
    await sleep(800);
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      true,
      "跳转后不应重新出现旧卡片"
    );
  });

  await test("重新生成/重新读取/关闭卡片", async () => {
    await fresh("/p/2001");
    await readPage();
    await waitReadDone();
    const firstTitle = await text(".lks-kc-title");
    await api.clickByText(".lks-kc-actions", "重新生成");
    await api.waitFor(
      'document.querySelector(".lks-page-status")?.textContent.includes("AI 分析已生成")',
      8000
    );
    eq(await text(".lks-page-status"), "读取完成，AI 分析已生成。", "重新生成提示不正确");
    eq(await text(".lks-kc-title"), firstTitle, "重新生成后标题应保持一致");
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      false,
      "重新生成后卡片应显示"
    );

    await api.clickByText(".lks-kc-actions", "重新读取");
    await waitReadDone();
    assert((await text(".lks-page-status")).includes("读取完成"), "重新读取应完成");
    await api.clickByText(".lks-kc-actions", "关闭");
    await sleep(300);
    eq(
      await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
      true,
      "关闭后卡片应隐藏"
    );
    eq(
      await text(".lks-page-status"),
      "知识卡片已关闭，本次临时正文已清除。",
      "关闭后状态应提示临时正文已清除"
    );
  });

  await test("复制摘要", async () => {
    await fresh("/p/2001");
    await readPage();
    await waitReadDone();
    await api.clickByText(".lks-kc-actions", "复制摘要");
    await sleep(500);
    const status = await text(".lks-page-status");
    assert(
      status === "摘要已复制到剪贴板。" ||
        status === "复制失败，请手动选择卡片中的文字复制。",
      "复制结果提示不正确: " + status
    );
  });

  await test("读取时过滤隐藏/脚本/图片内容", async () => {
    const html = articlePage()
      .replace(
        "<p>习惯的养成不靠意志力，而靠降低开始的阻力。先把书打开，只读五分钟。</p>",
        '<p hidden>HIDDEN_MARKER_1</p><div style="display:none">HIDDEN_MARKER_2</div><p>可见段落：习惯从降低阻力开始。</p><p><img src=x alt="图片说明文字"></p>'
      )
      .replace(
        "</article>",
        "<script>window.__lks_script_xss=1;/*SCRIPT_MARKER*/</script></article>"
      );
    api.setRoute("/p/2001", html);
    try {
      await fresh("/p/2001");
      await readPage();
      await waitReadDone();
      const card = await api.evalPage(`(() => ({
        text: document.querySelector(".lks-knowledge-card").textContent,
        hasImg: !!document.querySelector(".lks-knowledge-card img"),
      }))()`);
      assert(!card.text.includes("HIDDEN_MARKER_1"), "hidden 内容不应进入摘要");
      assert(!card.text.includes("HIDDEN_MARKER_2"), "display:none 内容不应进入摘要");
      assert(!card.text.includes("SCRIPT_MARKER"), "页面脚本文本不应进入摘要");
      assert(!card.hasImg, "卡片不应包含页面图片");
    } finally {
      api.setRoute("/p/2001", articlePage());
    }
  });

  console.log("\n================ SUMMARY ================");
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
  for (const result of RESULTS) {
    counts[result.status] += 1;
    console.log(result.status + "  " + result.name + (result.detail ? "  :: " + result.detail : ""));
  }
  console.log(
    "PASS=" + counts.PASS + " FAIL=" + counts.FAIL + " BLOCKED=" + counts.BLOCKED
  );
  fs.writeFileSync(
    path.join(__dirname, "results-functional.json"),
    JSON.stringify({ counts, results: RESULTS }, null, 2)
  );
}

main()
  .catch((error) => {
    console.error("测试主流程失败:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mockAgent) await mockAgent.close();
    if (api) await close(api);
  });

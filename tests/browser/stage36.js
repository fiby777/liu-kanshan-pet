/* 阶段三十六：桌宠互动界面整合测试（五入口、学习概览、探索/更多、返回与小屏）。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage36.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try { await fn(); RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started }); console.log("PASS (" + (Date.now() - started) + "ms)"); }
  catch (error) { RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message }); console.log("FAIL: " + error.message); }
}
function todayKey() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
}

let api; let mockAgent;
(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  const today = todayKey();
  try {
    await api.goto("https://www.zhihu.com/question/1001?case=" + Date.now(), 1600);
    await api.waitForPet();
    await api.storageClear();
    await api.storageSet({
      tasks: {
        date: today,
        items: [
          { id: "task_36_a", text: "整理错题", done: false, createdAt: today + "T09:00:00.000Z" },
          { id: "task_36_b", text: "复习中值定理", done: false, createdAt: today + "T09:10:00.000Z" },
          { id: "task_36_c", text: "已完成任务", done: true, createdAt: today + "T09:20:00.000Z" },
        ],
      },
      learningRecords: [
        { id: "record_36_a", date: today, subject: "math", topic: "中值定理", action: "练习", minutes: 20, createdAt: today + "T10:00:00.000Z" },
        { id: "record_36_b", date: today, subject: "math", topic: "极限", action: "阅读", minutes: 15, createdAt: today + "T10:30:00.000Z" },
      ],
      learningReviews: [],
    });
    await api.reload(1400);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);

    await test("四入口、聊天主界面与旧标签隐藏", async () => {
      const nav = await api.evalPage('[...document.querySelectorAll(".lks-primary-btn")].map((button) => button.dataset.primary)');
      assert(JSON.stringify(nav) === JSON.stringify(["chat", "explore", "study", "more"]), "一级入口不正确：" + JSON.stringify(nav));
      assert(await api.evalPage('document.getElementById("lks-view-chat")?.hidden === false'), "对话视图不可见");
      assert(await api.evalPage('document.querySelector(".lks-tabs")?.hidden === true'), "旧标签未隐藏");
      assert(await api.evalPage('document.querySelectorAll(".lks-tabs .lks-tab").length === 9'), "旧标签 DOM 未保留");
      assert(await api.evalPage('document.getElementById("lks-zhihu-open")?.hidden === true'), "旧发现按钮仍显示");
      assert(await api.evalPage('document.getElementById("lks-knowledge-space-open") == null'), "一级知识库入口仍存在");
      assert(await api.evalPage('document.getElementById("lks-memory-open")?.hidden !== true'), "记忆按钮不应隐藏");
      assert(await api.evalPage('document.querySelector(".lks-primary-btn.is-active")?.dataset.primary === "chat"'), "对话一级入口未激活");
    });

    await test("探索页个人知识库入口可直接打开知识空间", async () => {
      await api.click("#lks-primary-explore");
      await api.waitFor('document.getElementById("lks-view-explore")?.hidden === false', 2000);
      await api.click("#lks-explore-kb");
      await api.waitFor('document.getElementById("lks-knowledge-space")?.hidden === false', 3000);
      const text = await api.evalPage('document.getElementById("lks-knowledge-space")?.innerText || ""');
      assert(text.includes("个人知识空间"), "探索页知识库入口未打开知识空间");
      await api.click(".lks-kb-close");
      await api.waitFor('document.getElementById("lks-knowledge-space")?.hidden === true', 2000);
      assert(await api.evalPage('document.getElementById("lks-view-explore")?.hidden === false'), "关闭知识库后未回到探索页");
    });

    await test("今日学习展示真实任务、记录与待复习并进入番茄钟", async () => {
      await api.click("#lks-primary-study");
      await api.waitFor('document.getElementById("lks-view-study")?.hidden === false', 2500);
      await api.waitFor('document.getElementById("lks-study-tasks-value")?.textContent === "2"', 3000);
      await api.waitFor('document.getElementById("lks-study-review-value")?.textContent === "0"', 3000);
      assert(await api.evalPage('document.getElementById("lks-study-review-value")?.textContent === "0"'), "待复习数字不真实");
      assert(await api.evalPage('document.getElementById("lks-study-record-list")?.innerText.includes("35 分钟")'), "今日学习时长未展示");
      assert(await api.evalPage('document.getElementById("lks-study-task-list")?.innerText.includes("整理错题")'), "待办任务未展示");
      assert(await api.evalPage('document.querySelector(".lks-primary-btn.is-active")?.dataset.primary === "study"'), "学习入口未激活");
      await api.screenshot(path.join(__dirname, "shots", "36-study.png"));
      await api.click("#lks-study-start");
      await api.waitFor('document.getElementById("lks-view-pomodoro")?.hidden === false', 2000);
      assert(await api.evalPage('document.querySelector(".lks-study-nav")?.hidden === false'), "学习导航未显示");
      assert(await api.evalPage('document.querySelector(".lks-study-nav-btn.is-active")?.dataset.studyNav === "pomodoro"'), "专注导航未激活");
    });

    await test("探索页四个卡片复用现有功能", async () => {
      await api.click("#lks-primary-explore");
      await api.waitFor('document.getElementById("lks-view-explore")?.hidden === false', 2000);
      const cards = await api.evalPage('document.querySelectorAll("#lks-view-explore .lks-explore-card").length');
      assert(cards === 4, "探索卡片数量不正确：" + cards);
      await api.screenshot(path.join(__dirname, "shots", "36-explore.png"));
      await api.click("#lks-explore-zhihu");
      await api.waitFor('document.getElementById("lks-zhihu-explore")?.hidden === false', 2500);
      const text = await api.evalPage('document.getElementById("lks-zhihu-explore")?.innerText || ""');
      assert(text.includes("搜索") || text.includes("热榜"), "知乎发现覆盖层未打开");
      await api.click(".lks-zhihu-close");
      await api.waitFor('document.getElementById("lks-zhihu-explore")?.hidden === true', 2000);
      assert(await api.evalPage('document.getElementById("lks-view-explore")?.hidden === false'), "关闭覆盖层后探索页丢失");
    });

    await test("更多面板收纳工具且每个子页面可返回", async () => {
      await api.click("#lks-primary-more");
      await api.waitFor('document.getElementById("lks-view-more")?.hidden === false', 2000);
      assert(await api.evalPage('document.querySelectorAll("#lks-view-more .lks-more-item").length >= 8'), "更多面板入口不足");
      const children = [
        ["note", "lks-more-note"],
        ["mood", "lks-more-mood"],
        ["proactive", "lks-more-proactive"],
        ["page", "lks-more-page"],
        ["emotion", "lks-more-emotion"],
      ];
      for (const [view, entry] of children) {
        await api.click("#" + entry);
        await api.waitFor('document.getElementById("lks-view-' + view + '")?.hidden === false', 2500);
        assert(await api.evalPage('document.querySelector(".lks-primary-btn.is-active")?.dataset.primary === "more"'), "更多入口未保持激活：" + view);
        assert(await api.evalPage('document.querySelector(".lks-study-nav")?.hidden === true'), "辅助视图不应显示学习导航：" + view);
        assert(await api.evalPage('document.getElementById("lks-more-back-' + view + '")?.hidden === false'), "子页面缺少返回按钮：" + view);
        if (view === "note") await api.screenshot(path.join(__dirname, "shots", "36-more-child.png"));
        await api.click("#lks-more-back-" + view);
        await api.waitFor('document.getElementById("lks-view-more")?.hidden === false', 2500);
        assert(await api.evalPage('document.querySelector(".lks-primary-btn.is-active")?.dataset.primary === "more"'), "返回后未回到更多：" + view);
      }
      await api.screenshot(path.join(__dirname, "shots", "36-more.png"));
    });

    await test("学习导航无复习入口且学习中心复习可用", async () => {
      await api.click("#lks-primary-study");
      await api.waitFor('document.getElementById("lks-view-study")?.hidden === false', 2000);
      const studyNav = await api.evalPage('[...document.querySelectorAll(".lks-study-nav-btn")].map((button) => button.dataset.studyNav)');
      assert(JSON.stringify(studyNav) === JSON.stringify(["study", "tasks", "pomodoro", "learning"]), "学习导航不应包含复习：" + JSON.stringify(studyNav));
      await api.click('.lks-study-nav-btn[data-study-nav="tasks"]');
      await api.waitFor('document.getElementById("lks-view-tasks")?.hidden === false', 2000);
      await api.click('.lks-study-nav-btn[data-study-nav="learning"]');
      await api.waitFor('document.getElementById("lks-view-learning")?.hidden === false', 2500);
      await api.click('.lks-learning-mode[data-mode="review"]');
      await api.waitFor('document.querySelector(".lks-learning-mode.is-active")?.dataset.mode === "review"', 2500);
      await api.click("#lks-primary-chat");
      await api.waitFor('document.getElementById("lks-view-chat")?.hidden === false', 2000);
      assert(await api.evalPage('document.querySelector(".lks-study-nav")?.hidden === true'), "回到对话后学习导航未隐藏");
    });

    await test("切页保留聊天草稿与消息", async () => {
      await api.setInput(".lks-chat-input", "界面切换时要保留的草稿");
      const before = await api.evalPage('document.querySelector(".lks-messages")?.innerText || ""');
      await api.click("#lks-primary-study");
      await api.waitFor('document.getElementById("lks-view-study")?.hidden === false', 2000);
      await api.click("#lks-primary-explore");
      await api.waitFor('document.getElementById("lks-view-explore")?.hidden === false', 2000);
      await api.click("#lks-primary-chat");
      await api.waitFor('document.getElementById("lks-view-chat")?.hidden === false', 2000);
      assert(await api.evalPage('document.querySelector(".lks-chat-input")?.value === "界面切换时要保留的草稿"'), "聊天草稿丢失");
      assert(await api.evalPage('document.querySelector(".lks-messages")?.innerText || ""') === before, "聊天消息被重置");
      await api.screenshot(path.join(__dirname, "shots", "36-navigation.png"));
    });

    await test("360 宽小屏不横向溢出且入口可点", async () => {
      await api.cdp.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
      await sleep(500);
      await api.click("#lks-primary-more");
      await api.waitFor('document.getElementById("lks-view-more")?.hidden === false', 2000);
      const layout = await api.evalPage(`(() => {
        const panel = document.getElementById("lks-panel");
        const nav = document.querySelector(".lks-primary-nav");
        return {
          panelRight: panel.getBoundingClientRect().right,
          width: window.innerWidth,
          navOverflow: nav.scrollWidth - nav.clientWidth,
          moreOverflow: document.getElementById("lks-view-more").scrollWidth - document.getElementById("lks-view-more").clientWidth,
        };
      })()`);
      assert(layout.panelRight <= layout.width + 1, "面板超出视口：" + JSON.stringify(layout));
      assert(layout.navOverflow <= 1, "一级入口横向溢出：" + layout.navOverflow);
      assert(layout.moreOverflow <= 1, "更多视图横向溢出：" + layout.moreOverflow);
      await api.screenshot(path.join(__dirname, "shots", "36-small.png"));
      await api.cdp.send("Emulation.clearDeviceMetricsOverride");
    });

    const failed = RESULTS.filter((item) => item.status === "FAIL");
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS, consoleErrors: api.consoleErrors, exceptions: api.exceptions }, null, 2));
    console.log("\n================ SUMMARY ================");
    RESULTS.forEach((item) => console.log(`${item.status}  ${item.name}${item.detail ? " — " + item.detail : ""}`));
    console.log("PASS=" + (RESULTS.length - failed.length) + " FAIL=" + failed.length);
    await close(api);
    if (mockAgent) await mockAgent.close();
    process.exit(failed.length ? 1 : 0);
  } catch (error) {
    console.error("[FATAL]", error);
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS, fatal: error.message }, null, 2));
    if (api) await close(api);
    if (mockAgent) await mockAgent.close();
    process.exit(1);
  }
})();

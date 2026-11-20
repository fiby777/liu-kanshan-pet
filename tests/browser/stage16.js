/* 阶段十六测试：主动交互设置、事件、勿扰、频率、去重、合并与姿态（Mock Agent Core）。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage16.json");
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

async function panelOpen() {
  if (
    await api.evalPage(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
    )
  ) {
    return;
  }
  await api.click(".lks-pet");
  await api.waitFor(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
    2500
  );
  await sleep(150);
}

async function openTab(id) {
  await panelOpen();
  await api.click("#lks-tab-" + id);
  await api.waitFor('document.getElementById("lks-view-' + id + '")?.hidden === false', 2500);
  await sleep(150);
}

async function closePanel() {
  const open = await api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
  if (open) {
    await api.click(".lks-header .lks-close");
    await sleep(180);
  }
}

async function manager(expression) {
  return api.evalExt("(async () => { const m = window.__lksProactiveTest; " + expression + " })()");
}

async function snapshot() {
  return manager("return m.getSnapshot();");
}

async function setSettings(patch) {
  return manager(
    "const s = m.getSettings(); await m.updateSettings(" +
      JSON.stringify(patch).replace(/"types":\{/, '"types":Object.assign({},s.types,{') +
      "); return m.getSnapshot();"
  );
}

async function reset() {
  await manager("await m.resetSettings(); return m.getSnapshot();");
  await manager("await m.updateSettings({ enabled: true, manualDnd: false }); return m.getSnapshot();");
}

async function bubbleVisible() {
  return api.evalPage(
    '(() => { const b = document.getElementById("lks-proactive-bubble"); return !!b && !b.hidden; })()'
  );
}

async function bubbleText() {
  return api.evalPage('document.getElementById("lks-proactive-bubble")?.innerText || ""');
}

async function dismissBubble() {
  if (await bubbleVisible()) {
    await api.click("#lks-proactive-bubble .lks-proactive-bubble-close");
    await sleep(80);
  }
}

async function addTask(text) {
  await openTab("tasks");
  await api.setInput(".lks-task-input", text);
  await api.submit(".lks-task-form");
  await api.waitFor(
    "document.querySelectorAll('#lks-view-tasks .lks-task').length > 0",
    2500
  );
  await sleep(100);
}

async function completeTask() {
  await api.click("#lks-view-tasks .lks-task:last-child .lks-task-check");
  await sleep(120);
}

async function setSelect(selector, value) {
  await api.evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await sleep(250);
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm", memoryMode: "empty" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await test("设置入口：四入口、旧标签保留、六类开关、风格/频率/勿扰与统计", async () => {
      await fresh();
      await openTab("proactive");
      const layout = await api.evalPage(`(() => {
        const tabs = document.querySelector(".lks-tabs");
        const all = [...document.querySelectorAll(".lks-tab")];
        const nav = document.querySelector(".lks-primary-nav");
        return {
          count: all.length,
          labels: all.map((item) => item.textContent.trim()),
          tabsHidden: tabs.hidden,
          primaryCount: document.querySelectorAll(".lks-primary-btn").length,
          navOverflow: nav.scrollWidth - nav.clientWidth,
          pageInMore: !!document.querySelector("#lks-more-page"),
          types: document.querySelectorAll("#lks-proactive-type-study,#lks-proactive-type-pomodoro,#lks-proactive-type-task,#lks-proactive-type-completion,#lks-proactive-type-greeting,#lks-proactive-type-idle").length,
          styles: document.querySelectorAll("#lks-proactive-style option").length,
          frequencies: document.querySelectorAll("#lks-proactive-frequency option").length,
          hasQuiet: !!document.getElementById("lks-proactive-quiet"),
          hasReset: !!document.getElementById("lks-proactive-reset"),
          hasStats: !!document.getElementById("lks-proactive-stats"),
          hasReminder: !!document.getElementById("lks-proactive-reminder-at") && !!document.getElementById("lks-proactive-reminder-add"),
        };
      })()`);
      assert(layout.count === 9, "旧标签 DOM 应保留 9 个，实际 " + layout.count);
      assert(layout.tabsHidden, "旧标签栏应隐藏");
      assert(layout.primaryCount === 4, "一级入口应为 4 个，实际 " + layout.primaryCount);
      assert(layout.navOverflow <= 1, "一级入口不应横向溢出，实际 " + layout.navOverflow);
      assert(layout.pageInMore, "页面辅助应可从更多面板进入");
      assert(layout.types === 6, "六类提醒开关不完整，实际 " + layout.types);
      assert(layout.styles === 5, "五种互动风格不完整，实际 " + layout.styles);
      assert(layout.frequencies === 3, "频率选项不完整，实际 " + layout.frequencies);
      assert(layout.hasQuiet, "缺少勿扰设置");
      assert(layout.hasReset, "缺少恢复默认");
      assert(layout.hasStats, "缺少统计");
      assert(layout.hasReminder, "缺少定时提醒入口");
      await api.screenshot("tests/browser/shots/16-proactive-settings.png");
    });

    await test("设置保存：风格/频率/自定义上限刷新后保留", async () => {
      await openTab("proactive");
      await setSelect("#lks-proactive-style", "casual");
      await setSelect("#lks-proactive-frequency", "custom");
      await api.waitFor('!!document.querySelector("#lks-proactive-hourly")', 2000);
      await api.setInput("#lks-proactive-hourly", "2");
      await api.setInput("#lks-proactive-daily", "4");
      await api.setInput("#lks-proactive-same-type", "30");
      const saved = await snapshot();
      assert(saved.settings.style === "casual", "风格未保存");
      assert(saved.settings.frequency === "custom", "频率未保存");
      assert(saved.settings.hourlyLimit === 2, "每小时上限未保存");
      await api.reload(1600);
      await api.waitForPet();
      await openTab("proactive");
      const values = await api.evalPage(`({
        style: document.getElementById("lks-proactive-style").value,
        frequency: document.getElementById("lks-proactive-frequency").value,
        hourly: document.querySelector("#lks-proactive-hourly")?.value || "",
        daily: document.querySelector("#lks-proactive-daily")?.value || "",
      })`);
      assert(values.style === "casual", "刷新后风格丢失");
      assert(values.frequency === "custom", "刷新后频率丢失");
      assert(values.hourly === "2", "刷新后每小时上限丢失");
      assert(values.daily === "4", "刷新后每日上限丢失");
    });

    await test("任务完成反馈：气泡、姿态与同类间隔限制", async () => {
      await fresh();
      await reset();
      await addTask("阶段十六任务 A");
      await completeTask();
      await api.waitFor('!document.getElementById("lks-proactive-bubble").hidden', 3000);
      const text = await bubbleText();
      assert(text.includes("阶段十六任务 A"), "完成反馈未包含任务名：" + text);
      await api.screenshot("tests/browser/shots/16-proactive-bubble.png");
      const state = await api.evalPage(
        '(document.querySelector(".lks-state-btn.is-active")||{}).dataset?.state || ""'
      );
      assert(state === "happy_wave", "任务完成应触发 happy_wave，实际 " + state);
      await api.click('#lks-proactive-bubble [data-action="later"]');
      await sleep(180);
      assert(!(await bubbleVisible()), "点击暂不需要后气泡应收起");
      await addTask("阶段十六任务 B");
      await completeTask();
      await sleep(900);
      assert(!(await bubbleVisible()), "同类完成反馈不应在 5 分钟内重复");
      const stats = await snapshot();
      assert(stats.stats.blocked > 0, "重复反馈应被频率限制拦截");
      assert(stats.state.lastByType.completion > Date.now(), "暂不需要应写入同类冷却");
    });

    await test("反馈：不再提醒此类关闭对应类型", async () => {
      await fresh();
      await reset();
      await addTask("阶段十六任务 C");
      await completeTask();
      await api.waitFor('!document.getElementById("lks-proactive-bubble").hidden', 3000);
      await api.click('#lks-proactive-bubble [data-action="mute"]');
      await sleep(300);
      const after = await snapshot();
      assert(after.settings.types.completion === false, "不再提醒此类应关闭完成反馈");
      await addTask("阶段十六任务 D");
      await completeTask();
      await sleep(800);
      assert(!(await bubbleVisible()), "关闭类型后不应再提示");
    });

    await test("类型开关与总开关：关闭后不触发", async () => {
      await fresh();
      await reset();
      await openTab("proactive");
      await api.click("#lks-proactive-type-completion");
      await sleep(250);
      const afterType = await snapshot();
      assert(afterType.settings.types.completion === false, "单项开关未关闭完成反馈");
      await addTask("关闭反馈任务");
      await completeTask();
      await sleep(600);
      assert(!(await bubbleVisible()), "关闭完成反馈后仍弹出了气泡");
      await api.click("#lks-proactive-enabled");
      await sleep(250);
      const afterMaster = await snapshot();
      assert(afterMaster.settings.enabled === false, "总开关未关闭");
      await openTab("tasks");
      await completeTask();
      await sleep(600);
      assert(!(await bubbleVisible()), "关闭主动交互后仍弹出了气泡");
      await openTab("proactive");
      await api.click("#lks-proactive-enabled");
      await sleep(250);
    });

    await test("勿扰：跨午夜时段与手动暂停", async () => {
      await fresh();
      await reset();
      const quiet = await manager(`return window.LiuKanshanProactive.isQuietAt(
        { quiet: { enabled: true, start: "22:00", end: "08:00" } },
        new Date(2026, 10, 14, 23, 30)
      );`);
      assert(quiet === true, "22:00–08:00 应覆盖 23:30");
      const morning = await manager(`return window.LiuKanshanProactive.isQuietAt(
        { quiet: { enabled: true, start: "22:00", end: "08:00" } },
        new Date(2026, 10, 15, 7, 30)
      );`);
      assert(morning === true, "22:00–08:00 应覆盖 07:30");
      const noon = await manager(`return window.LiuKanshanProactive.isQuietAt(
        { quiet: { enabled: true, start: "22:00", end: "08:00" } },
        new Date(2026, 10, 15, 12, 0)
      );`);
      assert(noon === false, "12:00 不应处于勿扰");
      const hour = new Date().getHours();
      const quietStart = String((hour + 23) % 24).padStart(2, "0") + ":00";
      const quietEnd = String((hour + 2) % 24).padStart(2, "0") + ":00";
      const s = await manager(
        'const cur = m.getSettings(); await m.updateSettings({ quiet: Object.assign({}, cur.quiet, { enabled: true, start: "' + quietStart + '", end: "' + quietEnd + '" }) }); return m.getSnapshot();'
      );
      assert(s.quiet === true, "当前时间应进入动态勿扰窗口：" + quietStart + "–" + quietEnd);
      await addTask("勿扰期间任务");
      await completeTask();
      await sleep(700);
      assert(!(await bubbleVisible()), "勿扰期间不应弹出完成反馈");
      await manager(
        'const cur = m.getSettings(); await m.updateSettings({ quiet: Object.assign({}, cur.quiet, { enabled: false }), manualDnd: true }); return m.getSnapshot();'
      );
      await addTask("暂停期间任务");
      await completeTask();
      await sleep(700);
      assert(!(await bubbleVisible()), "手动暂停时不应弹出完成反馈");
    });

    await test("轻量问候：开启后打开面板只弹一次", async () => {
      await fresh();
      await reset();
      await manager(
        'const cur = m.getSettings(); await m.updateSettings({ types: Object.assign({}, cur.types, { greeting: true }) }); return m.getSnapshot();'
      );
      await closePanel();
      await panelOpen();
      await api.waitFor('!document.getElementById("lks-proactive-bubble").hidden', 2500);
      const text = await bubbleText();
      assert(text.includes("我在"), "问候内容不符合预期：" + text);
      await dismissBubble();
      await closePanel();
      await panelOpen();
      await sleep(600);
      assert(!(await bubbleVisible()), "同一天不应重复问候");
    });

    await test("番茄钟/学习即时反馈、去重与普通提醒合并", async () => {
      await fresh();
      await reset();
      const first = await manager(
        'return m.notifyPomodoroEnd("focus");'
      );
      assert(first && first.shown === true, "番茄钟结束应展示即时提醒");
      await api.waitFor('!document.getElementById("lks-proactive-bubble").hidden', 2500);
      assert((await bubbleText()).includes("专注"), "番茄钟提醒内容不正确");
      await dismissBubble();
      const duplicate = await manager(
        'return m.submit({ eventId: "stage16-duplicate", eventType: "task_completed", priority: "immediate", payload: { title: "去重" } }, { immediateFlush: true });'
      );
      assert(duplicate.shown === true, "首个去重事件应展示");
      await dismissBubble();
      const second = await manager(
        'return m.submit({ eventId: "stage16-duplicate", eventType: "task_completed", priority: "immediate", payload: { title: "去重" } }, { immediateFlush: true });'
      );
      assert(second.shown === false && second.reason === "duplicate", "同一事件不应重复展示");
      const mergeResults = await manager(
        'return Promise.all([m.submit({ eventId: "merge-a", eventType: "task_pending", payload: { count: 2 }, expiresAt: Date.now() + 60000 }), m.submit({ eventId: "merge-b", eventType: "study_pending", payload: { count: 1 }, expiresAt: Date.now() + 60000 })]);'
      );
      await sleep(1300);
      const merged = await bubbleText();
      assert(merged.includes("任务") && merged.includes("学习"), "多个普通提醒应合并展示：" + merged);
      await dismissBubble();
      await reset();
      const learning = await manager(
        'return m.notifyLearningCompleted({ topic: "矩阵" });'
      );
      assert(learning && learning.shown === true, "学习完成应展示即时提醒");
      await api.waitFor('!document.getElementById("lks-proactive-bubble").hidden', 2500);
      assert((await bubbleText()).includes("学习"), "学习完成提醒内容不正确");
    });

    await test("定时提醒：到点只触发一次并可删除", async () => {
      await fresh();
      await reset();
      const added = await manager(
        'return m.addReminder({ text: "复习矩阵", at: Date.now() - 1000, type: "study" });'
      );
      assert(added && added.ok === true, "定时提醒保存失败");
      const fired = await manager("return m.checkScheduled();");
      assert(Array.isArray(fired) && fired.length === 1 && fired[0].shown === true, "到点提醒未触发");
      await api.waitFor('!document.getElementById("lks-proactive-bubble").hidden', 2500);
      const text = await bubbleText();
      assert(text.includes("复习矩阵"), "定时提醒内容不正确：" + text);
      await dismissBubble();
      const again = await manager("return m.checkScheduled();");
      assert(Array.isArray(again) && again.length === 0, "同一定时提醒不应重复触发");
      await openTab("proactive");
      const item = await api.evalPage('document.getElementById("lks-proactive-reminder-list")?.innerText || ""');
      assert(item.includes("复习矩阵"), "设置页未显示定时提醒");
      const removed = await manager('return m.removeReminder(m.getSnapshot().state.reminders[0].id);');
      assert(removed.ok === true, "删除定时提醒失败");
    });

    await test("事件去重：页面刷新后同一事件不再提示", async () => {
      await fresh();
      await reset();
      const eventId = "stage16-refresh-" + Date.now();
      const first = await manager(
        'return await m.submit({eventId:' + JSON.stringify(eventId) +
          ',eventType:"task_completed",payload:{title:"刷新去重"},priority:"immediate",source:"test"},{immediateFlush:true});'
      );
      assert(first.shown === true, "首次事件应展示");
      await dismissBubble();
      await api.reload(1600);
      await api.waitForPet();
      const second = await manager(
        'return await m.submit({eventId:' + JSON.stringify(eventId) +
          ',eventType:"task_completed",payload:{title:"刷新去重"},priority:"immediate",source:"test"},{immediateFlush:true});'
      );
      assert(second.shown === false && second.reason === "duplicate", "刷新后同一事件应被去重");
      assert(!(await bubbleVisible()), "去重事件不应显示气泡");
    });

    await test("恢复默认：设置与暂停状态回到默认", async () => {
      await fresh();
      await openTab("proactive");
      await setSelect("#lks-proactive-style", "encouraging");
      await api.click("#lks-proactive-pause");
      await sleep(250);
      const paused = await snapshot();
      assert(paused.settings.style === "encouraging", "风格未修改");
      assert(paused.settings.manualDnd === true, "暂停未生效");
      await api.click("#lks-proactive-reset");
      await sleep(300);
      const reset = await snapshot();
      assert(reset.settings.style === "brief", "恢复默认后风格应回到 brief");
      assert(reset.settings.manualDnd === false, "恢复默认后应取消暂停");
      const status = await api.evalPage('document.getElementById("lks-proactive-status").textContent');
      assert(!status.includes("暂停"), "恢复默认后状态不应显示暂停：" + status);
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

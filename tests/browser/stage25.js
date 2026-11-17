/* 阶段二十五测试：定时提醒添加/删除立即更新、持久化与连续操作（Mock Agent Core）。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage25.json");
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

function futureLocal(minutes = 60) {
  const date = new Date(Date.now() + minutes * 60 * 1000);
  const pad = (value) => String(value).padStart(2, "0");
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    "T" +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes())
  );
}

async function fresh() {
  await api.goto(ORIGIN + "/question/1002?case=" + Date.now(), 1200);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1500);
  await api.waitForPet();
  await sleep(200);
}

async function openProactive() {
  if (
    !(await api.evalPage(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
    ))
  ) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      2500
    );
  }
  await api.click("#lks-tab-proactive");
  await api.waitFor('document.getElementById("lks-view-proactive")?.hidden === false', 2500);
  await sleep(150);
}

async function addReminder(text, type = "task", doubleClick = false) {
  await api.setInput("#lks-proactive-reminder-text", text);
  await api.setInput("#lks-proactive-reminder-at", futureLocal(60));
  await api.evalPage(`(() => {
    const select = document.getElementById("lks-proactive-reminder-type");
    if (select) {
      select.value = ${JSON.stringify(type)};
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  })()`);
  if (doubleClick) {
    await api.evalPage(`(() => {
      const button = document.getElementById("lks-proactive-reminder-add");
      button.click();
      button.click();
      return true;
    })()`);
  } else {
    await api.click("#lks-proactive-reminder-add");
  }
  await sleep(220);
}

async function reminderListText() {
  return api.evalPage(
    'document.getElementById("lks-proactive-reminder-list")?.innerText || ""'
  );
}

async function setStatusText() {
  return api.evalPage('document.getElementById("lks-proactive-status")?.textContent || ""');
}

async function deleteReminder(text) {
  const clicked = await api.evalPage(`(() => {
    const items = Array.from(
      document.querySelectorAll("#lks-proactive-reminder-list .lks-proactive-reminder-item")
    );
    const target = items.find((item) => item.innerText.includes(${JSON.stringify(text)}));
    if (!target) return false;
    const button = target.querySelector("button");
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error("找不到要删除的提醒：" + text);
  await sleep(220);
}

async function storedReminders() {
  const stored = await api.storageGet("proactiveState");
  return (stored.proactiveState && stored.proactiveState.reminders) || [];
}

async function run() {
  mockAgent = await startMockAgentCore({ mode: "glm", memoryMode: "empty" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await test("添加提醒：不刷新立即显示、提示成功并持久化", async () => {
      await fresh();
      await openProactive();
      await addReminder("阶段二十五提醒 A");
      const list = await reminderListText();
      assert(list.includes("阶段二十五提醒 A"), "新提醒未立即显示：" + list);
      assert((await setStatusText()).includes("提醒已添加"), "缺少添加成功提示");
      const stored = await storedReminders();
      assert(stored.some((item) => item.text === "阶段二十五提醒 A"), "提醒未持久化");
      await api.evalPage(
        '(() => { const body = document.getElementById("lks-view-proactive"); if (body) body.scrollTop = body.scrollHeight; return true; })()'
      );
      await sleep(120);
      await api.screenshot(path.join(__dirname, "shots", "25-reminder-list.png"));

      const beforeReload = await storedReminders();
      await api.reload(1500);
      await api.waitForPet();
      await openProactive();
      const afterReload = await reminderListText();
      assert(afterReload.includes("阶段二十五提醒 A"), "刷新后提醒丢失：" + afterReload);
      assert(beforeReload.length === (await storedReminders()).length, "刷新后持久化数据不一致");
    });

    await test("连续添加与快速双击：不产生重复提醒", async () => {
      await fresh();
      await openProactive();
      await addReminder("连续提醒 A");
      await addReminder("连续提醒 B");
      await addReminder("快速双击提醒", "task", true);
      const list = await reminderListText();
      assert(list.includes("连续提醒 A"), "第一条提醒缺失");
      assert(list.includes("连续提醒 B"), "第二条提醒缺失");
      assert(list.includes("快速双击提醒"), "双击提醒缺失");
      const stored = await storedReminders();
      assert(stored.filter((item) => item.text === "快速双击提醒").length === 1, "快速双击产生了重复提醒");
      assert(stored.length === 3, "连续添加后数据数量异常：" + stored.length);
    });

    await test("删除提醒：不刷新立即消失、剩余提醒保留并持久化", async () => {
      await fresh();
      await openProactive();
      await addReminder("待删除提醒 A");
      await addReminder("待删除提醒 B");
      await addReminder("保留提醒");
      await deleteReminder("待删除提醒 A");
      await deleteReminder("待删除提醒 B");
      const list = await reminderListText();
      assert(!list.includes("待删除提醒 A"), "删除 A 后提醒仍在列表：" + list);
      assert(!list.includes("待删除提醒 B"), "连续删除 B 后提醒仍在列表：" + list);
      assert(list.includes("保留提醒"), "删除操作误删了其他提醒");
      assert((await setStatusText()).includes("提醒已删除"), "缺少删除成功提示");
      const stored = await storedReminders();
      assert(!stored.some((item) => item.text === "待删除提醒 A"), "删除 A 仅更新界面，存储仍有旧提醒");
      assert(!stored.some((item) => item.text === "待删除提醒 B"), "删除 B 仅更新界面，存储仍有旧提醒");
      assert(stored.some((item) => item.text === "保留提醒"), "删除后存储中的其他提醒丢失");
    });

    await test("添加后立即删除，再重新添加：最终状态正确", async () => {
      await fresh();
      await openProactive();
      await addReminder("临时提醒");
      await deleteReminder("临时提醒");
      assert(!(await reminderListText()).includes("临时提醒"), "添加后立即删除失败");
      await addReminder("重新添加提醒");
      assert((await reminderListText()).includes("重新添加提醒"), "删除后重新添加失败");
      const stored = await storedReminders();
      assert(stored.length === 1, "最终提醒数量异常：" + stored.length);
      assert(stored[0].text === "重新添加提醒", "最终提醒内容异常");
    });

    await test("输入校验：空内容/未选时间不产生提醒", async () => {
      await fresh();
      await openProactive();
      const before = (await storedReminders()).length;
      await api.setInput("#lks-proactive-reminder-at", futureLocal(60));
      await api.click("#lks-proactive-reminder-add");
      await sleep(120);
      assert((await setStatusText()).includes("请填写提醒内容"), "空内容缺少提示");
      await api.setInput("#lks-proactive-reminder-text", "只有内容");
      await api.evalPage('document.getElementById("lks-proactive-reminder-at").value = ""');
      await api.click("#lks-proactive-reminder-add");
      await sleep(120);
      assert((await setStatusText()).includes("请选择提醒时间"), "缺少时间提示");
      assert((await storedReminders()).length === before, "校验失败仍写入了提醒");
    });
  } finally {
    await mockAgent.close();
    await close(api);
  }

  const payload = {
    stage: 25,
    total: RESULTS.length,
    pass: RESULTS.filter((item) => item.status === "PASS").length,
    fail: RESULTS.filter((item) => item.status === "FAIL").length,
    results: RESULTS,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log("\n================ SUMMARY ================");
  for (const item of RESULTS) console.log(item.status + "  " + item.name);
  console.log("PASS=" + payload.pass + " FAIL=" + payload.fail);
  if (payload.fail) process.exitCode = 1;
}

run().catch(async (error) => {
  console.error(error);
  try {
    await close(api);
  } catch {}
  process.exitCode = 1;
});

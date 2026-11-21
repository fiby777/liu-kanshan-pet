/* 阶段三十八：真实 Agent 任务在浏览器刷新后的生命周期检查。 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");
const BASE = "http://127.0.0.1:3210";

async function token() {
  return fs.readFileSync(path.join(__dirname, "../../agent-core/.data/api-token"), "utf8").trim();
}
async function api(pathname, init = {}) {
  const t = await token();
  const res = await fetch(BASE + pathname, { ...init, headers: { "content-type": "application/json", "x-lks-token": t, ...(init.headers || {}) } });
  return res.json();
}

(async () => {
  let ui;
  let taskId = "";
  try {
    const created = await api("/agent/run", { method: "POST", body: JSON.stringify({ mode: "agent", goal: "调研 AI Agent 架构的主要争议与证据", context: {} }) });
    taskId = created.task_id;
    if (!taskId) throw new Error("未创建真实 Agent 任务");
    ui = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
    for (const [key, value] of Object.entries(routes)) ui.setRoute(key, value);
    await ui.goto("https://www.zhihu.com/question/1002?lifecycle=" + Date.now(), 1200);
    await ui.waitForPet();
    await ui.storageClear();
    await ui.storageSet({ lks_workspace_onboarded_v1: true });
    await ui.reload(900);
    await ui.waitForPet();
    await ui.click(".lks-pet");
    await ui.waitFor('document.getElementById("lks-panel")?.getAttribute("aria-hidden") === "false"', 4000);
    await ui.click("#lks-primary-explore");
    await ui.click("#lks-explore-workspace");
    await ui.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 5000);
    await ui.evalPage('document.querySelector(\'[data-tab="agent"]\').click()');
    await ui.waitFor(`document.getElementById("lks-ws-agent-list")?.innerText.includes(${JSON.stringify(taskId)}) || document.getElementById("lks-ws-agent-list")?.innerText.includes("调研 AI Agent")`, 8000);
    await ui.screenshot(path.join(__dirname, "shots", "38-lifecycle-before-refresh.png"));
    const before = await api(`/agent/tasks/${taskId}`);
    await ui.reload(900);
    await ui.waitForPet();
    await ui.click(".lks-pet");
    await ui.waitFor('document.getElementById("lks-panel")?.getAttribute("aria-hidden") === "false"', 4000);
    await ui.click("#lks-primary-explore");
    await ui.click("#lks-explore-workspace");
    await ui.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 5000);
    await ui.evalPage('document.querySelector(\'[data-tab="agent"]\').click()');
    await ui.waitFor('document.querySelectorAll("#lks-ws-agent-list .lks-ws-agent-task").length >= 1', 8000);
    const text = await ui.evalPage('document.getElementById("lks-ws-agent-list")?.innerText || ""');
    if (!/调研 AI Agent/.test(text)) throw new Error("刷新后任务列表丢失：" + text.slice(0, 200));
    await sleep(800);
    const after = await api(`/agent/tasks/${taskId}`);
    if (after.task.status === "cancelled") throw new Error("浏览器刷新错误取消了后端任务");
    if (before.task.status !== after.task.status && after.task.status !== "cancelled") {
      // 任务先后进入其他状态是允许的；这里只禁止刷新导致的 cancelled。
    }
    await ui.screenshot(path.join(__dirname, "shots", "38-lifecycle-after-refresh.png"));
    fs.writeFileSync(path.join(__dirname, "result-stage38-lifecycle.json"), JSON.stringify({ ok: true, taskId, before: before.task.status, after: after.task.status }, null, 2));
    console.log(`PASS 刷新页面后后端任务未被取消（${before.task.status} -> ${after.task.status}）`);
    await close(ui);
    if (!["completed", "partial", "failed", "cancelled", "interrupted"].includes(after.task.status)) {
      await api(`/agent/tasks/${taskId}/cancel`, { method: "POST" });
    }
    process.exit(0);
  } catch (error) {
    console.error("FAIL", error);
    if (ui) {
      try { await ui.screenshot(path.join(__dirname, "shots", "38-lifecycle-fail.png")); } catch (_) {}
      await close(ui);
    }
    if (taskId) { try { await api(`/agent/tasks/${taskId}/cancel`, { method: "POST" }); } catch (_) {} }
    process.exit(1);
  }
})();

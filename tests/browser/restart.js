/* 阶段五：关闭浏览器后重新打开，验证 chrome.storage.local 持久化。 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-restart.json");

async function openPanel(api) {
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

async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lks-edge-persist-"));
  let api = await launch({ profile });
  try {
    for (const [routePath, html] of Object.entries(routes)) api.setRoute(routePath, html);
    await api.goto("https://www.zhihu.com/question/1001", 1500);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1400);
    await api.waitForPet();
    await openPanel(api);
    await api.click("#lks-tab-tasks");
    await api.setInput(".lks-task-input", "重启后仍存在的任务");
    await api.submit(".lks-task-form");
    await sleep(500);
    const saved = await api.storageGet("tasks");
    const before = saved.tasks.items.map((item) => item.text);
    console.log("first run tasks:", before);

    await close(api);
    api = null;
    await sleep(800);

    api = await launch({ profile });
    for (const [routePath, html] of Object.entries(routes)) api.setRoute(routePath, html);
    await api.goto("https://www.zhihu.com/question/1001", 1600);
    await api.waitForPet();
    await openPanel(api);
    await api.click("#lks-tab-tasks");
    await sleep(250);
    const state = await api.evalPage(`(() => ({
      tasks: Array.from(document.querySelectorAll(".lks-task-text")).map((node) => node.textContent),
      meta: document.querySelector(".lks-task-meta").textContent,
    }))()`);
    console.log("second run tasks:", state.tasks);
    const ok = state.tasks.includes("重启后仍存在的任务");
    fs.writeFileSync(
      OUT,
      JSON.stringify(
        {
          status: ok ? "PASS" : "FAIL",
          before,
          after: state.tasks,
          meta: state.meta,
          note: "同一临时 Edge profile，关闭进程后重新启动",
        },
        null,
        2
      )
    );
    if (!ok) throw new Error("重启后任务未恢复");
  } finally {
    if (api) await close(api);
    await sleep(400);
    fs.rmSync(profile, { recursive: true, force: true });
  }
  console.log("PASS 浏览器重启后任务持久化");
}

main().catch((error) => {
  console.error("FAIL", error.message);
  process.exitCode = 1;
});

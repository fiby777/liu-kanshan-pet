/* 参赛交付截图：真实扩展 + 真实 Agent Core + 真实数据，不使用 Mock。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");

const OUT = path.resolve(__dirname, "../../submission/screenshots");

(async () => {
  let api;
  try {
    api = await launch({ extension: path.resolve(__dirname, "../.."), mock: false });
    await api.goto("https://www.zhihu.com/question/1003?shot=" + Date.now(), 2500);
    await api.waitForPet();
    // 引导已完成（本机真实数据目录里模型已配置）
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1500);
    await api.waitForPet();
    await api.screenshot(path.join(OUT, "01-pet-home.png"));

    await api.click(".lks-pet");
    await api.waitFor('document.getElementById("lks-panel")?.getAttribute("aria-hidden") === "false"', 5000);
    await api.screenshot(path.join(OUT, "03-panel-home.png"));

    // 真实聊天（真实 GLM）
    await api.click("#lks-tab-chat");
    await api.waitFor('document.querySelector("#lks-view-chat .lks-chat-input")', 3000);
    await api.evalPage(`(() => {
      const input = document.querySelector("#lks-view-chat .lks-chat-input");
      input.value = "用一句话说明刘看山是什么。";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    await api.click("#lks-view-chat .lks-send");
    await api.waitFor('/刘看山|桌宠|AI/.test((document.querySelector("#lks-view-chat .lks-msg--pet:last-child .lks-bubble")||{}).textContent||"")', 45000);
    await api.screenshot(path.join(OUT, "02-chat-real.png"));

    // 知识探索工作台（真实数据：75 个任务里最新的报告）
    await api.click("#lks-tab-chat");
    await api.evalPage(`(() => {
      const btn = document.getElementById("lks-chat-research");
      if (btn) { btn.click(); return true; }
      window.LiuKanshanKnowledgeWorkspace?.open?.({ tab: "agent" });
      return true;
    })()`);
    await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 8000);
    await api.waitFor('/已连接/.test(document.getElementById("lks-ws-header-status")?.textContent || "")', 15000);
    await api.screenshot(path.join(OUT, "04-workspace-home.png"));

    // 报告列表 → 第一条真实报告（点击直达正文）
    await api.evalPage(`document.querySelector('#lks-knowledge-workspace .lks-ws-nav-btn[data-tab="reports"]').click()`);
    await api.waitFor('document.querySelector("#lks-ws-report-list .lks-ws-report-row")', 8000);
    await api.evalPage('document.querySelector("#lks-ws-report-list .lks-ws-report-row .lks-ws-report-body").click()');
    await api.waitFor('document.getElementById("lks-ws-report-detail")?.hidden === false', 10000);
    await sleep(600);
    await api.screenshot(path.join(OUT, "06-research-report.png"));

    // Agent tab（真实任务列表 + 步骤）
    await api.evalPage(`document.querySelector('#lks-knowledge-workspace .lks-ws-nav-btn[data-tab="agent"]').click()`);
    await sleep(1200);
    await api.screenshot(path.join(OUT, "05-agent-tasks.png"));

    // 模型中心（真实配置，Key 不回显）
    await api.evalPage(`document.querySelector('#lks-knowledge-workspace .lks-ws-nav-btn[data-tab="settings"]').click()`);
    await sleep(600);
    await api.screenshot(path.join(OUT, "08-settings.png"));
    await api.evalPage(`(() => { const b = document.getElementById("lks-ws-open-models"); if (b) b.click(); return true; })()`);
    await sleep(800);
    await api.screenshot(path.join(OUT, "09-model-center.png"));

    const errs = api.consoleErrors || [];
    fs.writeFileSync(path.join(OUT, "capture-meta.json"), JSON.stringify({
      capturedAt: new Date().toISOString(),
      mock: false,
      consoleErrors: errs,
      core: "http://127.0.0.1:3210"
    }, null, 2));
    console.log("consoleErrors:", errs.length);
    for (const e of errs.slice(0, 5)) console.log(" -", String(e).slice(0, 200));
    console.log("OK");
  } catch (err) {
    console.error("FAILED:", err && err.stack || err);
    process.exitCode = 1;
  } finally {
    if (api) await close(api);
  }
})();
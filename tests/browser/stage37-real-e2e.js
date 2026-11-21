/* 阶段三十七：真实 Agent Core 端到端（UI 创建研究→报告）。 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");

(async () => {
  let api;
  try {
    api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
    await api.goto("https://www.zhihu.com/question/1002?e2e=" + Date.now(), 1600);
    await api.waitForPet();
    await api.storageClear();
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1200);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.getElementById("lks-panel")?.getAttribute("aria-hidden") === "false"', 4000);
    await api.click("#lks-primary-explore");
    await api.waitFor('document.getElementById("lks-explore-workspace")', 3000);
    await api.click("#lks-explore-workspace");
    await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 5000);
    await api.evalPage('document.getElementById("lks-ws-research-input").value = "AI Agent 架构的主要争议与证据"');
    await api.evalPage('document.getElementById("lks-ws-start-research").click()');
    await api.waitFor('document.getElementById("lks-ws-active-section")?.hidden === false', 15000);
    const started = await api.evalPage('document.getElementById("lks-ws-active-card")?.innerText || ""');
    fs.writeFileSync(path.join(__dirname, "result-stage37-e2e.json"), JSON.stringify({ started }, null, 2));
    let settled = "";
    const deadline = Date.now() + 20 * 60 * 1000;
    while (Date.now() < deadline) {
      await sleep(3000);
      const text = await api.evalPage('document.getElementById("lks-ws-active-card")?.innerText || ""');
      if (/已完成|部分完成|失败|已取消/.test(text)) { settled = text; break; }
    }
    if (!settled) throw new Error("研究任务 20 分钟内未完成");
    await api.screenshot(path.join(__dirname, "shots", "37-workspace-e2e.png"));
    if (/失败/.test(settled)) throw new Error("真实研究失败：" + settled.slice(0, 300));
    await api.evalPage('document.querySelector(\'[data-tab="reports"]\').click()');
    await api.waitFor('document.querySelector("#lks-ws-report-list")?.innerText.includes("AI Agent")', 10000);
    fs.writeFileSync(path.join(__dirname, "result-stage37-e2e.json"), JSON.stringify({ started, settled, reports: (await api.evalPage('document.getElementById("lks-ws-report-list")?.innerText || ""')).slice(0, 1000) }, null, 2));
    await api.screenshot(path.join(__dirname, "shots", "37-workspace-e2e-report.png"));
    console.log("PASS 真实工作台 UI 创建研究并生成/展示报告");
    await close(api);
    process.exit(0);
  } catch (error) {
    console.error("FAIL", error);
    if (api) { try { await api.screenshot(path.join(__dirname, "shots", "37-workspace-e2e-fail.png")); } catch (_) {} }
    fs.writeFileSync(path.join(__dirname, "result-stage37-e2e.json"), JSON.stringify({ ok: false, error: String(error && error.message || error), consoleErrors: api?.consoleErrors || [], exceptions: api?.exceptions || [] }, null, 2));
    if (api) await close(api);
    process.exit(1);
  }
})();

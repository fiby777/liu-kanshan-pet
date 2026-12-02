/* 阶段三十七：真实 Agent Core 下的工作台 UI 冒烟（不启动 Mock Agent）。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>真实工作台检查</title></head><body>
<main><h1>AI Agent 技术路线</h1><p>用于真实工作台 UI 冒烟。</p></main></body></html>`;

(async () => {
  let api;
  try {
    api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
    for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
    await api.goto("https://www.zhihu.com/question/1002?real=" + Date.now(), 1600);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1200);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.getElementById("lks-panel")?.getAttribute("aria-hidden") === "false"', 4000);
    await api.click("#lks-primary-explore");
    await api.waitFor('document.getElementById("lks-explore-workspace")', 3000);
    await api.click("#lks-explore-workspace");
    await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 5000);
    await api.waitFor('document.getElementById("lks-ws-header-status")?.textContent.includes("已连接")', 15000);
    await api.waitFor('document.getElementById("lks-ws-onboarding")?.hidden === false', 3000);
    await api.evalPage('document.getElementById("lks-ws-onboard-start")?.click()');
    await api.waitFor('document.getElementById("lks-ws-onboard-skip-model")', 3000);
    await api.evalPage('document.getElementById("lks-ws-onboard-skip-model")?.click()');
    await api.waitFor('document.getElementById("lks-ws-onboard-continue")', 3000);
    await api.evalPage('document.getElementById("lks-ws-onboard-continue")?.click()');
    await api.waitFor('document.getElementById("lks-ws-onboard-finish")', 3000);
    await api.evalPage('document.getElementById("lks-ws-onboard-finish")?.click()');
    await api.waitFor('document.getElementById("lks-ws-onboarding")?.hidden === true', 3000);
    await api.waitFor('document.querySelector("#lks-ws-active-card .lks-ws-timeline-item")', 8000);
    await api.evalPage('document.querySelector(\'[data-tab="reports"]\').click()');
    await api.waitFor('document.querySelector("#lks-ws-report-list .lks-ws-report-row")', 8000);
    const reportText = await api.evalPage('document.getElementById("lks-ws-report-list")?.innerText || ""');
    if (!/AI Agent|研究|报告/.test(reportText)) throw new Error("真实报告列表为空：" + reportText.slice(0, 200));
    const rowCount = await api.evalPage('document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row").length');
    let detail = "";
    for (let index = 0; index < rowCount; index += 1) {
      await api.evalPage(`document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row")[${index}].click()`);
      await api.waitFor('document.getElementById("lks-ws-report-detail")?.hidden === false', 6000);
      await sleep(500);
      detail = await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText || ""');
      if (/自适应\s*\d+\s*轮/.test(detail) || /自适应探索轮次/.test(detail)) break;
    }
    if (!/研究摘要|多观点|来源与引用/.test(detail)) throw new Error("真实报告详情不足：" + detail.slice(0, 300));
    if (/模型返回了非完整 JSON|未能提取结构化结论/.test(detail)) throw new Error("报告仍展示解析失败占位文本");
    if (!/无摘录|已验证|未通过/.test(detail)) throw new Error("引用验证状态未展示");
    await api.screenshot(path.join(__dirname, "shots", "37-workspace-real.png"));
    const hasAdaptiveRounds = /自适应\s*\d+\s*轮/.test(detail) || /自适应探索轮次/.test(detail);
    // 旧报告（阶段四十之前）没有 adaptiveRounds 字段，UI 不显示该区块属于正确降级；
    // 这里只要求“检索轨迹/证据链”可追溯，自适应轮次作为记录项而非硬性条件。
    if (!/证据链|检索轨迹|来源与引用/.test(detail)) throw new Error("真实报告缺少可追溯区块（共 " + rowCount + " 份报告）");
    await api.evalPage('document.querySelector(".lks-ws-viewpoints")?.scrollIntoView({ block: "center" })');
    await sleep(250);
    await api.screenshot(path.join(__dirname, "shots", "37-workspace-real-exploration.png"));
    await api.evalPage('document.querySelector(".lks-ws-evidence")?.scrollIntoView({ block: "center" })');
    await sleep(250);
    await api.screenshot(path.join(__dirname, "shots", "37-workspace-real-evidence.png"));
    if (!/证据链/.test(detail)) throw new Error("真实报告未显示证据链");
    const consoleErrors = api.consoleErrors || [];
    fs.writeFileSync(path.join(__dirname, "result-stage37-real.json"), JSON.stringify({
      ok: true,
      reportRows: rowCount,
      hasAdaptiveRounds,
      reportText: reportText.slice(0, 400),
      detail: detail.slice(0, 500),
      consoleErrors,
      exceptions: api.exceptions || [],
    }, null, 2));
    console.log("PASS 真实工作台连接、报告列表与报告详情");
    await close(api);
    process.exit(0);
  } catch (error) {
    console.error("FAIL", error);
    if (api) {
      try { await api.screenshot(path.join(__dirname, "shots", "37-workspace-real-fail.png")); } catch (_) {}
      const debug = await api.evalPage('({ids: Array.from(document.querySelectorAll("[id^=lks-ws-onboard]")).map((n) => [n.tagName, n.id, n.textContent]), html: document.getElementById("lks-knowledge-workspace")?.innerHTML.slice(0, 1200) || ""})').catch(() => null);
      fs.writeFileSync(path.join(__dirname, "result-stage37-real.json"), JSON.stringify({
        ok: false, error: String(error && error.message || error), debug, consoleErrors: api.consoleErrors, exceptions: api.exceptions,
      }, null, 2));
      await close(api);
    }
    process.exit(1);
  }
})();

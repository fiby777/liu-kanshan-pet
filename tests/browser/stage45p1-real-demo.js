/* 阶段四十五 P1：真实工作台演示（真实 Agent Core、真实任务、真实报告详情）。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");

const QUESTION = "大模型 Agent 的工具调用架构与主要争议";

(async () => {
  let api;
  try {
    api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
    for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
    await api.goto("https://www.zhihu.com/question/1003?real=" + Date.now(), 1600);
    await api.waitForPet();
    // 引导流程已有 Mock 专项（stage37），演示聚焦报告链路：预置“已完成引导”，
    // 并显式完成首启配置判定（本实例模型已配置），避免遮罩挡住报告。
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1200);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.getElementById("lks-panel")?.getAttribute("aria-hidden") === "false"', 4000);

    // 1) 对话内“深度研究”入口 → 工作台
    await api.click("#lks-chat-research");
    await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 8000);
    await api.waitFor('/已连接|Agent Core 已连接/.test(document.getElementById("lks-ws-header-status")?.textContent || "")', 15000);

    // 兜底：任何首启/引导遮罩都必须消失，否则后续断言就是在遮罩下“假通过”。
    await api.evalPage(`(() => {
      const run = document.querySelector(".lks-firstrun [data-role='skip']");
      if (run) run.click();
      return true;
    })()`);
    await sleep(500);
    const overlayLeft = await api.evalPage(`(() => {
      const nodes = [document.getElementById("lks-ws-onboarding"), document.querySelector(".lks-firstrun")];
      return nodes.some((node) => node && node.hidden !== true && node.getBoundingClientRect().width > 0);
    })()`);
    if (overlayLeft) throw new Error("引导遮罩未消失，不能继续演示");

    // 2) 报告列表 → 打开真实报告详情
    await api.evalPage('document.querySelector(\'[data-tab="reports"]\').click()');
    await api.waitFor('document.querySelector("#lks-ws-report-list .lks-ws-report-row")', 15000);
    const listText = await api.evalPage('document.getElementById("lks-ws-report-list")?.innerText || ""');
    if (!listText.includes("Agent")) throw new Error("报告列表没有真实 Agent 研究：" + listText.slice(0, 160));
    await api.evalPage('document.querySelector("#lks-ws-report-list .lks-ws-report-row").click()');
    await api.waitFor('document.getElementById("lks-ws-report-detail")?.hidden === false', 8000);
    const detail = await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText || ""');
    if (!/来源与引用/.test(detail)) throw new Error("报告详情缺少来源与引用：" + detail.slice(0, 200));
    if (!/证据/.test(detail)) throw new Error("报告详情缺少证据区块");
    await api.screenshot(path.join(__dirname, "shots", "45p1-real-demo-report.png"));

    // 3) 证据链区域
    await api.evalPage('document.querySelector(".lks-ws-evidence")?.scrollIntoView({ block: "center" })');
    await sleep(250);
    await api.screenshot(path.join(__dirname, "shots", "45p1-real-demo-evidence.png"));

    const exceptions = api.consoleErrors || [];
    if (exceptions.length) throw new Error("控制台异常：" + JSON.stringify(exceptions).slice(0, 200));
    fs.writeFileSync(path.join(__dirname, "result-stage45p1-real-demo.json"), JSON.stringify({
      ok: true,
      question: QUESTION,
      reportListSample: listText.slice(0, 200),
      detailSample: detail.slice(0, 400),
      at: new Date().toISOString(),
    }, null, 2));
    console.log("PASS 真实工作台演示：报告列表与详情可打开");
  } catch (error) {
    console.error("FAIL " + (error && error.message));
    if (api && api.consoleErrors?.length) console.error(JSON.stringify(api.consoleErrors).slice(0, 400));
    process.exitCode = 1;
  } finally {
    if (api) await close(api);
  }
})();

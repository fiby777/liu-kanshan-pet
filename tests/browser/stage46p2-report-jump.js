"use strict";

// 阶段四十六续（0.41.4）：真实数据下验证“查看研究报告 / 最近研究”直达报告正文。
// 真实 Agent Core 需在 127.0.0.1:3210 运行；页面请求用 Mock 路由提供离线知乎页，
// 报告列表、报告详情、知识库统计全部来自真实服务（本机 55+ 份真实报告）。
//
// 这条用例是为了修掉 0.41.2/0.41.3 的假通过：Mock 只有 1 份报告时列表很短，
// 即便不滚动也能看到正文；真机 55 份报告时详情被推到 3000+ px 之后才暴露问题。

const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { questionPage } = require("./mock-pages");

const CORE = process.env.LKS_BASE || "http://127.0.0.1:3210";

async function coreUp() {
  try {
    const res = await fetch(`${CORE}/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

(async () => {
  const results = [];
  const check = (name, ok, extra = "") => {
    results.push({ name, ok });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
  };

  if (!(await coreUp())) {
    console.log("BLOCKED  Agent Core 未运行（需要真实 3210）");
    process.exit(1);
  }

  const EXT_DIR = process.env.LKS_EXT_DIR || path.resolve(__dirname, "..", "..");
  const api = await launch({ extension: EXT_DIR, mock: true });
  api.setRoute("/question/4500", questionPage({ title: "报告跳转真实回归", body: "用于验证报告直达。" }));
  try {
    await api.goto("https://www.zhihu.com/question/4500", 1500);
    await api.waitForPet(8000);
    // 这个用例验证的是“报告跳转”，不是首启引导：先标记已引导并重载，避免引导层盖住截图。
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1200);
    await api.waitForPet(8000);
    await api.evalPage('document.getElementById("lks-primary-explore").click()');
    await api.waitFor('document.getElementById("lks-explore-workspace")', 5000);
    await api.evalPage('document.getElementById("lks-explore-workspace").click()');
    await api.waitFor('document.getElementById("lks-knowledge-workspace") && !document.getElementById("lks-knowledge-workspace").hidden', 8000);
    await api.waitFor('document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row").length > 0', 15000);

    const reportCount = await api.evalPage('document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row").length');
    check("最近研究先有任务可点", reportCount > 0, `rows=${reportCount}`);

    // 场景 A：工作台“查看研究报告”按钮
    await api.waitFor('document.getElementById("lks-ws-open-report")', 8000);
    await api.evalPage('document.getElementById("lks-ws-open-report").click()');
    await sleep(1800);
    const a = await api.evalPage("(() => {\n      const main = document.querySelector(\"#lks-knowledge-workspace .lks-ws-main\");\n      const detail = document.querySelector(\"#lks-ws-report-detail\");\n      const active = document.querySelector(\"#lks-ws-report-list .lks-ws-report-row.is-active\");\n      const rect = detail.getBoundingClientRect();\n      const mainRect = main.getBoundingClientRect();\n      return {\n        tab: document.querySelector(\"#lks-knowledge-workspace .lks-ws-nav-btn.is-active\")?.dataset.tab || \"\",\n        scrollTop: Math.round(main.scrollTop),\n        detailTop: Math.round(rect.top - mainRect.top),\n        detailVisible: !detail.hidden && rect.height > 0,\n        reportId: detail.dataset.reportId || \"\",\n        activeRowId: active ? active.dataset.reportId || \"\" : \"\",\n      };\n    })()");
    check("查看研究报告：切到报告页", a.tab === "reports", JSON.stringify(a));
    check("查看研究报告：详情已展开", a.detailVisible);
    check("查看研究报告：正文滚到顶部（不需要手动滚动）", a.detailTop >= 0 && a.detailTop < 80, `detailTop=${a.detailTop} scrollTop=${a.scrollTop}`);
    check("查看研究报告：列表高亮同一条报告", Boolean(a.reportId) && a.activeRowId === a.reportId, `${a.activeRowId} vs ${a.reportId}`);
    await api.screenshot(path.resolve(__dirname, "shots", "46p2-real-open-report.png"));

    // 场景 B：最近研究列表行（有报告的行）
    await api.evalPage('document.querySelector(\'#lks-knowledge-workspace .lks-ws-nav-btn[data-tab="home"]\').click()');
    await api.waitFor('document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row").length > 0', 5000);
    await api.evalPage('document.querySelector("#lks-ws-recent-list .lks-ws-task-row").click()');
    await sleep(1800);
    const b = await api.evalPage("(() => { const main = document.querySelector('#lks-knowledge-workspace .lks-ws-main'); const detail = document.querySelector('#lks-ws-report-detail'); const active = document.querySelector('#lks-ws-report-list .lks-ws-report-row.is-active'); const rect = detail.getBoundingClientRect(); const mainRect = main.getBoundingClientRect(); return { tab: document.querySelector('#lks-knowledge-workspace .lks-ws-nav-btn.is-active')?.dataset.tab || '', scrollTop: Math.round(main.scrollTop), detailTop: Math.round(rect.top - mainRect.top), detailVisible: !detail.hidden && rect.height > 0, reportId: detail.dataset.reportId || '', activeRowId: active ? active.dataset.reportId || '' : '' }; })()");
    check("最近研究：切到报告页", b.tab === "reports", JSON.stringify(b));
    check("最近研究：正文滚到顶部", b.detailVisible && b.detailTop >= 0 && b.detailTop < 80, `detailTop=${b.detailTop} scrollTop=${b.scrollTop}`);
    check("最近研究：列表高亮同一条报告", Boolean(b.reportId) && b.activeRowId === b.reportId, `${b.activeRowId} vs ${b.reportId}`);
    await api.screenshot(path.resolve(__dirname, "shots", "46p2-real-recent-jump.png"));

    // 场景 C：没有报告的最近任务（中断/暂停）应回到工作台执行记录，而不是空报告页
    await api.evalPage('document.querySelector(\'#lks-knowledge-workspace .lks-ws-nav-btn[data-tab="home"]\').click()');
    await api.waitFor('document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row").length > 0', 5000);
    const stoppedHit = await api.evalPage(`(() => {
      const rows = Array.from(document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row"));
      const row = rows.find((n) => /已中断|已暂停|失败/.test(n.innerText));
      if (!row) return "";
      const name = row.innerText.split("\\n")[0];
      row.click();
      return name;
    })()`);
    await sleep(1500);
    const c = await api.evalPage("(() => { const main = document.querySelector('#lks-knowledge-workspace .lks-ws-main'); const detail = document.querySelector('#lks-ws-report-detail'); const active = document.querySelector('#lks-ws-report-list .lks-ws-report-row.is-active'); const rect = detail.getBoundingClientRect(); const mainRect = main.getBoundingClientRect(); return { tab: document.querySelector('#lks-knowledge-workspace .lks-ws-nav-btn.is-active')?.dataset.tab || '', scrollTop: Math.round(main.scrollTop), detailTop: Math.round(rect.top - mainRect.top), detailVisible: !detail.hidden && rect.height > 0, reportId: detail.dataset.reportId || '', activeRowId: active ? active.dataset.reportId || '' : '' }; })()");
    check("无报告任务：回到工作台执行记录", stoppedHit ? c.tab === "home" : true, stoppedHit ? JSON.stringify(c) : "没有中断/暂停任务，跳过");
    if (stoppedHit) {
      const card = await api.evalPage('document.getElementById("lks-ws-active-card")?.innerText || ""');
      check("无报告任务：卡片显示该任务与继续入口", card.includes("继续"), card.split("\n").filter(Boolean).slice(-2).join(" / "));
      await api.screenshot(path.resolve(__dirname, "shots", "46p2-real-no-report-task.png"));
    }
    const errors = api.consoleErrors || [];
    check("无控制台错误", errors.length === 0, errors.slice(0, 3).join(" | "));
  } finally {
    await close(api);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nPASS=${results.length - failed.length} FAIL=${failed.length}`);
  if (failed.length) process.exit(1);
})();
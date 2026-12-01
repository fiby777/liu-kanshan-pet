/* 阶段四十三：报告点击定位与观点卡片信息层级 UI 专项。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage43.json");
const RESULTS = [];
const BASE = "http://127.0.0.1:3210";

function assert(condition, message) { if (!condition) throw new Error(message); }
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

async function createReportTask(query) {
  const created = await fetch(`${BASE}/research/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  }).then((r) => r.json());
  const taskId = created?.data?.task?.taskId;
  if (!taskId) throw new Error("创建研究任务失败");
  const headers = { "Content-Type": "application/json" };
  await fetch(`${BASE}/research/tasks/${taskId}/plan`, { method: "POST", headers, body: "{}" });
  await fetch(`${BASE}/research/tasks/${taskId}/start`, { method: "POST", headers, body: "{}" });
  return taskId;
}

let api;
let mockAgent;
(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    const ids = [];
    ids.push(await createReportTask("AI Agent 的架构成本结构"));
    ids.push(await createReportTask("模型能力提升与成本变化"));
    ids.push(await createReportTask("研究报告定位测试主题"));

    await api.goto("https://www.zhihu.com/question/1001?stage43=" + Date.now(), 1400);
    await api.waitForPet();
    await api.storageClear();
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1500);
    await api.waitForPet();

    const openReports = async () => {
      await api.click(".lks-pet");
      await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
      await api.evalPage('document.querySelector(\'[data-primary="explore"]\').click()');
      await api.waitFor('document.getElementById("lks-view-explore")?.hidden === false', 2000);
      await api.click("#lks-explore-workspace");
      await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 5000);
      await api.evalPage('document.querySelector(\'[data-tab="reports"]\').click()');
      await api.waitFor('document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row").length >= 3', 8000);
      await sleep(300);
    };

    await test("报告列表渲染全部真实报告", async () => {
      await openReports();
      const rendered = await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row")).map((row) => row.dataset.reportId)');
      for (const id of ids) assert(rendered.includes(id), `报告 ${id} 未出现在列表`);
    });

    await test("点击第一份报告：详情展开、高亮、激活态正确", async () => {
      await api.evalPage(`document.querySelector('#lks-ws-report-list .lks-ws-report-row[data-report-id="${ids[0]}"]').click()`);
      await api.waitFor(`document.getElementById("lks-ws-report-detail")?.dataset.reportId === "${ids[0]}"`, 5000);
      await sleep(200);
      const state = await api.evalPage(`(() => {
        const main = document.querySelector("#lks-knowledge-workspace .lks-ws-main");
        const detail = document.getElementById("lks-ws-report-detail");
        return {
          hidden: detail.hidden,
          highlighted: detail.classList.contains("lks-ws-report-focus"),
          active: document.querySelector("#lks-ws-report-list .lks-ws-report-row.is-active")?.dataset.reportId || "",
          scrollable: main.scrollHeight > main.clientHeight,
        };
      })()`);
      assert(state.hidden === false, "详情未展开");
      assert(state.highlighted === true, "目标报告未高亮");
      assert(state.active === ids[0], "列表激活态不是被点击的报告");
      assert(state.scrollable === true, "测试前提失败：滚动容器不可滚动");
    });

    await test("点击最后一份报告：滚动容器发生定位且目标正确", async () => {
      const before = await api.evalPage('document.querySelector("#lks-knowledge-workspace .lks-ws-main").scrollTop');
      await api.evalPage(`document.querySelector('#lks-ws-report-list .lks-ws-report-row[data-report-id="${ids[2]}"]').click()`);
      await api.waitFor(`document.getElementById("lks-ws-report-detail")?.dataset.reportId === "${ids[2]}"`, 5000);
      await sleep(700);
      const after = await api.evalPage('document.querySelector("#lks-knowledge-workspace .lks-ws-main").scrollTop');
      assert(after > before, `未发生滚动（before=${before}, after=${after}）`);
      const delta = await api.evalPage(`(() => {
        const main = document.querySelector("#lks-knowledge-workspace .lks-ws-main");
        const detail = document.getElementById("lks-ws-report-detail");
        return Math.abs(detail.getBoundingClientRect().top - main.getBoundingClientRect().top);
      })()`);
      assert(delta < 80, `报告正文未定位到容器可视区顶部（delta=${delta}）`);
    });

    await test("快速连续点击不同报告：不被旧响应覆盖", async () => {
      await api.evalPage(`(() => {
        const rows = document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row");
        rows[0].click();
        rows[1].click();
        document.querySelector('#lks-ws-report-list .lks-ws-report-row[data-report-id="${ids[2]}"]').click();
      })()`);
      await sleep(800);
      const state = await api.evalPage(`(() => ({
        detail: document.getElementById("lks-ws-report-detail")?.dataset.reportId || "",
        active: document.querySelector("#lks-ws-report-list .lks-ws-report-row.is-active")?.dataset.reportId || "",
      }))()`);
      assert(state.detail === ids[2], `详情被旧响应覆盖（${state.detail}）`);
      assert(state.active === ids[2], `激活态被旧响应覆盖（${state.active}）`);
      await api.screenshot(path.join(__dirname, "shots", "43-report-focus.png"));
    });

    await test("点击中间报告：详情与激活态一一对应", async () => {
      await api.evalPage(`document.querySelector('#lks-ws-report-list .lks-ws-report-row[data-report-id="${ids[1]}"]').click()`);
      await api.waitFor(`document.getElementById("lks-ws-report-detail")?.dataset.reportId === "${ids[1]}"`, 5000);
      const state = await api.evalPage(`(() => ({
        detail: document.getElementById("lks-ws-report-detail")?.dataset.reportId || "",
        active: document.querySelector("#lks-ws-report-list .lks-ws-report-row.is-active")?.dataset.reportId || "",
      }))()`);
      assert(state.detail === ids[1], "详情与点击目标不一致");
      assert(state.active === ids[1], "激活态与点击目标不一致");
    });

    await test("观点卡片：冲突常显、次要信息默认折叠、证据状态可见", async () => {
      const cards = await api.evalPage(`(() => {
        const conflict = document.querySelector(".lks-ws-relations-conflict");
        const more = document.querySelector("details.lks-ws-viewpoint-more");
        const status = document.querySelector(".lks-ws-evidence-status");
        return {
          hasCard: Boolean(document.querySelector(".lks-ws-viewpoint")),
          conflictVisible: Boolean(conflict) && !conflict.hidden && conflict.getBoundingClientRect().height > 0,
          conflictText: conflict ? conflict.innerText : "",
          moreExists: Boolean(more),
          moreOpen: more ? more.open : null,
          moreSummary: more ? more.querySelector("summary")?.innerText || "" : "",
          statusText: status ? status.innerText : "",
        };
      })()`);
      assert(cards.hasCard, "观点卡片未渲染");
      assert(cards.conflictVisible, "冲突观点未常显");
      assert(/冲突|对立/.test(cards.conflictText), "冲突区块缺少语义标签");
      assert(/候选|已验证/.test(cards.conflictText), "关系状态未显示");
      assert(cards.moreExists, "次要信息折叠区不存在");
      assert(cards.moreOpen === false, "次要信息默认不应展开");
      assert(/其他关系|补充/.test(cards.moreSummary), "折叠区摘要文案不正确");
      assert(/证据/.test(cards.statusText), "证据状态行缺失");
    });

    await test("展开折叠区可见前提与范围且保留来源", async () => {
      await api.evalPage('document.querySelector("details.lks-ws-viewpoint-more").open = true');
      await sleep(150);
      const expanded = await api.evalPage(`(() => {
        const more = document.querySelector("details.lks-ws-viewpoint-more");
        return { open: more ? more.open : false, text: more ? more.innerText : "", links: more ? more.querySelectorAll("a").length : 0 };
      })()`);
      assert(expanded.open === true, "折叠区无法展开");
      assert(/前提|范围/.test(expanded.text), "展开后未显示前提/范围");
      assert(expanded.links >= 1, "展开后缺少来源链接");
      await api.screenshot(path.join(__dirname, "shots", "43-viewpoint-layering.png"));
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
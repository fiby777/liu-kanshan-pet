/* 阶段三十六：学习中心真实状态、计划确认、复习与专注记录。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage36-learning.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try { await fn(); RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started }); console.log("PASS (" + (Date.now() - started) + "ms)"); }
  catch (error) { RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message }); console.log("FAIL: " + error.message); }
}
function todayKey() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
}

let api; let mockAgent;
(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  const today = todayKey();
  try {
    await api.goto("https://www.zhihu.com/question/1001?learning=" + Date.now(), 1600);
    await api.waitForPet();
    await api.storageClear();
    await api.storageSet({
      tasks: {
        date: today,
        items: [
          { id: "task_36_local", text: "本地待办：读论文", done: false, createdAt: today + "T09:00:00.000Z" },
          { id: "task_36_done", text: "已完成旧任务", done: true, createdAt: today + "T09:10:00.000Z" },
        ],
      },
      learningRecords: [],
      learningReviews: [],
    });
    mockAgent.seedLearning({
      tasks: [{ id: "task_seed_backend", title: "整理 Agent 架构笔记", status: "pending", date: today, estimatedMinutes: 30, kbAssetIds: ["kb_seed_task_note"], topicId: "topic_seed_ai" }],
      plans: [{
        id: "plan_seed_agent",
        name: "AI Agent 入门",
        goal: "两周理解 Agent 的核心结构",
        status: "draft",
        draftTasks: [
          { title: "理解工具调用", estimatedMinutes: 25 },
          { title: "整理上下文管理", estimatedMinutes: 30 },
          { title: "写一份总结", estimatedMinutes: 20 },
        ],
      }],
      reviews: [{ id: "review_seed_1", title: "中值定理条件", dueAt: new Date().toISOString(), status: "pending", reviewCount: 1 }],
      records: [{ id: "record_seed_1", topic: "昨天的专注", minutes: 25, summary: "完成一节", summarySource: "user" }],
    });
    mockAgent.seedKB({
      assets: [{ id: "kb_seed_task_note", type: "note", title: "Agent 架构知识卡", summary: "关联知识测试" }],
      topics: [{ id: "topic_seed_ai", name: "AI Agent" }],
    });
    await api.reload(1500);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
    await api.click("#lks-primary-study");
    await api.waitFor('document.getElementById("lks-view-study")?.hidden === false', 2500);
    await api.waitFor('document.querySelectorAll("#lks-learning-plan-list .lks-learning-plan").length === 1', 4000);

    await test("学习计划草稿可移除任务并确认生成真实任务", async () => {
      assert(await api.evalPage('document.body.innerText.includes("学习助手记录") === false'), "旧的空记录区域不应显示");
      const text = await api.evalPage('document.getElementById("lks-learning-plan-list")?.innerText || ""');
      assert(text.includes("AI Agent 入门"), "计划未展示");
      assert(text.includes("理解工具调用") && text.includes("整理上下文管理"), "草稿任务未展示");
      const before = await api.evalPage('document.querySelectorAll("#lks-learning-plan-list .lks-learning-draft").length');
      assert(before === 3, "草稿任务数量不正确：" + before);
      await api.click("#lks-learning-plan-list .lks-learning-draft .lks-learning-link");
      await api.waitFor('document.querySelectorAll("#lks-learning-plan-list .lks-learning-draft").length === 2', 3000);
      const after = await api.evalPage('document.querySelectorAll("#lks-learning-plan-list .lks-learning-draft").length');
      assert(after === 2, "移除草稿后数量不正确：" + after);
      await api.click("#lks-learning-plan-list .lks-learning-plan .lks-btn--primary");
      await api.waitFor('document.getElementById("lks-learning-plan-list")?.innerText.includes("进行中")', 4000);
      const tasks = await api.evalPage('[...document.querySelectorAll("#lks-study-task-list .lks-study-task-text")].map((item) => item.textContent)');
      assert(tasks.some((item) => item.includes("整理上下文管理")), "确认计划后未生成任务：" + JSON.stringify(tasks));
      await api.evalPage('document.getElementById("lks-learning-plan-list")?.closest(".lks-learning-section")?.scrollIntoView({ block: "start" })');
      await sleep(250);
      await api.screenshot(path.join(__dirname, "shots", "36-learning-plan.png"));
    });

    await test("复习完成后生成下一次复习", async () => {
      await api.waitFor('document.getElementById("lks-learning-review-list")?.innerText.includes("中值定理条件")', 3000);
      const before = await api.evalPage('document.getElementById("lks-study-review-value")?.textContent');
      assert(before === "1", "待复习数不正确：" + before);
      await api.click("#lks-learning-review-list .lks-learning-link");
      await api.waitFor('document.getElementById("lks-learning-review-list")?.innerText.includes("下次复习")', 4000);
      assert(await api.evalPage('document.getElementById("lks-study-review-value")?.textContent === "0"'), "未到期复习不应计入待复习");
      assert(await api.evalPage('document.getElementById("lks-learning-review-list")?.innerText.includes("中值定理条件")'), "下一次复习安排未展示");
    });

    await test("专注任务选择包含本地任务并可保存记录", async () => {
      const options = await api.evalPage('[...document.querySelectorAll("#lks-focus-task option")].map((item) => ({ value: item.value, text: item.textContent }))');
      assert(options.some((item) => item.value === "local:task_36_local"), "本地任务未出现在专注选择：" + JSON.stringify(options));
      await api.evalPage(`(() => {
        const select = document.getElementById("lks-focus-task");
        select.value = "task_seed_backend";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`);
      await api.click("#lks-study-start");
      await api.waitFor('document.getElementById("lks-view-pomodoro")?.hidden === false', 3000);
      await api.click("#lks-primary-study");
      await api.waitFor('document.getElementById("lks-focus-finish")?.hidden === false', 3000);
      await api.evalPage(`(() => {
        document.getElementById("lks-focus-summary").value = "浏览器测试专注记录";
        document.getElementById("lks-focus-finish").click();
        return true;
      })()`);
      await api.waitFor('document.getElementById("lks-learning-record-list")?.innerText.includes("浏览器测试专注记录")', 5000);
      assert(await api.evalPage('document.getElementById("lks-study-focus-value")?.textContent.includes("分钟")'), "今日专注统计未更新");
      await api.evalPage('document.getElementById("lks-learning-record-list")?.scrollIntoView({ block: "center" })');
      await sleep(250);
      await api.screenshot(path.join(__dirname, "shots", "36-learning-review.png"));
    });


    await test("学习记录编辑、存入知识库与确认删除", async () => {
      await api.evalPage('document.getElementById("lks-learning-record-list")?.scrollIntoView({ block: "center" })');
      await sleep(200);
      const clicked = await api.evalPage(`(() => {
        const row = document.querySelector("#lks-learning-record-list .lks-learning-record");
        const btn = row && [...row.querySelectorAll("button")].find((node) => node.textContent === "编辑");
        if (!btn) return false; btn.click(); return true;
      })()`);
      assert(clicked, "没有学习记录编辑按钮");
      await api.waitFor('document.querySelector("#lks-learning-record-list .lks-learning-record-edit")', 2000);
      await api.evalPage('(() => { const el = document.querySelector("#lks-learning-record-list .lks-learning-record-edit"); el.value = "更新后的学习总结"; el.dispatchEvent(new Event("input", { bubbles: true })); })()');
      await api.evalPage('(() => { const row = document.querySelector("#lks-learning-record-list .lks-learning-record"); const btn = [...row.querySelectorAll("button")].find((node) => node.textContent === "保存"); if (btn) btn.click(); })()');
      await sleep(800);
      const editDebug = await api.evalPage('({ status: document.getElementById("lks-learning-status")?.innerText || "", text: document.getElementById("lks-learning-record-list")?.innerText || "" })');
      if (!editDebug.text.includes("更新后的学习总结")) throw new Error("编辑学习记录未生效：" + JSON.stringify(editDebug));
      await api.evalPage('(() => { const row = document.querySelector("#lks-learning-record-list .lks-learning-record"); const btn = [...row.querySelectorAll("button")].find((node) => node.textContent === "存入知识库"); if (btn) btn.click(); })()');
      await api.waitFor('document.getElementById("lks-learning-record-list")?.innerText.includes("查看知识卡")', 4000);
      await api.evalPage('(() => { const row = document.querySelector("#lks-learning-record-list .lks-learning-record"); const btn = [...row.querySelectorAll("button")].find((node) => node.textContent === "删除"); if (btn) btn.click(); })()');
      await api.waitFor('(() => { const row = document.querySelector("#lks-learning-record-list .lks-learning-record"); return [...row.querySelectorAll("button")].some((node) => node.textContent === "确认删除"); })()', 2000);
      await api.evalPage('(() => { const row = document.querySelector("#lks-learning-record-list .lks-learning-record"); const btn = [...row.querySelectorAll("button")].find((node) => node.textContent === "确认删除"); if (btn) btn.click(); })()');
      await api.waitFor('document.getElementById("lks-learning-record-list")?.innerText.includes("更新后的学习总结") === false', 4000);
      await api.screenshot(path.join(__dirname, "shots", "36-learning-records.png"));
    });


    await test("任务详情可打开关联知识卡与专题", async () => {
      await api.click("#lks-primary-study");
      await api.waitFor('document.getElementById("lks-view-study")?.hidden === false', 2000);
      await api.click('.lks-study-nav [data-study-nav="tasks"]');
      await api.waitFor('document.querySelector("#lks-view-tasks .lks-task-knowledge-open")', 3000);
      await api.evalPage('document.querySelector("#lks-view-tasks .lks-task-knowledge-open")?.click()');
      await api.waitFor('document.querySelector(".lks-task-knowledge-panel")?.innerText.includes("Agent 架构知识卡")', 4000);
      assert(await api.evalPage('document.querySelector(".lks-task-knowledge-panel")?.innerText.includes("所属专题")'), "专题未展示");
      await api.screenshot(path.join(__dirname, "shots", "36-task-knowledge.png"));
      await api.evalPage('document.querySelector(".lks-task-knowledge-asset")?.click()');
      await api.waitFor('document.getElementById("lks-knowledge-space")?.hidden === false', 4000);
      await api.waitFor('document.getElementById("lks-knowledge-space")?.innerText.includes("关联知识测试")', 4000);
      await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-close")?.click()');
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

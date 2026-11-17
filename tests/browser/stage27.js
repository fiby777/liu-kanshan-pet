/* 阶段二十七浏览器测试：对比讲解、错题本即时更新与持久化。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage27.json");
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

async function openPanel() {
  const open = await api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
  if (!open) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      2500
    );
  }
}

async function openLearning() {
  await openPanel();
  await api.click("#lks-tab-learning");
  await api.waitFor('!document.getElementById("lks-view-learning").hidden', 2500);
  await sleep(120);
}

async function selectLearningMode(mode) {
  await api.click(`.lks-learning-mode[data-mode="${mode}"]`);
  await sleep(100);
}

async function sendExplain() {
  await api.evalPage(`(() => {
    const select = document.querySelectorAll(".lks-learning-row select")[2];
    select.value = "compare";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const input = document.querySelector(".lks-learning-question");
    input.value = "罗尔定理和拉格朗日中值定理有什么区别？";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  await api.click(".lks-learning-submit");
  await api.waitFor('!document.getElementById("lks-view-learning").querySelector(".lks-learning-result").hidden', 10000);
  await sleep(200);
  const debugText = await api.evalPage(
    'document.getElementById("lks-view-learning").querySelector(".lks-learning-result")?.innerText || ""'
  );
  const debugReq = mockAgent.requests.filter((item) => item.url === "/learn").pop();
  await api.waitFor('document.querySelectorAll(".lks-learning-compare tr").length >= 3', 3000);
}

async function addMistake() {
  await selectLearningMode("mistakes");
  await api.waitFor('document.querySelector(".lks-learning-mistake-form")', 2500);
  await api.evalPage(`(() => {
    const form = document.querySelector(".lks-learning-mistake-form");
    const area = form.querySelector("textarea");
    area.value = "求 f(x)=x^2 在 x=1 处的导数";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    const inputs = form.querySelectorAll("input.lks-learning-search");
    inputs[0].value = "导数";
    inputs[0].dispatchEvent(new Event("input", { bubbles: true }));
    inputs[1].value = "忘记极限定义";
    inputs[1].dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  await api.click(".lks-learning-mistake-form .lks-learning-submit");
  await api.waitFor(
    'document.querySelector(".lks-learning-mistake-list")?.innerText.includes("求 f(x)=x^2")',
    3000
  );
}

(async () => {
  mockAgent = await startMockAgentCore({ mode: "glm" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://www.zhihu.com/question/1002?case=" + Date.now(), 1500);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1500);
    await api.waitForPet();
    await openLearning();
    await test("学习模式包含对比讲解与例题讲解", async () => {
      const labels = await api.evalPage(
        '[...document.querySelectorAll(".lks-learning-mode")].map((item) => item.textContent)'
      );
      assert(labels.includes("讲解") && labels.includes("错题") && labels.includes("复习"), "学习模式入口不完整");
      const options = await api.evalPage(
        '[...document.querySelectorAll(".lks-learning-row select")[2].options].map((item) => item.value)'
      );
      assert(options.includes("compare") && options.includes("example"), "讲解选项缺少 compare/example");
    });

    await test("对比讲解渲染表格", async () => {
      await sendExplain();
      const rows = await api.evalPage(
        'document.querySelectorAll(".lks-learning-compare tr").length'
      );
      assert(rows >= 2, "对比表格未渲染");
      const payload = mockAgent.requests.filter((item) => item.url === "/learn").pop();
      assert(payload && payload.body && payload.body.mode === "compare", "请求未携带 compare 模式");
    });

    await test("错题添加后即时显示", async () => {
      await addMistake();
      const text = await api.evalPage(
        'document.querySelector(".lks-learning-mistake-list")?.innerText || ""'
      );
      assert(text.includes("求 f(x)=x^2"), "添加后列表未即时显示");
      assert(text.includes("导数"), "知识点未显示");
    });

    await test("错题刷新后仍存在", async () => {
      await api.reload();
      await openLearning();
      await selectLearningMode("mistakes");
      await api.waitFor(
        'document.querySelector(".lks-learning-mistake-list")?.innerText.includes("求 f(x)=x^2")',
        4000
      );
    });

    await test("错题可标记掌握", async () => {
      await api.evalPage(`(() => {
        const button = [...document.querySelectorAll(".lks-learning-mistake-list button")].find((item) => item.textContent === "标记已掌握");
        if (button) button.click();
        return Boolean(button);
      })()`);
      await api.waitFor(
        'document.querySelector(".lks-learning-mistake-list")?.innerText.includes("已掌握")',
        3000
      );
    });

    await test("学习目标、到期错题与复习记录可持久化", async () => {
      const stored = await api.storageGet(["learningMistakes"]);
      const now = new Date().toISOString();
      const dueMistake = {
        id: "mistake_due_test",
        subject: "math",
        chapter: "",
        topic: "导数定义",
        question: "复习题：说明导数定义",
        userAnswer: "",
        correctAnswer: "",
        errorType: "concept",
        reason: "测试到期复习",
        solutionSteps: [],
        source: "manual",
        note: "",
        mastery: "learning",
        reviewCount: 0,
        lastReviewedAt: "",
        reviewDueAt: "2000-01-01T00:00:00.000Z",
        createdAt: now,
        updatedAt: now,
      };
      await api.storageSet({
        learningGoals: [{
          id: "goal_test",
          title: "复习高数第三章",
          subject: "math",
          topic: "",
          targetDate: "2026-12-31",
          progress: 0,
          status: "active",
          note: "",
          createdAt: now,
          updatedAt: now,
        }],
        learningMistakes: (stored.learningMistakes || []).concat(dueMistake),
      });
      await api.reload();
      await openLearning();
      await api.click(".lks-learning-mode[data-mode='progress']");
      await api.waitFor('document.getElementById("lks-view-learning").innerText.includes("复习高数第三章")', 4000);
      await api.click(".lks-learning-mode[data-mode='review']");
      await api.waitFor('document.getElementById("lks-view-learning").innerText.includes("导数定义")', 4000);
    });

    await test("学习进度可启动现有番茄钟", async () => {
      await api.reload();
      await openLearning();
      await api.click(".lks-learning-mode[data-mode='progress']");
      await api.waitFor('document.getElementById("lks-view-learning").innerText.includes("用番茄钟学习")', 4000);
      const clicked = await api.evalPage(
        `(() => { const btn = [...document.querySelectorAll("#lks-view-learning button")].find((b) => b.textContent.includes("用番茄钟学习")); if (!btn) return false; btn.click(); return true; })()`
      );
      assert(clicked, "未找到番茄钟按钮");
      await api.waitFor('document.getElementById("lks-tab-pomodoro").classList.contains("is-active")', 3000);
      const snapshot = await api.evalPage('document.getElementById("lks-view-pomodoro").innerText');
      assert(String(snapshot).includes("25:00"), "番茄钟未按 25 分钟启动");
    });

    await test("学习记录在完成后写入本地", async () => {
      const stored = await api.storageGet(["learningRecords", "learningMistakes"]);
      assert(Array.isArray(stored.learningRecords) && stored.learningRecords.length >= 1, "学习记录未写入");
      assert(Array.isArray(stored.learningMistakes) && stored.learningMistakes.length >= 1, "错题未持久化");
    });

    await api.evalPage(
      '(() => { const el = document.querySelector(".lks-learning-mistake-list"); if (el) el.scrollIntoView({ block: "center" }); return true; })()'
    );
    await sleep(150);
    await api.screenshot(path.join(__dirname, "shots", "27-learning-mistakes.png"));
  } finally {
    const failed = RESULTS.filter((item) => item.status === "FAIL").length;
    fs.writeFileSync(
      OUT,
      JSON.stringify({ generatedAt: new Date().toISOString(), results: RESULTS, pass: RESULTS.length - failed, fail: failed }, null, 2)
    );
    if (api) await close(api);
    if (mockAgent) await mockAgent.close();
    console.log("\nPASS=" + (RESULTS.length - failed) + " FAIL=" + failed);
    process.exitCode = failed ? 1 : 0;
  }
})();

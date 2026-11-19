/* 阶段二十九浏览器测试：安全中心、加密备份列表与敏感信息展示边界。 */
"use strict";

const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage29.json");
const RESULTS = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\\n[TEST] " + name + " ... ");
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

async function openSecurity() {
  const panelOpen = await api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
  if (!panelOpen) {
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 2500);
  }
  await api.click("#lks-memory-open");
  await api.waitFor('!document.getElementById("lks-memory-center").hidden', 2500);
  await api.click("#lks-security-open");
  await api.waitFor('!document.getElementById("lks-security-center").hidden', 2500);
  await api.waitFor(
    'document.getElementById("lks-security-summary")?.textContent.includes("安全存储")',
    3000
  );
  await sleep(120);
}

(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await api.goto("https://www.zhihu.com/question/1002?stage29=" + Date.now(), 1800);
    await api.waitForPet();
    await api.storageClear();

    await test("安全中心展示真实后端状态且不回显密钥", async () => {
      await api.storageSet({
        chatDisplay: [{ role: "user", content: "你好" }],
        chatSummary: "简短摘要",
        chatConversationId: "conv_stage29_labels",
        readingHistory: [{ title: "测试文章" }],
        pomodoro: { remaining: 1500 },
        learningRecords: [{ topic: "函数" }],
      });
      await openSecurity();
      const summary = await api.evalPage(
        'document.getElementById("lks-security-summary")?.textContent || ""'
      );
      assert(summary.includes("安全存储：可用"), "未显示安全存储状态");
      assert(summary.includes("模型 1 个"), "未显示模型数量");
      assert(!summary.includes("sk-") && !summary.includes("lks_"), "界面出现疑似密钥");
      const dataText = await api.evalPage(
        'document.getElementById("lks-security-data")?.innerText || ""'
      );
      for (const label of ["聊天摘要", "对话标识", "阅读历史", "番茄钟", "学习记录"]) {
        assert(dataText.includes(label), "本地数据未显示中文标签：" + label);
      }
      assert(!dataText.includes("chatSummary"), "本地数据仍显示原始英文键");
      const requestText = JSON.stringify(mockAgent.requests.filter((r) => r.url === "/security/status"));
      assert(!requestText.includes("Authorization"), "安全状态请求不应带 Authorization");
    });

    await test("创建加密备份后列表即时出现且不显示密码", async () => {
      await api.setInput("#lks-security-password", "stage29-pass-123");
      await api.click("#lks-security-backup");
      await api.waitFor(
        'document.getElementById("lks-security-backups")?.innerText.includes("2 个后端文件")',
        4000
      );
      const text = await api.evalPage(
        'document.getElementById("lks-security-center")?.innerText || ""'
      );
      assert(text.includes("加密备份"), "缺少加密备份说明");
      assert(!text.includes("stage29-pass-123"), "备份密码出现在界面");
      const stored = await api.storageGet();
      assert(!JSON.stringify(stored).includes("stage29-pass-123"), "备份密码进入浏览器存储");
      await sleep(250);
      await api.screenshot(path.join(__dirname, "shots", "29-security-center.png"));
    });

    await test("备份条目提供恢复与删除操作", async () => {
      const actions = await api.evalPage(
        'Array.from(document.querySelectorAll("#lks-security-backups [data-action]")).map((n) => n.dataset.action)'
      );
      assert(actions.includes("restore"), "缺少恢复操作");
      assert(actions.includes("delete"), "缺少删除操作");
    });
  } finally {
    await close(api);
    await mockAgent.close();
    require("node:fs").writeFileSync(OUT, JSON.stringify(RESULTS, null, 2));
    const failed = RESULTS.filter((item) => item.status === "FAIL").length;
    console.log("\nPASS=" + (RESULTS.length - failed) + " FAIL=" + failed);
    process.exitCode = failed ? 1 : 0;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

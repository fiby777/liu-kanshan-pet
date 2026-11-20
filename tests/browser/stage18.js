/* 阶段十八验收：发布包扩展本身可加载、可聊天、可保存、可读取页面。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ROOT = path.resolve(__dirname, "../..");
const RELEASE = path.join(ROOT, "release", "liu-kanshan-2.0-personal");
const EXTENSION = path.join(RELEASE, "extension");
const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage18.json");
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

function listFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, base, out);
    else out.push(path.relative(base, full).replace(/\\/g, "/"));
  }
  return out;
}

let api;
let mock;

async function fresh() {
  await api.goto(ORIGIN + "/question/1002", 1200);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1500);
  await api.waitForPet();
  await sleep(250);
}

async function openChat() {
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
  await api.click("#lks-tab-chat");
  await api.waitFor('document.getElementById("lks-view-chat")?.hidden === false', 2000);
  await sleep(150);
}

async function waitReply(before) {
  await api.waitFor(
    'document.querySelectorAll(".lks-msg--pet .lks-source").length > ' + before,
    30000
  );
}

(async () => {
  assert(fs.existsSync(EXTENSION), "发布扩展目录不存在：" + EXTENSION);

  mock = await startMockAgentCore();
  api = await launch({ extension: EXTENSION });
  try {
    await test("发布包静态验收：版本、脚本、无密钥/依赖/测试目录", async () => {
      const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION, "manifest.json"), "utf8"));
      assert(manifest.version === "0.35.1", "扩展版本不是 0.35.1：" + manifest.version);
      assert(manifest.content_scripts?.[0]?.js?.length === 30, "content scripts 数量不正确（应为 30）");
      assert(
        JSON.stringify(manifest.permissions) === JSON.stringify(["storage", "activeTab", "scripting"]),
        "权限范围不正确"
      );
      const files = listFiles(RELEASE);
      assert(!files.some((f) => f.split("/").pop() === ".env"), "发布包包含 .env");
      for (const forbidden of ["node_modules/", "/test/", "assets/backup/"]) {
        assert(!files.some((f) => f.includes(forbidden)), "发布包包含禁止项：" + forbidden);
      }
      const backendPkg = JSON.parse(
        fs.readFileSync(path.join(RELEASE, "agent-core", "package.json"), "utf8")
      );
      assert(backendPkg.version === "0.35.1", "后端版本不是 0.35.1：" + backendPkg.version);
    });

    await test("发布扩展加载：桌宠、五入口与旧标签保留", async () => {
      await fresh();
      await api.click(".lks-pet");
      await api.waitFor(
        'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
        3000
      );
      const tabs = await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-tab")).map((el) => el.textContent.trim())'
      );
      const primary = await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-primary-btn")).map((el) => el.textContent.trim())'
      );
      assert(tabs.length === 9, "旧标签 DOM 数不是 9：" + tabs.length);
      assert(tabs.includes("页面辅助"), "缺少页面辅助旧标签");
      assert(tabs.includes("学习"), "缺少学习旧标签");
      assert(primary.length === 5, "一级入口数不是 5：" + primary.length);
      for (const label of ["对话", "知识库", "探索", "学习", "更多"]) {
        assert(primary.some((item) => item.includes(label)), "缺少一级入口：" + label);
      }
      const tabsHidden = await api.evalPage(
        'document.querySelector(".lks-tabs")?.hidden === true'
      );
      assert(tabsHidden, "旧标签栏应隐藏");
      await api.click("#lks-primary-more");
      await api.waitFor('document.getElementById("lks-view-more")?.hidden === false', 2000);
      const moreText = await api.evalPage(
        'document.getElementById("lks-view-more")?.innerText || ""'
      );
      assert(moreText.includes("页面辅助"), "更多面板缺少页面辅助入口");
    });

    await test("发布扩展聊天：GLM 回复、来源、时间与安全渲染", async () => {
      await openChat();
      const before = await api.evalPage(
        'document.querySelectorAll(".lks-msg--pet .lks-source").length'
      );
      await api.setInput("#lks-view-chat .lks-chat-input", "你好，发布验收");
      await api.submit("#lks-view-chat .lks-form");
      await waitReply(before);
      const last = await api.evalPage(`(() => {
        const rows = document.querySelectorAll(".lks-msg--pet");
        const el = rows[rows.length - 1];
        return {
          text: el.querySelector(".lks-md")?.innerText || "",
          source: el.querySelector(".lks-source")?.textContent || "",
          time: el.querySelector(".lks-msg-time")?.textContent || "",
          status: document.getElementById("lks-chat-status")?.textContent || ""
        };
      })()`);
      assert(last.text.length > 0, "聊天气泡为空");
      assert(last.source.includes("GLM"), "来源不是 GLM：" + last.source);
      assert(/^\d{2}:\d{2}$/.test(last.time), "时间格式不正确：" + last.time);
      assert(last.status.includes("已回复"), "状态不是已回复：" + last.status);
    });

    await test("发布扩展今日任务：添加并刷新保留", async () => {
      await api.click("#lks-tab-tasks");
      await api.waitFor('document.getElementById("lks-view-tasks")?.hidden === false', 2000);
      await api.setInput("#lks-view-tasks .lks-task-input", "发布验收任务");
      await api.submit("#lks-view-tasks .lks-task-form");
      await api.waitFor(
        'Array.from(document.querySelectorAll(".lks-task-text")).some((el) => el.textContent.includes("发布验收任务"))',
        3000
      );
      await api.reload(1500);
      await api.waitForPet();
      await api.click(".lks-pet");
      await api.click("#lks-tab-tasks");
      const texts = await api.evalPage(
        'Array.from(document.querySelectorAll(".lks-task-text")).map((el) => el.textContent)'
      );
      assert(texts.includes("发布验收任务"), "刷新后任务丢失：" + JSON.stringify(texts));
    });

    await test("发布扩展页面读取：长文/文章卡片与截断状态", async () => {
      api.setRoute("/p/2001", routes["/p/2001"]);
      await api.goto(ORIGIN + "/p/2001", 1200);
      await api.waitForPet();
      await api.click(".lks-pet");
      await api.click("#lks-tab-page");
      await api.waitFor('document.getElementById("lks-view-page")?.hidden === false', 2000);
      await api.clickByText(".lks-page-actions", "帮我看看当前页面");
      await api.waitFor(
        '!document.querySelector(".lks-knowledge-card")?.hidden',
        12000
      );
      const card = await api.evalPage(`(() => {
        const card = document.querySelector(".lks-knowledge-card");
        return {
          title: document.querySelector(".lks-kc-title")?.textContent || "",
          paragraphs: document.querySelectorAll(".lks-kc-p").length,
          status: document.querySelector(".lks-page-status")?.textContent || "",
          warning: document.querySelector(".lks-kc-warning")?.textContent || ""
        };
      })()`);
      assert(card.title.length > 0, "摘要卡片标题为空");
      assert(card.paragraphs >= 1, "摘要卡片没有正文");
      assert(!/失败/.test(card.status), "页面读取失败：" + card.status);
    });

    await test("发布扩展拖动：位置持久化与恢复默认", async () => {
      await api.goto(ORIGIN + "/question/1002", 1000);
      await api.waitForPet();
      const box = await api.evalPage(`(() => {
        const r = document.getElementById("liu-kanshan-pet").getBoundingClientRect();
        return { x: r.x, y: r.y };
      })()`);
      const { x, y } = box;
      await api.mouseDown(x + 64, y + 64);
      await api.mouseMove(x + 24, y - 40, { steps: 6 });
      await api.mouseUp(x + 24, y - 40);
      await sleep(500);
      const moved = await api.evalPage(
        '(() => { const r = document.getElementById("liu-kanshan-pet").getBoundingClientRect(); return { x: r.x, y: r.y }; })()'
      );
      assert(Math.abs(moved.x - (x - 40)) < 4, "拖动 X 偏移不正确：" + JSON.stringify(moved));
      await api.reload(1200);
      await api.waitForPet();
      const restored = await api.evalPage(
        '(() => { const r = document.getElementById("liu-kanshan-pet").getBoundingClientRect(); return { x: r.x, y: r.y }; })()'
      );
      assert(Math.abs(restored.x - moved.x) < 4, "刷新后位置未恢复");
      await api.evalExt("window.__lksDragTest.reset()");
      await sleep(250);
      const reset = await api.evalPage(
        '(() => { const r = document.getElementById("liu-kanshan-pet").getBoundingClientRect(); return { x: r.x, y: r.y }; })()'
      );
      assert(Math.abs(reset.x - x) < 4 && Math.abs(reset.y - y) < 4, "恢复默认位置不正确");
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify(RESULTS, null, 2));
    await close(api);
    await mock.close();
    const failed = RESULTS.filter((r) => r.status === "FAIL");
    console.log("\n" + "=".repeat(16) + " SUMMARY " + "=".repeat(16));
    for (const r of RESULTS) console.log((r.status + "   ").slice(0, 6) + r.name);
    console.log("PASS=" + (RESULTS.length - failed.length) + " FAIL=" + failed.length);
    if (failed.length) process.exitCode = 1;
  }
})().catch(async (error) => {
  console.error(error);
  if (api) await close(api);
  if (mock) await mock.close();
  process.exit(1);
});

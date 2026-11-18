/* 阶段二十八浏览器测试：通用网页正文提取、结构与 Mock /reading。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage28.json");
const RESULTS = [];
const WEB_SCRIPT = fs.readFileSync(path.join(__dirname, "../../js/web-content.js"), "utf8");
const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, "../../manifest.json"), "utf8"));
const CONTENT = MANIFEST.content_scripts[0];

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

async function extract() {
  return api.evalPage("window.LiuKanshanWeb.extractWebContent()");
}

(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://example.com/web/article?case=" + Date.now(), 1200);
    await api.evalPage("(function(){" + WEB_SCRIPT + "})()");
    await sleep(120);

    await test("通用网页可提取标题、正文与元数据", async () => {
      const result = await extract();
      assert(result.title === "如何建立可持续的阅读系统", "标题不正确");
      assert(result.url.includes("/web/article"), "URL 不正确");
      assert(result.content.includes("阅读系统不是收藏更多文章"), "缺少正文");
      assert(result.content.includes("每周回顾一次本周留下的材料"), "正文不完整");
      assert(result.author === "长文作者", "作者应来自 meta");
      assert(result.publish_time, "发布时间缺失");
      assert(result.char_count >= 120, "正文长度不足");
    });

    await test("正文排除导航、侧栏、评论和页脚", async () => {
      const result = await extract();
      const text = result.content;
      assert(!text.includes("相关推荐"), "混入侧栏");
      assert(!text.includes("评论区内容不应进入正文"), "混入评论");
      assert(!text.includes("版权所有"), "混入页脚");
      assert(!text.includes("首页 会员 发现"), "混入导航");
    });

    await test("标题层级与章节偏移可用于原文定位", async () => {
      const result = await extract();
      const sections = Array.isArray(result.sections) ? result.sections : [];
      const headings = sections.map((item) => item.title).filter(Boolean);
      assert(headings.includes("一、控制输入"), "缺少一级章节");
      assert(headings.includes("二、整理结构"), "缺少二级章节");
      const first = sections.find((item) => item.title === "一、控制输入");
      assert(Number.isInteger(first.char_start) && first.char_start > 0, "章节缺少字符偏移");
      assert(result.content.slice(first.char_start, first.char_end).includes("一、控制输入"), "章节起点不正确");
    });

    await test("表格、列表和引用保留在正文中", async () => {
      const result = await extract();
      assert(result.content.includes("带着问题阅读"), "列表缺失");
      assert(result.content.includes("整理的目标不是归档"), "引用缺失");
      assert(result.content.includes("输入") && result.content.includes("筛选"), "表格内容缺失");
    });

    await test("普通网页注入后可生成摘要、追问并保存资料", async () => {
      await api.goto("https://www.zhihu.com/web/article?case=" + Date.now(), 1800);
      await api.waitForPet();
      await api.storageClear();
      await api.reload(1400);
      await api.waitForPet();
      await api.click(".lks-pet");
      await api.waitFor(
        'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
        3000
      );
      await api.click("#lks-tab-page");
      await api.waitFor('!document.getElementById("lks-view-page").hidden', 2500);

      await api.evalPage(`(() => {
        const button = [...document.querySelectorAll("#lks-view-page button")]
          .find((item) => item.textContent.includes("帮我看看当前页面"));
        if (!button) return false;
        button.click();
        return true;
      })()`);
      await api.waitFor(
        '(() => { const t = document.querySelector(".lks-page-status")?.textContent || ""; return t.includes("读取完成") || t.includes("本地规则摘要") || t.includes("分析完成"); })()',
        10000
      );
      const cardText = await api.evalPage('document.querySelector(".lks-knowledge-card")?.innerText || ""');
      assert(cardText.includes("控制输入") || cardText.includes("阅读系统"), "摘要卡片缺少文章内容");
      const reads = mockAgent.requests.filter((item) => item.url === "/reading");
      assert(reads.length >= 1, "未调用 /reading");
      assert(reads[0].body.action === "analyze", "analyze 请求不正确");
      assert(String(reads[0].body.content).includes("阅读系统不是收藏更多文章"), "未发送正文");

      await api.evalPage(`(() => {
        const button = [...document.querySelectorAll(".lks-kc-actions button")]
          .find((item) => item.textContent.includes("保存资料"));
        if (!button) return false;
        button.click();
        return true;
      })()`);
      await api.waitFor(
        'document.querySelector(".lks-page-status")?.textContent.includes("已保存")',
        3000
      );
      const library = await api.storageGet("readingLibrary");
      assert(Array.isArray(library.readingLibrary) && library.readingLibrary.length === 1, "资料未保存");
      const libraryText = await api.evalPage(
        'document.getElementById("lks-library-list")?.innerText || ""'
      );
      assert(libraryText.includes("如何建立可持续的阅读系统"), "资料库列表未即时更新");

      await api.setInput(".lks-reading-chat-form .lks-input", "文章最重要的观点是什么？");
      await api.click(".lks-reading-chat-form button");
      await api.waitFor(
        'document.querySelectorAll(".lks-reading-chat-msg--assistant").length >= 1',
        5000
      );
      const answer = await api.evalPage(
        'document.querySelector(".lks-reading-chat-msg--assistant")?.innerText || ""'
      );
      assert(answer.includes("原文来源"), "追问缺少原文来源");
      await api.screenshot(path.join(__dirname, "shots", "28-web-reading.png"));
    });

    await test("Mock /reading 返回结构化摘要与来源", async () => {
      const response = await fetch("http://127.0.0.1:3210/reading", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "analyze",
          title: "如何建立可持续的阅读系统",
          content: "阅读系统不是收藏更多文章，而是让信息在需要时重新出现。",
          sections: [{ title: "一、控制输入", level: 2 }],
          mode: "detailed",
        }),
      });
      assert(response.status === 200, "状态码不是 200");
      const data = await response.json();
      assert(data.one_sentence.includes("阅读系统"), "一句话摘要缺失");
      assert(data.sections[0].title === "一、控制输入", "章节摘要缺失");
      assert(data.model_info && data.model_info.task === "knowledge", "model_info 缺失");
    });

    await test("Mock /reading partial 明确标记未完整分析", async () => {
      mockAgent.setReadingMode("partial");
      const response = await fetch("http://127.0.0.1:3210/reading", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "analyze", mode: "detailed", content: "正文".repeat(2000) }),
      });
      const data = await response.json();
      assert(response.status === 200, "partial 请求失败");
      assert(data.partial === true, "未标记 partial");
      assert(Array.isArray(data.warnings) && data.warnings.length > 0, "缺少 warnings");
    });
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS }, null, 2));
    await close(api);
    await mockAgent.close();
  }

  const failed = RESULTS.filter((item) => item.status !== "PASS");
  console.log("\n================ SUMMARY ================");
  RESULTS.forEach((item) => console.log(`${item.status}  ${item.name}`));
  console.log(`\nPASS=${RESULTS.length - failed.length} FAIL=${failed.length}`);
  process.exit(failed.length ? 1 : 0);
})();

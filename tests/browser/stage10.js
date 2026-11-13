/* 阶段十测试：长文本策略、分段总结、全文综合、降级/取消与阶段九回归。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const LONG_URL = "https://zhuanlan.zhihu.com/p/9001";
const ONLY = process.env.ONLY || "";
const OUT = path.join(__dirname, "results-stage10.json");
const RESULTS = [];
let api = null;
let mockAgent = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      message + "（期望 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual) + "）"
    );
  }
}

async function test(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started, detail: "" });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    RESULTS.push({
      name,
      status: "FAIL",
      durationMs: Date.now() - started,
      detail: error && error.message ? error.message : String(error),
    });
    console.log("FAIL (" + (Date.now() - started) + "ms): " + error.message);
  }
}

async function fresh(url) {
  await api.goto(url + (url.includes("?") ? "&" : "?") + "case=" + Date.now(), 1600);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1500);
  await api.waitForPet();
}

async function isPanelOpen() {
  return api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
}

async function openPanel() {
  if (!(await isPanelOpen())) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      2500
    );
  }
  await sleep(120);
}

async function openTab(tab) {
  await openPanel();
  await api.click("#lks-tab-" + tab);
  await api.waitFor('!document.getElementById("lks-view-' + tab + '").hidden', 2500);
  await sleep(120);
}

async function text(selector) {
  return api.evalPage(
    'document.querySelector(' + JSON.stringify(selector) + ')?.textContent.trim() ?? ""'
  );
}

async function count(selector) {
  return api.evalPage(
    'document.querySelectorAll(' + JSON.stringify(selector) + ").length"
  );
}

async function status() {
  return text(".lks-page-status");
}

async function waitDone(timeoutMs = 30000) {
  await api.waitFor(
    '(() => { const t = document.querySelector(".lks-page-status")?.textContent || ""; return t.includes("读取完成") || t.includes("读取失败") || t.includes("摘要生成失败") || t.includes("已使用本地规则") || t.includes("请求超时") || t.includes("已取消"); })()',
    timeoutMs
  );
}

async function readPage() {
  await api.evalPage('document.querySelector("#lks-view-page .lks-btn--primary").click()');
  await waitDone();
}

function summaryRequests() {
  return mockAgent.requests.filter((item) => item.url === "/summary" && item.method === "POST");
}

function chatRequests() {
  return mockAgent.requests.filter(
    (item) => item.url === "/chat" && item.body && item.body.scene === "zhihu"
  );
}

async function main() {
  api = await launch({ mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  mockAgent = await startMockAgentCore({ mode: "glm" });
  console.log("Edge headless + 扩展加载完成，Mock Agent Core 已启动：3210");

  await test("短文本：仍走 /chat，不触发长文分段", async () => {
    await fresh(ORIGIN + "/p/2001");
    await openTab("page");
    const beforeSummary = summaryRequests().length;
    const beforeChat = chatRequests().length;
    await readPage();
    const state = await status();
    assert(state.includes("AI 分析已生成"), "短文本应直接生成摘要: " + state);
    eq(summaryRequests().length, beforeSummary, "短文本不应调用 /summary");
    eq(chatRequests().length, beforeChat + 1, "短文本应调用一次 /chat");
  });

  await test("长文：发送全文与章节，渲染章节/概念/结论", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    const before = summaryRequests().length;
    await readPage();
    const state = await status();
    assert(state.includes("长文总结已生成"), "长文成功状态不正确: " + state);
    const requests = summaryRequests();
    eq(requests.length, before + 1, "长文应调用一次 /summary");
    const body = requests[requests.length - 1].body;
    assert(body.content.length > 6000, "长文请求应包含完整正文，实际 " + body.content.length);
    assert(Array.isArray(body.sections) && body.sections.length >= 5, "应发送章节结构");
    eq(body.content_type, "article", "内容类型应为 article");
    assert(!body.content.includes("推荐阅读"), "请求不应包含推荐区");
    assert(!body.content.includes("评论区内容不应该进入长文正文"), "请求不应包含评论区");

    const eyebrow = await text(".lks-kc-eyebrow");
    assert(eyebrow.includes("AI 长文总结"), "卡片应标记 AI 长文总结: " + eyebrow);
    assert((await text(".lks-kc-meta")).includes("分 3 段"), "应显示分段数");
    assert((await text("#lks-page-summary-label")).includes("一句话概括"), "应显示全文摘要标题");
    const chapters = await count(".lks-kc-chapter");
    assert(chapters >= 3, "应渲染章节总结，实际 " + chapters);
    assert((await text(".lks-kc-chapter-title")).length > 0, "章节标题不应为空");
    eq(await count(".lks-kc-concepts li"), 3, "应渲染重要概念");
    assert((await text(".lks-kc-tip")).includes("可检验的练习"), "应渲染全文结论");
    const warningText = await text(".lks-kc-warnings");
    assert(!warningText.includes("总结失败") && !warningText.includes("不完整"), "完整总结不应含失败警告: " + warningText);
    const bodyHeight = await api.evalPage(
      'document.querySelector(".lks-kc-body").getBoundingClientRect().height'
    );
    assert(bodyHeight > 80, "长文卡片正文区域应有可见高度，实际 " + bodyHeight);
    await api.screenshot(path.join(__dirname, "shots", "10-long-card.png"));
  });

  await test("长文部分成功：明确标记总结不完整与失败块", async () => {
    mockAgent.setSummaryMode("partial");
    try {
      await fresh(LONG_URL);
      await openTab("page");
      await readPage();
      const state = await status();
      assert(state.includes("长文总结已生成"), "部分成功仍应有结果: " + state);
      assert((await text(".lks-kc-meta")).includes("总结不完整"), "meta 应标记总结不完整");
      const warnings = await text(".lks-kc-warnings");
      assert(warnings.includes("第 3 段"), "应显示失败块警告: " + warnings);
    } finally {
      mockAgent.setSummaryMode("glm");
    }
  });

  await test("长文本地结果：不冒充 AI 总结", async () => {
    mockAgent.setSummaryMode("local");
    try {
      await fresh(LONG_URL);
      await openTab("page");
      await readPage();
      const state = await status();
      assert(state.includes("本地规则整合"), "本地产出应明确说明: " + state);
      assert(!state.includes("已生成"), "本地结果不应声称模型总结完成: " + state);
      const eyebrow = await text(".lks-kc-eyebrow");
      assert(eyebrow.includes("本地长文总结"), "卡片应标记本地长文总结: " + eyebrow);
      assert((await text(".lks-kc-meta")).includes("本地规则整合"), "meta 应标记本地来源");
      assert((await text(".lks-kc-disclaimer")).includes("本地规则整合结果"), "免责声明应说明本地");
    } finally {
      mockAgent.setSummaryMode("glm");
    }
  });

  await test("长文服务 500：回退本地整合并提示", async () => {
    mockAgent.setSummaryMode("error500");
    try {
      await fresh(LONG_URL);
      await openTab("page");
      await readPage();
      const state = await status();
      assert(state.includes("长文总结服务暂时不可用"), "应提示服务不可用: " + state);
      assert((await text(".lks-kc-meta")).includes("本地规则整合"), "meta 应标记本地整合");
      assert((await count(".lks-kc-paragraphs .lks-kc-p")) > 0, "本地摘要应有内容");
    } finally {
      mockAgent.setSummaryMode("glm");
    }
  });

  await test("长文 Agent Core 离线：区分连接失败并使用本地整合", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    await mockAgent.close();
    mockAgent = null;
    try {
      await readPage();
      const state = await status();
      assert(state.includes("Agent Core 未连接"), "应区分连接失败: " + state);
      assert(state.includes("本地规则整合"), "离线应使用本地规则整合: " + state);
      eq(await count(".lks-kc-chapter"), 0, "本地整合不应伪造章节");
    } finally {
      mockAgent = await startMockAgentCore({ mode: "glm" });
    }
  });

  await test("取消长文任务：不产生迟到结果", async () => {
    mockAgent.setSummaryMode("slow");
    try {
      await fresh(LONG_URL);
      await openTab("page");
      await api.evalPage('document.querySelector("#lks-view-page .lks-btn--primary").click()');
      await api.waitFor('document.body.textContent.includes("正在分段阅读")', 8000);
      await api.click("#lks-page-cancel");
      const state = await status();
      assert(state.includes("已取消读取"), "取消后状态不正确: " + state);
      assert(
        await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
        "取消后卡片应隐藏"
      );
      await sleep(3500);
      assert(
        await api.evalPage('document.querySelector(".lks-knowledge-card").hidden'),
        "迟到响应不应显示卡片"
      );
    } finally {
      mockAgent.setSummaryMode("glm");
    }
  });

  await test("重复点击长文：只发起一次总结", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    const before = summaryRequests().length;
    await api.evalPage(`(() => {
      const button = document.querySelector("#lks-view-page .lks-btn--primary");
      button.click();
      button.click();
    })()`);
    await waitDone();
    eq(summaryRequests().length, before + 1, "重复点击只应发起一次 /summary");
  });

  await test("阶段九短内容回归：想法仍走 /chat", async () => {
    await fresh(ORIGIN + "/pin/6001");
    await openTab("page");
    const beforeSummary = summaryRequests().length;
    await readPage();
    assert((await status()).includes("AI 分析已生成"), "想法短文本应正常生成摘要");
    eq(summaryRequests().length, beforeSummary, "想法不应触发 /summary");
  });

  console.log("\n================ SUMMARY ================");
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
  RESULTS.forEach((item) => {
    counts[item.status] += 1;
    console.log(item.status + "  " + item.name + (item.detail ? "  :: " + item.detail : ""));
  });
  console.log("PASS=" + counts.PASS + " FAIL=" + counts.FAIL + " BLOCKED=" + counts.BLOCKED);
  fs.writeFileSync(
    OUT,
    JSON.stringify(
      {
        counts,
        results: RESULTS,
        notes: "Edge headless + 扩展注入 + Mock Agent Core；未调用真实 GLM / 知乎接口。",
      },
      null,
      2
    )
  );
  if (counts.FAIL > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mockAgent) await mockAgent.close();
    if (api) await close(api);
  });

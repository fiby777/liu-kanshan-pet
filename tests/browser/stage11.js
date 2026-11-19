/* 阶段十一测试：智能阅读入口、模式、范围、结构化展示、文章对话、知识纸条与阅读历史。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const LONG_URL = "https://zhuanlan.zhihu.com/p/9001";
const ONLY = process.env.ONLY || "";
const OUT = path.join(__dirname, "results-stage11.json");
const RESULTS = [];
let api = null;
let mockAgent = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      message +
        "（期望 " +
        JSON.stringify(expected) +
        "，实际 " +
        JSON.stringify(actual) +
        "）"
    );
  }
}

async function test(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    RESULTS.push({
      name,
      status: "PASS",
      durationMs: Date.now() - started,
      detail: "",
    });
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

async function fresh(url, clear = true) {
  await api.goto(
    url + (url.includes("?") ? "&" : "?") + "case=" + Date.now(),
    1600
  );
  await api.waitForPet();
  if (clear) {
    await api.storageClear();
    await api.reload(1400);
    await api.waitForPet();
  }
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
  await api.waitFor(
    '!document.getElementById("lks-view-' + tab + '").hidden',
    2500
  );
  await sleep(150);
}

async function text(selector) {
  return api.evalPage(
    'document.querySelector(' +
      JSON.stringify(selector) +
      ')?.textContent.trim() ?? ""'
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

async function waitDone(timeoutMs = 40000) {
  await api.waitFor(
    '(() => { const t = document.querySelector(".lks-page-status")?.textContent || ""; return t.includes("读取完成") || t.includes("读取失败") || t.includes("摘要生成失败") || t.includes("已使用本地规则") || t.includes("请求超时") || t.includes("已取消"); })()',
    timeoutMs
  );
}

async function readPage() {
  await api.evalPage(
    'document.querySelector("#lks-view-page .lks-btn--primary").click()'
  );
  await waitDone();
}

function chatRequests() {
  return mockAgent.requests.filter(
    (item) => item.url === "/chat" && item.method === "POST"
  );
}

function summaryRequests() {
  return mockAgent.requests.filter(
    (item) => item.url === "/summary" && item.method === "POST"
  );
}

async function clickButtonByText(scope, label) {
  const ok = await api.evalPage(
    '(() => { const root = document.querySelector(' +
      JSON.stringify(scope) +
      '); if (!root) return false; const btn = [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === ' +
      JSON.stringify(label) +
      '); if (!btn) return false; btn.click(); return true; })()'
  );
  assert(ok, "找不到按钮：" + scope + " / " + label);
  await sleep(120);
}

async function main() {
  api = await launch({ mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  mockAgent = await startMockAgentCore({ mode: "glm" });
  console.log("Edge headless + 扩展加载完成，Mock Agent Core 已启动：3210");

  await test("阅读入口：六类页面显示真实类型，未主动点击不请求模型", async () => {
    const beforeChat = chatRequests().length;
    const beforeSummary = summaryRequests().length;
    const cases = [
      ["/question/1001", "知乎问题"],
      ["/question/1001/answer/1001", "知乎回答"],
      ["/p/2001", "专栏文章"],
      ["/pin/6001", "想法"],
      ["/zvideo/7001", "视频"],
    ];
    for (const [pathname, expected] of cases) {
      await fresh(ORIGIN + pathname);
      await openTab("page");
      await api.waitFor(
        '!document.querySelector(".lks-reading-doc").hidden',
        2500
      );
      const kind = await text(".lks-reading-doc-kind");
      assert(kind.includes(expected), pathname + " 类型提示错误: " + kind);
    }
    await fresh(ORIGIN + "/search");
    await openTab("page");
    assert(
      (await text(".lks-reading-doc-status")).includes("无法识别"),
      "普通页面应提示可选中文字"
    );
    eq(chatRequests().length, beforeChat, "未点击时不应请求 /chat");
    eq(summaryRequests().length, beforeSummary, "未点击时不应请求 /summary");
  });

  await test("阅读入口：文章标题、来源链接与统计信息使用真实提取结果", async () => {
    await fresh(ORIGIN + "/p/2001");
    await openTab("page");
    await readPage();
    assert(
      (await text(".lks-reading-doc-title")).includes("把学习变成习惯"),
      "文章信息应显示真实标题"
    );
    const href = await api.evalPage(
      'document.querySelector(".lks-reading-doc-link").getAttribute("href") || ""'
    );
    assert(href.startsWith(ORIGIN + "/p/2001"), "原文链接应指向当前文章: " + href);
    assert(
      (await text(".lks-reading-doc-meta")).includes("字符"),
      "文章信息应显示字符数"
    );
  });

  await test("阅读模式：快速概览/完整阅读/重点提取只改变展示，不重复请求", async () => {
    await fresh(ORIGIN + "/p/2001");
    await openTab("page");
    await readPage();
    const before = chatRequests().length;

    await api.click('.lks-reading-mode[data-mode="quick"]');
    await sleep(200);
    eq(await text("#lks-page-summary-label"), "快速概览", "快速概览标题错误");
    assert(
      (await text(".lks-reading-doc-status")).length > 0,
      "模式切换不应破坏文章信息"
    );

    await api.click('.lks-reading-mode[data-mode="focus"]');
    await sleep(200);
    assert(
      (await text(".lks-kc-paragraphs")).includes("重点提取模式"),
      "重点提取应显示说明而不是伪造摘要"
    );

    await api.click('.lks-reading-mode[data-mode="full"]');
    await sleep(200);
    assert(
      (await text("#lks-page-summary-label")).includes("核心内容"),
      "完整阅读应恢复摘要区"
    );
    eq(chatRequests().length, before, "切换模式不应重新请求模型");
  });

  await test("结构化展示：章节折叠、导航、概念与结论", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    await readPage();
    assert(
      (await status()).includes("长文总结已生成"),
      "长文阅读状态错误: " + (await status())
    );
    assert((await count(".lks-kc-chapter")) >= 3, "应渲染多个章节");
    assert(
      (await api.evalPage(
        'document.querySelector(".lks-kc-chapter")?.tagName === "DETAILS"'
      )) === true,
      "章节应使用可折叠 details"
    );
    assert(
      (await api.evalPage(
        'document.querySelector(".lks-kc-chapter")?.open === true'
      )) === true,
      "第一章应默认展开"
    );
    assert((await count(".lks-kc-nav-btn")) >= 4, "应生成阅读导航");
    await api.click('.lks-kc-nav-btn[data-target="concepts"]');
    await sleep(200);
    assert((await count(".lks-kc-concepts li")) >= 1, "应渲染重要概念");
    assert(
      (await text(".lks-kc-tip")).includes("可检验的练习"),
      "应渲染全文结论"
    );
    await api.click('.lks-kc-nav-btn[data-target="summary"]');
    await sleep(250);
    await api.screenshot(path.join(__dirname, "shots", "11-reading-card.png"));
  });

  await test("指定章节分析：只发送本章原文并内联展示", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    const before = summaryRequests().length;
    await readPage();
    const full = summaryRequests().slice(-1)[0].body.content;
    const rect = await api.evalPage(`(() => { const el = document.querySelector(".lks-kc-chapter .lks-chapter-action"); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    assert(rect, "章节分析入口不存在");
    await api.mouseMove(rect.x, rect.y);
    await api.mouseDown(rect.x, rect.y);
    await api.mouseUp(rect.x, rect.y);
    await api.waitFor('document.querySelector(".lks-chapter-deep")?.textContent.includes("本章深入分析")', 12000);
    const requests = summaryRequests();
    eq(requests.length, before + 2, "主总结 + 本章分析应有两次 /summary");
    const body = requests[before + 1].body;
    assert(body.content.length > 30, "本章分析正文不应为空");
    assert(body.content.length < full.length, "本章分析不应发送全文");
    assert(body.title.includes("·"), "本章标题应带文章上下文");
  });

  await test("文章对话：携带文章上下文、连续追问并可清空", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    await readPage();
    assert(
      (await api.evalPage(
        'document.querySelector(".lks-reading-chat").hidden'
      )) === false,
      "阅读完成后应显示文章对话区"
    );
    const before = chatRequests().length;
    await api.setInput(".lks-reading-chat-form .lks-input", "这篇文章的核心观点是什么？");
    await api.click(".lks-reading-chat-form button");
    await api.waitFor(
      'document.querySelectorAll(".lks-reading-chat-msg--assistant").length >= 1',
      12000
    );
    eq(chatRequests().length, before + 1, "应发起一次文章对话请求");
    const payload = chatRequests().slice(-1)[0].body;
    const last = payload.messages[payload.messages.length - 1].content;
    assert(last.includes("文章标题：用一年重建学习系统"), "对话应携带文章标题");
    assert(last.includes("用户问题：这篇文章的核心观点是什么？"), "对话应携带用户问题");
    assert(last.length < 5000, "文章对话不应无条件发送全文");

    await api.setInput(".lks-reading-chat-form .lks-input", "第二章讲了什么？");
    await api.click(".lks-reading-chat-form button");
    await api.waitFor(
      'document.querySelectorAll(".lks-reading-chat-msg--assistant").length >= 2',
      12000
    );
    await clickButtonByText(".lks-reading-chat", "清空");
    eq(await count(".lks-reading-chat-msg"), 0, "清空后对话应清空");
  });

  await test("知识纸条：保存、去重、刷新持久化并可在纸条页删除", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    await readPage();
    await clickButtonByText(".lks-kc-actions", "保存纸条");
    let stored = await api.storageGet("readingNotes");
    eq((stored.readingNotes || []).length, 1, "应保存一条阅读笔记");
    assert(
      (stored.readingNotes[0].overview || "").length > 0,
      "笔记应保存一句话概括"
    );
    assert(
      (stored.readingNotes[0].full_summary || "").length > 0,
      "笔记应保存全文摘要"
    );
    await clickButtonByText(".lks-kc-actions", "已保存");
    stored = await api.storageGet("readingNotes");
    eq((stored.readingNotes || []).length, 1, "重复点击不应重复保存");

    await api.reload(1400);
    await api.waitForPet();
    await openTab("note");
    await api.waitFor(
      'document.querySelectorAll(".lks-note-item").length >= 1',
      3000
    );
    assert(
      (await text(".lks-note-item-title")).includes("用一年重建学习系统"),
      "刷新后纸条应持久化"
    );
    await api.click(".lks-note-item button");
    await api.waitFor(
      'document.querySelectorAll(".lks-note-item").length === 0',
      3000
    );
    stored = await api.storageGet("readingNotes");
    eq((stored.readingNotes || []).length, 0, "删除纸条后存储应为空");
  });

  await test("阅读历史：记录、持久化、单删与清空不影响纸条", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    await readPage();
    await api.waitFor(
      '!document.querySelector(".lks-reading-history").hidden',
      3000
    );
    eq(await count(".lks-reading-history-item"), 1, "应记录一条阅读历史");
    let stored = await api.storageGet("readingHistory");
    eq((stored.readingHistory || []).length, 1, "历史应写入本地存储");

    await clickButtonByText(".lks-kc-actions", "保存纸条");
    await api.reload(1400);
    await api.waitForPet();
    await openTab("page");
    await api.waitFor(
      'document.querySelectorAll(".lks-reading-history-item").length === 1',
      3000
    );
    assert(
      (await text(".lks-reading-history-meta")).includes("已存纸条"),
      "历史应标记已保存纸条"
    );

    await api.click(".lks-reading-history-del");
    await api.waitFor(
      'document.querySelectorAll(".lks-reading-history-item").length === 0',
      3000
    );
    stored = await api.storageGet("readingNotes");
    eq((stored.readingNotes || []).length, 1, "删除历史不能删除知识纸条");

    await api.reload(1400);
    await api.waitForPet();
    await openTab("page");
    await api.click(".lks-reading-history-list");
    await clickButtonByText(".lks-reading-history", "清空");
    stored = await api.storageGet("readingHistory");
    eq((stored.readingHistory || []).length, 0, "清空后历史应为空");
    stored = await api.storageGet("readingNotes");
    eq((stored.readingNotes || []).length, 1, "清空历史不能删除知识纸条");
  });

  await test("小窗口阅读：面板、导航与卡片保持在视口内", async () => {
    await fresh(LONG_URL);
    await openTab("page");
    await readPage();
    await api.cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 640,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(400);
    const rects = await api.evalPage(
      '(() => { const p = document.querySelector(".lks-panel").getBoundingClientRect(); const n = document.querySelector(".lks-kc-nav").getBoundingClientRect(); const b = document.querySelector(".lks-kc-body").getBoundingClientRect(); return { panel: { top: p.top, left: p.left, right: p.right, bottom: p.bottom }, nav: { top: n.top, bottom: n.bottom }, bodyHeight: b.height }; })()'
    );
    assert(rects.panel.top >= 0, "小窗口阅读面板顶部被裁切: " + rects.panel.top);
    assert(rects.panel.bottom <= 641, "小窗口阅读面板超出底部: " + rects.panel.bottom);
    assert(rects.panel.left >= 0 && rects.panel.right <= 361, "小窗口阅读面板横向溢出");
    assert(rects.nav.top >= 0 && rects.nav.bottom <= 641, "小窗口阅读导航不在视口内");
    assert(rects.bodyHeight > 60, "小窗口阅读卡片正文不可见");
    await api.screenshot(path.join(__dirname, "shots", "11-reading-small.png"));
    await api.cdp.send("Emulation.clearDeviceMetricsOverride");
    await sleep(250);
  });

  await test("阅读范围：选中文字分析保留原功能", async () => {
    await fresh(ORIGIN + "/p/2001");
    await openTab("page");
    await api.evalPage(
      '(() => { const p = document.querySelectorAll(".Post-RichText p")[1]; const r = document.createRange(); r.selectNodeContents(p); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString().length; })()'
    );
    await clickButtonByText(".lks-page-actions", "总结选中文字");
    await waitDone();
    assert(
      (await text(".lks-kc-meta")).startsWith("选中文字"),
      "应使用选中文字作为来源"
    );
  });

  console.log("\n================ SUMMARY ================");
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
  RESULTS.forEach((item) => {
    counts[item.status] += 1;
    console.log(
      item.status + "  " + item.name + (item.detail ? "  :: " + item.detail : "")
    );
  });
  console.log(
    "PASS=" + counts.PASS + " FAIL=" + counts.FAIL + " BLOCKED=" + counts.BLOCKED
  );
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

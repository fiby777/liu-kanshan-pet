/* 阶段九测试：知乎多类型内容识别、提取、选择与降级提示。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const ONLY = process.env.ONLY || "";
const OUT = path.join(__dirname, "results-stage9.json");
const RESULTS = [];
let api = null;
let mockAgent = null;

class BlockedError extends Error {}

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
    RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started, detail: "" });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    const status = error instanceof BlockedError ? "BLOCKED" : "FAIL";
    RESULTS.push({
      name,
      status,
      durationMs: Date.now() - started,
      detail: error && error.message ? error.message : String(error),
    });
    console.log(status + " (" + (Date.now() - started) + "ms): " + error.message);
  }
}

async function fresh(url = ORIGIN + "/question/1001") {
  await api.goto(
    url.startsWith("http") ? url + (url.includes("?") ? "&" : "?") + "case=" + Date.now() : url,
    1500
  );
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1400);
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

async function waitReadDone(timeoutMs = 15000) {
  await api.waitFor(
    '(() => { const t = document.querySelector(".lks-page-status")?.textContent || ""; return t.includes("读取完成") || t.includes("读取失败") || t.includes("摘要生成失败") || t.includes("AI 分析暂时不可用") || t.includes("已使用本地规则摘要") || t.includes("请求超时"); })()',
    timeoutMs
  );
}

async function clickButtonStartsWith(scope, prefix) {
  const clicked = await api.evalPage(`(() => {
    const root = document.querySelector(${JSON.stringify(scope)});
    if (!root) return false;
    const el = Array.from(root.querySelectorAll("button")).find((button) =>
      button.textContent.trim().startsWith(${JSON.stringify(prefix)})
    );
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!clicked) throw new Error("找不到按钮: " + scope + " / " + prefix);
  await sleep(80);
}

async function readPage() {
  await clickButtonStartsWith("#lks-view-page", "帮我看看当前页面");
  await waitReadDone();
}

async function lastZhihuPrompt() {
  const requests = mockAgent.requests.filter(
    (item) => item.body && item.body.scene === "zhihu"
  );
  if (!requests.length) throw new Error("没有收到 zhihu 场景请求");
  const body = requests[requests.length - 1].body;
  return body.messages.map((message) => message.content).join("\n");
}

async function requestCount() {
  return mockAgent.requests.filter((item) => item.body && item.body.scene === "zhihu")
    .length;
}

function assertCardContent(prompt) {
  assert(prompt.includes("内容类型：知乎专栏文章"), "请求应声明内容类型");
  assert(prompt.includes("把阅读变成研究"), "请求应包含标题");
  assert(prompt.includes("带着问题进入文本"), "请求应包含正文段落");
  assert(prompt.includes("- 事实层：作者说了什么？"), "请求应保留列表项");
  assert(prompt.includes("    - 先看作者的问题"), "请求应保留嵌套列表层级");
  assert(prompt.includes("阅读不是把文字搬进脑子"), "请求应保留引用");
  assert(prompt.includes("主张：\n证据："), "请求应保留代码块换行");
  assert(prompt.includes("图 1：提出问题"), "请求应包含图片说明");
  const headingOrder = ["一、先提出问题", "二、记录证据", "三、形成判断"].map((heading) =>
    prompt.indexOf(heading)
  );
  assert(
    headingOrder.every((index) => index >= 0) &&
      headingOrder[0] < headingOrder[1] &&
      headingOrder[1] < headingOrder[2],
    "标题层级顺序应保留"
  );
  assert(prompt.includes("E = mc²"), "公式可见文本应保留");
  assert(prompt.includes("<<<") && prompt.includes(">>>"), "正文应位于不可信分隔符中");
  assert(
    prompt.indexOf("标题：") > prompt.indexOf("<<<"),
    "页面标题也应位于不可信分隔符内"
  );
  assert(!prompt.includes("推荐阅读：这段推荐内容"), "推荐内容不应进入正文");
  assert(!prompt.includes("评论区内容不应该进入正文"), "评论不应进入正文");
  assert(!prompt.includes("知乎页脚"), "页脚不应进入正文");
}

async function main() {
  api = await launch({ mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  mockAgent = await startMockAgentCore({ mode: "glm" });
  console.log("Edge headless + 扩展加载完成，Mock Agent Core 已启动：3210");

  await test("页面类型识别：问题/回答/专栏/想法/视频/未知", async () => {
    const cases = [
      [ORIGIN + "/question/1001", "检测到知乎问题页面。"],
      [ORIGIN + "/question/1001/answer/1001", "检测到知乎回答。"],
      [ORIGIN + "/question/1002", "检测到知乎问题页面。"],
      ["https://zhuanlan.zhihu.com/p/5001", "检测到知乎专栏文章。"],
      [ORIGIN + "/pin/6001", "检测到知乎想法。"],
      [ORIGIN + "/zvideo/7001", "检测到知乎视频页面。"],
      [ORIGIN + "/search", "暂时无法识别页面类型，可以选择页面中的文字进行总结。"],
    ];
    for (const [url, expected] of cases) {
      await fresh(url);
      await openTab("page");
      const actual = await status();
      eq(actual, expected, "页面类型提示不正确: " + url);
    }
  });

  await test("普通网页：不注入桌宠，不误处理非知乎页面", async () => {
    api.setRoute(
      "example.com/",
      "<!doctype html><html><head><title>Example</title></head><body><p>普通网页内容</p></body></html>"
    );
    await api.goto("https://example.com/", 1200);
    eq(await count("#liu-kanshan-pet"), 0, "普通网页不应注入桌宠");
  });

  await test("打开页面辅助不自动请求模型", async () => {
    await fresh("https://zhuanlan.zhihu.com/p/5001");
    const before = await requestCount();
    await openTab("page");
    await sleep(700);
    eq(await requestCount(), before, "只打开页面辅助不应请求 /chat");
    assert((await status()).includes("检测到知乎专栏文章"), "应显示页面识别提示");
  });

  await test("专栏文章结构化提取：标题/作者/时间/结构", async () => {
    await fresh("https://zhuanlan.zhihu.com/p/5001");
    await openTab("page");
    await readPage();

    const state = await status();
    assert(state.includes("读取完成"), "专栏读取状态不正确: " + state);
    assert((await text(".lks-kc-title")).includes("把阅读变成研究"), "文章标题不正确");
    const meta = await text(".lks-kc-meta");
    assert(meta.startsWith("文章"), "卡片来源应以“文章”开头: " + meta);
    assert(meta.includes("林小满"), "卡片应显示作者: " + meta);
    assert(meta.includes("2024-03-01"), "卡片应显示发布时间: " + meta);
    assert(meta.includes("GLM 主模型"), "卡片应显示主模型来源: " + meta);
    assert((await text(".lks-kc-eyebrow")).includes("专栏文章"), "卡片类型标识不正确");
    assert((await count(".lks-kc-paragraphs .lks-kc-p")) >= 1, "卡片应包含摘要段落");
    assert(
      (await text(".lks-kc-warnings")).includes("数学公式"),
      "含公式页面应显示提取警告"
    );

    assertCardContent(await lastZhihuPrompt());
  });

  await test("想法提取：正文/作者/话题，默认排除评论", async () => {
    await fresh(ORIGIN + "/pin/6001");
    await openTab("page");
    await readPage();

    assert((await text(".lks-kc-title")).includes("今天的一个小发现"), "想法标题不正确");
    const meta = await text(".lks-kc-meta");
    assert(meta.startsWith("想法"), "想法来源标签不正确: " + meta);
    assert(meta.includes("周舟"), "想法作者不正确: " + meta);
    assert(meta.includes("昨天 21:05"), "想法可见发布时间未保留: " + meta);

    const prompt = await lastZhihuPrompt();
    assert(prompt.includes("先开花再长叶"), "想法正文缺失");
    assert(prompt.includes("内容类型：知乎想法"), "想法类型未标记");
    assert(prompt.includes("可见话题：植物、生活观察"), "想法话题缺失: " + prompt);
    assert(
      prompt.indexOf("可见话题：") > prompt.indexOf("<<<"),
      "页面话题也应位于不可信分隔符内"
    );
    assert(!prompt.includes("推荐话题"), "不应带入侧栏推荐话题");
    assert(!prompt.includes("这是一条展开的评论"), "默认不应提取评论");
    assert((await text(".lks-kc-eyebrow")).includes("想法"), "卡片类型标识不正确");
  });

  await test("视频无文字稿：只总结标题和简介并明确提示", async () => {
    await fresh(ORIGIN + "/zvideo/7001");
    await openTab("page");
    await readPage();

    assert((await text(".lks-kc-title")).includes("十分钟整理笔记"), "视频标题不正确");
    assert(
      (await text(".lks-kc-meta")).includes("提取不完整"),
      "无文字稿视频应标记提取不完整"
    );
    const warning = await text(".lks-kc-warnings");
    assert(
      warning.includes("当前页面没有检测到可用于总结的视频文本，暂时只能总结标题和简介。"),
      "缺少无文字稿提示: " + warning
    );
    const prompt = await lastZhihuPrompt();
    assert(prompt.includes("这个视频介绍一个简单的每日笔记整理方法"), "简介未进入请求");
    assert(!prompt.includes("文字稿：今天我们来聊一聊"), "不应伪造字幕内容");
  });

  await test("视频有文字稿：优先提取文字稿", async () => {
    await fresh(ORIGIN + "/zvideo/7002");
    await openTab("page");
    await readPage();

    const prompt = await lastZhihuPrompt();
    assert(prompt.includes("文字稿：今天我们来聊一聊如何用十分钟"), "文字稿缺失");
    const warningVisible = await api.evalPage(
      'document.querySelector(".lks-kc-warnings")?.hidden === false'
    );
    assert(!warningVisible, "有文字稿时不应显示无字幕警告");
  });

  await test("总结选中文字：只发送选中段落", async () => {
    await fresh(ORIGIN + "/p/2001");
    const selected = await api.evalPage(`(() => {
      const paragraph = document.querySelectorAll(".Post-RichText p")[1];
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    })()`);
    assert(selected.includes("固定时间和固定地点"), "测试选区创建失败");

    await openTab("page");
    await clickButtonStartsWith("#lks-view-page", "总结选中文字");
    await waitReadDone();

    const meta = await text(".lks-kc-meta");
    assert(meta.startsWith("选中文字"), "选中文字来源标签不正确: " + meta);
    const prompt = await lastZhihuPrompt();
    assert(prompt.includes("固定时间和固定地点"), "选中段落未进入请求");
    assert(!prompt.includes("习惯的养成不靠意志力"), "未选中的段落不应进入请求");

    // 重新读取应复用缓存的选中文字，即使页面选区已经被清空。
    await api.evalPage("window.getSelection().removeAllRanges(); true");
    await clickButtonStartsWith("#lks-view-page", "重新读取");
    await waitReadDone();
    const rereadMeta = await text(".lks-kc-meta");
    assert(rereadMeta.startsWith("选中文字"), "重新读取后来源标签不正确: " + rereadMeta);
    const rereadPrompt = await lastZhihuPrompt();
    assert(
      rereadPrompt.includes("固定时间和固定地点"),
      "重新读取没有复用缓存的选中文字"
    );

    // 在页面其它位置按下鼠标后，旧选区缓存应失效。
    await api.evalPage(`document.body.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true })
    ); true`);
    await clickButtonStartsWith("#lks-view-page", "总结选中文字");
    assert(
      (await status()).includes("没有检测到选中的文字"),
      "清空选区后不应复用旧文本"
    );
  });

  await test("选择页面区域：合并多个回答", async () => {
    await fresh(ORIGIN + "/question/1004");
    await openTab("page");
    await clickButtonStartsWith("#lks-view-page", "选择页面区域");

    const clicked = await api.evalPage(`(() => {
      const roots = Array.from(document.querySelectorAll(".AnswerItem"));
      // 点击回答段落中的链接，应自动选中它所在的段落，而不是单独选中 <a>。
      roots[0].querySelector("a").click();
      roots[1].click();
      const marks = Array.from(document.querySelectorAll(".lks-region-selected"));
      return { count: roots.length, marks: marks.length, tag: marks[0] && marks[0].tagName };
    })()`);
    eq(clicked.count, 2, "测试页面应有两个回答");
    eq(clicked.marks, 2, "应选中两个区域");
    eq(clicked.tag, "P", "点击内联链接应选中所在段落");
    assert((await status()).includes("已选择 2 个区域"), "区域选择计数提示不正确");
    await clickButtonStartsWith("#lks-view-page", "完成选择");
    await waitReadDone();

    const prompt = await lastZhihuPrompt();
    assert(prompt.includes("把跑鞋放在床边"), "第一个回答未进入请求");
    assert(prompt.includes("找一个固定的跑友"), "第二个回答未进入请求");
    assert(prompt.includes("内容类型：选中文本"), "区域内容类型未标记");
  });

  await test("用户主动选择的评论区域：只发送所选评论", async () => {
    await fresh(ORIGIN + "/pin/6001");
    await openTab("page");
    await clickButtonStartsWith("#lks-view-page", "选择页面区域");

    await api.evalPage(
      'document.querySelector(".Comments-container p").click(); true'
    );
    assert((await status()).includes("已选择 1 个区域"), "应选中评论区域");
    await clickButtonStartsWith("#lks-view-page", "完成选择");
    await waitReadDone();

    const prompt = await lastZhihuPrompt();
    assert(prompt.includes("这是一条展开的评论"), "所选评论未进入请求");
    assert(!prompt.includes("先开花再长叶"), "未选择的正文不应进入请求");
    assert(prompt.includes("内容类型：选中文本"), "评论区域内容类型未标记");
    const meta = await text(".lks-kc-meta");
    assert(meta.startsWith("选中区域"), "评论区域来源标签不正确: " + meta);
  });

  await test("多回答页面直接读取：总结问题描述并提示", async () => {
    await fresh(ORIGIN + "/question/1004");
    await openTab("page");
    await readPage();

    const meta = await text(".lks-kc-meta");
    assert(meta.startsWith("问题描述"), "多回答应回退到问题描述: " + meta);
    const warning = await text(".lks-kc-warnings");
    assert(warning.includes("当前页面包含多个回答"), "缺少多回答提示: " + warning);
    const prompt = await lastZhihuPrompt();
    assert(prompt.includes("这是问题描述"), "问题描述未进入请求");
  });

  await test("访问受限页面：明确提示而不伪造正文", async () => {
    await fresh("https://zhuanlan.zhihu.com/p/8001");
    await openTab("page");
    await readPage();

    const state = await status();
    assert(state.includes("读取失败"), "受限页面应读取失败: " + state);
    assert(state.includes("访问限制"), "受限页面提示不明确: " + state);
    const hidden = await api.evalPage(
      'document.querySelector(".lks-knowledge-card")?.hidden === true'
    );
    assert(hidden, "受限页面不应展示知识卡片");
  });

  await test("知乎直答降级：状态说明主模型不可用", async () => {
    await fresh("https://zhuanlan.zhihu.com/p/5001");
    await openTab("page");
    mockAgent.setMode("zhihu");
    try {
      await readPage();
      const state = await status();
      assert(state.includes("读取完成"), "降级后应读取完成: " + state);
      assert(state.includes("知乎直答"), "降级状态应说明知乎直答: " + state);
      assert((await text(".lks-kc-meta")).includes("知乎直答（备用）"), "卡片来源不正确");
    } finally {
      mockAgent.setMode("glm");
    }
  });

  await test("本地预设降级：回退本地规则摘要", async () => {
    await fresh(ORIGIN + "/p/2001");
    await openTab("page");
    mockAgent.setMode("preset");
    try {
      await readPage();
      const state = await status();
      assert(state.includes("AI 分析暂时不可用"), "预设降级提示不正确: " + state);
      assert((await text(".lks-kc-meta")).includes("本地规则摘要"), "应显示本地摘要来源");
    } finally {
      mockAgent.setMode("glm");
    }
  });

  await test("Agent Core 离线：使用本地摘要并区分原因", async () => {
    await fresh(ORIGIN + "/p/2001");
    await openTab("page");
    await mockAgent.close();
    mockAgent = null;
    try {
      await api.evalPage('document.querySelector("#lks-view-page .lks-btn--primary").click()');
      await waitReadDone(20000);
      const state = await status();
      assert(state.includes("Agent Core 未连接"), "离线提示应区分 Agent Core: " + state);
      assert(state.includes("本地规则摘要"), "离线后应使用本地规则摘要: " + state);
      assert((await count(".lks-kc-paragraphs .lks-kc-p")) > 0, "本地摘要应有内容");
    } finally {
      mockAgent = await startMockAgentCore({ mode: "glm" });
    }
  });

  await test("重复点击不会重复请求", async () => {
    await fresh(ORIGIN + "/p/2001");
    await openTab("page");
    const before = await requestCount();
    await api.evalPage(`(() => {
      const button = document.querySelector("#lks-view-page .lks-btn--primary");
      button.click();
      button.click();
    })()`);
    await waitReadDone();
    eq(await requestCount(), before + 1, "重复点击只应发起一次模型请求");
  });

  console.log("\n================ SUMMARY ================");
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
  RESULTS.forEach((item) => {
    counts[item.status] += 1;
    console.log(item.status + "  " + item.name + (item.detail ? "  :: " + item.detail : ""));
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
        notes:
          "Edge headless + 扩展注入 + Mock Agent Core；未调用真实 GLM / 知乎接口。",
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

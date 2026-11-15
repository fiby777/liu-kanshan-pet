/* 阶段十七测试：聊天格式化、时间、滚动、输入、状态、多轮与持久化（Mock Agent Core）。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage17-chat.json");
const RESULTS = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(message + "（期望 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual) + "）");
  }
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
  await sleep(120);
}

async function send(text) {
  await api.setInput("#lks-view-chat .lks-chat-input", text);
  await api.submit("#lks-view-chat .lks-form");
}

async function chatCount() {
  return api.evalPage(
    'Array.from(document.querySelectorAll(".lks-msg--pet .lks-source")).length'
  );
}

async function lastPetText() {
  return api.evalPage(`(() => {
    const list = document.querySelectorAll(".lks-msg--pet");
    const last = list[list.length - 1];
    return last ? last.innerText : "";
  })()`);
}

async function waitReply(count, timeoutMs = 5000) {
  await api.waitFor(
    'Array.from(document.querySelectorAll(".lks-msg--pet .lks-source")).length >= ' + count,
    timeoutMs
  );
  await sleep(120);
}

function chatRequests() {
  return mockAgent.requests.filter((request) => request.url === "/chat");
}

async function run() {
  mockAgent = await startMockAgentCore({ mode: "glm", slowMs: 650 });
  api = await launch();
  for (const [pathname, html] of Object.entries(routes)) {
    api.setRoute(pathname, html);
  }

  await test("安全 Markdown、时间与来源", async () => {
    await fresh();
    await mockAgent.setMode("glm");
    mockAgent.setChatResponse({
      reply:
        "## 小结\n\n**重点**：`x^2` 与 $y$。\n\n- 第一\n- 第二\n\n> 引用\n\n```js\nconst a = 1 < 2;\n```\n\n[安全](https://example.com) [危险](javascript:alert(1))\n\n<script>alert(1)</script>",
      pet_state: "happy_wave",
    });
    await openChat();
    await send("测试格式");
    await waitReply(1);
    const info = await api.evalPage(`(() => {
      const last = Array.from(document.querySelectorAll(".lks-msg--pet")).at(-1);
      const md = last.querySelector(".lks-md");
      const links = Array.from(last.querySelectorAll("a"));
      return {
        heading: md.querySelector(".lks-md-heading")?.textContent || "",
        strong: md.querySelector("strong")?.textContent || "",
        code: md.querySelector(".lks-md-code")?.textContent || "",
        pre: md.querySelector("pre")?.textContent || "",
        script: md.querySelector("script") !== null,
        links: links.map((a) => a.getAttribute("href")),
        time: last.querySelector("time")?.textContent || "",
        timeAttr: last.querySelector("time")?.getAttribute("datetime") || "",
      };
    })()`);
    assert(info.heading.includes("小结"), "标题未渲染：" + JSON.stringify(info));
    assert(info.strong.includes("重点"), "粗体未渲染");
    assert(info.code.includes("x^2"), "行内代码未渲染");
    assert(info.pre.includes("const a = 1 < 2;"), "代码块内容未保留");
    assert(!info.script, "script 元素不应被创建");
    assert(info.links.every((href) => href && href.startsWith("https://")), "存在非 http(s) 链接");
    assert(!info.links.some((href) => href.includes("javascript")), "javascript 链接不应生成");
    assert(/^\d{2}:\d{2}$/.test(info.time), "时间格式异常：" + info.time);
    assert(info.timeAttr.includes("T"), "time datetime 缺失");

    const html = await api.evalPage(
      'Array.from(document.querySelectorAll(".lks-msg--pet")).at(-1).innerHTML'
    );
    assert(!html.includes("<script>"), "innerHTML 中出现 script 标签");
    await sleep(2400);
    await api.screenshot("tests/browser/shots/17-chat-markdown.png");
  });

  await test("滚动：上翻不被新回复拉回，可跳回底部", async () => {
    await fresh();
    const now = Date.now();
    const display = Array.from({ length: 26 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      text: "历史消息 " + index + " " + "这是一段足够长的历史内容，用来制造滚动区域。".repeat(3),
      kind: "chat",
      at: now - (26 - index) * 1000,
    }));
    await api.storageSet({ chatDisplay: display, chatContext: [] });
    await api.reload(1500);
    await api.waitForPet();
    await openChat();
    await mockAgent.setMode("slow");
    await send("滚动测试");
    await sleep(150);
    const before = await api.evalPage(`(() => {
      const box = document.querySelector(".lks-messages");
      box.scrollTop = 0;
      box.dispatchEvent(new Event("scroll"));
      return { top: box.scrollTop, jump: !document.getElementById("lks-chat-jump").hidden };
    })()`);
    assert(before.top === 0, "无法滚动到顶部");
    await waitReply(1, 5000);
    const after = await api.evalPage(`(() => {
      const box = document.querySelector(".lks-messages");
      return {
        top: box.scrollTop,
        jumpHidden: document.getElementById("lks-chat-jump").hidden,
        jumpText: document.getElementById("lks-chat-jump").textContent,
      };
    })()`);
    assert(after.top <= 50, "新回复把用户强制拉回底部：" + after.top);
    assert(!after.jumpHidden, "上翻时未显示新消息提示");
    assert(after.jumpText.includes("新消息"), "跳转按钮文案异常");
    await sleep(2400);
    await api.screenshot("tests/browser/shots/17-chat-jump.png");
    await api.click("#lks-chat-jump");
    await sleep(200);
    const bottom = await api.evalPage(`(() => {
      const box = document.querySelector(".lks-messages");
      return { top: box.scrollTop, limit: box.scrollHeight - box.clientHeight };
    })()`);
    assert(Math.abs(bottom.top - bottom.limit) < 8, "点击跳转未回到底部");
  });

  await test("输入：Shift+Enter 不发送、Enter 发送、空消息与 IME", async () => {
    await fresh();
    await mockAgent.setMode("glm");
    await openChat();
    const before = chatRequests().length;
    await api.setInput("#lks-view-chat .lks-chat-input", "第一行");
    await api.evalPage(`(() => {
      const input = document.querySelector("#lks-view-chat .lks-chat-input");
      input.value = "第一行\\n第二行";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
    })()`);
    await sleep(100);
    assert(chatRequests().length === before, "Shift+Enter 触发了发送");
    const height = await api.evalPage(
      'document.querySelector("#lks-view-chat .lks-chat-input").style.height'
    );
    assert(parseInt(height, 10) > 36, "输入框未自适应高度：" + height);

    await api.setInput("#lks-view-chat .lks-chat-input", "");
    await api.click("#lks-view-chat .lks-send");
    await sleep(100);
    assert(chatRequests().length === before, "空消息触发了请求");

    await api.setInput("#lks-view-chat .lks-chat-input", "输入法测试");
    await api.evalPage(`(() => {
      const input = document.querySelector("#lks-view-chat .lks-chat-input");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
    })()`);
    await sleep(100);
    assert(chatRequests().length === before, "输入法 composing 时触发了发送");

    await api.evalPage(`(() => {
      const input = document.querySelector("#lks-view-chat .lks-chat-input");
      input.value = "真实发送";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    })()`);
    await waitReply(1);
    assert(chatRequests().length === before + 1, "Enter 未发送或重复发送");
    const empty = await api.evalPage(
      'document.querySelector("#lks-view-chat .lks-chat-input").value === ""'
    );
    assert(empty, "发送后输入框未清空");
  });

  await test("状态：fallback 提示与下一轮恢复 GLM", async () => {
    await fresh();
    await openChat();
    await mockAgent.setMode("preset");
    await send("备用测试");
    await waitReply(1);
    const fallback = await api.evalPage(`(() => ({
      status: document.getElementById("lks-chat-status").textContent,
      state: document.getElementById("lks-chat-status").dataset.state,
      source: Array.from(document.querySelectorAll(".lks-source")).at(-1).textContent,
    }))()`);
    assert(fallback.status.includes("备用"), "fallback 状态文案异常：" + fallback.status);
    assert(fallback.state === "fallback", "fallback 状态标记异常");
    assert(fallback.source.includes("本地备用"), "来源未显示本地备用：" + fallback.source);
    await sleep(500);
    await api.screenshot("tests/browser/shots/17-chat-fallback.png");

    await mockAgent.setMode("zhihu");
    await send("知乎备用测试");
    await waitReply(2);
    const secondary = await api.evalPage(`(() => ({
      status: document.getElementById("lks-chat-status").textContent,
      state: document.getElementById("lks-chat-status").dataset.state,
      source: Array.from(document.querySelectorAll(".lks-source")).at(-1).textContent,
    }))()`);
    assert(secondary.state === "fallback", "知乎降级状态标记异常");
    assert(secondary.status.includes("备用"), "知乎降级文案异常");
    assert(secondary.source.includes("知乎直答"), "知乎来源未显示：" + secondary.source);

    await mockAgent.setMode("glm");
    await send("恢复测试");
    await waitReply(3);
    const recovered = await api.evalPage(`(() => ({
      status: document.getElementById("lks-chat-status").textContent,
      state: document.getElementById("lks-chat-status").dataset.state,
      source: Array.from(document.querySelectorAll(".lks-source")).at(-1).textContent,
    }))()`);
    assert(recovered.status === "已回复", "恢复后状态异常：" + recovered.status);
    assert(recovered.state === "success", "恢复后状态标记异常");
    assert(recovered.source.includes("GLM"), "恢复后未显示 GLM：" + recovered.source);
  });

  await test("多轮：五条回复顺序与旧请求隔离", async () => {
    await fresh();
    await openChat();
    const before = chatRequests().length;
    mockAgent.setChatReplies(
      ["回复一", "回复二", "回复三", "回复四", "回复五"].map((reply) => ({
        reply,
        pet_state: "happy_wave",
      }))
    );
    for (let index = 0; index < 5; index += 1) {
      await send("第 " + (index + 1) + " 轮");
      await waitReply(index + 1);
    }
    const texts = await api.evalPage(
      'Array.from(document.querySelectorAll(".lks-md")).map((node) => node.innerText).filter(Boolean)'
    );
    const replies = texts.filter((text) => /^回复[一二三四五]$/.test(text.trim()));
    assert(replies.join(",") === "回复一,回复二,回复三,回复四,回复五", "多轮顺序异常：" + replies.join(","));
    const requests = chatRequests().slice(before);
    assert(requests.length === 5, "多轮请求数异常：" + requests.length);
    const payloads = requests.map((request) => request.body.messages);
    payloads.forEach((messages, index) => {
      const users = messages.filter((item) => item.role === "user");
      eq(users.at(-1)?.content, "第 " + (index + 1) + " 轮", "第 " + (index + 1) + " 轮用户消息上下文错误");
      eq(messages.at(-1)?.role, "user", "第 " + (index + 1) + " 轮最后一条不是用户消息");
      eq(users.length, index + 1, "第 " + (index + 1) + " 轮用户消息数量错误");
    });
  });

  await test("快速连续发送只产生一个请求", async () => {
    await fresh();
    await openChat();
    await mockAgent.setMode("slow");
    const before = chatRequests().length;
    await api.setInput("#lks-view-chat .lks-chat-input", "快速发送");
    await api.submit("#lks-view-chat .lks-form");
    await api.submit("#lks-view-chat .lks-form");
    await sleep(180);
    const status = await api.evalPage(
      'document.getElementById("lks-chat-status").textContent'
    );
    assert(status.includes("请稍候"), "发送中未提示等待：" + status);
    await waitReply(1, 5000);
    assert(chatRequests().length === before + 1, "快速发送产生了重复请求");
  });

  await test("持久化：回复与时间刷新后恢复", async () => {
    await fresh();
    await mockAgent.setMode("glm");
    mockAgent.setChatReplies([]);
    mockAgent.setChatResponse({ reply: "持久化回复", pet_state: "happy_wave" });
    await openChat();
    await send("保存测试");
    await waitReply(1);
    await sleep(450);
    await api.reload(1500);
    await api.waitForPet();
    await openChat();
    await api.waitFor('document.body.innerText.includes("持久化回复")', 4000).catch(() => {});
    await sleep(300);
    const restored = await api.evalPage(`(() => ({
      text: Array.from(document.querySelectorAll(".lks-msg--pet .lks-md")).map((n) => n.innerText).join("|"),
      time: Array.from(document.querySelectorAll(".lks-msg--pet time")).at(-1)?.textContent || "",
    }))()`);
    assert(restored.text.includes("持久化回复"), "刷新后回复丢失");
    assert(/^\d{2}:\d{2}$/.test(restored.time), "刷新后时间丢失：" + restored.time);
  });

  await test("普通消息不破坏九姿态与聊天入口", async () => {
    await fresh();
    await openChat();
    await send("姿态测试");
    await waitReply(1);
    const state = await api.evalPage(`(() => ({
      petState: document.querySelector("#liu-kanshan-pet .lks-state-btn.is-active")?.dataset.state || "",
      tabs: document.querySelectorAll(".lks-tab").length,
    }))()`);
    assert(Boolean(state.petState), "聊天后没有有效姿态");
    assert(state.tabs >= 9, "标签数量异常：" + state.tabs);
  });

  fs.writeFileSync(OUT, JSON.stringify(RESULTS, null, 2), "utf8");
  const pass = RESULTS.filter((item) => item.status === "PASS").length;
  const fail = RESULTS.length - pass;
  console.log("\n================ SUMMARY ================");
  RESULTS.forEach((item) => console.log(item.status.padEnd(5) + " " + item.name));
  console.log("PASS=" + pass + " FAIL=" + fail);
  if (fail > 0) {
    console.log("结果已写入 " + OUT);
    process.exitCode = 1;
  }

  await close(api);
  await new Promise((resolve) => mockAgent.server.close(resolve));
}

run().catch(async (error) => {
  console.error(error);
  process.exitCode = 1;
  if (api) await close(api);
  if (mockAgent) await new Promise((resolve) => mockAgent.server.close(resolve));
});

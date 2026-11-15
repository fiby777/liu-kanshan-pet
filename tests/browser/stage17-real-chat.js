/* 阶段十七手动真实模型脚本：10 轮真实 GLM /chat。
 * 会发起真实 API 调用；仅本机手动运行，不纳入自动回归。
 * 需要先启动 agent-core 并配置 GLM Key。
 */
"use strict";
const path = require("node:path");
const { launch, close, sleep } = require("./lib");

const prompts = [
  "你好，我叫小林。",
  "我最近在学高等数学。",
  "中值定理我有点不熟。",
  "它有哪些常见题型？",
  "先讲一个最简单的例子。",
  "换个话题，矩阵的秩是什么？",
  "那电路里的戴维南定理呢？",
  "用一句话总结你刚才说的。",
  "你还记得我叫什么吗？",
  "最后给我一个今天的学习建议。"
];

async function main() {
  const api = await launch({ mock: false });
  const rows = [];
  try {
    await api.goto("https://www.zhihu.com/question/19550225", 2500);
    await api.waitFor('!!document.getElementById("liu-kanshan-pet")', 15000);
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
    await api.click("#lks-tab-chat");
    await api.waitFor('document.getElementById("lks-view-chat")?.hidden === false', 3000);
    await sleep(300);
    for (let i = 0; i < prompts.length; i += 1) {
      const before = await api.evalPage('document.querySelectorAll(".lks-msg--pet .lks-source").length');
      await api.setInput("#lks-view-chat .lks-chat-input", prompts[i]);
      await api.submit("#lks-view-chat .lks-form");
      await api.waitFor('document.querySelectorAll(".lks-msg--pet .lks-source").length > ' + before, 45000);
      await sleep(250);
      const row = await api.evalPage(`(() => {
        const list = document.querySelectorAll(".lks-msg--pet");
        const last = list[list.length - 1];
        return {
          text: last.querySelector(".lks-md")?.innerText || "",
          source: last.querySelector(".lks-source")?.textContent || "",
          status: document.querySelector("#lks-chat-status")?.textContent || ""
        };
      })()`);
      rows.push(row);
      console.log(i + 1, JSON.stringify(row));
    }
    await api.screenshot("tests/browser/shots/17-real-chat-10.png");
  } finally {
    await close(api);
  }
  const glm = rows.filter((r) => r.source.includes("GLM")).length;
  console.log("GLM_ROWS", glm, "/", rows.length);
  console.log("STATUS", glm === rows.length ? "PASS" : "FAIL");
}

main().catch((e) => { console.error(e); process.exitCode = 1; });

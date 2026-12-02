"use strict";

// 阶段四十六：用发布包里的扩展 ZIP（解压后）在真实 Edge 中加载，验证安装形态可用。
// 真实 Agent Core 需在 127.0.0.1:3210 运行；本脚本不启动 Mock。

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { questionPage } = require("./mock-pages");

const EXT_DIR = process.env.LKS_EXT_DIR || "C:\\Windows\\Temp\\lks-ext-041";
const CORE = process.env.LKS_BASE || "http://127.0.0.1:3210";

async function coreUp() {
  try {
    const res = await fetch(`${CORE}/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

(async () => {
  if (!fs.existsSync(path.join(EXT_DIR, "manifest.json"))) {
    console.log("FAIL  扩展目录不存在：" + EXT_DIR);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
  console.log(`扩展版本=${manifest.version} manifest_version=${manifest.manifest_version}`);

  if (!(await coreUp())) {
    console.log("BLOCKED  Agent Core 未运行，跳过真实聊天部分");
  }

  // mock:true 仅用于拦截知乎页面请求（提供离线测试页），Agent Core 仍是真实 3210
  const api = await launch({ extension: EXT_DIR, mock: true });
  api.setRoute("/question/4600001", questionPage({ title: "阶段四十六安装包扩展验收", body: "用于验证发布包扩展在真实 Edge 中可加载、可注入桌宠。" }));
  const results = [];
  const check = (name, ok, extra = "") => {
    results.push({ name, ok });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
  };

  try {
    await api.goto("https://www.zhihu.com/question/4600001", 1200);
    await api.waitForPet(15000);
    const host = await api.evalPage('Boolean(document.getElementById("liu-kanshan-pet"))');
    check("发布包扩展可在真实 Edge 中加载并注入桌宠", host === true);

    const idResult = await api.workerCdp.send("Runtime.evaluate", { expression: "chrome.runtime.id", returnByValue: true });
    const extId = idResult?.result?.value || "";
    check("扩展具备稳定 ID", typeof extId === "string" && extId.length === 32, extId);

    await api.evalPage('document.querySelector(".lks-pet").click()');
    await api.waitFor('document.getElementById("lks-panel")', 8000);
    const tabs = await api.evalPage('Array.from(document.querySelectorAll("#lks-panel .lks-tab")).map((el) => el.textContent.trim())');
    check("面板打开且标签完整", Array.isArray(tabs) && tabs.length >= 6, JSON.stringify(tabs));

    await api.screenshot("46-installed-extension-panel.png");

    if (await coreUp()) {
      await api.evalPage('document.getElementById("lks-tab-chat").click()');
      await sleep(400);
      await api.evalPage(`(() => {
        const input = document.querySelector("#lks-view-chat .lks-chat-input");
        input.value = "你好，请用一句话介绍你能做什么。";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector("#lks-view-chat .lks-send").click();
      })()`);
      let reply = "";
      for (let i = 0; i < 40; i += 1) {
        await sleep(1000);
        reply = await api.evalPage('(() => { const nodes = document.querySelectorAll("#lks-view-chat .lks-msg--pet .lks-bubble"); return nodes.length ? nodes[nodes.length - 1].innerText.trim() : ""; })()');
        if (reply && reply.length > 2) break;
      }
      check("安装包扩展 + 真实核心完成一次真实聊天", reply.length > 2, reply.slice(0, 40));
      await api.screenshot("46-installed-extension-chat.png");
    }

    const errors = api.consoleErrors;
    check("无控制台错误", errors.length === 0, errors.slice(0, 3).join(" | "));
  } finally {
    await close(api);
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`PASS=${results.length - failed} FAIL=${failed}`);
  fs.writeFileSync(
    path.join(__dirname, "result-stage46-installed-extension.json"),
    JSON.stringify({ at: new Date().toISOString(), extDir: EXT_DIR, results }, null, 2)
  );
  process.exit(failed === 0 ? 0 : 1);
})().catch(async (error) => {
  console.error("FAIL  脚本异常：" + error.message);
  process.exit(1);
});
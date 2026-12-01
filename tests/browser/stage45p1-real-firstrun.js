/* 阶段四十五 P1：真实浏览器首次启动 + 真实 GLM 连接 + Service Worker 重启恢复。
 * 需要：3210 上运行未配置模型的 Agent Core（隔离数据目录），.env 内有真实 GLM Key。
 * 报告中不记录 Key 值；截图在保存后拍摄（输入框已隐藏，状态为已连接）。
 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");

const OUT = path.join(__dirname, "results-stage45p1-firstrun.json");
const SHOTS = path.join(__dirname, "shots");
const RESULTS = [];
const ROOT = path.resolve(__dirname, "../..");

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

function readRealKey() {
  const envPath = path.join(ROOT, "agent-core", ".env");
  if (!fs.existsSync(envPath)) return "";
  const text = fs.readFileSync(envPath, "utf8");
  const match = /^GLM_API_KEY\s*=\s*(.+)$/m.exec(text);
  return match ? match[1].trim().replace(/^["']|["']$/g, "") : "";
}

const OVERLAY_VISIBLE = 'document.getElementById("lks-firstrun") && document.getElementById("lks-firstrun").hidden === false';
const OVERLAY_HIDDEN = '!document.getElementById("lks-firstrun") || document.getElementById("lks-firstrun").hidden === true';

let api;

async function openPet() {
  await api.click(".lks-pet");
  await sleep(500);
}

(async () => {
  const key = readRealKey();
  if (!key) throw new Error("缺少真实 GLM Key（agent-core/.env GLM_API_KEY）");

  api = await launch({ extension: ROOT, mock: false });
  await api.goto("https://www.zhihu.com/question/19550225", 2500);
  await api.waitFor('Boolean(document.querySelector(".lks-pet"))', 8000);

  await test("干净配置下打开桌宠进入首次配置引导", async () => {
    await openPet();
    await api.waitFor(OVERLAY_VISIBLE, 8000);
    const text = await api.evalPage('document.getElementById("lks-firstrun").innerText');
    assert(/配置|连接|模型/.test(text), "引导文案缺少配置说明：" + text.slice(0, 60));
    const hasZhihuField = await api.evalPage('Boolean(document.querySelector(\'#lks-firstrun [data-role="zhihu"]\'))');
    assert(!hasZhihuField, "首次启动不应要求知乎直答配置");
    await api.screenshot(path.join(SHOTS, "45p1-firstrun-unconfigured-real.png"));
  });

  await test("输入真实 GLM Key 后连接并保存", async () => {
    await api.evalPage(`(() => {
      const input = document.querySelector('#lks-firstrun [data-role="key"]');
      input.value = ${JSON.stringify(key)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return input.value.length;
    })()`);
    await api.click('#lks-firstrun [data-role="save"]');
    await api.waitFor(OVERLAY_HIDDEN, 45000);
    const status = await api.evalPage('document.querySelector("#lks-firstrun-hintbar")?.hidden !== false');
    assert(status === true, "保存成功后仍显示配置提示栏");
    await api.screenshot(path.join(SHOTS, "45p1-firstrun-configured-real.png"));
  });

  await test("真实 GLM 普通聊天返回回复并标注主模型", async () => {
    await api.click("#lks-tab-chat");
    await sleep(300);
    await api.evalPage(`(() => {
      const input = document.querySelector("#lks-view-chat .lks-chat-input");
      input.value = "用一句话介绍你自己";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    await api.click("#lks-view-chat .lks-send");
    await api.waitFor('document.querySelectorAll("#lks-view-chat .lks-msg--pet").length >= 1', 60000);
    await api.waitFor('document.querySelector("#lks-view-chat .lks-msg--pet .lks-source") !== null', 60000);
    const reply = await api.evalPage('document.querySelector("#lks-view-chat .lks-msg--pet .lks-bubble")?.innerText || ""');
    const source = await api.evalPage('document.querySelector("#lks-view-chat .lks-msg--pet .lks-source")?.textContent || ""');
    assert(reply.length >= 2, "回复内容为空：" + reply);
    assert(/GLM/.test(source), "模型来源标签不是 GLM：" + source);
    RESULTS.push({ name: "真实聊天证据", replyLength: reply.length, source });
    await api.screenshot(path.join(SHOTS, "45p1-firstrun-chat-real.png"));
  });

  await test("Service Worker 重启后配置与聊天记录恢复", async () => {
    const before = await api.evalPage('document.querySelectorAll("#lks-view-chat .lks-msg").length');
    await api.evalWorker("chrome.runtime.reload(); true");
    await sleep(4000);
    await api.reload(3000);
    await api.waitFor('Boolean(document.querySelector(".lks-pet"))', 10000);
    await openPet();
    assert(await api.evalPage(OVERLAY_HIDDEN), "重启后错误地回到首次配置");
    await api.click("#lks-tab-chat");
    await sleep(500);
    const after = await api.evalPage('document.querySelectorAll("#lks-view-chat .lks-msg").length');
    assert(after >= before, `聊天记录未保留：重启前 ${before} 条，重启后 ${after} 条`);
    const hint = await api.evalPage('document.getElementById("lks-firstrun-hintbar")?.hidden !== false');
    assert(hint === true, "重启后出现配置提示栏，说明状态未恢复");
    RESULTS.push({ name: "重启前消息数", before, after });
    await api.screenshot(path.join(SHOTS, "45p1-firstrun-after-restart-real.png"));
  });

  await test("页面无脚本异常", async () => {
    assert(api.exceptions.length === 0, "页面异常：" + JSON.stringify(api.exceptions.slice(0, 3)));
  });

  await close(api);
  const summary = {
    at: new Date().toISOString(),
    mock: false,
    results: RESULTS,
    pass: RESULTS.filter((r) => r.status === "PASS").length,
    fail: RESULTS.filter((r) => r.status === "FAIL").length,
  };
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  console.log("\n================ SUMMARY ================");
  for (const r of RESULTS) console.log(`${r.status || "INFO"}  ${r.name}`);
  console.log(`PASS=${summary.pass} FAIL=${summary.fail}`);
  process.exit(summary.fail === 0 ? 0 : 1);
})().catch(async (error) => {
  console.error("FATAL", error.message);
  try { await close(api); } catch {}
  fs.writeFileSync(OUT, JSON.stringify({ error: error.message, results: RESULTS }, null, 2));
  process.exit(1);
});

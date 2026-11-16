/* 阶段二十三浏览器测试：模型中心 UI、配置、测试、默认切换、删除与凭证状态。 */
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const OUT = path.join(__dirname, "results-stage23.json");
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

let api;
let mockAgent;

async function openPanel() {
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
}

async function openCenter() {
  await openPanel();
  await api.click("#lks-model-open");
  await api.waitFor('!document.getElementById("lks-model-center").hidden', 3000);
  await api.waitFor('document.querySelectorAll(".lks-model-item").length >= 1', 3000);
  await sleep(120);
}

async function closeCenter() {
  const visible = await api.evalPage('!document.getElementById("lks-model-center").hidden');
  if (visible) await api.click("#lks-model-center .lks-model-close");
  await sleep(80);
}

async function listText() {
  return api.evalPage('document.querySelector("#lks-model-list")?.innerText || ""');
}

async function addModel({ label, provider = "custom", baseUrl = "https://api.example.com/v1", model = "test-chat", key = "test-key-123" }) {
  await api.click("#lks-model-add");
  await api.waitFor('!document.getElementById("lks-model-editor").hidden', 2000);
  const keyMeta = await api.evalPage('(() => { const el = document.getElementById("lks-model-key"); return { type: el.type, toggle: !!document.getElementById("lks-model-key-toggle") }; })()');
  assert(keyMeta.type === "password", "API Key 输入框必须是密码类型");
  assert(!keyMeta.toggle, "API Key 不应提供显示/隐藏按钮");
  await api.setInput("#lks-model-label", label);
  await api.setInput("#lks-model-provider", provider);
  await api.setInput("#lks-model-baseurl", baseUrl);
  await api.setInput("#lks-model-model", model);
  await api.setInput("#lks-model-key", key);
  await api.click("#lks-model-test");
  await api.waitFor('!document.getElementById("lks-model-test-result").hidden', 4000);
  await sleep(60);
}

async function clickModelAction(label, action, selector = ".lks-model-item") {
  const clicked = await api.evalPage(`(() => {
    const cards = [...document.querySelectorAll(${JSON.stringify(selector)})];
    const card = cards.find((item) => item.textContent.includes(${JSON.stringify(label)}));
    if (!card) return false;
    const button = card.querySelector('button[data-action="' + ${JSON.stringify(action)} + '"]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  assert(clicked, `找不到 ${label} 的 ${action} 操作`);
  await sleep(160);
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);

  try {
    await api.goto(ORIGIN + "/question/1002?case=" + Date.now(), 1500);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1500);
    await api.waitForPet();

    await test("模型中心入口与默认 GLM 列表", async () => {
      await openCenter();
      assert(await api.evalPage('!!document.getElementById("lks-model-open")'), "聊天工具栏缺少模型入口");
      const text = await api.evalPage('document.getElementById("lks-model-center").innerText');
      assert(text.includes("当前默认模型"), "缺少默认模型区域");
      assert(text.includes("智谱 GLM"), "缺少内置 GLM");
      assert(text.includes("文本 ✓"), "布尔能力应显示为支持，而不是未验证");
      assert(!text.includes("API Key 只交给本机 Agent Core") === false, "缺少安全说明");
      assert(!text.includes("test-key-123") && !text.includes("glm-configured"), "列表不得出现密钥");
    });

    await test("添加模型：测试成功后可保存", async () => {
      await addModel({ label: "本地测试模型", key: "test-key-123" });
      const result = await api.evalPage('document.getElementById("lks-model-test-result").innerText');
      assert(result.includes("连接成功"), "测试草稿没有显示成功: " + result);
      await api.click("#lks-model-save");
      await api.waitFor('document.querySelectorAll(".lks-model-item").length === 2', 3000);
      const text = await listText();
      assert(text.includes("本地测试模型"), "列表缺少新模型");
      assert(text.includes("未测试"), "保存后不应误标为已连接");
      const storage = await api.storageGet(null);
      assert(!JSON.stringify(storage).includes("test-key-123"), "API Key 不得进入 chrome.storage");
    });

    await test("测试已保存模型、设为默认模型", async () => {
      await clickModelAction("本地测试模型", "test", ".lks-model-item");
      await api.waitFor('document.querySelector(".lks-model-item")?.textContent.includes("已连接") || document.querySelector("#lks-model-list").innerText.includes("已连接")', 4000);
      await clickModelAction("本地测试模型", "default", ".lks-model-item");
      await api.waitFor('document.getElementById("lks-model-default").innerText.includes("本地测试模型")', 3000);
      const text = await api.evalPage('document.getElementById("lks-model-default").innerText');
      assert(text.includes("已连接"), "默认卡未显示连接状态");
      assert(text.includes("自定义") === false, "Provider 展示不应伪装成预设");
    });

    await test("编辑时留空 Key 保留凭证，改后需重新测试", async () => {
      await clickModelAction("本地测试模型", "edit", ".lks-model-item");
      await api.waitFor('!document.getElementById("lks-model-editor").hidden', 2000);
      const placeholder = await api.evalPage('document.getElementById("lks-model-key").placeholder');
      assert(placeholder.includes("保留"), "编辑时 Key 占位提示不正确");
      await api.setInput("#lks-model-label", "本地测试模型改名");
      await api.setInput("#lks-model-model", "test-chat-v2");
      await api.click("#lks-model-save");
      await api.waitFor('document.getElementById("lks-model-list").innerText.includes("本地测试模型改名")', 3000);
      const text = await listText();
      assert(text.includes("未测试"), "修改配置后应清空旧连接状态");
      await clickModelAction("本地测试模型改名", "test", ".lks-model-item");
      await api.waitFor('document.getElementById("lks-model-list").innerText.includes("已连接")', 4000);
    });

    await test("默认模型不能直接删除，切换回 GLM 后可删除", async () => {
      await clickModelAction("本地测试模型改名", "delete", ".lks-model-item");
      await clickModelAction("本地测试模型改名", "delete", ".lks-model-item");
      await api.waitFor('document.getElementById("lks-model-list-status").innerText.includes("删除失败")', 3000);
      assert((await listText()).includes("本地测试模型改名"), "默认模型不应被删除");
      await clickModelAction("智谱 GLM", "default", ".lks-model-item");
      await api.waitFor('document.getElementById("lks-model-default").innerText.includes("智谱 GLM")', 3000);
      await clickModelAction("本地测试模型改名", "delete", ".lks-model-item");
      await clickModelAction("本地测试模型改名", "delete", ".lks-model-item");
      await api.waitFor('document.querySelectorAll(".lks-model-item").length === 1', 3000);
      assert(!(await listText()).includes("本地测试模型改名"), "确认删除后模型仍存在");
    });

    await test("无效 Key 测试失败且不显示连接成功", async () => {
      await addModel({ label: "坏 Key 模型", key: "bad-key-xxx" });
      const result = await api.evalPage('document.getElementById("lks-model-test-result").innerText');
      assert(result.includes("测试失败"), "无效 Key 未显示失败: " + result);
      assert(result.includes("API Key 无效"), "失败原因不够明确: " + result);
      await api.click("#lks-model-cancel");
      await sleep(100);
      assert((await listText()).includes("坏 Key 模型") === false, "取消后不应保存模型");
    });

    await test("凭证库不可用时禁用新增并显示提示", async () => {
      await closeCenter();
      mockAgent.setModelCredentialAvailable(false);
      await openCenter();
      const banner = await api.evalPage('document.getElementById("lks-model-banner").innerText');
      assert(banner.includes("凭证"), "缺少凭证不可用提示: " + banner);
      const disabled = await api.evalPage('document.getElementById("lks-model-add").disabled');
      assert(disabled === true, "凭证不可用时仍允许添加模型");
      mockAgent.setModelCredentialAvailable(true);
      await closeCenter();
      await openCenter();
      assert((await api.evalPage('document.getElementById("lks-model-add").disabled')) === false, "凭证恢复后未恢复添加");
    });

    await test("关闭并重新打开模型中心后列表保持", async () => {
      await closeCenter();
      await openCenter();
      const text = await listText();
      assert(text.includes("智谱 GLM"), "重新打开后缺少 GLM");
      assert(!text.includes("test-key-123"), "重新打开后出现密钥");
    });

    await api.screenshot(path.join(__dirname, "shots/23-model-center.png"));
    await api.click("#lks-model-add");
    await sleep(150);
    await api.screenshot(path.join(__dirname, "shots/23-model-editor.png"));
  } finally {
    fs.writeFileSync(OUT, JSON.stringify({ testedAt: new Date().toISOString(), results: RESULTS }, null, 2));
    if (mockAgent) await mockAgent.close();
    if (api) await close(api);
  }

  const failed = RESULTS.filter((item) => item.status === "FAIL");
  console.log("\n" + (RESULTS.length - failed.length) + "/" + RESULTS.length + " PASS");
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

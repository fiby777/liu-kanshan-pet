/**
 * 阶段四十六：扩展配对自愈（真实 Agent Core）。
 *
 * 背景：CORS 信任记录（TOFU）里若只有别的扩展 ID，当前安装会被 403 拦掉；
 * 旧逻辑只在 401 时重新配对，导致“永久连不上”。本用例先伪造一条陌生信任记录，
 * 再验证扩展能自动重新配对并正常访问数据。
 *
 * 前置：3210 上运行真实 Agent Core（数据目录 agent-core/.data）。
 */
const fs = require("fs");
const path = require("path");
const { launch, close, sleep } = require("./lib");

const TRUST = path.resolve(__dirname, "../../agent-core/.data/extension-origins.json");
const FOREIGN = "b".repeat(32);
const results = [];
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error: String(error && error.message || error) });
    console.log(`FAIL  ${name}: ${error && error.message || error}`);
  }
}

(async () => {
  const backup = fs.existsSync(TRUST) ? fs.readFileSync(TRUST, "utf8") : null;
  fs.mkdirSync(path.dirname(TRUST), { recursive: true });
  fs.writeFileSync(TRUST, JSON.stringify({ ids: [FOREIGN], updatedAt: Date.now() }, null, 2));

  const api = await launch({ extension: path.resolve(__dirname, "../../"), mock: false });
  try {
    await api.goto("https://www.zhihu.com/question/4400?pair=" + Date.now(), 1800);
    await api.waitForPet(6000);

    const extensionId = await api.evalWorker("chrome.runtime.id");
    assert(/^[a-p]{32}$/.test(String(extensionId)), `拿不到扩展 ID: ${extensionId}`);

    await check("陌生信任记录不会让当前扩展永久 403", async () => {
      await api.evalPage('document.querySelector(".lks-pet").click()');
      await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
      await api.click("#lks-model-open");
      await api.waitFor('!document.getElementById("lks-model-center").hidden', 4000);
      await api.waitFor('document.querySelectorAll("#lks-model-center .lks-model-item").length >= 1', 8000);
      const text = await api.evalPage('document.getElementById("lks-model-center").innerText');
      assert(!/未连接|无法连接|来源不被允许/.test(text), `模型中心仍报连接异常：${text.slice(0, 200)}`);
    });

    await check("重新配对后信任记录包含当前扩展", async () => {
      await sleep(400);
      const raw = fs.readFileSync(TRUST, "utf8");
      const ids = JSON.parse(raw).ids || [];
      assert(ids.includes(extensionId), `信任记录缺少当前扩展：${ids.join(",")}`);
    });

    await check("面板能读到真实模型列表", async () => {
      const text = await api.evalPage('document.getElementById("lks-model-center").innerText');
      assert(/GLM/i.test(text), "模型中心没有 GLM 条目");
    });
  } finally {
    const passed = results.filter((r) => r.ok).length;
    console.log(`\nPASS=${passed} FAIL=${results.length - passed}`);
    await close(api);
    if (backup !== null) fs.writeFileSync(TRUST, backup);
    else fs.rmSync(TRUST, { force: true });
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  }
})();

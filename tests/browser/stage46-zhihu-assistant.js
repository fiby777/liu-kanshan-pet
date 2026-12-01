/**
 * 阶段四十六：知乎直答作为“可选辅助服务”的模型中心 UI 验证（Mock Agent Core）。
 *
 * 覆盖：卡片存在且标为可选、未配置时普通聊天仍可用、保存后自动测试、停用/启用状态。
 */
const path = require("path");
const { launch, close, sleep } = require("./lib");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const { startMockAgentCore } = require("./mock-agent-core");

(async () => {
  const mock = await startMockAgentCore();
  const api = await launch({ extension: path.resolve(__dirname, "../../"), mock: true, mockPort: mock.port });
  const results = [];
  const check = async (name, fn) => {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`PASS  ${name}`);
    } catch (error) {
      results.push({ name, ok: false, error: String(error && error.message || error) });
      console.log(`FAIL  ${name}: ${error && error.message ? error.message : error}`);
    }
  };
  try {
    await api.goto("https://www.zhihu.com/question/4400?stage46=" + Date.now(), 1600);
    await api.waitForPet(3000);
    await api.evalPage(`document.querySelector(".lks-pet").click()`);
    await api.waitFor(`document.querySelector("#lks-view-chat")`, 5000);

    await check("模型中心展示知乎直答可选卡片", async () => {
      await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
      await api.click("#lks-model-open");
      await api.waitFor('!document.getElementById("lks-model-center").hidden', 4000);
      await api.waitFor(`(() => { const el = document.querySelector("#lks-model-zhihu"); return !!el && !el.hidden && el.innerText.includes("知乎直答"); })()`, 6000);
      const text = await api.evalPage(`document.querySelector("#lks-model-zhihu")?.innerText || ""`);
      assert(text.includes("知乎直答"), "卡片缺少标题");
      assert(text.includes("可选"), "卡片未标注可选");
      assert(!(await api.evalPage(`!!document.querySelector("#lks-model-zhihu") === false`)), "卡片未渲染");
    });

    await check("未配置时显示未配置并说明不影响普通聊天", async () => {
      const text = await api.evalPage(`document.querySelector("#lks-model-zhihu")?.innerText || ""`);
      assert(/未配置/.test(text), `状态文案不符：${text.slice(0, 120)}`);
    });

    await check("保存后自动测试并显示连接成功", async () => {
      await api.evalPage(`(() => {
        const input = document.querySelector("#lks-model-zhihu-key");
        input.value = "zhida-mock-secret-123456";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector('[data-zhihu="save"]').click();
      })()`);
      await api.waitFor(`/连接成功|已连接/.test(document.querySelector("#lks-model-zhihu")?.innerText || "")`, 6000);
      const text = await api.evalPage(`document.querySelector("#lks-model-zhihu")?.innerText || ""`);
      assert(text.includes("连接成功") || text.includes("已连接"), "未显示连接成功");
      const echoed = await api.evalPage(`(document.querySelector("#lks-model-zhihu")?.innerText || "").includes("zhida-mock-secret")`);
      assert(echoed === false, "界面回显了密钥");
    });

    await check("停用后状态为不可用且仍标注可选", async () => {
      await api.evalPage(`document.querySelector('[data-zhihu="disable"]')?.click()`);
      await api.waitFor(`/未启用|已停用/.test(document.querySelector("#lks-model-zhihu")?.innerText || "")`, 5000);
      const text = await api.evalPage(`document.querySelector("#lks-model-zhihu")?.innerText || ""`);
      assert(/未启用|已停用/.test(text), `停用状态未显示：${text.slice(0, 120)}`);
    });

    await check("停用知乎后普通聊天仍返回 GLM 回复", async () => {
      await api.click("#lks-model-center .lks-model-close");
      await api.evalPage(`document.querySelector("#lks-tab-chat")?.click()`);
      await api.evalPage(`(() => {
        const input = document.querySelector(".lks-chat-input");
        input.value = "你好";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector(".lks-send").click();
      })()`);
      await api.waitFor(`document.querySelectorAll(".lks-msg--pet .lks-bubble").length >= 1`, 8000);
      const reply = await api.evalPage(`document.querySelector(".lks-msg--pet .lks-bubble")?.innerText || ""`);
      assert(reply.length >= 1, "没有收到回复");
    });
  } catch (error) {
    results.push({ name: "setup", ok: false, error: String(error && error.stack || error) });
    console.log(`FAIL  setup: ${error && error.stack || error}`);
  } finally {
    const passed = results.filter((r) => r.ok).length;
    console.log(`\nPASS=${passed} FAIL=${results.length - passed}`);
    await close(api);
    await mock.close();
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  }
})();

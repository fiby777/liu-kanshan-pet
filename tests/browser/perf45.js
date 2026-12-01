/* 阶段四十五：浏览器侧性能采样（Mock Agent Core，不含真实模型等待）。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "..", "stage45-perf.json");

(async () => {
  const mockAgent = await startMockAgentCore();
  const api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  const result = { testedAt: new Date().toISOString(), samples: [], ok: true };
  try {
    for (let round = 1; round <= 3; round += 1) {
      const navStart = Date.now();
      await api.goto("https://www.zhihu.com/question/1001?perf=" + Date.now(), 1200);
      await api.waitForPet(15000);
      const petMs = Date.now() - navStart;

      const clickStart = Date.now();
      await api.evalPage('document.querySelector("#liu-kanshan-pet .lks-pet").click()');
      await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 5000);
      const panelMs = Date.now() - clickStart;

      const wsStart = Date.now();
      await api.evalPage('document.querySelector("#lks-tab-chat")?.click()');
      await sleep(120);
      await api.evalPage('document.getElementById("lks-chat-research")?.click()');
      await api.waitFor('(document.querySelector("#lks-knowledge-workspace")?.getBoundingClientRect().width || 0) > 0', 6000);
      const workspaceMs = Date.now() - wsStart;
      await api.evalPage('document.querySelector("#lks-knowledge-workspace .lks-ws-close")?.click()');
      await sleep(120);

      const heap = await api.evalPage("performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576) : null");
      const nodes = await api.evalPage("document.getElementsByTagName('*').length");
      result.samples.push({ round, petMs, panelMs, workspaceMs, heapMB: heap, domNodes: nodes });
    }
    const avg = (key) => {
      const values = result.samples.map((item) => item[key]).filter((value) => typeof value === "number");
      return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
    };
    result.petMs = avg("petMs");
    result.panelMs = avg("panelMs");
    result.workspaceMs = avg("workspaceMs");
    result.domNodes = Math.max(...result.samples.map((item) => item.domNodes));
    result.heapMB = Math.max(...result.samples.map((item) => item.heapMB || 0)) || null;
  } catch (error) {
    result.ok = false;
    result.error = error.message;
  } finally {
    await close(api);
    mockAgent.stop?.();
    fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  }
})();

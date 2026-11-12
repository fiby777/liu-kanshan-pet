/* 阶段五：轻量性能探针（DOM 节点、事件监听器、JS 堆变化）。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");

async function metrics(api) {
  await api.cdp.send("HeapProfiler.collectGarbage");
  const result = await api.cdp.send("Performance.getMetrics");
  const map = {};
  for (const item of result.metrics) map[item.name] = item.value;
  return {
    nodes: map.Nodes,
    listeners: map.JSEventListeners,
    documents: map.Documents,
    heapMB: Math.round((map.JSHeapUsedSize / 1024 / 1024) * 10) / 10,
  };
}

async function main() {
  const api = await launch();
  try {
    for (const [routePath, html] of Object.entries(routes)) api.setRoute(routePath, html);
    await api.goto("https://www.zhihu.com/question/1001", 1500);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1400);
    await api.waitForPet();
    await api.cdp.send("Performance.enable");
    await sleep(800);
    const baseline = await metrics(api);

    for (let index = 0; index < 20; index += 1) {
      await api.evalPage('document.querySelector(".lks-pet").click()');
      await sleep(30);
      if (index % 2 === 0) {
        await api.evalPage('document.querySelector(".lks-pet").click()');
        await sleep(30);
      }
    }
    if (await api.evalPage('document.querySelector(".lks-panel").getAttribute("aria-hidden") === "true"')) {
      await api.click(".lks-pet");
    }
    for (const tab of ["tasks", "pomodoro", "note", "mood", "page", "chat"]) {
      await api.click("#lks-tab-" + tab);
      await sleep(50);
    }
    for (let index = 0; index < 20; index += 1) {
      await api.evalPage('document.querySelector(".lks-state-btn[data-state=thinking]").click()');
      await sleep(40);
    }
    await sleep(1000);
    const after = await metrics(api);
    const hosts = await api.evalPage('document.querySelectorAll("#liu-kanshan-pet").length');
    const report = {
      baseline,
      after,
      hosts,
      requests: api.requests.length,
      nonZhihuRequests: api.requests
        .filter((item) => !item.url.startsWith("https://www.zhihu.com/") && !item.url.startsWith("chrome-extension://") && !item.url.startsWith("data:"))
        .map((item) => item.url)
        .slice(0, 20),
      errors: api.consoleErrors.slice(0, 10),
    };
    fs.writeFileSync(
      path.join(__dirname, "results-perf.json"),
      JSON.stringify(report, null, 2)
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await close(api);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

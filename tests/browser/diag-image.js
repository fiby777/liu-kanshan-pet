"use strict";

const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");

(async () => {
  const api = await launch();
  try {
    for (const [path, html] of Object.entries(routes)) api.setRoute(path, html);
    await api.goto("https://www.zhihu.com/p/2001", 1800);
    await api.waitForPet();
    await api.cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await api.cdp.send("Network.setBlockedURLs", {
      urls: ["*assets/character/*"],
    });
    api.consoleWarnings.length = 0;
    await api.reload(1800);
    await api.waitForPet();
    await sleep(1200);
    const info = await api.evalPage(`(() => {
      const img = document.querySelector(".lks-pet img");
      return {
        src: img && img.src,
        complete: img && img.complete,
        naturalWidth: img && img.naturalWidth,
        resources: performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.includes("assets/character")),
      };
    })()`);
    console.log("IMG", JSON.stringify(info, null, 2));
    console.log("WARNINGS", JSON.stringify(api.consoleWarnings, null, 2));
    console.log("ERRORS", JSON.stringify(api.consoleErrors, null, 2));
    console.log(
      "REQUESTS",
      JSON.stringify(
        api.requests.filter((r) => r.url.includes("assets/character")),
        null,
        2
      )
    );
  } finally {
    await close(api);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

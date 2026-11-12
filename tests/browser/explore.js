/* 探索脚本：确认真实 DOM 结构、选择器与交互入口，不作为最终测试结论。 */
"use strict";

const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");

(async () => {
  const api = await launch();
  try {
    for (const [pathname, html] of Object.entries(routes)) {
      api.setRoute(pathname, html);
    }
    await api.goto("https://www.zhihu.com/question/1001", 2200);
    await api.waitForPet();
    const context = await api.findExtContext();
    console.log("EXT CONTEXT", {
      id: context.id,
      name: context.name,
      origin: context.origin,
    });
    console.log(
      "GLOBALS",
      await api.evalExt(
        "Object.keys(window).filter((key) => key.indexOf('LiuKanshan') === 0)"
      )
    );
    console.log(
      "STATE",
      await api.evalExt(
        "JSON.stringify({ current: LiuKanshanState.getCurrentState(), order: LiuKanshanState.STATE_ORDER })"
      )
    );

    const structure = await api.evalPage(`(() => {
      const host = document.getElementById("liu-kanshan-pet");
      const walk = (node, depth) => {
        if (depth > 3) return [];
        return Array.from(node.children).map((child) => ({
          tag: child.tagName.toLowerCase(),
          id: child.id || "",
          cls: child.className && String(child.className).slice(0, 90),
          text: (child.children.length === 0 ? child.textContent.trim().slice(0, 40) : ""),
          children: walk(child, depth + 1),
        }));
      };
      return JSON.stringify({
        hostStyle: host.getAttribute("style"),
        petSrc: host.querySelector(".lks-pet img").getAttribute("src"),
        petAlt: host.querySelector(".lks-pet img").getAttribute("alt"),
        panelHidden: host.querySelector(".lks-panel").getAttribute("aria-hidden"),
        tabs: Array.from(host.querySelectorAll(".lks-tab")).map((b) => ({
          id: b.id, text: b.textContent.trim(), selected: b.getAttribute("aria-selected"),
        })),
        views: Array.from(host.querySelectorAll(".lks-view")).map((v) => ({
          id: v.id, hidden: v.hidden, cls: v.className,
        })),
        tree: walk(host, 0),
      }, null, 2);
    })()`);
    console.log("STRUCTURE", structure);

    await api.screenshot(path.join(__dirname, "shots", "01-closed.png"));
    await api.click(".lks-pet");
    await sleep(300);
    console.log(
      "OPEN",
      await api.evalPage(`JSON.stringify({
        open: document.querySelector(".lks-panel").classList.contains("is-open"),
        aria: document.querySelector(".lks-panel").getAttribute("aria-hidden"),
        expanded: document.querySelector(".lks-pet").getAttribute("aria-expanded"),
        state: document.querySelector(".lks-subtitle").textContent,
        messages: Array.from(document.querySelectorAll(".lks-msg")).map((m) => m.textContent.trim()),
      })`)
    );
    await api.screenshot(path.join(__dirname, "shots", "02-open-chat.png"));

    for (const tab of ["tasks", "pomodoro", "note", "mood", "page"]) {
      await api.click("#lks-tab-" + tab);
      await sleep(200);
      const info = await api.evalPage(`(() => {
        const view = document.getElementById("lks-view-${tab}");
        return JSON.stringify({
          tab: "${tab}",
          hidden: view.hidden,
          buttons: Array.from(view.querySelectorAll("button")).map((b) => b.textContent.trim()).filter(Boolean),
          inputs: Array.from(view.querySelectorAll("input, select")).map((i) => ({
            cls: i.className, type: i.type, value: i.value, disabled: i.disabled,
          })),
          text: view.innerText.slice(0, 400),
          cardHidden: view.querySelector(".lks-knowledge-card") ? view.querySelector(".lks-knowledge-card").hidden : null,
        });
      })()`);
      console.log("TAB", info);
      await api.screenshot(path.join(__dirname, "shots", "03-tab-" + tab + ".png"));
    }

    console.log("ERRORS", api.consoleErrors, api.exceptions);
  } finally {
    await close(api);
  }
})().catch((error) => {
  console.error("FATAL", error);
  process.exitCode = 1;
});

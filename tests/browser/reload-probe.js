"use strict";
const { launch, close } = require("./lib");

async function main() {
  const api = await launch();
  await api.goto("chrome://extensions/", 1800);
  const info = await api.evalPage(`(() => {
    const hits = [];
    function walk(root, depth) {
      if (!root) return;
      for (const el of root.querySelectorAll("*")) {
        const text = (el.textContent || "").trim();
        if (text.includes("重新加载") && text.length < 40) {
          hits.push({ tag: el.tagName, id: el.id, cls: el.className, role: el.getAttribute("role"), text, depth });
        }
        if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
      }
    }
    walk(document, 0);
    return hits.slice(0, 30);
  })()`);
  console.log(JSON.stringify(info, null, 2));
  await close(api);
}
main().catch((error) => { console.error(error); process.exit(1); });

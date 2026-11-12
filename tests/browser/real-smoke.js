/* 阶段五：真实知乎页面 smoke test（不使用 mock 拦截）。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");

async function inspect(api, url) {
  await api.goto(url, 5000);
  await sleep(1500);
  const info = await api.evalPage(`(() => ({
    url: location.href,
    title: document.title,
    bodyLength: document.body ? document.body.innerText.length : 0,
    bodySample: document.body ? document.body.innerText.slice(0, 160) : "",
    pet: document.querySelectorAll("#liu-kanshan-pet").length,
    panel: document.querySelectorAll(".lks-panel").length,
  }))()`);
  return info;
}

async function main() {
  const api = await launch({ mock: false });
  const report = { status: "BLOCKED", pages: [], note: "" };
  try {
    for (const url of [
      "https://www.zhihu.com/question/19550225",
      "https://www.zhihu.com/",
    ]) {
      const info = await inspect(api, url);
      report.pages.push(info);
      console.log(JSON.stringify(info, null, 2));
    }
    const challenged = report.pages.some(
      (page) => page.bodyLength < 1000 || /安全验证|登录|验证码|异常/.test(page.bodySample)
    );
    const injected = report.pages.every((page) => page.pet === 1);
    if (injected && !challenged) {
      report.status = "PASS";
      report.note = "真实页面可访问，扩展已注入。";
    } else if (injected) {
      report.status = "PARTIAL";
      report.note = "扩展在真实页面注入成功，但页面返回登录/安全验证或内容过短，无法验证正文读取。";
    } else {
      report.status = "FAIL";
      report.note = "真实页面未注入桌宠。";
    }
    await api.screenshot(path.join(__dirname, "shots", "real-zhihu.png"));
  } finally {
    fs.writeFileSync(
      path.join(__dirname, "results-real.json"),
      JSON.stringify(report, null, 2)
    );
    await close(api);
  }
  console.log("\nstatus:", report.status, report.note);
}

main().catch((error) => {
  console.error("FAIL", error);
  process.exitCode = 1;
});

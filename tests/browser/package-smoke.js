// 用打包后的 dist/extension 加载，验证发布包本身可运行。
const path = require("path");
const { launch, close } = require("./lib");
const { routes } = require("./mock-pages");

(async () => {
  const extension = path.resolve(
    process.env.EXTENSION_DIR || path.join(__dirname, "../../dist/extension")
  );
  const api = await launch({ extension });
  try {
    api.setRoute("/p/2001", routes["/p/2001"]);
    await api.goto("https://www.zhihu.com/p/2001", 2200);
    await api.waitForPet();
    const injected = await api.evalPage(
      'document.querySelectorAll("#liu-kanshan-pet").length'
    );
    await api.click(".lks-pet");
    await api.waitFor('!document.querySelector(".lks-panel").hidden', 3000);
    await api.click("#lks-tab-page");
    await api.clickByText(".lks-page-actions", "帮我看看当前页面");
    await api.waitFor(
      '!document.querySelector(".lks-knowledge-card").hidden',
      10000
    );
    const card = await api.evalPage(`(() => {
      const card = document.querySelector(".lks-knowledge-card");
      return {
        hidden: card.hidden,
        title: document.querySelector(".lks-kc-title").textContent,
        paragraphs: document.querySelectorAll(".lks-kc-p").length,
        points: document.querySelectorAll(".lks-kc-point").length,
        status: document.querySelector(".lks-page-status").textContent
      };
    })()`);
    console.log(JSON.stringify({
      extension,
      version: require(path.join(extension, "manifest.json")).version,
      injected,
      card,
      consoleErrors: api.consoleErrors,
      exceptions: api.exceptions
    }, null, 2));
    if (injected !== 1 || card.hidden || !card.title || card.paragraphs < 1) {
      process.exitCode = 1;
    }
  } finally {
    await close(api);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

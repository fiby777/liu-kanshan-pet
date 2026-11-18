/* 知乎新版 DOM 回退专项：不依赖旧 .RichText/.AnswerItem 类名。 */
"use strict";

const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { routes } = require("./mock-pages");

let api = null;
const results = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    results.push({ name, status: "PASS", durationMs: Date.now() - started });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    results.push({ name, status: "FAIL", detail: error.message });
    console.log("FAIL: " + error.message);
  }
}

async function extract(url) {
  await api.goto(url + (url.includes("?") ? "&" : "?") + "case=" + Date.now(), 1600);
  await api.waitForPet();
  return api.evalExt(
    '(() => window.LiuKanshanContent ? window.LiuKanshanContent.extractZhihuContent({ maxChars: 60000 }) : null)()'
  );
}

(async () => {
  api = await launch({ routes });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await test("新版回答容器（无 .RichText）可回退读取", async () => {
      const result = await extract(
        "https://www.zhihu.com/question/2094390233919926767/answer/2094742471548860161"
      );
      assert(result && result.success, "回答读取失败：" + JSON.stringify(result && { message: result.message, detection: result.detection }));
      assert(result.content_type === "answer", "类型错误：" + result.content_type);
      assert(result.content.includes("2002年"), "回答正文缺失");
      assert(!result.content.includes("评论区的干扰文字"), "混入评论");
      assert(result.char_count >= 120, "正文过短");
    });

    await test("新版专栏容器（无旧类名）可回退读取", async () => {
      const result = await extract("https://zhuanlan.zhihu.com/p/1989396900957406499");
      assert(result && result.success, "文章读取失败：" + JSON.stringify(result && { message: result.message, detection: result.detection }));
      assert(result.content_type === "article", "类型错误：" + result.content_type);
      assert(result.title.includes("新版专栏文章"), "标题缺失");
      assert(result.author === "新版作者", "作者错误：" + result.author);
      assert(result.content.includes("新版文章把正文"), "正文缺失");
      assert(result.content.includes("第一节"), "章节正文缺失");
      assert(!result.content.includes("评论区内容不应进入正文"), "混入评论");
      assert(result.sections.length >= 2, "章节结构未保留");
    });
  } finally {
    await close(api).catch(() => {});
  }
  const failed = results.filter((item) => item.status === "FAIL");
  console.log("\n================ SUMMARY ================");
  results.forEach((item) => console.log(item.status + "  " + item.name));
  console.log("\nPASS=" + (results.length - failed.length) + " FAIL=" + failed.length);
  process.exitCode = failed.length ? 1 : 0;
})();

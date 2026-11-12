/* 阶段五探针：验证 Edge headless 能否加载未打包扩展并注入 content script。 */
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const EXT = path.resolve(__dirname, "..", "..");
const PORT = 9333;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", (event) =>
        reject(new Error("WebSocket 连接失败: " + event.message))
      );
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(msg.method + " " + JSON.stringify(msg.error)));
        } else {
          resolve(msg.result);
        }
        return;
      }
      if (msg.method && this.handlers.has(msg.method)) {
        for (const handler of this.handlers.get(msg.method)) {
          try {
            handler(msg.params, msg.sessionId);
          } catch (error) {
            console.error("handler error", error);
          }
        }
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }
}

async function waitJson(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch (error) {
      /* retry */
    }
    await sleep(150);
  }
  throw new Error("等待 CDP 端口超时: " + url);
}

function mockHtml(url) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>如何高效学习？ - 知乎</title></head><body>
<div class="QuestionHeader"><h1 class="QuestionHeader-title">如何高效学习？</h1></div>
<div class="QuestionRichText"><p>这是问题描述，用来验证问题页正文读取。</p></div>
<div class="AnswerItem" name="answer-1001" data-answer-id="1001">
  <div class="RichText">
    <p>高效学习的第一步是明确目标。把模糊的愿望改写成可以检查的结果，学习才有方向。</p>
    <p>第二步是主动回忆。合上书本，用自己的话复述刚读过的内容，比反复阅读更能发现漏洞。</p>
    <p>第三步是间隔练习。把同一个知识点分散到几天里复习，比一次性集中背诵更牢固。</p>
    <p>第四步是及时反馈。做完练习后尽快核对答案，把错误原因写下来，避免重复犯错。</p>
    <p>最后，保持固定的学习节奏。每天进步一点点，长期积累会带来明显变化。</p>
  </div>
</div>
</body></html>`;
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lks-edge-"));
  const child = spawn(
    EDGE,
    [
      "--headless=new",
      "--remote-debugging-port=" + PORT,
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--window-size=1280,800",
      "--load-extension=" + EXT,
      "--disable-extensions-except=" + EXT,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  child.stderr.on("data", (chunk) => {
    const text = String(chunk);
    if (/ERROR|extension|Extension/i.test(text)) process.stderr.write("[edge] " + text);
  });

  try {
    const version = await waitJson("http://127.0.0.1:" + PORT + "/json/version", 15000);
    console.log("Browser:", version.Browser);
    const targets = await waitJson("http://127.0.0.1:" + PORT + "/json/list", 5000);
    const page = targets.find((item) => item.type === "page");
    console.log("Targets:", targets.map((t) => t.type + ":" + t.url));
    const cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.ready;

    const contexts = [];
    const errors = [];
    cdp.on("Runtime.executionContextCreated", ({ context }) => {
      contexts.push(context);
    });
    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") {
        errors.push(params.args.map((a) => a.value || a.description).join(" "));
      }
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      errors.push("EXCEPTION " + JSON.stringify(params.exceptionDetails));
    });
    cdp.on("Fetch.requestPaused", async (params) => {
      const isDoc = params.resourceType === "Document";
      try {
        if (!isDoc) {
          await cdp.send("Fetch.fulfillRequest", {
            requestId: params.requestId,
            responseCode: 404,
            responseHeaders: [{ name: "Content-Type", value: "text/plain" }],
            body: Buffer.from("not found").toString("base64"),
          });
          return;
        }
        await cdp.send("Fetch.fulfillRequest", {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: "Content-Type", value: "text/html; charset=utf-8" },
            { name: "Cache-Control", value: "no-store" },
          ],
          body: Buffer.from(mockHtml(params.request.url)).toString("base64"),
        });
      } catch (error) {
        console.error("fulfill failed", error.message);
      }
    });

    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Log.enable");
    await cdp.send("Fetch.enable", {
      patterns: [{ urlPattern: "https://www.zhihu.com/*", requestStage: "Request" }],
    });

    await cdp.send("Page.navigate", { url: "https://www.zhihu.com/question/1001" });
    await sleep(2500);

    const result = await cdp.send("Runtime.evaluate", {
      expression: `JSON.stringify({
        url: location.href,
        title: document.title,
        pet: !!document.getElementById("liu-kanshan-pet"),
        hostCount: document.querySelectorAll("#liu-kanshan-pet").length,
        bodyText: document.body.innerText.slice(0, 120)
      })`,
      returnByValue: true,
    });
    console.log("PAGE:", result.result.value);
    console.log("CONTEXTS:", contexts.map((c) => ({
      id: c.id,
      name: c.name,
      origin: c.origin,
      aux: c.auxData,
    })));
    console.log("ERRORS:", errors);

    if (result.result.value && JSON.parse(result.result.value).pet) {
      const html = await cdp.send("Runtime.evaluate", {
        expression: `document.getElementById("liu-kanshan-pet").outerHTML.slice(0, 1200)`,
        returnByValue: true,
      });
      console.log("HOST HTML:", html.result.value);
    }
  } finally {
    child.kill();
    await sleep(500);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch (error) {
      /* ignore */
    }
  }
})().catch((error) => {
  console.error("FATAL", error);
  process.exitCode = 1;
});

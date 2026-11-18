/* 阶段五浏览器测试夹具：Edge headless + CDP + mock 知乎页面。 */
"use strict";

const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const ROOT = path.resolve(__dirname, "..", "..");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", (event) =>
        reject(new Error("WebSocket 连接失败: " + event.message))
      );
    });
    this.ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (error) {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(msg.method + ": " + JSON.stringify(msg.error)));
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
            console.error("[cdp handler]", error);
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
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }

  close() {
    this.closed = true;
    try {
      this.ws.close();
    } catch (error) {
      /* ignore */
    }
  }
}

async function waitJson(url, timeoutMs) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch (error) {
      lastError = error;
    }
    await sleep(120);
  }
  throw new Error("等待 " + url + " 超时: " + (lastError && lastError.message));
}

async function launch(options = {}) {
  const extension = options.extension || ROOT;
  const mock = options.mock !== false;
  const port =
    options.port || 9400 + Math.floor(Math.random() * 300);
  const profile =
    options.profile || fs.mkdtempSync(path.join(os.tmpdir(), "lks-edge-"));
  const child = spawn(
    options.edge || EDGE,
    [
      "--headless=new",
      "--remote-debugging-port=" + port,
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--metrics-recording-only",
      "--window-size=1280,800",
      "--load-extension=" + extension,
      "--disable-extensions-except=" + extension,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const stderr = [];
  child.stderr.on("data", (chunk) => {
    stderr.push(String(chunk));
  });

  let version;
  try {
    version = await waitJson(
      "http://127.0.0.1:" + port + "/json/version",
      20000
    );
  } catch (error) {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } catch (killError) {
      /* ignore */
    }
    throw error;
  }

  const targets = await waitJson("http://127.0.0.1:" + port + "/json/list", 5000);
  const page = targets.find((item) => item.type === "page");
  if (!page) throw new Error("未找到页面 target");

  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.ready;

  let workerCdp = null;
  for (let attempt = 0; attempt < 15 && !workerCdp; attempt += 1) {
    const current = await waitJson("http://127.0.0.1:" + port + "/json/list", 3000);
    const candidates = current.filter(
      (item) =>
        item.type === "service_worker" &&
        /\/background\.js$/.test(item.url || "") &&
        item.webSocketDebuggerUrl
    );
    for (const candidate of candidates) {
      let connection = null;
      try {
        connection = new CDP(candidate.webSocketDebuggerUrl);
        await connection.ready;
        await connection.send("Runtime.enable");
        const manifestName = await connection.send("Runtime.evaluate", {
          expression: "chrome.runtime.getManifest().name || ''",
          returnByValue: true,
        });
        const name = manifestName.result && manifestName.result.value;
        if (String(name || "").includes("刘看山")) {
          workerCdp = connection;
          break;
        }
        connection.close();
      } catch (error) {
        if (connection) connection.close();
      }
    }
    if (!workerCdp) await sleep(250);
  }

  const contexts = new Map();
  const consoleErrors = [];
  const consoleWarnings = [];
  const exceptions = [];
  const requests = [];
  const responses = [];
  const routes = new Map();

  cdp.on("Runtime.executionContextCreated", ({ context }) => {
    contexts.set(context.id, context);
  });
  cdp.on("Runtime.executionContextDestroyed", ({ executionContextId }) => {
    contexts.delete(executionContextId);
  });
  cdp.on("Runtime.executionContextsCleared", () => {
    contexts.clear();
  });
  cdp.on("Runtime.consoleAPICalled", (params) => {
    const text = params.args
      .map((arg) =>
        arg.value !== undefined
          ? String(arg.value)
          : arg.description || arg.type || ""
      )
      .join(" ");
    if (params.type === "error") consoleErrors.push(text);
    if (params.type === "warning") consoleWarnings.push(text);
  });
  cdp.on("Runtime.exceptionThrown", (params) => {
    exceptions.push(JSON.stringify(params.exceptionDetails));
  });
  cdp.on("Network.requestWillBeSent", (params) => {
    requests.push({
      url: params.request.url,
      method: params.request.method,
      type: params.type,
      timestamp: params.timestamp,
    });
  });
  cdp.on("Network.responseReceived", (params) => {
    responses.push({
      url: params.response.url,
      status: params.response.status,
      type: params.type,
    });
  });
  cdp.on("Fetch.requestPaused", async (params) => {
    const url = params.request.url;
    try {
      const parsed = new URL(url);
      const routeKey = parsed.host + parsed.pathname;
      const route = routes.get(routeKey) || routes.get(parsed.pathname);
      if (params.resourceType === "Document" && route) {
        const html =
          typeof route === "function" ? route(parsed) : route;
        await cdp.send("Fetch.fulfillRequest", {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: "Content-Type", value: "text/html; charset=utf-8" },
            { name: "Cache-Control", value: "no-store" },
          ],
          body: Buffer.from(html).toString("base64"),
        });
        return;
      }
      if (params.resourceType === "Document") {
        await cdp.send("Fetch.fulfillRequest", {
          requestId: params.requestId,
          responseCode: 404,
          responseHeaders: [
            { name: "Content-Type", value: "text/html; charset=utf-8" },
          ],
          body: Buffer.from("<!doctype html><title>404</title><p>not found</p>").toString(
            "base64"
          ),
        });
        return;
      }
      await cdp.send("Fetch.failRequest", {
        requestId: params.requestId,
        errorReason: "Aborted",
      });
    } catch (error) {
      console.error("[fetch handler]", error.message);
    }
  });

  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  await cdp.send("Log.enable");
  await cdp.send("Network.enable");
  if (mock) {
    await cdp.send("Fetch.enable", {
      patterns: [
        { urlPattern: "https://www.zhihu.com/*", requestStage: "Request" },
        { urlPattern: "https://zhuanlan.zhihu.com/*", requestStage: "Request" },
        { urlPattern: "https://example.com/*", requestStage: "Request" },
      ],
    });
  }

  const api = {
    cdp,
    workerCdp,
    child,
    profile,
    port,
    version,
    mock,
    profileOwned: !options.profile,
    contexts,
    consoleErrors,
    consoleWarnings,
    exceptions,
    requests,
    responses,
    routes,
    stderr,
    setRoute(pathname, html) {
      routes.set(pathname, html);
    },
    async goto(url, waitMs = 1800) {
      await cdp.send("Page.navigate", { url });
      await sleep(waitMs);
    },
    async reload(waitMs = 1500) {
      await cdp.send("Page.reload", { ignoreCache: true });
      await sleep(waitMs);
    },
    async evalPage(expression) {
      const result = await cdp.send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) {
        throw new Error(
          "页面执行异常: " +
            (result.exceptionDetails.exception
              ? result.exceptionDetails.exception.description
              : result.exceptionDetails.text)
        );
      }
      return result.result.value;
    },
    async evalWorker(expression) {
      if (!workerCdp) throw new Error("后台 Service Worker 不可用");
      const result = await workerCdp.send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) {
        throw new Error(
          "后台执行异常: " +
            (result.exceptionDetails.exception
              ? result.exceptionDetails.exception.description
              : result.exceptionDetails.text)
        );
      }
      return result.result.value;
    },
    async evalExt(expression) {
      const context = await api.findExtContext();
      const result = await cdp.send("Runtime.evaluate", {
        expression,
        contextId: context.id,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) {
        throw new Error(
          "扩展上下文执行异常: " +
            (result.exceptionDetails.exception
              ? result.exceptionDetails.exception.description
              : result.exceptionDetails.text)
        );
      }
      return result.result.value;
    },
    async findExtContext(timeoutMs = 8000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        for (const context of contexts.values()) {
          if (!context.origin || !context.origin.startsWith("chrome-extension://")) {
            continue;
          }
          try {
            const result = await cdp.send("Runtime.evaluate", {
              expression: "typeof LiuKanshanState",
              contextId: context.id,
              returnByValue: true,
            });
            if (result.result && result.result.value === "object") {
              return context;
            }
          } catch (error) {
            /* context 可能已失效 */
          }
        }
        await sleep(100);
      }
      throw new Error("未找到扩展 isolated world 上下文");
    },
    async waitForExt(expression, timeoutMs = 5000, intervalMs = 100) {
      const start = Date.now();
      let lastError = null;
      while (Date.now() - start < timeoutMs) {
        try {
          const value = await api.evalExt(expression);
          if (value) return value;
        } catch (error) {
          lastError = error;
        }
        await sleep(intervalMs);
      }
      throw new Error(
        "等待扩展条件超时: " +
          expression +
          (lastError ? " (" + lastError.message + ")" : "")
      );
    },
    async waitFor(expression, timeoutMs = 5000, intervalMs = 100) {
      const start = Date.now();
      let lastError = null;
      while (Date.now() - start < timeoutMs) {
        try {
          const value = await api.evalPage(expression);
          if (value) return value;
        } catch (error) {
          lastError = error;
        }
        await sleep(intervalMs);
      }
      throw new Error(
        "等待条件超时: " +
          expression +
          (lastError ? " (" + lastError.message + ")" : "")
      );
    },
    async waitForPet(timeoutMs = 8000) {
      return api.waitFor(
        '!!document.getElementById("liu-kanshan-pet")',
        timeoutMs
      );
    },
    async click(selector) {
      const clicked = await api.evalPage(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.click();
        return true;
      })()`);
      if (!clicked) throw new Error("点击目标不存在: " + selector);
      await sleep(60);
    },
    async mouseDown(x, y) {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        buttons: 1,
        clickCount: 1,
      });
      await sleep(30);
    },
    async mouseMove(x, y, options = {}) {
      const steps = Math.max(1, options.steps || 1);
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: x,
          y: y,
          button: "left",
          buttons: 1,
        });
        if (steps > 1) await sleep(16);
      }
      await sleep(30);
    },
    async mouseUp(x, y) {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button: "left",
        buttons: 0,
        clickCount: 1,
      });
      await sleep(60);
    },
    async clickByText(scopeSelector, text) {
      const clicked = await api.evalPage(`(() => {
        const root = document.querySelector(${JSON.stringify(scopeSelector)});
        if (!root) return false;
        const el = Array.from(root.querySelectorAll("button")).find(
          (button) => button.textContent.trim() === ${JSON.stringify(text)}
        );
        if (!el) return false;
        el.click();
        return true;
      })()`);
      if (!clicked) {
        throw new Error("找不到按钮: " + scopeSelector + " / " + text);
      }
      await sleep(60);
    },
    async setInput(selector, value) {
      const ok = await api.evalPage(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.value = ${JSON.stringify(value)};
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`);
      if (!ok) throw new Error("输入框不存在: " + selector);
      await sleep(40);
    },
    async submit(selector) {
      const ok = await api.evalPage(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        if (typeof el.requestSubmit === "function") el.requestSubmit();
        else el.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        return true;
      })()`);
      if (!ok) throw new Error("表单不存在: " + selector);
      await sleep(80);
    },
    async storageGet(keys = null) {
      return api.evalExt(
        `new Promise((resolve) => chrome.storage.local.get(${JSON.stringify(
          keys
        )}, resolve))`
      );
    },
    async storageSet(items) {
      return api.evalExt(
        `new Promise((resolve) => chrome.storage.local.set(${JSON.stringify(
          items
        )}, resolve))`
      );
    },
    async storageClear() {
      return api.evalExt(
        `new Promise((resolve) => chrome.storage.local.clear(resolve))`
      );
    },
    async screenshot(file) {
      const shot = await cdp.send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    },
  };

  return api;
}

async function close(api) {
  try {
    if (api.workerCdp) api.workerCdp.close();
    api.cdp.close();
  } catch (error) {
    /* ignore */
  }
  try {
    execFileSync(
      "taskkill",
      ["/pid", String(api.child.pid), "/T", "/F"],
      { stdio: "ignore" }
    );
  } catch (error) {
    try {
      api.child.kill();
    } catch (killError) {
      /* ignore */
    }
  }
  await sleep(400);
  if (!api.profileOwned) return;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.rmSync(api.profile, { recursive: true, force: true });
      break;
    } catch (error) {
      await sleep(300);
    }
  }
}

module.exports = { CDP, launch, close, sleep, ROOT, EDGE };

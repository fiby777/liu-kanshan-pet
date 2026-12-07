#!/usr/bin/env node
/**
 * 参赛展示站真实测试：
 * 1) HTTP 层：清单、首页、全部 22 个公开文件、404、Content-Type、下载头；
 * 2) 浏览器层：Edge headless 真实加载页面，检查目录渲染、搜索、预览、移动端与返回顶部；
 * 3) 安全检查：dist 中不存在 .env/密钥/本地绝对路径。
 *
 * 结果写入 tests/competition-site-test.json；任何失败都会以非 0 退出。
 * 用法：node competition-site/tools/test-site.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startServer } from "../serve.mjs";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(SITE, "..");
const DIST = path.join(SITE, "dist");
const RESULTS = path.join(ROOT, "tests", "competition-site-test.json");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const results = [];
function check(name, ok, detail) {
  results.push({ name, status: ok ? "PASS" : "FAIL", detail: detail ?? null });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  → " + detail : ""));
  return ok;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", (e) => reject(new Error("ws error: " + e.message)));
    });
    this.ws.addEventListener("message", (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function waitJson(url, timeout = 20000) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeout) {
    try {
      const res = await fetch(url);
      if (res.ok) return res.json();
    } catch (error) { lastError = error; }
    await sleep(200);
  }
  throw new Error("等待 " + url + " 超时" + (lastError ? "：" + lastError.message : ""));
}

async function evaluate(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || "evaluate failed");
  return res.result.value;
}

async function main() {
  if (!fs.existsSync(EDGE)) {
    check("Edge 可用（浏览器层测试前置）", false, "未找到 " + EDGE);
    return finish();
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, "file-manifest.json"), "utf8"));

  // ---------- 1. HTTP ----------
  const { server, port } = await startServer(0);
  const base = "http://127.0.0.1:" + port;
  try {
    const index = await fetch(base + "/");
    const html = await index.text();
    check("首页返回 200 且为 HTML", index.status === 200 && /text\/html/.test(index.headers.get("content-type") || ""));
    check("首页包含项目名与赛道信息", html.includes("刘看山 AI 桌宠") && html.includes("赛道一"));

    const mf = await fetch(base + "/file-manifest.json");
    const served = await mf.json();
    check("清单可访问且与构建一致", mf.status === 200 && served.files.length === manifest.files.length && served.files.length === 22);

    let bad = [];
    for (const file of manifest.files) {
      const res = await fetch(base + "/" + file.path);
      const body = Buffer.from(await res.arrayBuffer());
      if (res.status !== 200 || body.length !== file.bytes) {
        bad.push(`${file.rel} status=${res.status} bytes=${body.length}/${file.bytes}`);
      }
    }
    check("22 个公开文件均可下载且大小一致", bad.length === 0, bad.join("; ") || "22/22");

    const exe = manifest.files.find((f) => f.category === "installer");
    const exeRes = await fetch(base + "/" + exe.path);
    const disp = exeRes.headers.get("content-disposition") || "";
    const mz = Buffer.from(await exeRes.arrayBuffer()).subarray(0, 2).toString("latin1");
    check("安装包可下载、MZ 头正确、带 attachment", exeRes.status === 200 && mz === "MZ" && /attachment/.test(disp));

    const zip = manifest.files.find((f) => f.category === "extension");
    const zipRes = await fetch(base + "/" + zip.path);
    const pk = Buffer.from(await zipRes.arrayBuffer()).subarray(0, 2).toString("latin1");
    check("扩展包可下载且为 ZIP", zipRes.status === 200 && pk === "PK");

    const missing = await fetch(base + "/submission/does-not-exist.exe");
    check("不存在的文件返回 404", missing.status === 404);

    const headersFile = await fetch(base + "/_headers");
    check("_headers 不会被当作页面内容外泄", headersFile.status === 404 || !(await headersFile.text()).includes("Cache-Control"));

    // ---------- 3. 安全 ----------
    const textFiles = walk(DIST).filter((f) => /\.(html|css|js|json|md)$/i.test(f));
    const secretHits = [];
    const localPaths = [];
    for (const file of textFiles) {
      const text = fs.readFileSync(file, "utf8");
      if (/\bsk-[A-Za-z0-9]{16,}\b/.test(text) && !/not-a-real|xxxx|placeholder/i.test(text)) secretHits.push(file);
      if (/[A-Za-z]:\\\\Users\\\\|C:\\\\Users\//i.test(text)) localPaths.push(file);
    }
    check("dist 中无真实 API Key 形态字符串", secretHits.length === 0, secretHits.join(", ") || "0");
    check("dist 中无本机绝对路径", localPaths.length === 0, localPaths.join(", ") || "0");
    const envFiles = walk(DIST).filter((f) => /(\.env($|\.)|credentials?\.json$|api-token$|\.log$)/i.test(f));
    check("dist 中无 .env/凭据/日志文件", envFiles.length === 0, envFiles.join(", ") || "0");

    const workflowPath = path.join(ROOT, ".github", "workflows", "pages.yml");
    const workflowText = fs.existsSync(workflowPath) ? fs.readFileSync(workflowPath, "utf8") : "";
    check("GitHub Pages 工作流存在且配置正确", /pages:\s*write/.test(workflowText) && /actions\/deploy-pages@v4/.test(workflowText) && /competition-site\/dist/.test(workflowText));

    const pagesCheckPath = path.join(ROOT, "tests", "github-pages-check.json");
    const pagesCheckText = fs.existsSync(pagesCheckPath) ? fs.readFileSync(pagesCheckPath, "utf8") : "";
    check("Pages 真实检查结果已落盘（含未启用证据）", /"checks"/.test(pagesCheckText) && /pages-enabled/.test(pagesCheckText));
    // ---------- 2. 浏览器 ----------
    const debugPort = 9600 + Math.floor(Math.random() * 200);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lks-site-"));
    const child = spawn(EDGE, [
      "--headless=new",
      "--remote-debugging-port=" + debugPort,
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-background-networking",
      "--window-size=1280,800",
      "about:blank",
    ], { stdio: ["ignore", "pipe", "pipe"] });

    let cdps = [];
    try {
      await waitJson("http://127.0.0.1:" + debugPort + "/json/version");
      const targets = await waitJson("http://127.0.0.1:" + debugPort + "/json/list");
      const page = targets.find((t) => t.type === "page");
      const cdp = new CDP(page.webSocketDebuggerUrl);
      cdps.push(cdp);
      await cdp.ready;
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      const consoleErrors = [];
      const failedRequests = [];
      cdp.ws.addEventListener("message", (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
          consoleErrors.push((msg.params.args || []).map((a) => a.value || a.description || "").join(" "));
        }
        if (msg.method === "Network.loadingFailed") failedRequests.push(msg.params.errorText);
      });
      await cdp.send("Network.enable");

      await cdp.send("Page.navigate", { url: base + "/" });
      await sleep(1600);

      const heroShot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.mkdirSync(path.join(ROOT, "tests", "browser", "shots"), { recursive: true });
      fs.writeFileSync(path.join(ROOT, "tests", "browser", "shots", "site-hero.png"), Buffer.from(heroShot.data, "base64"));

      const title = await evaluate(cdp, "document.title");
      check("页面标题正确", /刘看山 AI 桌宠/.test(title), title);

      const rows = await evaluate(cdp, "document.querySelectorAll('#file-tree .node-file').length");
      check("文件树渲染 22 个文件", rows === 22, String(rows));

      const dirs = await evaluate(cdp, "document.querySelectorAll('#file-tree .node:not(.node-file)').length");
      check("文件树渲染 5 个目录节点", dirs >= 5, String(dirs));

      const dlCards = await evaluate(cdp, "document.querySelectorAll('#download-grid .download').length");
      check("下载中心渲染 6 张卡片（安装包/Chrome/Edge/计划书/教程/测试报告）", dlCards === 6, String(dlCards));

      const installHref = await evaluate(cdp, "document.querySelector('#download-grid a[download]')?.getAttribute('href')");
      check("下载卡片指向真实安装包路径", /^submission\/demo\/LiuKanshan-Setup-0\.42\.0-x64\.exe$/.test(installHref || ""), installHref);

      const extHrefs = await evaluate(cdp, "Array.from(document.querySelectorAll('#download-grid .download')).filter(c => /扩展包/.test(c.innerText)).map(a => a.querySelector('a[download]')?.getAttribute('href'))");
      check("Chrome 与 Edge 扩展卡片各一张，指向同一份真实 MV3 包", Array.isArray(extHrefs) && extHrefs.length === 2 && extHrefs[0] === extHrefs[1] && /LiuKanshan-Extension-0\.42\.0\.zip$/.test(extHrefs[0] || ""), JSON.stringify(extHrefs));

      const repoHref = await evaluate(cdp, "document.querySelector('#repo a.repo-link')?.getAttribute('href')");
      check("源码仓库入口使用真实仓库地址", repoHref === "https://github.com/fiby777/liu-kanshan-pet", String(repoHref));

      const pagesClaim = await evaluate(cdp, "document.querySelector('#repo')?.innerText || ''");
      check("部署状态如实标注已上线的公开地址", /已上线/.test(pagesClaim) && /https:\/\/fiby777\.github\.io\/liu-kanshan-pet\//.test(pagesClaim) && !/https:\/\/[a-z0-9-]+\.pages\.dev/i.test(pagesClaim), pagesClaim.slice(0, 120));

      const navRepo = await evaluate(cdp, "!!document.querySelector('nav a[href=\"#repo\"]')");
      check("导航包含源码仓库入口", navRepo === true);

      await evaluate(cdp, "(() => { document.documentElement.style.scrollBehavior = 'auto'; const el = document.querySelector('#repo'); window.scrollTo(0, el.offsetTop - 8); })()");
      await sleep(500);
      const repoShot = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(ROOT, "tests", "browser", "shots", "site-repo.png"), Buffer.from(repoShot.data, "base64"));      // 搜索
      await evaluate(cdp, `(() => { const el = document.querySelector('#file-search'); el.value = '计划书'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(220);
      const visibleAfterSearch = await evaluate(cdp, "Array.from(document.querySelectorAll('#file-tree .node-file')).filter(n => !n.hidden).length");
      const countText = await evaluate(cdp, "document.querySelector('#library-count').textContent");
      check("搜索「计划书」只命中 1 个文件", visibleAfterSearch === 1, `visible=${visibleAfterSearch} count=${countText}`);

      await evaluate(cdp, `(() => { const el = document.querySelector('#file-search'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(200);
      const visibleAfterClear = await evaluate(cdp, "Array.from(document.querySelectorAll('#file-tree .node-file')).filter(n => !n.hidden).length");
      check("清空搜索恢复全部文件", visibleAfterClear === 22, String(visibleAfterClear));

      // 预览 Markdown
      await evaluate(cdp, `(() => { const node = Array.from(document.querySelectorAll('#file-tree .node-file')).find(n => n.dataset.path.endsWith('PRODUCT_PLAN.md')); node.querySelector('.row').click(); })()`);
      await sleep(700);
      const modalVisible = await evaluate(cdp, "!document.querySelector('#preview').hidden");
      const mdLen = await evaluate(cdp, "document.querySelector('#preview-body .md')?.innerText.length || 0");
      check("点击 Markdown 打开预览并渲染内容", modalVisible && mdLen > 500, `modal=${modalVisible} len=${mdLen}`);

      await evaluate(cdp, "document.querySelector('#preview [data-close]').click()");
      await sleep(250);
      const closed = await evaluate(cdp, "document.querySelector('#preview').hidden");
      check("关闭预览后弹层隐藏", closed === true);

      // 预览图片
      await evaluate(cdp, `(() => { const node = Array.from(document.querySelectorAll('#file-tree .node-file')).find(n => n.dataset.path.endsWith('02-chat-real.png')); node.querySelector('.row').click(); })()`);
      await sleep(500);
      const imgOk = await evaluate(cdp, "(() => { const img = document.querySelector('#preview-body img'); return img ? img.complete && img.naturalWidth > 0 : false; })()");
      check("点击图片打开预览且图片真实加载", imgOk === true);
      await evaluate(cdp, "document.querySelector('#preview [data-close]').click()");

      // 返回顶部
      await evaluate(cdp, "window.scrollTo(0, 1600)");
      await sleep(300);
      const topVisible = await evaluate(cdp, "!document.querySelector('#to-top').hidden");
      check("滚动后出现返回顶部按钮", topVisible === true);

      // 移动端
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await sleep(400);
      const overflow = await evaluate(cdp, "document.documentElement.scrollWidth - document.documentElement.clientWidth");
      const mobileDownload = await evaluate(cdp, "(() => { const el = document.querySelector('#download-grid .download'); const r = el.getBoundingClientRect(); return r.width > 0 && r.right <= window.innerWidth + 1; })()");
      check("390px 视口无横向溢出", overflow <= 1, String(overflow));
      check("移动端下载卡片在视口内", mobileDownload === true);

      await cdp.send("Page.captureScreenshot", { format: "png" }).then((shot) => {
        fs.mkdirSync(path.join(ROOT, "tests", "browser", "shots"), { recursive: true });
        fs.writeFileSync(path.join(ROOT, "tests", "browser", "shots", "site-mobile.png"), Buffer.from(shot.data, "base64"));
      });

      await cdp.send("Emulation.clearDeviceMetricsOverride");
      await sleep(300);
      const desktopShot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(ROOT, "tests", "browser", "shots", "site-desktop.png"), Buffer.from(desktopShot.data, "base64"));

      check("浏览器控制台无错误", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | ") || "0");
      check("页面无失败网络请求", failedRequests.length === 0, failedRequests.slice(0, 3).join(" | ") || "0");
    } finally {
      for (const c of cdps) c.close();
      try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* ignore */ }
      await sleep(300);
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } finally {
    server.close();
  }

  finish();
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function finish() {
  const pass = results.filter((r) => r.status === "PASS").length;
  const fail = results.filter((r) => r.status === "FAIL").length;
  fs.mkdirSync(path.dirname(RESULTS), { recursive: true });
  fs.writeFileSync(RESULTS, JSON.stringify({ generatedAt: new Date().toISOString(), pass, fail, results }, null, 2) + "\n", "utf8");
  console.log("\nPASS=" + pass + " FAIL=" + fail + "\n结果：" + path.relative(ROOT, RESULTS));
  process.exit(fail ? 1 : 0);
}

main().catch((error) => {
  check("测试执行未抛出异常", false, error.message);
  finish();
});
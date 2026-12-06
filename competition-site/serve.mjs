#!/usr/bin/env node
/**
 * 本地静态服务器，用于在部署前预览 competition-site/dist。
 * 只服务构建产物，不读也永远不会写 submission/。
 *
 * 用法：node competition-site/serve.mjs [端口]
 * 或：  node competition-site/serve.mjs --check   （构建产物自检，不开端口）
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(SITE, "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

export function startServer(port = 4310) {
  if (!fs.existsSync(DIST)) throw new Error("dist 不存在，先运行 node competition-site/build.mjs");
  const server = http.createServer((req, res) => {
    let pathname = "/";
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    } catch {
      res.writeHead(400).end("bad request");
      return;
    }
    if (pathname === "/_headers") {
      // 与托管平台一致：_headers 是平台配置，不作为静态文件对外提供
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 " + pathname);
      return;
    }
    if (pathname.endsWith("/")) pathname += "index.html";

    const full = path.join(DIST, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!full.startsWith(DIST)) {
      res.writeHead(403).end("forbidden");
      return;
    }
    fs.stat(full, (error, stat) => {
      if (error || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 " + pathname);
        return;
      }
      const headers = {
        "Content-Type": MIME[path.extname(full).toLowerCase()] || "application/octet-stream",
        "Content-Length": stat.size,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      };
      if (pathname.endsWith(".exe") || pathname.endsWith(".zip")) {
        headers["Content-Disposition"] = 'attachment; filename="' + path.basename(full).replace(/"/g, "") + '"';
      }
      res.writeHead(200, headers);
      fs.createReadStream(full).pipe(res);
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli && process.argv.includes("--check")) {
  const manifestPath = path.join(DIST, "file-manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.error("缺少 dist/file-manifest.json，先构建。");
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  let missing = 0;
  for (const file of manifest.files) {
    if (!fs.existsSync(path.join(DIST, file.path.replace(/^\//, "")))) {
      console.error("缺失：" + file.path);
      missing += 1;
    }
  }
  console.log(JSON.stringify({ files: manifest.files.length, missing, version: manifest.version }, null, 2));
  process.exit(missing ? 1 : 0);
} else if (isCli) {
  const port = Number(process.argv[2]) || 4310;
  startServer(port).then(({ port: actual }) => {
    console.log("预览地址：http://127.0.0.1:" + actual + "/");
    console.log("按 Ctrl+C 停止。");
  }).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
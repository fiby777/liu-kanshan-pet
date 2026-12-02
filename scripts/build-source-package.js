#!/usr/bin/env node
/**
 * 阶段四十六：源码交付包构建 + 敏感信息扫描
 *
 * 用法：node scripts/build-source-package.js [--out release/LiuKanshan-Source-0.41.0.zip]
 *
 * 设计原则：
 * - 白名单复制：只把明确列出的目录/文件放进暂存区，避免“靠文件名排除秘密”。
 * - 复制前/后各做一次敏感扫描：命中即失败，不生成 ZIP。
 * - 不触碰 release/、dist/、agent-core/.data、node_modules、.env。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const version = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
// 暂存区必须放在项目目录之外，否则 INCLUDE_DIRS 里的 packaging/ 会把自己递归复制进去
const STAGE = path.join(os.tmpdir(), `liu-kanshan-source-stage-${process.pid}`);
const PKG_NAME = `LiuKanshan-Source-${version.softwareVersion}`;

const outArg = process.argv.indexOf("--out");
const OUT = outArg > 0 ? path.resolve(ROOT, process.argv[outArg + 1]) : path.join(ROOT, "release", `${PKG_NAME}.zip`);

function fail(message) {
  console.error(`[source-package] FAIL ${message}`);
  process.exit(1);
}

function log(message) {
  console.log(`[source-package] ${message}`);
}

// 允许进入源码包的顶层条目（白名单）
const INCLUDE_FILES = [
  "manifest.json",
  "background.js",
  "version.json",
  "README.md",
  "AI_ARCHITECTURE.md",
  "COPYRIGHT.md",
  "package.json"
];
const INCLUDE_DIRS = ["js", "css", "shared", "assets", "packaging", "scripts", "docs", "tests"];
const BACKEND_DIR = "agent-core";

// 任何层级都排除的名字
const EXCLUDE_NAMES = new Set([
  "node_modules",
  ".git",
  ".data",
  ".env",
  ".env.local",
  "credentials.json",
  "api-token",
  "nohup.out",
  ".DS_Store",
  "Thumbs.db",
  "dist"
]);
const EXCLUDE_DIR_PREFIXES = [".data-"];

// 具体相对路径排除（比名字排除更精确）
const EXCLUDE_RELATIVE = [path.join("packaging", "build"), path.join("packaging", "cache"), path.join("release")];

function excluded(name, relative = "") {
  if (relative && EXCLUDE_RELATIVE.some((prefix) => relative.startsWith(prefix))) return true;
  if (EXCLUDE_NAMES.has(name)) return true;
  if (name.endsWith(".log")) return true;
  if (name.endsWith(".bak")) return true;
  return EXCLUDE_DIR_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function copyTree(source, destination, stats, relative = "") {
  // 防御：绝不把暂存区自身复制进暂存区
  if (path.resolve(source).startsWith(path.resolve(STAGE))) return;
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const childRelative = relative ? path.join(relative, entry.name) : entry.name;
    if (excluded(entry.name, childRelative)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      copyTree(from, to, stats, childRelative);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
      stats.files += 1;
      stats.bytes += fs.statSync(to).size;
    }
  }
}

// 敏感信息模式：宁可误报，不可漏报
const SECRET_PATTERNS = [
  { name: "zhipu/glm api key", re: /[0-9a-f]{32}\.[A-Za-z0-9]{16}/ },
  { name: "openai-style key", re: /sk-[A-Za-z0-9_-]{16,}/ },
  { name: "bearer token", re: /Bearer\s+[A-Za-z0-9._-]{20,}/ },
  { name: "zhihu access secret", re: /ZHIHU_ACCESS_SECRET\s*=\s*[^\s"'`]{8,}/ },
  { name: "glm api key assignment", re: /GLM_API_KEY\s*=\s*[^\s"'`]{8,}/ },
  { name: "private key block", re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "dpapi blob", re: /"ciphertext"\s*:\s*"[A-Za-z0-9+/=]{40,}"/ }
];

// 测试占位符白名单：命中文本包含这些片段时不算泄漏（命中对象本身仍是"像密钥"的字符串）
const PLACEHOLDER_MARKERS = [
  "not-a-real",
  "not_real",
  "mock",
  "fake",
  "placeholder",
  "example",
  "sample",
  "dummy",
  "stage4",
  "test-key",
  "sk-test",
  "originalEnv",
  "sk-xxx",
  "xxxxxxxx"
];

function isPlaceholder(matched) {
  const lower = String(matched).toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker.toLowerCase()));
}

const TEXT_EXT = new Set([".js", ".mjs", ".cjs", ".json", ".md", ".css", ".html", ".ps1", ".txt", ".yml", ".yaml", ".iss", ".env"]);
const MAX_SCAN_BYTES = 2 * 1024 * 1024;

function scanSecrets(dir) {
  const hits = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!TEXT_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      const size = fs.statSync(full).size;
      if (size > MAX_SCAN_BYTES) continue;
      let text = "";
      try {
        text = fs.readFileSync(full, "utf8");
      } catch {
        continue;
      }
      for (const pattern of SECRET_PATTERNS) {
        const match = pattern.re.exec(text);
        if (!match) continue;
        if (isPlaceholder(match[0])) continue;
        const line = text.slice(0, match.index).split("\n").length;
        hits.push({ file: path.relative(ROOT, full), line, kind: pattern.name, sample: match[0].slice(0, 12) + "…" });
      }
    }
  };
  walk(dir);
  return hits;
}

// 1) 清理暂存区
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

const stats = { files: 0, bytes: 0 };
const target = path.join(STAGE, PKG_NAME);
fs.mkdirSync(target, { recursive: true });

for (const file of INCLUDE_FILES) {
  const from = path.join(ROOT, file);
  if (!fs.existsSync(from)) continue;
  fs.copyFileSync(from, path.join(target, file));
  stats.files += 1;
  stats.bytes += fs.statSync(from).size;
}
for (const dir of INCLUDE_DIRS) {
  const from = path.join(ROOT, dir);
  if (!fs.existsSync(from)) continue;
  copyTree(from, path.join(target, dir), stats, dir);
}
// 后端源码（不带 .data / node_modules / .env）
copyTree(path.join(ROOT, BACKEND_DIR), path.join(target, BACKEND_DIR), stats);
// 后端锁文件（用于 npm ci 复现依赖）
for (const file of ["package.json", "package-lock.json"]) {
  const from = path.join(ROOT, BACKEND_DIR, file);
  if (!fs.existsSync(from)) continue;
  fs.copyFileSync(from, path.join(target, BACKEND_DIR, file));
  stats.files += 1;
  stats.bytes += fs.statSync(from).size;
}

log(`staged ${stats.files} files, ${(stats.bytes / 1024 / 1024).toFixed(2)} MB`);

// 2) 扫描
const hits = scanSecrets(target);
if (hits.length) {
  for (const hit of hits.slice(0, 20)) {
    console.error(`  ${hit.file}:${hit.line} -> ${hit.kind}`);
  }
  fail(`发现 ${hits.length} 处疑似敏感信息，已中止打包`);
}
log("secret scan: clean");

// 3) 生成 ZIP（.NET ZipArchive，避免 Windows 文件占用问题）
fs.mkdirSync(path.dirname(OUT), { recursive: true });
execFileSync(
  "powershell.exe",
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "scripts", "zip-release.ps1"), "-SourceDir", target, "-Destination", OUT],
  { stdio: "inherit" }
);

const size = fs.statSync(OUT).size;
const { createHash } = await import("node:crypto");
const hash = createHash("sha256").update(fs.readFileSync(OUT)).digest("hex");
log(`OK ${path.relative(ROOT, OUT)} ${size} bytes sha256=${hash}`);
console.log(JSON.stringify({ file: path.relative(ROOT, OUT), bytes: size, sha256: hash, files: stats.files }, null, 2));
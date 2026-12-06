#!/usr/bin/env node
/**
 * 构建可上传的静态站点：competition-site/dist/
 *
 * 设计原则：
 * 1) submission/ 是唯一真相，本脚本只读它，绝不修改、移动或重命名任何文件；
 * 2) 站点文件 + 公开的 submission 文件 + file-manifest.json 一起产出，
 *    避免手工维护第二份资料副本导致清单与文件不一致；
 * 3) 构建结束做一次自检：清单里每个文件都必须在 dist 中存在，且大小一致。
 *
 * 用法：node competition-site/build.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanSubmission, SUB, ROOT } from "./tools/audit-submission.mjs";
import { createZip, listZip } from "./tools/zip.mjs";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(SITE, "dist");

const SITE_FILES = ["index.html", "assets/styles.css", "assets/app.js"];
const TEXT_LIMIT = 512 * 1024;

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function categoryOf(file) {
  if (file.category && file.category !== "other") return file.category;
  if (file.ext === ".exe") return "installer";
  if (file.ext === ".zip" && /extension/i.test(file.name)) return "extension";
  if (/PRODUCT_PLAN/i.test(file.name)) return "plan";
  if (file.rel.startsWith("reports/")) return "report";
  if (/GUIDE/i.test(file.name)) return "guide";
  if (file.ext === ".md") return "markdown";
  if (["png", "image"].includes(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name)) return "screenshot";
  if (file.type === "pdf") return "pdf";
  return "other";
}

const audit = scanSubmission();
const publicFiles = audit.files.filter((f) => !audit.excluded.some((e) => e.rel === f.rel));

rmrf(DIST);
fs.mkdirSync(DIST, { recursive: true });

for (const rel of SITE_FILES) {
  const from = path.join(SITE, rel);
  if (!fs.existsSync(from)) throw new Error(`站点文件缺失：${rel}`);
  copyFile(from, path.join(DIST, rel));
}

let copied = 0;
let copiedBytes = 0;
for (const file of publicFiles) {
  const from = path.join(SUB, file.rel);
  const to = path.join(DIST, "submission", file.rel);
  copyFile(from, to);
  const size = fs.statSync(to).size;
  if (size !== file.bytes) throw new Error(`复制后大小不一致：${file.rel} ${size} != ${file.bytes}`);
  copied += 1;
  copiedBytes += size;
}

const files = publicFiles.map((file) => ({
  path: "/submission/" + file.rel.split(path.sep).join("/"),
  rel: file.rel.split(path.sep).join("/"),
  name: file.name,
  ext: file.ext,
  type: file.type,
  bytes: file.bytes,
  preview: file.preview,
  category: categoryOf(file),
  sha256: file.sha256,
})).sort((a, b) => a.rel.localeCompare(b.rel));

const manifest = {
  generatedAt: new Date().toISOString(),
  version: readVersion(),
  root: "submission",
  counts: {
    dirs: audit.counts.dirs,
    files: audit.counts.files,
    publicFiles: files.length,
    excluded: audit.excluded.length,
    totalBytes: audit.counts.totalBytes,
    publicBytes: files.reduce((s, f) => s + f.bytes, 0),
  },
  dirs: audit.dirs.slice().sort(),
  files,
  excluded: audit.excluded,
  downloads: {
    installer: ids(files, "installer"),
    extension: ids(files, "extension"),
    plan: ids(files, "plan"),
    report: ids(files, "report"),
    guide: ids(files, "guide"),
  },
};

fs.writeFileSync(path.join(DIST, "file-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

// 下载文件带 Content-Disposition 更稳；静态页保持短缓存，manifest 不缓存。
fs.writeFileSync(path.join(DIST, "_headers"), [
  "/*",
  "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: strict-origin-when-cross-origin",
  "  X-Frame-Options: DENY",
  "",
  "/file-manifest.json",
  "  Cache-Control: no-store",
  "",
  "/submission/*",
  "  Cache-Control: public, max-age=86400",
  "",
  "/assets/*",
  "  Cache-Control: public, max-age=3600",
  "",
].join("\n"), "utf8");

// 自检：清单与磁盘一致、没有越界路径、没有敏感文件混入。
const problems = [];
for (const file of files) {
  const full = path.join(DIST, "submission", file.rel);
  if (!fs.existsSync(full)) problems.push(`清单存在但磁盘缺失：${file.rel}`);
}
for (const rel of audit.excluded.map((e) => e.rel)) {
  if (fs.existsSync(path.join(DIST, "submission", rel))) problems.push(`敏感文件被复制：${rel}`);
}
if (audit.excluded.length && !manifest.excluded.length) problems.push("排除清单为空但审计报告有排除项");

const totalOnDisk = walkCount(path.join(DIST, "submission"));
if (totalOnDisk !== copied) problems.push(`文件数不一致：磁盘 ${totalOnDisk} != 复制 ${copied}`);

if (problems.length) {
  console.error("构建自检失败：");
  for (const p of problems) console.error(" - " + p);
  process.exit(1);
}

console.log(JSON.stringify({
  dist: path.relative(ROOT, DIST),
  version: manifest.version,
  files: copied,
  dirs: manifest.counts.dirs,
  bytes: copiedBytes,
  excluded: manifest.excluded.length,
  siteFiles: SITE_FILES.length + 1,
  downloads: Object.fromEntries(Object.entries(manifest.downloads).map(([k, v]) => [k, v.length])),
}, null, 2));

function ids(list, category) {
  return list.filter((f) => f.category === category).map((f) => f.path);
}

function walkCount(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) n += walkCount(full);
    else n += 1;
  }
  return n;
}

function readVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
    return raw.softwareVersion || raw.software || raw.version || "unknown";
  } catch {
    return "unknown";
  }
}

// 可选：构建结束后直接产出 dist.zip（Cloudflare Dashboard 支持上传 ZIP）
if (process.argv.includes("--zip")) {
  const zipPath = path.join(SITE, "dist.zip");
  fs.rmSync(zipPath, { force: true });
  const made = createZip(DIST, zipPath);
  const names = listZip(zipPath);
  const bad = names.filter((n) => n.includes("\\"));
  if (bad.length) throw new Error("ZIP 条目名包含反斜杠：" + bad.slice(0, 3).join(", "));
  const mustHave = ["index.html", "file-manifest.json", "assets/app.js", "assets/styles.css"];
  for (const rel of mustHave) {
    if (!names.includes(rel)) throw new Error("ZIP 缺少 " + rel);
  }
  console.log(JSON.stringify({ zip: path.relative(ROOT, zipPath), bytes: made.bytes, entries: made.entries, sample: names.slice(0, 4) }, null, 2));
}

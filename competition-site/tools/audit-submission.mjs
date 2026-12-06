#!/usr/bin/env node
/**
 * 审计 submission/：只读扫描，不修改任何文件。
 * 输出：competition-site/tools/submission-audit.json
 * 由 competition-site/build.mjs 复用同一套“可公开/排除”规则，避免两份真相。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SUB = path.join(ROOT, "submission");
const OUT = path.join(ROOT, "competition-site", "tools", "submission-audit.json");

export { SUB, ROOT };

const TEXT_EXT = new Set([".md", ".txt", ".html", ".css", ".js", ".json", ".yml", ".yaml", ".xml", ".csv", ".svg"]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const VIDEO_EXT = new Set([".mp4", ".webm", ".mov", ".m4v"]);
const DOC_EXT = new Set([".pdf", ".docx", ".pptx", ".xlsx"]);
const ARCHIVE_EXT = new Set([".zip"]);
const BINARY_EXT = new Set([".exe", ".msi"]);

const SENSITIVE_NAME = /(^\.env|\.env$|\.env\.|credentials?\.json$|api-token$|\.pem$|\.key$|id_rsa|cookies?\.json$|\.log$)/i;
const SENSITIVE_TEXT = [
  /\bsk-[A-Za-z0-9]{16,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{24,}/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /"(accessSecret|apiKey|api_key|password|token)"\s*:\s*"[^"]{12,}"/i,
];
const PLACEHOLDER = /(not-a-real|mock|fake|placeholder|example|sample|dummy|stage4|test-key|sk-xxx|xxxxxxxx|originalEnv|redacted)/i;

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push({ kind: "dir", rel: path.relative(base, full).split(path.sep).join("/") });
      walk(full, base, out);
    } else if (entry.isFile()) {
      out.push({ kind: "file", rel: path.relative(base, full).split(path.sep).join("/"), full });
    }
  }
  return out;
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function detectType(ext, buf) {
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b) return "zip";
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) return "pe";
  if (ext === ".png" && buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47) return "png";
  if (ext === ".md" || ext === ".txt") return "text";
  return ext.replace(".", "") || "unknown";
}

function previewKind(ext, type) {
  if (type === "pdf") return "pdf";
  if (type === "png" || IMAGE_EXT.has(ext)) return "image";
  if (VIDEO_EXT.has(ext)) return "video";
  if (ext === ".md") return "markdown";
  if (type === "zip") return "download";
  if (type === "pe") return "download";
  if (DOC_EXT.has(ext)) return "download";
  if (TEXT_EXT.has(ext)) return "text";
  return "download";
}

function zipSummary(file) {
  const script = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z=[System.IO.Compression.ZipFile]::OpenRead(${JSON.stringify(file)})
$n=$z.Entries.Count
$bad=0
foreach($e in $z.Entries){ if($e.Length -lt 0){$bad++} }
$z.Dispose()
"$n $bad"`;
  try {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" }).trim();
    const [entries, bad] = out.split(/\s+/).map(Number);
    return { entries, bad, readable: true };
  } catch (error) {
    return { entries: null, bad: null, readable: false, error: String(error.message || error).slice(0, 200) };
  }
}

export function scanSubmission() {
const entries = walk(SUB);
const dirs = entries.filter((e) => e.kind === "dir");
const files = [];
const hashes = new Map();

for (const entry of entries) {
  if (entry.kind !== "file") continue;
  const ext = path.extname(entry.rel).toLowerCase();
  const buf = fs.readFileSync(entry.full);
  const type = detectType(ext, buf);
  const digest = sha256(entry.full);
  if (hashes.has(digest)) hashes.get(digest).push(entry.rel);
  else hashes.set(digest, [entry.rel]);

  const flags = [];
  if (buf.length === 0) flags.push("empty");
  if (SENSITIVE_NAME.test(path.basename(entry.rel))) flags.push("sensitive_name");
  const printable = TEXT_EXT.has(ext) || ext === ".md";
  let secretHit = null;
  if (printable && buf.length <= 2_000_000) {
    const text = buf.toString("utf8");
    for (const re of SENSITIVE_TEXT) {
      const m = text.match(re);
      if (m) {
        secretHit = { pattern: String(re), sample: m[0].slice(0, 6) + "…", placeholder: PLACEHOLDER.test(m[0]) };
        break;
      }
    }
    if (secretHit && !secretHit.placeholder) flags.push("sensitive_text");
  }

  const item = {
    rel: entry.rel,
    name: path.basename(entry.rel),
    ext,
    type,
    bytes: buf.length,
    sha256: digest,
    preview: previewKind(ext, type),
    flags,
    secretHit,
  };
  if (ARCHIVE_EXT.has(ext)) item.zip = zipSummary(entry.full);
  if (type === "pe") item.exeHeader = buf.subarray(0, 2).toString("latin1") === "MZ";
  files.push(item);
}

const duplicates = [...hashes.entries()].filter(([, list]) => list.length > 1).map(([sha, list]) => ({ sha256: sha, files: list }));
const excluded = files.filter((f) => f.flags.some((x) => x === "sensitive_name" || x === "sensitive_text"));
const publicFiles = files.filter((f) => !excluded.includes(f));
const totalBytes = files.reduce((s, f) => s + f.bytes, 0);
const publicBytes = publicFiles.reduce((s, f) => s + f.bytes, 0);

const byCategory = {
  installer: publicFiles.filter((f) => f.ext === ".exe"),
  extensionZip: publicFiles.filter((f) => f.ext === ".zip" && /extension/i.test(f.name)),
  otherZip: publicFiles.filter((f) => f.ext === ".zip" && !/extension/i.test(f.name)),
  plan: publicFiles.filter((f) => /PRODUCT_PLAN|计划书/i.test(f.name)),
  pdf: publicFiles.filter((f) => f.ext === ".pdf"),
  markdown: publicFiles.filter((f) => f.ext === ".md"),
  images: publicFiles.filter((f) => IMAGE_EXT.has(f.ext)),
  video: publicFiles.filter((f) => VIDEO_EXT.has(f.ext)),
  docs: publicFiles.filter((f) => f.ext === ".docx" || f.ext === ".pptx"),
};

const result = {
  generatedAt: new Date().toISOString(),
  root: "submission",
  counts: { dirs: dirs.length, files: files.length, publicFiles: publicFiles.length, excluded: excluded.length, totalBytes, publicBytes },
  dirs: dirs.map((d) => d.rel),
  duplicates,
  excluded: excluded.map((f) => ({ rel: f.rel, flags: f.flags, risk: f.secretHit ? "疑似密钥/凭据文本" : "敏感文件名" })),
  categories: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, v.map((f) => f.rel)])),
  files,
};


  return result;
}

export function writeAuditReport(json = scanSubmission()) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(json, null, 2) + "\n", "utf8");
  return json;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const result = writeAuditReport();
  console.log(JSON.stringify({
    out: path.relative(ROOT, OUT),
    counts: result.counts,
    duplicates: result.duplicates.length,
    excluded: result.excluded,
    categories: Object.fromEntries(Object.entries(result.categories).map(([k, v]) => [k, v.length])),
    empty: result.files.filter((f) => f.flags.includes("empty")).map((f) => f.rel),
    zip: result.files.filter((f) => f.zip).map((f) => ({ rel: f.rel, ...f.zip })),
  }, null, 2));
}

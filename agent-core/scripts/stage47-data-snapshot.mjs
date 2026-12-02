/**
 * 阶段四十七：真实数据目录完整性快照 / 对比（只读）。
 * 用法：node scripts/stage47-data-snapshot.mjs baseline|diff
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA = path.join(ROOT, ".data");
const BASE = path.resolve(ROOT, "..", "tests", "stage45p1-data-baseline.json");
const CURRENT = path.resolve(ROOT, "..", "tests", "stage47-data-current.json");
const DIFF = path.resolve(ROOT, "..", "tests", "stage47-data-integrity-diff.json");
const SKIP = /\.data-p|node_modules/;

async function walk(dir, out = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (SKIP.test(full)) continue;
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function snapshot() {
  const files = await walk(DATA);
  const rows = [];
  for (const file of files) {
    const stat = await fs.stat(file);
    const hash = crypto.createHash("sha256").update(await fs.readFile(file)).digest("hex").slice(0, 16);
    rows.push({ path: path.relative(DATA, file).replaceAll("\\", "/"), size: stat.size, hash });
  }
  rows.sort((a, b) => a.path.localeCompare(b.path));
  return rows;
}

const mode = process.argv[2] || "snapshot";
const rows = await snapshot();
if (mode === "snapshot") {
  await fs.writeFile(CURRENT, JSON.stringify({ at: new Date().toISOString(), count: rows.length, rows }, null, 2));
  console.log(JSON.stringify({ count: rows.length, at: new Date().toISOString() }));
} else {
  const baseline = JSON.parse(await fs.readFile(BASE, "utf8"));
  const byPath = new Map(baseline.rows.map((row) => [row.path, row]));
  const now = new Map(rows.map((row) => [row.path, row]));
  const changed = [];
  const removed = [];
  const added = [];
  for (const [key, row] of now) {
    const old = byPath.get(key);
    if (!old) added.push(key);
    else if ((old.sha16 || old.hash) !== row.hash || old.size !== row.size) changed.push(key);
  }
  for (const key of byPath.keys()) if (!now.has(key)) removed.push(key);
  const result = {
    at: new Date().toISOString(),
    baselineCount: baseline.rows.length,
    currentCount: rows.length,
    changed,
    added,
    removed,
    addedBreakdown: added.reduce((acc, key) => {
      const top = key.startsWith("research-tasks/") ? "research-tasks" : key.split("/")[0];
      acc[top] = (acc[top] || 0) + 1;
      return acc;
    }, {}),
  };
  await fs.writeFile(DIFF, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
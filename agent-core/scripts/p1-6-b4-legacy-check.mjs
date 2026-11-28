/**
 * P1.6-B4 只读复核：历史任务里的 sourceStats 在统一字段下的读回效果。
 * 不写回任何任务文件，只统计映射结果与缺失项。
 */
import fs from "node:fs";
import path from "node:path";

import { normalizeSourceStats } from "../research/source-stats.js";

const dir = path.join(process.cwd(), ".data", "research-tasks");
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith(".json")) : [];

const rows = [];
for (const name of files) {
  const file = path.join(dir, name);
  let task = null;
  try {
    task = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    rows.push({ file: name, readable: false });
    continue;
  }
  const raw = task?.sourceStats || null;
  const normalized = normalizeSourceStats(raw);
  const legacyKeys = raw ? Object.keys(raw).filter((key) => ["searchTotal", "webSearches", "zhihuSearches", "webFailed", "rawResults", "addedSources"].includes(key)) : [];
  rows.push({
    file: name,
    taskId: task?.taskId || null,
    readable: true,
    hasStats: Boolean(raw),
    legacyKeys,
    normalized,
    missingKeys: normalized ? Object.entries(normalized).filter(([key, value]) => value === null && key !== "version").map(([key]) => key) : [],
  });
}

const summary = {
  total: rows.length,
  unreadable: rows.filter((row) => !row.readable).length,
  withStats: rows.filter((row) => row.hasStats).length,
  withoutStats: rows.filter((row) => row.readable && !row.hasStats).length,
  upgradedFromLegacy: rows.filter((row) => row.legacyKeys?.length).length,
  rows,
};

fs.writeFileSync("../tests/p1-6-b4-legacy.json", JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify({
  total: summary.total,
  withStats: summary.withStats,
  withoutStats: summary.withoutStats,
  upgradedFromLegacy: summary.upgradedFromLegacy,
  samples: rows.filter((row) => row.hasStats).slice(0, 3).map((row) => ({
    taskId: row.taskId,
    legacyKeys: row.legacyKeys,
    total: row.normalized?.totalSearchCount,
    web: row.normalized?.webSearchCount,
    zhihu: row.normalized?.zhihuSearchCount,
    failed: row.normalized?.failedSearchCount,
    missingKeys: row.missingKeys,
  })),
}, null, 2) + "\n");
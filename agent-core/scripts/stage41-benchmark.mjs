#!/usr/bin/env node
/**
 * Stage 41 评估基准（只读）。
 *
 * 三组标注集 + 一份真实生产快照：
 *  - sources   ：来源分类准确率（annotated reference set）
 *  - citations ：引用验证判定与理由（走真实 evidence-verify）
 *  - relations ：观点关系分类（走真实 relations.js）
 *  - production：agent-core/.data 中真实任务的全量指标（含分母）
 *
 * 用法：node scripts/stage41-benchmark.mjs [--label=pre|post]
 * 输出：tests/stage41-benchmark-<label>.json（默认 latest）
 */
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { classifySourceType, SOURCE_TYPES } from "../exploration/sources.js";
import { verifyEvidence } from "../research/evidence-verify.js";
import { classifyPair } from "../exploration/relations.js";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const fixturesDir = path.join(root, "test", "fixtures", "stage41");
const dataDir = path.join(root, ".data", "research-tasks");
const labelArg = process.argv.find((arg) => arg.startsWith("--label="));
const label = labelArg ? labelArg.slice("--label=".length) : "latest";

const PRIMARY_TYPES = new Set(["primary", "official", "documentation", "academic"]);

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

function ratio(numerator, denominator) {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * 1000) / 1000;
}

async function gitHead() {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--short", "HEAD"], { cwd: path.resolve(root, "..") });
    return stdout.trim();
  } catch {
    return null;
  }
}

// ---------- 1. 来源分类 ----------
async function runSources(fixtures) {
  const rows = [];
  for (const sample of fixtures.samples) {
    const actual = classifySourceType({
      url: sample.url,
      provider: sample.provider,
      contentType: sample.contentType,
    });
    const expected = sample.labels.sourceType;
    rows.push({
      id: sample.id,
      url: sample.url,
      expected,
      actual,
      ok: actual === expected,
      expectedAuthority: sample.labels.authority,
      actualPrimary: PRIMARY_TYPES.has(actual),
    });
  }
  const total = rows.length;
  const correct = rows.filter((row) => row.ok).length;
  const typed = rows.filter((row) => row.actual !== "unknown").length;
  const primaryActual = rows.filter((row) => row.actualPrimary).length;
  const primaryExpected = rows.filter((row) => PRIMARY_TYPES.has(row.expected)).length;
  const perClass = {};
  for (const type of SOURCE_TYPES) {
    const subset = rows.filter((row) => row.expected === type);
    if (!subset.length) continue;
    perClass[type] = {
      support: subset.length,
      correct: subset.filter((row) => row.ok).length,
      accuracy: ratio(subset.filter((row) => row.ok).length, subset.length),
    };
  }
  return {
    suite: "sources",
    total,
    correct,
    accuracy: ratio(correct, total),
    coverage: ratio(typed, total),
    primaryActual,
    primaryExpected,
    primaryPrecision: ratio(rows.filter((row) => row.actualPrimary && PRIMARY_TYPES.has(row.expected)).length, primaryActual),
    primaryRecall: ratio(rows.filter((row) => row.actualPrimary && PRIMARY_TYPES.has(row.expected)).length, primaryExpected),
    perClass,
    failures: rows.filter((row) => !row.ok),
  };
}

// ---------- 2. 引用验证 ----------
function buildCitationContext(sample) {
  const sourcesById = new Map();
  const bodies = new Map();
  const multi = sample.multiSourceBodies || {};
  const cacheMissingFor = new Set(sample.cacheMissingFor || []);
  const missingIds = new Set(sample.missingIds || []);
  for (const id of sample.sourceIds || []) {
    if (missingIds.has(id)) continue;
    const ref = `ref_${id}`;
    sourcesById.set(id, {
      id,
      url: `https://example.test/${id}`,
      title: id,
      contentRef: ref,
      contentStatus: "FULL_TEXT",
    });
    if (cacheMissingFor.has(id)) continue;
    const body = multi[id] !== undefined ? multi[id] : sample.body;
    if (body) bodies.set(ref, { content: body });
  }
  // 只有一个来源、且标记 cacheMissing 的场景：正文不可读
  if (sample.cacheMissing && Object.keys(multi).length === 0) {
    bodies.clear();
  }
  const contentStore = {
    get: async (ref) => (bodies.has(ref) ? { content: bodies.get(ref).content } : null),
  };
  return { sourcesById, contentStore };
}

async function runCitations(fixtures) {
  const rows = [];
  for (const sample of fixtures.samples) {
    const { sourcesById, contentStore } = buildCitationContext(sample);
    const record = await verifyEvidence({
      sourceIds: sample.sourceIds,
      excerpt: sample.excerpt,
      sourcesById,
      contentStore,
      verifiedAt: "2026-01-01T00:00:00.000Z",
    });
    const expected = sample.expected;
    const statusOk = record.verificationStatus === expected.verificationStatus;
    const reasonOk = record.verificationReason === expected.verificationReason;
    const modeOk = !expected.matchMode || record.matchMode === expected.matchMode;
    const extractionOk = !expected.extractionStatus || record.extractionStatus === expected.extractionStatus;
    rows.push({
      id: sample.id,
      expected: expected.verificationReason,
      actual: record.verificationReason,
      status: record.verificationStatus,
      ok: statusOk && reasonOk && modeOk && extractionOk,
      detail: { matchMode: record.matchMode, extractionStatus: record.extractionStatus },
    });
  }
  const total = rows.length;
  const correct = rows.filter((row) => row.ok).length;
  const verifiedRows = rows.filter((row) => row.expected === "exact_excerpt");
  const mismatchRows = rows.filter((row) => row.expected === "excerpt_mismatch");
  const blockedRows = rows.filter((row) => ["missing_excerpt", "content_unavailable", "source_missing", "missing_evidence"].includes(row.expected));
  return {
    suite: "citations",
    total,
    correct,
    accuracy: ratio(correct, total),
    verifiedRecall: ratio(verifiedRows.filter((row) => row.ok).length, verifiedRows.length),
    mismatchRecall: ratio(mismatchRows.filter((row) => row.ok).length, mismatchRows.length),
    blockedRecall: ratio(blockedRows.filter((row) => row.ok).length, blockedRows.length),
    counts: {
      verified: verifiedRows.length,
      mismatch: mismatchRows.length,
      blocked: blockedRows.length,
    },
    failures: rows.filter((row) => !row.ok),
  };
}

// ---------- 3. 观点关系 ----------
async function runRelations(fixtures) {
  const rows = [];
  for (const sample of fixtures.samples) {
    const relation = classifyPair(sample.left, sample.right);
    const actual = relation?.type || "none";
    rows.push({ id: sample.id, expected: sample.expected.type, actual, ok: actual === sample.expected.type });
  }
  const total = rows.length;
  const correct = rows.filter((row) => row.ok).length;
  const perClass = {};
  for (const type of ["conflicts", "different_scope", "different_premises", "supplements", "unrelated"]) {
    const subset = rows.filter((row) => row.expected === type);
    if (!subset.length) continue;
    perClass[type] = {
      support: subset.length,
      correct: subset.filter((row) => row.ok).length,
      recall: ratio(subset.filter((row) => row.ok).length, subset.length),
    };
  }
  return {
    suite: "relations",
    total,
    correct,
    accuracy: ratio(correct, total),
    perClass,
    failures: rows.filter((row) => !row.ok),
  };
}

// ---------- 4. 生产快照 ----------
async function runProduction() {
  let files = [];
  try {
    files = (await readdir(dataDir)).filter((name) => name.endsWith(".json"));
  } catch {
    return { suite: "production", available: false, reason: "没有本地任务目录" };
  }
  const sources = [];
  const citations = { checked: 0, verified: 0, missing_excerpt: 0, excerpt_mismatch: 0, content_unavailable: 0, unsupported_content_type: 0, summary_only_source: 0, source_missing: 0 };
  const evidence = { total: 0, verified: 0, unverified: 0 };
  const adaptive = { tasks: 0, rounds: 0, positive: 0, zero: 0, negative: 0, newSources: 0, newEvidence: 0, resolvedGaps: 0, stopReasons: {} };
  const tasks = [];
  for (const name of files.sort()) {
    let task;
    try {
      task = await readJson(path.join(dataDir, name));
    } catch {
      continue;
    }
    tasks.push(task.taskId);
    for (const source of task.sources || []) {
      sources.push({
        sourceType: source.sourceType || "",
        contentStatus: source.contentStatus || "",
        pageKind: source.pageKind || "",
        sourceProvider: source.sourceProvider || "",
      });
    }
    const report = task.report || task.currentReport || null;
    for (const check of report?.references || []) {
      citations.checked += 1;
      const reason = check.verificationReason || "unknown";
      if (Object.hasOwn(citations, reason)) citations[reason] += 1;
      if (check.verificationStatus === "verified") citations.verified += 1;
    }
    for (const item of task.evidenceChain || []) {
      evidence.total += 1;
      if (item.verificationStatus === "verified") evidence.verified += 1;
      else evidence.unverified += 1;
    }
    const rounds = Array.isArray(task.adaptiveRounds) ? task.adaptiveRounds : [];
    if (rounds.length) {
      adaptive.tasks += 1;
      adaptive.rounds += rounds.length;
      for (const round of rounds) {
        const delta = Number(round?.qualityDelta?.score);
        if (Number.isFinite(delta)) {
          if (delta > 0) adaptive.positive += 1;
          else if (delta < 0) adaptive.negative += 1;
          else adaptive.zero += 1;
        }
        adaptive.newSources += Number(round?.newSources) || 0;
        adaptive.newEvidence += Number(round?.newEvidence) || 0;
        adaptive.resolvedGaps += Array.isArray(round?.resolvedGapIds) ? round.resolvedGapIds.length : 0;
        const reason = String(round?.adaptiveStopReason || round?.stopReason || "unknown");
        adaptive.stopReasons[reason] = (adaptive.stopReasons[reason] || 0) + 1;
      }
    }
  }
  const typed = sources.filter((source) => source.sourceType).length;
  const primary = sources.filter((source) => PRIMARY_TYPES.has(source.sourceType)).length;
  const fullText = sources.filter((source) => source.contentStatus === "FULL_TEXT").length;
  const homepage = sources.filter((source) => source.pageKind === "homepage").length;
  return {
    suite: "production",
    available: true,
    tasks: tasks.length,
    sources: {
      total: sources.length,
      typed,
      typedCoverage: ratio(typed, sources.length),
      primary,
      primaryShareOfAll: ratio(primary, sources.length),
      primaryShareOfTyped: ratio(primary, typed),
      fullText,
      homepage,
      byType: sources.reduce((acc, source) => {
        const key = source.sourceType || "untyped";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
    },
    citations: {
      ...citations,
      verifiedRate: ratio(citations.verified, citations.checked),
      missingRate: ratio(citations.missing_excerpt, citations.checked),
      mismatchRate: ratio(citations.excerpt_mismatch, citations.checked),
      unsupportedRate: ratio(citations.unsupported_content_type, citations.checked),
    },
    evidence: {
      ...evidence,
      verifiedRate: ratio(evidence.verified, evidence.total),
    },
    adaptive: {
      ...adaptive,
      positiveRate: ratio(adaptive.positive, adaptive.rounds),
      tasksWithRounds: adaptive.tasks,
    },
  };
}

const [sourceFixtures, citationFixtures, relationFixtures] = await Promise.all([
  readJson(path.join(fixturesDir, "sources.json")),
  readJson(path.join(fixturesDir, "citations.json")),
  readJson(path.join(fixturesDir, "relations.json")),
]);

const sources = await runSources(sourceFixtures);
const citations = await runCitations(citationFixtures);
const relations = await runRelations(relationFixtures);
const production = await runProduction();

const result = {
  version: "stage41-benchmark-1.0",
  label,
  generatedAt: new Date().toISOString(),
  gitHead: await gitHead(),
  suites: { sources, citations, relations },
  production,
  notes: [
    "sources/citations/relations 为人工标注的参考集，正文为人工撰写片段，不能替代真实抓取质量评估。",
    "production 直接来自 agent-core/.data 的真实任务，缺失字段按 unavailable 处理，不用 0 冒充。",
    "分母：sources 以样本数、citations 以引用条数、relations 以观点对数、production 以任务/来源/引用条数为准。",
  ],
};

await mkdir(path.join(root, "..", "tests"), { recursive: true });
const outFile = path.join(root, "..", "tests", `stage41-benchmark-${label}.json`);
await writeFile(outFile, JSON.stringify(result, null, 2), "utf8");

const line = (name, value) => `  ${name.padEnd(22, " ")} ${value}`;
console.log("Stage 41 benchmark (" + label + ") head=" + (result.gitHead || "unknown"));
console.log(line("sources accuracy", `${sources.correct}/${sources.total} = ${sources.accuracy}`));
console.log(line("sources typed coverage", sources.coverage));
console.log(line("primary precision/recall", `${sources.primaryPrecision} / ${sources.primaryRecall}`));
console.log(line("citations accuracy", `${citations.correct}/${citations.total} = ${citations.accuracy}`));
console.log(line("relations accuracy", `${relations.correct}/${relations.total} = ${relations.accuracy}`));
console.log(line("production tasks", production.tasks ?? "unavailable"));
if (production.available) {
  console.log(line("sources primary", `${production.sources.primary}/${production.sources.total} = ${production.sources.primaryShareOfAll}`));
  console.log(line("citations verified", `${production.citations.verified}/${production.citations.checked} = ${production.citations.verifiedRate}`));
  console.log(line("adaptive positive", `${production.adaptive.positive}/${production.adaptive.rounds}`));
}
console.log("  report -> " + path.relative(path.resolve(root, ".."), outFile));

if (!sources || !citations || !relations) process.exitCode = 1;
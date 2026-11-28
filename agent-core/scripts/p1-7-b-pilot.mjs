/**
 * P1.7-B 试运行驱动（14 次：7 主题 × A/B 各 1 次）。
 *
 * 用法：
 *   node scripts/p1-7-b-pilot.mjs                 # 跑计划内（或缺失的）主题
 *   P17B_TOPICS=B2,B3 node scripts/p1-7-b-pilot.mjs
 *   P17B_GATE_ONLY=1 node scripts/p1-7-b-pilot.mjs  # 只按已有运行记录重算闸门
 *
 * 闸门读取 runs/<experimentId>.json 的完整记录（而不是子进程打印的摘要），
 * 检查：冻结参数、工具预算、轮次、历史任务与知识库未被修改。
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const REPO_ROOT = path.resolve(process.cwd(), "..");
const EXP_ROOT = path.join(REPO_ROOT, "docs", "stage40-p1-7-b");
const RUNS_DIR = path.join(EXP_ROOT, "runs");
const DATA_TASKS = path.join(REPO_ROOT, "agent-core", ".data", "research-tasks");
const KB_STATE = path.join(REPO_ROOT, "agent-core", ".data", "knowledge-base", "state.json");

const SEED = process.env.P17B_SEED || "20261128";
const ALL_TOPICS = ["B1", "B2", "B3", "B4", "B5", "B6", "B7"];
const REQUESTED = (process.env.P17B_TOPICS || "")
  .split(",")
  .map((item) => item.trim().toUpperCase())
  .filter((item) => ALL_TOPICS.includes(item));
const TOPICS = REQUESTED.length ? REQUESTED : ALL_TOPICS;
const GATE_ONLY = process.env.P17B_GATE_ONLY === "1";

function orderFor(topic, seed) {
  const hash = createHash("sha256").update(`${seed}:${topic}`).digest("hex");
  const first = parseInt(hash.slice(0, 2), 16) % 2 === 0 ? "A" : "B";
  return first === "A" ? ["A", "B"] : ["B", "A"];
}

function dirSignature(dir) {
  if (!fs.existsSync(dir)) return { files: 0, hash: "missing" };
  const entries = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
  const hash = createHash("sha256");
  for (const name of entries) {
    hash.update(name);
    hash.update(fs.readFileSync(path.join(dir, name)));
  }
  return { files: entries.length, hash: hash.digest("hex").slice(0, 32) };
}

function fileSig(file) {
  if (!fs.existsSync(file)) return "missing";
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 32);
}

function loadRecord(experimentId) {
  const file = path.join(RUNS_DIR, `${experimentId}.json`);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function recordsFor(topic) {
  if (!fs.existsSync(RUNS_DIR)) return [];
  const prefix = "-" + topic + "-";
  return fs
    .readdirSync(RUNS_DIR)
    .filter((name) => name.includes(prefix) && name.endsWith(".json"))
    .map((name) => JSON.parse(fs.readFileSync(path.join(RUNS_DIR, name), "utf8")))
    .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}

function evaluateGate(topic, records, before) {
  const failures = [];
  const warnings = [];
  if (records.length !== 2) failures.push(`期望 2 次运行，实际 ${records.length}`);
  const arms = new Set(records.map((row) => row.arm));
  if (!arms.has("A") || !arms.has("B")) failures.push("A/B 两组未齐全");

  for (const record of records) {
    const frozen = record.codeVersions?.frozen || {};
    if (Number(frozen.maxSources) !== 6) failures.push(`${record.experimentId}: maxSources=${frozen.maxSources}`);
    if (Number(frozen.maxToolCalls) !== 32) failures.push(`${record.experimentId}: maxToolCalls=${frozen.maxToolCalls}`);
    if (Number(frozen.maxTaskMs) !== 600000) failures.push(`${record.experimentId}: maxTaskMs=${frozen.maxTaskMs}`);
    if (Number(record.G_cost?.toolCalls || 0) > 32) failures.push(`${record.experimentId}: toolCalls=${record.G_cost.toolCalls} 超预算`);
    const rounds = Number(record.E_adaptive?.roundCount || 0);
    if (rounds > 3) failures.push(`${record.experimentId}: 自适应 ${rounds} 轮超 3`);
    if (record.arm === "A" && rounds !== 0) failures.push(`${record.experimentId}: A 组出现自适应轮次`);
    if (record.arm === "B" && records.length === 2 && !records.some((peer) => peer.arm === "A")) failures.push("缺少 A 组对照");
    if (record.F_reportQuality?.localFallback) warnings.push(`${record.experimentId}: 使用本地兜底报告`);
    if (Number(record.G_cost?.durationMs || 0) > 600000 + 120000) warnings.push(`${record.experimentId}: 运行时长超出预算窗口`);
    if (record.executionStatus && record.executionStatus !== "completed") warnings.push(`${record.experimentId}: executionStatus=${record.executionStatus}`);
  }

  const afterTasks = dirSignature(DATA_TASKS);
  if (afterTasks.hash !== before.tasks.hash) failures.push("历史研究任务目录发生变化");
  if (fileSig(KB_STATE) !== before.kb) failures.push("知识库 state.json 发生变化");

  return {
    topic,
    status: failures.length ? "FAIL" : "PASS",
    failures,
    warnings,
    order: records.map((row) => row.arm),
    runs: records.map((record) => ({
      arm: record.arm,
      experimentId: record.experimentId,
      taskId: record.taskId,
      status: record.status,
      completion: record.completion,
      sources: record.A_sourceQuality?.totalSources ?? null,
      primarySources: record.A_sourceQuality?.primarySources ?? null,
      fullText: record.A_sourceQuality?.fullTextSources ?? null,
      relevanceCoverage: record.A_sourceQuality?.relevanceCoverage ?? null,
      citationChecked: record.C_citationQuality?.totalCitations ?? null,
      citationVerified: record.C_citationQuality?.verified ?? null,
      rounds: record.E_adaptive?.roundCount ?? 0,
      positiveRounds: record.E_adaptive?.positiveRounds ?? 0,
      qualityV3: record.F_reportQuality?.v3Score ?? null,
      grade: record.F_reportQuality?.v3Grade ?? null,
      durationMs: record.G_cost?.durationMs ?? null,
      toolCalls: record.G_cost?.toolCalls ?? null,
      localFallback: record.F_reportQuality?.localFallback ?? null,
    })),
    checkedAt: new Date().toISOString(),
  };
}

async function main() {
  fs.mkdirSync(EXP_ROOT, { recursive: true });
  fs.mkdirSync(RUNS_DIR, { recursive: true });
  fs.mkdirSync(path.join(EXP_ROOT, "logs"), { recursive: true });

  const before = { tasks: dirSignature(DATA_TASKS), kb: fileSig(KB_STATE) };

  if (GATE_ONLY) {
    const summary = TOPICS.map((topic) => {
      const gate = evaluateGate(topic, recordsFor(topic), before);
      fs.writeFileSync(path.join(EXP_ROOT, `gate-${topic}.json`), JSON.stringify(gate, null, 2), "utf8");
      process.stderr.write(`[gate] ${topic} -> ${gate.status} ${gate.failures.join("; ")}\n`);
      return { topic, gate: gate.status, failures: gate.failures };
    });
    process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    return;
  }

  const summary = [];
  for (const topic of TOPICS) {
    const existing = recordsFor(topic);
    if (existing.length >= 2 && process.env.P17B_FORCE !== "1") {
      const gate = evaluateGate(topic, existing, before);
      fs.writeFileSync(path.join(EXP_ROOT, `gate-${topic}.json`), JSON.stringify(gate, null, 2), "utf8");
      summary.push({ topic, order: gate.order, gate: gate.status, reused: true });
      process.stderr.write(`[pilot] ${topic} 已存在 2 次运行，复用并按闸门复查 -> ${gate.status}\n`);
      if (gate.status !== "PASS") break;
      continue;
    }

    const order = orderFor(topic, SEED);
    for (const arm of order) {
      const logFile = path.join(EXP_ROOT, "logs", `${topic}-${arm}.log`);
      let summaryRow = null;
      let error = null;
      try {
        const { stdout } = await run(
          process.execPath,
          ["scripts/p1-7-b-run.mjs", `--topic=${topic}`, `--arm=${arm}`, "--repeat=1"],
          { cwd: process.cwd(), timeout: 900000, maxBuffer: 8 * 1024 * 1024 },
        );
        fs.writeFileSync(logFile, stdout, "utf8");
        const start = stdout.lastIndexOf("\n{");
        summaryRow = JSON.parse(start >= 0 ? stdout.slice(start + 1) : stdout);
      } catch (runError) {
        error = { message: String(runError?.message || runError).slice(0, 400) };
        fs.writeFileSync(logFile, `${String(runError?.stdout || "")}\n${String(runError?.stderr || "")}`, "utf8");
      }
      process.stderr.write(`[pilot] ${topic} ${arm} -> ${summaryRow ? summaryRow.status : "ERROR"} ${error ? error.message : ""}\n`);
    }

    const records = recordsFor(topic);
    const gate = evaluateGate(topic, records, before);
    fs.writeFileSync(path.join(EXP_ROOT, `gate-${topic}.json`), JSON.stringify(gate, null, 2), "utf8");
    summary.push({ topic, order: gate.order, gate: gate.status, failures: gate.failures });
    if (gate.status !== "PASS") {
      process.stderr.write(`[pilot] 闸门未通过（${topic}）：${gate.failures.join("; ")}\n`);
      break;
    }
  }

  const after = { tasks: dirSignature(DATA_TASKS), kb: fileSig(KB_STATE) };
  fs.writeFileSync(
    path.join(EXP_ROOT, "pilot-summary.json"),
    JSON.stringify({ seed: SEED, finishedAt: new Date().toISOString(), before, after, summary }, null, 2),
    "utf8",
  );
  process.stdout.write(JSON.stringify({ seed: SEED, ran: summary.length, summary }, null, 2) + "\n");
}

main().catch((error) => {
  process.stderr.write(`[fatal] ${error?.stack || error}\n`);
  process.exitCode = 1;
});
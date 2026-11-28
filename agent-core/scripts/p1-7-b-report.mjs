/**
 * P1.7-B 试运行汇总：把 runs/*.json 汇总成 markdown 表格，便于撰写试运行报告。
 * 只读；不修改任何运行记录。
 *
 * 用法：node scripts/p1-7-b-report.mjs
 */
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const EXP_ROOT = path.join(REPO_ROOT, "docs", "stage40-p1-7-b");
const RUNS_DIR = path.join(EXP_ROOT, "runs");

function pct(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  return (Number(value) * 100).toFixed(0) + "%";
}

function num(value) {
  if (value === null || value === undefined) return "—";
  return String(value);
}

function loadRuns() {
  if (!fs.existsSync(RUNS_DIR)) return [];
  return fs
    .readdirSync(RUNS_DIR)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(fs.readFileSync(path.join(RUNS_DIR, name), "utf8")))
    .sort((a, b) => `${a.benchmarkId}${a.arm}`.localeCompare(`${b.benchmarkId}${b.arm}`));
}

function main() {
  const runs = loadRuns();
  const topics = [...new Set(runs.map((row) => row.benchmarkId))].sort();
  const lines = [];

  lines.push("# P1.7-B 试运行数据汇总", "");
  lines.push(`- 生成时间：${new Date().toISOString()}`);
  lines.push(`- 有效运行记录：${runs.length} 条（runs/；runs-invalid/ 不计入）`);
  lines.push("");

  lines.push("## 1. 每次运行概况", "");
  lines.push("| 主题 | 组 | experimentId | taskId | 状态 | completion | 时长(s) | 工具调用 | 报告来源 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const run of runs) {
    lines.push(
      `| ${run.benchmarkId} | ${run.arm} | ${run.experimentId} | ${run.taskId} | ${num(run.status)} | ${num(run.completion)} | ${Math.round((run.G_cost?.durationMs || 0) / 1000)} | ${num(run.G_cost?.toolCalls)} | ${run.F_reportQuality?.localFallback ? "本地兜底" : num(run.F_reportQuality?.generationMethod || "模型")} |`,
    );
  }
  lines.push("");

  lines.push("## 2. A/B 对照（来源与证据）", "");
  lines.push("| 主题 | 组 | 来源数 | 一手比例 | 全文数 | 相关覆盖 | 可证据分析 | 证据数 | 证据可验证率 | 引用 checked | 引用 verified | 引用率 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const run of runs) {
    const a = run.A_sourceQuality || {};
    const b = run.B_evidenceQuality || {};
    const c = run.C_citationQuality || {};
    lines.push(
      `| ${run.benchmarkId} | ${run.arm} | ${num(a.totalSources)} | ${pct(a.primaryRatio)} | ${num(a.fullTextSources)} | ${pct(a.relevanceCoverage)} | ${num(a.eligibleSources)} | ${num(b.totalEvidence)} | ${pct(b.verifiedRatio)} | ${num(c.checked)} | ${num(c.verified)} | ${pct(c.verifiedRate)} |`,
    );
  }
  lines.push("");

  lines.push("## 3. A/B 对照（观点与报告）", "");
  lines.push("| 主题 | 组 | 观点 | 有证据观点 | claimId 覆盖 | 论据 | 风险 | 对立对 | 关系 | 章节 | 追溯支撑率 | V3 | 等级 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const run of runs) {
    const d = run.D_viewpointQuality || {};
    const f = run.F_reportQuality || {};
    lines.push(
      `| ${run.benchmarkId} | ${run.arm} | ${num(d.viewpoints)} | ${num(d.viewpointsWithEvidence)} | ${pct(d.claimIdCoverage)} | ${num(d.argumentCount)} | ${num(d.riskCount)} | ${num(d.opposingPairs)} | ${num(d.relationCount)} | ${num(f.sectionsPresent)}/${num(f.sectionsTotal)} | ${pct(f.traceSupportRate)} | ${num(f.qualityV3)} | ${num(f.qualityV3Grade)} |`,
    );
  }
  lines.push("");

  lines.push("## 4. 自适应增益（B 组）", "");
  lines.push("| 主题 | 组 | 轮次 | 正向轮次 | 新增来源 | 新增证据 | 消解缺口 | 质量变化合计 | 停止原因 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const run of runs) {
    const e = run.E_adaptive || {};
    const stop = (e.rounds || [])
      .map((round) => round.decision?.reason || round.stopReason || "—")
      .join(" / ") || "—";
    lines.push(
      `| ${run.benchmarkId} | ${run.arm} | ${num(e.roundCount)} | ${num(e.positiveRounds)} | ${num(e.newSourcesSum)} | ${num(e.newEvidenceSum)} | ${num(e.resolvedGapSum)} | ${num(e.qualityDeltaSum)} | ${stop} |`,
    );
  }
  lines.push("");

  lines.push("## 5. 分组均值（任务级，仅描述）", "");
  lines.push("| 指标 | A 组均值 | B 组均值 | 差值(B-A) |");
  lines.push("| --- | --- | --- | --- |");
  const mean = (rows, pick) => {
    const values = rows.map(pick).filter((value) => value !== null && value !== undefined && !Number.isNaN(Number(value)));
    if (!values.length) return null;
    return values.reduce((sum, value) => sum + Number(value), 0) / values.length;
  };
  const fmt = (value) => (value === null ? "—" : value.toFixed(3));
  const metrics = [
    ["来源数", (run) => run.A_sourceQuality?.totalSources],
    ["一手比例", (run) => run.A_sourceQuality?.primaryRatio],
    ["全文来源数", (run) => run.A_sourceQuality?.fullTextSources],
    ["相关覆盖率", (run) => run.A_sourceQuality?.relevanceCoverage],
    ["证据可验证率", (run) => run.B_evidenceQuality?.verifiedRatio],
    ["引用可验证率", (run) => run.C_citationQuality?.verifiedRate],
    ["引用缺失率", (run) => run.C_citationQuality?.missingRate],
    ["观点数", (run) => run.D_viewpointQuality?.viewpoints],
    ["对立对", (run) => run.D_viewpointQuality?.opposingPairs],
    ["章节完整度", (run) => run.F_reportQuality?.sectionCoverage],
    ["追溯支撑率", (run) => run.F_reportQuality?.traceSupportRate],
    ["V3 分数", (run) => run.F_reportQuality?.qualityV3],
    ["时长(ms)", (run) => run.G_cost?.durationMs],
    ["工具调用", (run) => run.G_cost?.toolCalls],
  ];
  for (const [label, pick] of metrics) {
    const a = mean(runs.filter((run) => run.arm === "A"), pick);
    const b = mean(runs.filter((run) => run.arm === "B"), pick);
    lines.push(`| ${label} | ${fmt(a)} | ${fmt(b)} | ${a !== null && b !== null ? (b - a).toFixed(3) : "—"} |`);
  }
  lines.push("");
  lines.push(`> 仅 ${topics.length} 个主题、每主题 1 次配对，均值只用于描述本次试运行，不能作为统计推断。`);
  lines.push("");

  const output = path.join(EXP_ROOT, "summary-tables.md");
  fs.writeFileSync(output, lines.join("\n"), "utf8");
  process.stdout.write(output + "\n");
}

main();
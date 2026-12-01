/**
 * 阶段四十五 P1：把真实研究任务的执行记录映射成 12 步竞赛演示证据。
 * 只读取真实任务 JSON（不触发模型、不修改任务），输出 tests/stage45p1-real-demo.json
 * 用法：node agent-core/scripts/stage45p1-demo-report.mjs <task.json 路径>
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..", "..");
const taskPath = process.argv[2];
if (!taskPath || !fs.existsSync(taskPath)) {
  console.error("用法：node agent-core/scripts/stage45p1-demo-report.mjs <task.json>");
  process.exit(1);
}

const task = JSON.parse(fs.readFileSync(taskPath, "utf8"));
// explorationPlan 既可能是数组（当前实现），也可能包一层 {steps:[]}（历史任务）。
function planSteps(value) {
  const plan = value?.explorationPlan;
  if (Array.isArray(plan)) return plan;
  return Array.isArray(plan?.steps) ? plan.steps : [];
}
const report = task.report || {};
const sections = Array.isArray(report.sections) ? report.sections : Array.isArray(report.sections?.sections) ? report.sections.sections : [];
const sources = Array.isArray(task.sources) ? task.sources : [];
const analyses = Object.values(task.sourceAnalyses || {});
const viewpoints = analyses.reduce((sum, item) => sum + (Array.isArray(item?.viewpoints) ? item.viewpoints.length : 0), 0);
const evidence = Array.isArray(task.evidenceChain) ? task.evidenceChain : [];
const verifiedEvidence = evidence.filter((item) => item.verificationStatus === "verified").length;
const searches = Array.isArray(task.searchAttempts) ? task.searchAttempts : [];
const byProvider = (name) => searches.filter((item) => item.provider === name);
const failed = searches.filter((item) => item.status === "failed" || item.error);
const checks = report.citationChecks || {};
const contentStatus = sources.reduce((acc, item) => {
  const key = item.contentStatus || "UNKNOWN";
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const independentUrls = new Set(sources.map((item) => item.url).filter(Boolean));
const timeline = (task.steps || []).filter((step) => step.started_at || step.finished_at);

function step(id, title, ok, evidenceText, data) {
  return { id, title, status: ok ? "PASS" : "FAIL", evidence: evidenceText, data };
}

const steps = [
  step(1, "用户提出研究问题", Boolean(task.originalQuery), task.originalQuery || "", { title: task.title }),
  step(
    2,
    "Agent 理解任务",
    (task.subQuestions?.length || 0) > 0 && Boolean(task.decomposition),
    `拆解 ${task.subQuestions?.length || 0} 个子问题、${task.directions?.length || 0} 个方向（${task.decomposition?.source || "n/a"}）`,
    { subQuestions: task.subQuestions?.length || 0, directions: task.directions?.length || 0 }
  ),
  step(
    3,
    "制定研究计划",
    planSteps(task).length > 0,
    `${planSteps(task).length} 个计划步骤，确认模式 ${task.planMeta?.confirmationMode || task.confirmationMode || "n/a"}`,
    { steps: planSteps(task).length }
  ),
  step(
    4,
    "执行真实搜索",
    searches.length > 0,
    `共 ${searches.length} 次检索：知乎 ${byProvider("zhihu").length}、Web ${byProvider("web").length}，失败 ${failed.length}`,
    { zhihu: byProvider("zhihu").length, web: byProvider("web").length, failed: failed.length }
  ),
  step(
    5,
    "获取真实来源",
    sources.length > 0,
    `${sources.length} 个来源、${independentUrls.size} 个独立 URL；正文状态 ${JSON.stringify(contentStatus)}`,
    { sources: sources.length, independentUrls: independentUrls.size, contentStatus }
  ),
  step(
    6,
    "分析观点",
    analyses.length > 0,
    `逐篇分析 ${analyses.length} 篇，提取观点 ${viewpoints} 条`,
    { analyses: analyses.length, viewpoints }
  ),
  step(
    7,
    "提取证据",
    evidence.length > 0,
    `证据 ${evidence.length} 条，其中逐字可核实 ${verifiedEvidence} 条`,
    { evidence: evidence.length, verified: verifiedEvidence }
  ),
  step(
    8,
    "识别知识缺口",
    Array.isArray(task.gaps),
    `识别知识缺口 ${task.gaps?.length || 0} 个`,
    { gaps: task.gaps?.length || 0 }
  ),
  step(
    9,
    "必要时进一步研究",
    Array.isArray(task.adaptiveRounds),
    `自适应轮次 ${task.adaptiveRounds?.length || 0} 轮，停止原因 ${task.adaptiveStopReason || task.stopReason || "n/a"}`,
    { rounds: task.adaptiveRounds?.length || 0 }
  ),
  step(
    10,
    "生成结构化报告",
    sections.length > 0 && Boolean(report.markdown || report.title),
    `报告章节 ${sections.length} 个，状态 ${task.completion || task.status}`,
    { sections: sections.length }
  ),
  step(
    11,
    "展示来源与引用",
    (report.references?.length || 0) > 0,
    `引用 ${report.references?.length || 0} 条，逐字校验 ${checks.checked || 0} 条，verified ${checks.verified || 0} 条`,
    { references: report.references?.length || 0, citationChecks: checks }
  ),
  step(
    12,
    "知识库关联或保存",
    Boolean(task.reportMeta || report.title),
    task.reportMeta ? "报告已带元信息，可在工作台归入专题/保存到知识库" : "报告已生成，可保存到知识库",
    { reportMeta: Boolean(task.reportMeta) }
  ),
];

const durationMs = task.createdAt && task.updatedAt ? new Date(task.updatedAt) - new Date(task.createdAt) : null;
const payload = {
  at: new Date().toISOString(),
  source: "真实任务记录（未触发新模型调用）",
  taskId: task.taskId,
  question: task.originalQuery,
  status: task.status,
  completion: task.completion,
  durationMs,
  durationText: durationMs ? `${Math.round(durationMs / 1000)}s` : "n/a",
  model: "GLM-4-Flash（主）+ 知乎直答（备用，如启用）",
  counts: {
    sources: sources.length,
    independentUrls: independentUrls.size,
    analyses: analyses.length,
    viewpoints,
    evidence: evidence.length,
    verifiedEvidence,
    gaps: task.gaps?.length || 0,
    rounds: task.adaptiveRounds?.length || 0,
    sections: sections.length,
    references: report.references?.length || 0,
  },
  contentStatus,
  citationChecks: checks,
  quality: task.quality?.overall ?? null,
  partialReasons: (task.partialReasons || []).map((item) => item.code || item),
  warnings: (task.warnings || []).slice(0, 8),
  steps,
  pass: steps.filter((item) => item.status === "PASS").length,
  fail: steps.filter((item) => item.status === "FAIL").length,
  timeline: timeline.map((item) => ({ title: item.title, status: item.status, tool: item.tool, ms: item.duration_ms })),
};

const outFile = path.join(projectRoot, "tests", "stage45p1-real-demo.json");
fs.writeFileSync(outFile, JSON.stringify(payload, null, 2));

const lines = [
  "# 阶段四十五 P1：真实 12 步竞赛演示记录",
  "",
  `- 记录时间：${payload.at}`,
  `- 任务：${payload.taskId}（${payload.status} / ${payload.completion}）`,
  `- 问题：${payload.question}`,
  `- 模型：${payload.model}`,
  `- 总耗时：${payload.durationText}`,
  `- 证据来源：${payload.source}`,
  "",
  "| 步骤 | 状态 | 真实依据 |",
  "| --- | --- | --- |",
  ...steps.map((item) => `| ${item.id}. ${item.title} | ${item.status} | ${String(item.evidence).replace(/\|/g, "\\|")} |`),
  "",
  `通过 ${payload.pass} / ${steps.length} 步。`,
  "",
  "## 计数",
  "",
  "```json",
  JSON.stringify(payload.counts, null, 2),
  "```",
  "",
  "## 正文覆盖",
  "",
  "```json",
  JSON.stringify(payload.contentStatus, null, 2),
  "```",
  "",
  "## 引用校验",
  "",
  "```json",
  JSON.stringify(payload.citationChecks, null, 2),
  "```",
];
fs.writeFileSync(path.join(projectRoot, "docs", "STAGE45_P1_REAL_DEMO_REPORT.md"), lines.join("\n"));
console.log(`PASS ${payload.pass}/${steps.length}，输出 ${outFile}`);
for (const item of steps) console.log(`${item.status}  ${item.id}. ${item.title} — ${item.evidence}`);

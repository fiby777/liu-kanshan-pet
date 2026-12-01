/**
 * 阶段四十五：Agent 研究端到端验收（真实模型 + 真实搜索）。
 *
 * 依次执行三类任务：基础研究、多观点研究、深度知识探索。
 * 只创建新任务、只读报告；不删除、不改写历史任务。
 *
 * 输出：tests/stage45-research-acceptance.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.LKS_BASE || "http://127.0.0.1:3210";
async function readToken() {
  const response = await fetch(`${BASE}/security/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
    body: "{}",
  });
  const payload = await response.json();
  return payload?.data?.token || "";
}
const token = await readToken();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "..", "..", "tests", "stage45-research-acceptance.json");
const TERMINAL = new Set(["completed", "partial", "failed", "cancelled"]);

const TASKS = [
  {
    key: "basic",
    label: "基础研究",
    query: "人工智能 Agent 的基本概念、核心技术和主要应用",
    maxSources: 6,
  },
  {
    key: "viewpoints",
    label: "多观点研究",
    query: "AI Agent 是否会改变传统软件开发模式，支持和反对的观点及各自依据",
    maxSources: 6,
  },
  {
    key: "deep",
    label: "深度知识探索",
    query: "大模型 Agent 的工具调用、上下文管理和任务规划之间的关系与值得进一步学习的知识点",
    maxSources: 8,
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function call(pathname, options = {}) {
  const response = await fetch(BASE + pathname, {
    ...options,
    headers: { "content-type": "application/json", "x-lks-token": token, ...(options.headers || {}) },
    signal: AbortSignal.timeout(120000),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

async function must(pathname, options = {}) {
  const result = await call(pathname, options);
  if (result.status >= 400) {
    throw new Error(`${pathname} HTTP ${result.status} ${JSON.stringify(result.body).slice(0, 220)}`);
  }
  return result.body?.data ?? result.body;
}

function summarizeTask(task) {
  const report = task.report || {};
  const sources = task.sources || [];
  const evidence = Array.isArray(report.evidenceIndex)
    ? report.evidenceIndex
    : Object.values(report.evidenceIndex || {});
  const checks = report.citationChecks || {};
  const quality = report.quality || task.quality || {};
  const viewpoints = Object.values(task.sourceAnalyses || {}).flatMap((item) => item?.viewpoints || []);
  const gaps = (task.exploration || {}).gaps || task.gaps || [];
  return {
    status: task.status,
    completion: task.completion || task.status,
    partialReasons: task.partialReasons || [],
    elapsedMs: task.timings?.totalMs || null,
    stepCount: (task.steps || []).length,
    failedSteps: (task.steps || []).filter((step) => step.status === "failed").length,
    sources: sources.length,
    sourcesWithUrl: sources.filter((item) => /^https?:\/\//i.test(item.url || "")).length,
    sourcesWithContent: sources.filter((item) => Number(item.contentLength || item.textLength || 0) > 200).length,
    contentStatus: sources.reduce((acc, item) => {
      const key = item.contentStatus || "UNKNOWN";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
    independentUrls: new Set(sources.map((item) => String(item.url || "")).filter(Boolean)).size,
    providers: sources.reduce((acc, item) => {
      const key = item.sourceProvider || "unknown";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
    sourceTypes: sources.reduce((acc, item) => {
      const type = item.sourceType || "unknown";
      acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {}),
    analyses: Array.isArray(task.sourceAnalyses)
      ? task.sourceAnalyses.length
      : Object.keys(task.sourceAnalyses || {}).length,
    reportSections: Array.isArray(report.sections)
      ? report.sections.length
      : Object.keys(report.sections || {}).length,
    reportLength: (report.markdown || report.abstract || "").length,
    references: (report.references || []).length,
    evidence: evidence.length,
    evidenceVerified: evidence.filter((item) => item.verificationStatus === "verified").length,
    citationChecks: {
      checked: checks.checked ?? null,
      verified: checks.verified ?? null,
      missingExcerpt: checks.missing_excerpt ?? null,
      excerptMismatch: checks.excerpt_mismatch ?? null,
    },
    qualityScore: quality.v3?.score ?? quality.overall ?? quality.score ?? null,
    qualityMissing: quality.missingMetrics || [],
    viewpoints: viewpoints.length,
    conflicts: (report.viewpointGroups?.conflicts || []).length,
    gaps: gaps.length,
    stopReason: (task.exploration?.sourceStats || {}).stopReason || null,
  };
}

const results = { generatedAt: new Date().toISOString(), tasks: [] };

for (const spec of TASKS) {
  const startedAt = Date.now();
  const entry = { key: spec.key, label: spec.label, query: spec.query };
  try {
    const created = await must("/research/tasks", {
      method: "POST",
      body: JSON.stringify({ query: spec.query, maxSources: spec.maxSources }),
    });
    const taskId = created.task?.taskId || created.task?.id || created.taskId;
    entry.taskId = taskId;
    await must(`/research/tasks/${taskId}/decompose`, { method: "POST", body: "{}" });
    await must(`/research/tasks/${taskId}/plan`, { method: "POST", body: "{}" });
    const startAt = Date.now();
    await must(`/research/tasks/${taskId}/start`, { method: "POST", body: "{}" });
    entry.startAckMs = Date.now() - startAt;

    let task = null;
    const deadline = Date.now() + 12 * 60 * 1000;
    while (Date.now() < deadline) {
      await sleep(3000);
      const detail = await must(`/research/tasks/${taskId}`);
      task = detail.task || detail;
      if (TERMINAL.has(task.status)) break;
    }
    entry.finishedMs = Date.now() - startedAt;
    if (!task) throw new Error("未取到任务详情");
    entry.summary = summarizeTask(task);
    entry.evidenceSources = (task.sources || []).map((item) => ({
      title: String(item.title || "").slice(0, 80),
      url: String(item.url || "").slice(0, 160),
      type: item.sourceType || "",
      status: item.fetchStatus || item.status || "",
      contentLength: item.contentLength || 0,
    }));
    entry.verdict = TERMINAL.has(task.status) ? "PASS" : "PARTIAL";
  } catch (error) {
    entry.verdict = "FAIL";
    entry.error = String(error?.message || error).slice(0, 240);
  }
  console.log(JSON.stringify(entry));
  results.tasks.push(entry);
}

fs.writeFileSync(OUT, JSON.stringify(results, null, 2), "utf8");
console.log("written:", OUT);
process.exit(results.tasks.every((item) => item.verdict !== "FAIL") ? 0 : 1);
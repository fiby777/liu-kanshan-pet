/**
 * 阶段四十五 P1：在隔离实例上跑一次真实研究任务（真实 GLM + 真实搜索），用于验证来源/全文/引用改善。
 * 用法：LKS_BASE=http://127.0.0.1:3210 node agent-core/scripts/stage45p1-research-run.mjs "研究问题"
 */
const BASE = process.env.LKS_BASE || "http://127.0.0.1:3210";
const QUESTION = process.argv[2] || "大模型 Agent 的工具调用架构与主要争议";
const ORIGIN = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const MAX_MS = 18 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const pair = await fetch(`${BASE}/security/pair`, { method: "POST", headers: { Origin: ORIGIN } });
  const pairBody = await pair.json();
  const token = pairBody?.data?.token;
  if (!token) throw new Error("配对失败：" + JSON.stringify(pairBody).slice(0, 200));
  const headers = { "Content-Type": "application/json", "X-LKS-Token": token, Origin: ORIGIN };

  const created = await fetch(`${BASE}/research/tasks`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query: QUESTION, maxSources: 6, depth: "standard" }),
  });
  const createdBody = await created.json();
  const taskId = createdBody?.data?.task?.taskId || createdBody?.data?.taskId;
  if (!taskId) throw new Error("创建研究失败：" + JSON.stringify(createdBody).slice(0, 300));
  console.log("任务已创建", taskId);

  await fetch(`${BASE}/research/tasks/${taskId}/decompose`, { method: "POST", headers, body: "{}" });
  await fetch(`${BASE}/research/tasks/${taskId}/plan`, { method: "POST", headers, body: "{}" });
  await fetch(`${BASE}/research/tasks/${taskId}/start`, { method: "POST", headers, body: "{}" });

  const started = Date.now();
  let last = "";
  while (Date.now() - started < MAX_MS) {
    await sleep(5000);
    const res = await fetch(`${BASE}/research/tasks/${taskId}`, { headers });
    const body = await res.json();
    const task = body?.data?.task || body?.data;
    const line = `${task.status}/${task.completion || "-"} src=${task.sources?.length || 0} ev=${task.evidenceChain?.length || 0} ${Math.round((Date.now() - started) / 1000)}s`;
    if (line !== last) {
      console.log(line);
      last = line;
    }
    if (["completed", "failed", "cancelled"].includes(task.status)) {
      const report = task.report || {};
      const out = {
        at: new Date().toISOString(),
        taskId,
        question: QUESTION,
        durationMs: Date.now() - started,
        status: task.status,
        completion: task.completion,
        sources: (task.sources || []).map((s) => ({
          provider: s.provider || null,
          sourceType: s.sourceType || null,
          contentStatus: s.contentStatus || null,
          url: s.url,
          contentRef: s.contentRef || null,
        })),
        analyses: Object.keys(task.sourceAnalyses || {}).length,
        evidence: (task.evidenceChain || []).length,
        evidenceVerified: (task.evidenceChain || []).filter((e) => e.verificationStatus === "verified").length,
        citationChecks: report.citationChecks || {},
        references: (report.references || []).length,
        quality: task.quality?.overall ?? null,
        gaps: (task.gaps || []).length,
        rounds: (task.adaptiveRounds || []).length,
      };
      const fs = await import("node:fs");
      fs.writeFileSync(`${process.cwd()}/tests/stage45p1-research-run.json`.replace(/agent-core\/tests/, "tests"), JSON.stringify(out, null, 2));
      console.log(JSON.stringify(out, null, 2));
      return;
    }
  }
  throw new Error("研究任务超时未完成");
}

main().catch((error) => {
  console.error("FAIL", error.message);
  process.exit(1);
});

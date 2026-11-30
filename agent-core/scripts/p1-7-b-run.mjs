/**
 * P1.7-B 受控 A/B 实验运行器（真实模型 + 真实检索，隔离存储）。
 *
 * 用法：
 *   node scripts/p1-7-b-run.mjs --topic=B1 --arm=A --repeat=1 [--yes]
 *
 * 设计：
 * - 每个实验任务写入 docs/stage40-p1-7-b/data/tasks/<arm>/，正文缓存写入 docs/stage40-p1-7-b/data/content/<arm>/；
 * - 不触碰 .data/research-tasks、.data/research-content、知识库；
 * - A 组 adaptive=false，B 组 adaptive=true（最多 3 轮，由 ADAPTIVE_LIMITS 控制）；
 * - 其余参数两组完全一致：maxSources=6、maxSearchCount=3、maxToolCalls=32、maxTaskMs=600000。
 */
import "../env.js";

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

import { createDefaultModelManager } from "../model-manager.js";
import { summarizeViewpointEvidence } from "../exploration/evidence-binding.js";
import { summarizeConflicts } from "../exploration/relations.js";
import { createModelCenter } from "../model-center.js";
import { createModelRoutingStore } from "../model-routing-store.js";
import { createKnowledgeEngine } from "../knowledge/engine.js";
import { createZhihuService } from "../zhihu/service.js";
import { createToolRegistry } from "../agent/tools.js";
import { createResearchTaskStore } from "../research/task-store.js";
import { createResearchContentStore } from "../research/content-store.js";
import { createResearchExecutor } from "../research/executor.js";
import { createResearchService } from "../research/service.js";
import { judgePositiveEffect } from "../exploration/adaptive.js";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const EXP_ROOT = path.join(REPO_ROOT, "docs", "stage40-p1-7-b");

const BENCHMARKS = {
  B1: {
    id: "B1",
    kind: "技术原理",
    query: "Node.js 的模块解析机制（CommonJS 与 ESM）官方说明",
  },
  B2: {
    id: "B2",
    kind: "官方文档/版本",
    query: "Node.js 24 的官方发布说明与性能基准数据",
  },
  B3: {
    id: "B3",
    kind: "官方文档/版本",
    query: "Python 3.13 free-threading 模式的官方说明",
  },
  B4: {
    id: "B4",
    kind: "Agent 架构",
    query: "AI Agent 的主要技术架构及其局限性",
  },
  B5: {
    id: "B5",
    kind: "多观点争议",
    query: "远程办公是否真的提升了生产力？请给出支持与反对两类证据",
  },
  B6: {
    id: "B6",
    kind: "多观点争议",
    query: "AI 会取代人类工作，还是创造新的工作机会？",
  },
  B7: {
    id: "B7",
    kind: "跨来源综合/产品",
    query: "比较 iPhone 16 与华为 Mate 70 的官方参数、独立评测与用户体验差异",
  },
};

const FROZEN = {
  maxSources: 6,
  maxSearchCount: 3,
  maxToolCalls: 32,
  maxTaskMs: 600000,
};

function parseArgs(argv) {
  const out = {};
  for (const item of argv) {
    const match = /^--([a-zA-Z]+)=(.*)$/.exec(item);
    if (match) out[match[1]] = match[2];
    else if (item === "--yes") out.yes = true;
  }
  return out;
}

function median(values) {
  const list = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function ratio(part, total) {
  return total > 0 ? Math.round((part / total) * 1000) / 1000 : null;
}

function count(rows, predicate) {
  return rows.filter(predicate).length;
}

function gitState() {
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: REPO_ROOT, encoding: "utf8" });
    const files = status.split("\n").filter(Boolean);
    return { head, dirtyCount: files.length, dirtyFiles: files.slice(0, 60) };
  } catch (error) {
    return { head: "unavailable", dirtyCount: null, dirtyFiles: [], error: String(error?.message || error).slice(0, 200) };
  }
}

function collectMetrics(task, { arm, benchmark, startedAt, finishedAt, experimentId, repeatIndex, codeVersions }) {
  const sources = Array.isArray(task.sources) ? task.sources : [];
  const evidence = Array.isArray(task.evidence || task.report?.evidence) ? task.evidence || task.report.evidence : [];
  const report = task.report || {};
  const checks = report.citationChecks || task.citationChecks || null;
  const viewpoints = Array.isArray(task.viewpoints) ? task.viewpoints : [];
  const relations = Array.isArray(task.viewpointRelations) ? task.viewpointRelations : [];
  const rounds = Array.isArray(task.adaptiveRounds) ? task.adaptiveRounds : [];

  const PRIMARY = new Set(["official", "documentation", "academic", "primary"]);
  const providerOf = (source) => source.sourceProvider || "unknown";
  const typeOf = (source) => source.sourceType || "";

  const relevanceAssessed = sources.filter((source) => source.relevance && source.relevance.verdict);
  const eligibleKnown = sources.filter((source) => typeof source.evidenceEligible === "boolean");

  const verifiedEvidence = count(evidence, (row) => row.verificationStatus === "verified");
  const evidenceByReason = {
    missing_excerpt: count(evidence, (row) => row.verificationReason === "missing_excerpt"),
    exact_excerpt: count(evidence, (row) => row.verificationReason === "exact_excerpt"),
    excerpt_mismatch: count(evidence, (row) => row.verificationReason === "excerpt_mismatch"),
    source_missing: count(evidence, (row) => row.verificationReason === "source_missing"),
    content_unavailable: count(evidence, (row) => row.verificationReason === "content_unavailable"),
  };

  // P1.7-C P0-2：观点-证据绑定指标改为读真实绑定结果，不再读从未维护过的 relationEvidenceIds。
  const evidenceChainAll = Array.isArray(task.evidenceChain) ? task.evidenceChain
    : (Array.isArray(report.evidenceChain) ? report.evidenceChain : []);
  const bindingStats = summarizeViewpointEvidence({
    viewpoints,
    evidenceChain: evidenceChainAll,
    sources,
    requireVerified: false,
  });
  const withEvidenceViewpoint = viewpoints.filter((vp) => Array.isArray(vp.evidenceIds) && vp.evidenceIds.length > 0);

  // P1.7-C P1-4：冲突统计读真实字段（conflicts/opposes/contradicts/evidence_against），按观点对去重。
  const conflictSummary = summarizeConflicts(relations);
  const argumentAnalysis = task.argumentAnalysis || report.argumentAnalysis || null;
  const argumentClaims = argumentAnalysis && argumentAnalysis.claims ? Object.values(argumentAnalysis.claims) : [];
  const argumentCount = argumentClaims.reduce((sum, row) => sum + ((row.arguments || []).length), 0);
  const riskCount = argumentClaims.reduce((sum, row) => sum + ((row.risks || []).length), 0);
  const conflicts = argumentAnalysis && Array.isArray(argumentAnalysis.conflicts) ? argumentAnalysis.conflicts : [];

  const sections = report.sections || task.reportSections || null;
  const traceability = report.traceability || task.traceability || null;
  const quality = report.quality || task.quality || {};
  const v3 = quality.v3 || null;
  const partialReasons = report.partialReasons || task.partialReasons || null;

  const searchAttempts = Array.isArray(task.searchAttempts) ? task.searchAttempts : [];
  const stats = task.sourceStats || null;

  const roundLedger = rounds.map((round) => {
    const judged = judgePositiveEffect(round);
    return {
      round: round.round ?? null,
      searchCount: round.searchCount ?? 0,
      queries: Array.isArray(round.queries) ? round.queries.length : 0,
      newSources: round.newSources ?? 0,
      newIndependentSources: round.newIndependentSources ?? null,
      newEvidence: round.newEvidence ?? null,
      qualityBefore: round.qualityBefore ?? null,
      qualityAfter: round.qualityAfter ?? null,
      qualityDelta: round.qualityDelta ?? null,
      resolvedGapIds: Array.isArray(round.resolvedGapIds) ? round.resolvedGapIds.length : null,
      unresolvedGapIds: Array.isArray(round.unresolvedGapIds) ? round.unresolvedGapIds.length : null,
      marginalBenefit: round.marginalBenefit ?? null,
      elapsedMs: round.elapsedMs ?? null,
      failureReasons: Array.isArray(round.failureReasons) ? round.failureReasons : [],
      stopReason: round.stopReason || round.reason || "",
      budgetCapped: round.quotaBlocked ?? null,
      storedEffect: round.effect || null,
      judgedEffect: judged,
    };
  });

  return {
    experimentId,
    benchmarkId: benchmark.id,
    benchmarkKind: benchmark.kind,
    query: benchmark.query,
    arm,
    adaptive: arm === "B",
    repeatIndex,
    taskId: task.taskId,
    codeVersions,
    startedAt,
    finishedAt,
    executionStatus: task.status,
    completion: task.completion || null,
    statusDetail: {
      currentStage: task.currentStage || null,
      stopReason: task.stopReason || null,
      adaptiveStopReason: task.adaptiveStopReason || null,
      warnings: Array.isArray(task.warnings) ? task.warnings.slice(0, 12) : [],
    },
    A_sourceQuality: {
      totalSources: sources.length,
      zhihuSources: count(sources, (source) => providerOf(source) === "zhihu"),
      webSources: count(sources, (source) => providerOf(source) === "web"),
      unknownProviderSources: count(sources, (source) => providerOf(source) === "unknown"),
      primarySources: count(sources, (source) => PRIMARY.has(typeOf(source))),
      primaryRatio: ratio(count(sources, (source) => PRIMARY.has(typeOf(source))), sources.length),
      fullTextSources: count(sources, (source) => source.contentStatus === "FULL_TEXT"),
      partialTextSources: count(sources, (source) => source.contentStatus === "PARTIAL_TEXT"),
      summaryOnlySources: count(sources, (source) => source.contentStatus === "SUMMARY_ONLY"),
      relevanceAccept: count(relevanceAssessed, (source) => source.relevance.verdict === "accept"),
      relevanceDegrade: count(relevanceAssessed, (source) => source.relevance.verdict === "degrade"),
      relevanceReject: count(relevanceAssessed, (source) => source.relevance.verdict === "reject"),
      relevanceCoverage: ratio(relevanceAssessed.length, sources.length),
      eligibleSources: count(eligibleKnown, (source) => source.evidenceEligible === true),
      eligibleCoverage: ratio(eligibleKnown.length, sources.length),
      contentLengthMedian: median(sources.map((source) => Number(source.contentLength))),
      typeDiversity: new Set(sources.map(typeOf).filter(Boolean)).size,
      bySourceType: sources.reduce((acc, source) => {
        const key = typeOf(source) || "unknown";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
    },
    B_evidenceQuality: {
      totalEvidence: evidence.length,
      verified: verifiedEvidence,
      unverified: count(evidence, (row) => row.verificationStatus === "unverified"),
      missingSource: count(evidence, (row) => row.verificationStatus === "missing_source"),
      reasons: evidenceByReason,
      excerptLengthMedian: median(evidence.map((row) => Number(row.excerptLength))),
      invalidSourceIdCount: (report.invalidSourceIds || []).length,
      verifiedRatio: ratio(verifiedEvidence, evidence.length),
      traceableSources: count(evidence, (row) => (row.supportingSourceIds || row.sourceIds || []).length > 0),
    },
    C_citationQuality: {
      checked: checks?.checked ?? null,
      verified: checks?.verified ?? null,
      missingExcerpt: checks?.missing_excerpt ?? null,
      contentUnavailable: checks?.content_unavailable ?? null,
      mismatch: checks?.excerpt_mismatch ?? null,
      hidden: checks?.excerpt_hidden ?? null,
      invalidSourceId: checks?.invalid_source_id ?? null,
      verifiedRate: checks ? ratio(checks.verified || 0, checks.checked || 0) : null,
      missingRate: checks ? ratio(checks.missing_excerpt || 0, checks.checked || 0) : null,
      mismatchRate: checks ? ratio(checks.excerpt_mismatch || 0, checks.checked || 0) : null,
    },
    D_viewpointQuality: {
      viewpoints: viewpoints.length,
      viewpointsTotal: bindingStats.viewpointsTotal,
      viewpointsWithEvidence: bindingStats.viewpointsWithEvidence,
      viewpointsWithoutEvidence: bindingStats.viewpointsWithoutEvidence,
      viewpointsWithVerifiedEvidence: bindingStats.viewpointsWithVerifiedEvidence,
      viewpointsWithEvidenceRatio: bindingStats.viewpointsWithEvidenceRatio,
      evidenceLinksTotal: bindingStats.evidenceLinksTotal,
      verifiedEvidenceLinks: bindingStats.verifiedEvidenceLinks,
      invalidEvidenceLinks: bindingStats.invalidEvidenceLinks,
      unverifiedEvidenceLinks: bindingStats.unverifiedEvidenceLinks,
      evidenceTraceabilityRate: bindingStats.evidenceTraceabilityRate,
      evidenceBindingVersion: bindingStats.version,
      claimIdCoverage: ratio(count(viewpoints, (vp) => typeof vp.claimId === "string" && vp.claimId.startsWith("clm_")), viewpoints.length),
      argumentCount,
      riskCount,
      conflictCount: conflicts.length,
      opposingPairs: conflictSummary.total,
      verifiedConflictPairs: conflictSummary.verified,
      candidateConflictPairs: conflictSummary.candidate,
      conflictTypes: conflictSummary.types,
      relationCount: relations.length,
      relationTypes: relations.reduce((acc, row) => {
        const key = row.type || "unknown";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
      relationEvidenceBound: count(relations, (row) => Array.isArray(row.evidenceIds) && row.evidenceIds.length > 0),
    },
    E_adaptive: {
      roundCount: rounds.length,
      rounds: roundLedger,
      positiveRounds: roundLedger.filter((round) => round.judgedEffect.positive).length,
      qualityDeltaSum: roundLedger.reduce((sum, round) => sum + (typeof round.qualityDelta === "number" ? round.qualityDelta : 0), 0),
      newSourcesSum: roundLedger.reduce((sum, round) => sum + (round.newSources || 0), 0),
      newEvidenceSum: roundLedger.reduce((sum, round) => sum + (round.newEvidence || 0), 0),
      resolvedGapSum: roundLedger.reduce((sum, round) => sum + (round.resolvedGapIds || 0), 0),
    },
    F_reportQuality: {
      sectionsPresent: sections?.presentCount ?? null,
      sectionsTotal: sections ? sections.presentCount + sections.missingCount : null,
      sectionCoverage: sections?.coverage ?? null,
      missingSections: sections?.missingKeys ?? null,
      traceTotal: traceability?.counts?.total ?? null,
      traceSupported: traceability?.counts?.supported ?? null,
      traceUnverifiable: traceability?.counts?.unverifiable ?? null,
      traceSupportRate: traceability?.counts?.total ? ratio(traceability.counts.supported || 0, traceability.counts.total) : null,
      qualityV2: typeof quality.score === "number" ? quality.score : null,
      qualityV2Status: quality.status || null,
      qualityV3: v3?.score ?? null,
      qualityV3Grade: v3?.grade ?? null,
      qualityV3GradeLabel: v3?.gradeLabel ?? null,
      partialReasons: partialReasons?.reasons?.map((row) => row.code) ?? null,
      partialSeverity: partialReasons?.highestSeverity ?? null,
      localFallback: (report.generationMethod || task.reportGenerationMethod || "") === "local_analysis_fallback",
      generationMethod: report.generationMethod || task.reportGenerationMethod || null,
    },
    G_cost: {
      toolCalls: task.toolCalls ?? null,
      searchAttempts: searchAttempts.length,
      searchFailed: count(searchAttempts, (row) => row.failed),
      searchReturned: searchAttempts.reduce((sum, row) => sum + (Number(row.returned) || 0), 0),
      sourceStats: stats,
      usage: task.usage ?? null,
      tokenUsage: task.usage && Number.isFinite(Number(task.usage.total_tokens)) ? Number(task.usage.total_tokens) : "unavailable",
      timings: task.timings || null,
      durationMs: startedAt && finishedAt ? Date.parse(finishedAt) - Date.parse(startedAt) : null,
    },
  };
}

function codeVersionsOf() {
  return {
    evidenceVerify: "ev-verify-1.1",
    normalization: "norm-2.0",
    sourceIdentity: 1,
    quality: { v2: "2.0", v3: "quality-v3.0" },
    adaptiveLimits: { maxRounds: 3, maxSearchesPerRound: 3, maxTotalSearches: 6 },
    arms: { A: { adaptive: false, initialWebSearch: true }, B: { adaptive: true, initialWebSearch: true } },
    frozen: { ...FROZEN },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const arm = String(args.arm || "").toUpperCase();
  const benchmark = BENCHMARKS[String(args.topic || "").toUpperCase()];
  const repeatIndex = Number(args.repeat || 1);

  if (!["A", "B"].includes(arm)) throw new Error("--arm 必须是 A 或 B");
  if (!benchmark) throw new Error(`未知主题：${args.topic}；可选 ${Object.keys(BENCHMARKS).join(",")}`);
  if (!Number.isInteger(repeatIndex) || repeatIndex < 1) throw new Error("--repeat 必须是 ≥1 的整数");

  const experimentId = `p17b-${arm}-${benchmark.id}-r${repeatIndex}-${randomUUID().slice(0, 6)}`;
  const taskDir = path.join(EXP_ROOT, "data", "tasks", arm);
  const contentDir = path.join(EXP_ROOT, "data", "content", arm);
  fs.mkdirSync(taskDir, { recursive: true });
  fs.mkdirSync(contentDir, { recursive: true });
  fs.mkdirSync(path.join(EXP_ROOT, "runs"), { recursive: true });

  const logger = {
    info: () => {},
    warn: (...parts) => process.stderr.write(`[warn] ${parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ")}\n`),
    error: (...parts) => process.stderr.write(`[error] ${parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ")}\n`),
  };

  const modelManager = createDefaultModelManager({ logger });
  const modelCenter = createModelCenter({ modelManager, logger });
  if (typeof modelCenter?.init === "function") modelCenter.init();
  const routingStore = createModelRoutingStore({ logger });
  const knowledgeEngine = createKnowledgeEngine({ modelManager, modelCenter, routingStore, logger });
  const zhihuService = createZhihuService({ logger });
  const tools = createToolRegistry({ logger, zhihuService, knowledgeEngine });

  const store = createResearchTaskStore({ dir: taskDir, logger });
  const contentStore = createResearchContentStore({ dir: contentDir, logger });
  const executor = createResearchExecutor({
    store,
    tools,
    contentStore,
    logger,
    adaptive: arm === "B",
    initialWebSearch: true,
    maxSources: FROZEN.maxSources,
    maxSearchCount: FROZEN.maxSearchCount,
    maxToolCalls: FROZEN.maxToolCalls,
    maxTaskMs: FROZEN.maxTaskMs,
  });
  const service = createResearchService({ store, tools, contentStore, executor, logger });
  await service.init();

  const startedAt = new Date().toISOString();
  const git = gitState();
  const task = await service.create({ query: benchmark.query, maxSources: FROZEN.maxSources });
  await service.decompose(task.taskId);
  await service.plan(task.taskId);
  await service.start(task.taskId);

  const deadline = Date.now() + FROZEN.maxTaskMs + 120000;
  let latest = null;
  while (Date.now() < deadline) {
    latest = await service.get(task.taskId);
    if (["completed", "failed", "cancelled", "interrupted"].includes(latest.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  const finishedAt = new Date().toISOString();
  latest = await service.get(task.taskId);

  const metrics = collectMetrics(latest, {
    arm,
    benchmark,
    startedAt,
    finishedAt,
    experimentId,
    repeatIndex,
    codeVersions: { ...codeVersionsOf(), git },
  });

  const outPath = path.join(EXP_ROOT, "runs", `${experimentId}.json`);
  fs.writeFileSync(outPath, JSON.stringify(metrics, null, 2), "utf8");

  const manifestPath = path.join(EXP_ROOT, "manifest.json");
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : { version: 1, runs: [] };
  manifest.frozen = { ...FROZEN, adaptivePerArm: { A: false, B: true } };
  manifest.runs = Array.isArray(manifest.runs) ? manifest.runs : [];
  manifest.runs.push({
    experimentId,
    taskId: latest.taskId,
    benchmarkId: benchmark.id,
    arm,
    repeatIndex,
    startedAt,
    finishedAt,
    status: latest.status,
    completion: latest.completion || null,
    runFile: path.relative(EXP_ROOT, outPath).split(path.sep).join("/"),
  });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

  process.stdout.write(`${JSON.stringify({
    experimentId,
    taskId: latest.taskId,
    arm,
    benchmark: benchmark.id,
    status: latest.status,
    completion: latest.completion || null,
    sources: metrics.A_sourceQuality.totalSources,
    primaryRatio: metrics.A_sourceQuality.primaryRatio,
    citationVerified: metrics.C_citationQuality.verified,
    citationChecked: metrics.C_citationQuality.checked,
    rounds: metrics.E_adaptive.roundCount,
    effectivePositive: metrics.E_adaptive.positiveRounds,
    qualityV3: metrics.F_reportQuality.qualityV3,
    grade: metrics.F_reportQuality.qualityV3Grade,
    durationMs: metrics.G_cost.durationMs,
    runFile: path.relative(REPO_ROOT, outPath).split(path.sep).join("/"),
  }, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`[fatal] ${error?.stack || error}\n`);
  process.exitCode = 1;
});
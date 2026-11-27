/**
 * P1-2：多观点分析增强。
 *
 * 只做三件事，且全部可解释、可追溯：
 * 1. 把观点里已有的前提/论据/例子/反例整理成结构化 argument（带稳定 ID）。
 * 2. 用规则识别常见的论证风险，状态只允许 confirmed / suspected / unknown。
 * 3. 给出观点冲突的结构化解释与证据强度，不以证据数量代替强度。
 *
 * 本模块不联网、不调用模型、不写数据库；输入全部来自已保存的逐篇分析与证据链。
 */
import { normalizeArgument, contentHash12 } from "./schema.js";

const STATUSES = ["confirmed", "suspected", "unknown"];

const DATA_PATTERN = /\d+(\.\d+)?\s*(%|％|元|美元|万|亿|人|次|小时|天|年|倍|GB|MB|ms|秒)/;
const EXAMPLE_PATTERN = /(例如|比如|譬如|举例|案例|以.{2,12}为例)/;
const COUNTER_PATTERN = /(反例|反证|并不总是|不一定|例外|但也有|然而有|相反的是|不过有)/;
const CAUSAL_PATTERN = /(因为|由于|导致|造成|使得|从而|因此)/;
const GENERAL_PATTERN = /(都|所有|任何|一定|必然|总是|从来|绝对|完全)/;
const HEDGE_PATTERN = /(通常|一般|多数|往往|可能|大概|在.{0,12}(情况|条件|场景)下|对于.{0,12}而言|取决于)/;

const STOP = new Set(["这个", "那个", "一种", "可以", "应该", "因为", "所以", "但是", "以及", "就是", "比较", "认为", "观点", "对于", "用户", "我们", "他们", "不是", "没有"]);

function tokens(value) {
  const raw = String(value || "").toLowerCase();
  const ascii = raw.match(/[a-z0-9]{2,}/g) || [];
  const bigrams = [];
  for (const run of raw.match(/[一-鿿]+/g) || []) {
    for (let index = 0; index < run.length - 1; index += 1) bigrams.push(run.slice(index, index + 2));
  }
  return [...new Set([...ascii, ...bigrams].filter((token) => !STOP.has(token)))];
}

function overlapCount(left, right) {
  const set = new Set(left);
  return right.filter((token) => set.has(token)).length;
}

function excerptFor(claim, analyses) {
  const needle = String(claim || "").replace(/\s+/g, "").slice(0, 24);
  if (!needle) return { excerpt: "", sourceId: "" };
  for (const [sourceId, record] of Object.entries(analyses || {})) {
    const analysis = record?.analysis || record || {};
    const rows = [
      ...(Array.isArray(analysis.classifications) ? analysis.classifications : []),
      ...(Array.isArray(analysis.evidence) ? analysis.evidence : []),
    ];
    for (const row of rows) {
      const text = String(row?.excerpt || "").trim();
      const claimText = String(row?.claim || "").replace(/\s+/g, "");
      if (!text) continue;
      if (claimText && (claimText.includes(needle) || needle.includes(claimText.slice(0, 24)))) {
        return { excerpt: text.slice(0, 500), sourceId: String(sourceId) };
      }
    }
  }
  return { excerpt: "", sourceId: "" };
}

function classifyArgument(text) {
  const value = String(text || "");
  if (COUNTER_PATTERN.test(value)) return "counterexample";
  if (EXAMPLE_PATTERN.test(value)) return "example";
  if (DATA_PATTERN.test(value)) return "data";
  return "premise";
}

/**
 * 把全部观点的论据结构化。
 * 同一观点来自多个来源时，保留每个来源各自的论据并合并去重。
 */
export function extractArguments({ viewpoints = [], analyses = {} } = {}) {
  const byClaim = new Map();
  for (const viewpoint of viewpoints) {
    if (!viewpoint?.claim) continue;
    const claimId = viewpoint.claimId || `clm_${contentHash12(viewpoint.claim)}`;
    const found = excerptFor(viewpoint.claim, analyses);
    const sourceId = (viewpoint.sourceIds || [])[0] || found.sourceId || "";
    const raw = [
      ...(viewpoint.premises || []).map((text) => ({ text, type: "premise" })),
      ...(viewpoint.arguments || []).map((text) => ({ text, type: classifyArgument(text) })),
      ...(viewpoint.examples || []).map((text) => ({ text, type: "example" })),
    ];
    const list = byClaim.get(claimId) || [];
    const origin = viewpoint.argumentOrigin || "model";
    for (const item of raw) {
      // 方案 B：程序从正文检索出的候选句不是模型论据，标记 origin 与命中方式，且不计入证据强度。
      const retrieved = origin === "retrieved_sentence";
      const argument = normalizeArgument({
        claimId,
        type: retrieved ? "premise" : item.type,
        text: item.text,
        sourceId,
        excerpt: retrieved ? item.text : found.excerpt,
        origin: retrieved ? "retrieved_sentence" : (origin === "verbatim_excerpt" ? "verbatim_excerpt" : "model"),
        verifiedBy: retrieved ? "exact_substring" : "",
      });
      if (!argument.text) continue;
      if (list.some((existing) => existing.argumentId === argument.argumentId)) continue;
      list.push(argument);
    }
    byClaim.set(claimId, list);
  }
  return byClaim;
}

function risk(kind, status, basis, evidenceIds = []) {
  return {
    kind,
    status: STATUSES.includes(status) ? status : "unknown",
    basis: String(basis || "").slice(0, 300),
    evidenceIds: [...new Set(evidenceIds.filter(Boolean))],
  };
}

/**
 * 评估单个观点的论证风险。
 * 只依据文本特征与证据绑定，不确定的一律 suspected / unknown，绝不写成 confirmed 事实。
 */
export function evaluateArguments({ viewpoint = {}, args = [], evidence = [] } = {}) {
  const claim = String(viewpoint.claim || "");
  const bound = evidence.filter((item) => (item.supportsViewpoints || []).includes(viewpoint.id));
  const evidenceIds = bound.map((item) => item.id).filter(Boolean);
  const list = Array.isArray(args) ? args : [];
  const risks = [];
  const claimTokens = tokens(claim);
  const argTokens = tokens(list.map((item) => item.text).join(" "));
  const shared = overlapCount(claimTokens, argTokens);

  if (list.length) {
    const noneRelated = list.every((arg) => overlapCount(claimTokens, tokens(arg.text)) === 0);
    if (noneRelated) {
      risks.push(risk("irrelevant", "confirmed", "所给论据与主张没有任何共同关键词，无法支撑该主张。", evidenceIds));
    } else if (shared === 0) {
      risks.push(risk("irrelevant", "suspected", "论据与主张关键词重合不足，相关性待核实。", evidenceIds));
    }
  }

  if (!(viewpoint.premises || []).length && list.some((arg) => arg.type === "example" || arg.type === "data")) {
    risks.push(risk("missing_premise", "suspected", "只有例子或数据，没有给出可检验的前提。", evidenceIds));
  }

  if (GENERAL_PATTERN.test(claim)) {
    const sources = new Set(bound.map((item) => item.sourceId).filter(Boolean));
    if (!bound.length) {
      risks.push(risk("hasty_generalization", "confirmed", "主张使用了绝对化表述，但没有任何可追溯证据。", evidenceIds));
    } else if (sources.size <= 1) {
      risks.push(risk("hasty_generalization", "suspected", "绝对化主张目前只有单一来源支持。", evidenceIds));
    }
  }

  if (CAUSAL_PATTERN.test(claim) && !list.some((arg) => arg.type === "data")) {
    risks.push(risk("causal", "suspected", "主张包含因果表述，但没有数据类论据支撑因果关系。", evidenceIds));
  }

  const sources = new Set(bound.map((item) => item.sourceId).filter(Boolean));
  if (bound.length >= 2 && sources.size === 1) {
    risks.push(risk("cherry_picking", "suspected", "多条证据来自同一来源，尚不能排除选择性取材。", evidenceIds));
  }

  const counter = list.find((arg) => arg.type === "counterexample");
  if (counter) {
    risks.push(risk("counterexample", "confirmed", `存在被记录的反例或例外：${counter.text.slice(0, 120)}`, evidenceIds));
  }

  const penalty = risks.reduce((sum, item) => sum + (item.status === "confirmed" ? 25 : item.status === "suspected" ? 12 : 4), 0);
  const available = list.length > 0 || bound.length > 0;
  return {
    risks,
    score: available ? Math.max(0, 100 - penalty) : null,
    unavailable: available ? null : "该观点没有论据，也没有绑定证据，无法评估论证质量。",
    argumentCount: list.length,
    evidenceCount: bound.length,
    sourceCount: sources.size,
    verifiedEvidence: bound.filter((item) => ["multiple_sources"].includes(item.status) || item.verificationStatus === "verified").length,
  };
}

/**
 * 证据强度：直接性、一手性、可核验性、数据支撑、跨来源确认，扣减反证。
 * 不使用“证据条数”作为强度。
 */
export function evidenceStrength(item = {}, { viewpoint = null } = {}) {
  const excerpt = String(item.excerpt || "").trim();
  const status = String(item.status || "");
  const reasons = [];
  let score = 40;
  const directness = status === "multiple_sources" ? "cross_source" : status === "single_source" ? "single_source" : "weak";
  if (status === "multiple_sources") { score += 25; reasons.push("多个独立来源指向同一主张。"); }
  else if (status === "single_source") { score += 10; reasons.push("只有单一来源支持。"); }
  else { score -= 10; reasons.push(`证据状态为 ${status}，不能作为强证据。`); }
  const primarySource = Boolean(item.sourceUrl) && Boolean(item.sourceId);
  if (primarySource) { score += 10; reasons.push("证据带有可追溯来源链接。"); }
  else { score -= 10; reasons.push("缺少可追溯来源链接。"); }
  const verifiable = excerpt.length >= 20;
  if (verifiable) { score += 10; reasons.push("摘录长度足以核对原文。"); }
  else { score -= 10; reasons.push("没有足够长的可核验摘录。"); }
  const hasData = DATA_PATTERN.test(`${item.claim || ""} ${excerpt}`);
  if (hasData) { score += 8; reasons.push("证据包含具体数据。"); }
  const counterEvidence = Boolean(viewpoint) && (item.opposesViewpoints || []).includes(viewpoint.id);
  if (counterEvidence) { score -= 15; reasons.push("该证据与观点相反。"); }
  const crossConfirmed = status === "multiple_sources" && Boolean(primarySource);
  if (crossConfirmed) { score += 5; reasons.push("来源与内容均可核对，属于跨来源确认。"); }
  return {
    directness,
    primarySource,
    verifiable,
    hasData,
    counterEvidence,
    crossConfirmed,
    score: Math.max(0, Math.min(100, Math.round(score))),
    reasons,
  };
}

/**
 * 冲突解释：先判断是否真的是同一问题下的相反结论，再逐项说明差异来源。
 * 任何无法确认的维度只能是 suspected 或 unknown。
 */
export function explainConflict(left = {}, right = {}) {
  const claimA = String(left.claim || "");
  const claimB = String(right.claim || "");
  const sharedTopic = overlapCount(tokens(claimA), tokens(claimB)) >= 2;
  const scopeA = (left.scope || []).join(" ");
  const scopeB = (right.scope || []).join(" ");
  const scopeDiff = Boolean(scopeA && scopeB) ? overlapCount(tokens(scopeA), tokens(scopeB)) < 2 : false;
  const premiseA = (left.premises || []).join(" ");
  const premiseB = (right.premises || []).join(" ");
  const premiseDiff = Boolean(premiseA && premiseB) ? overlapCount(tokens(premiseA), tokens(premiseB)) < 2 : false;
  const dataA = DATA_PATTERN.test(claimA);
  const dataB = DATA_PATTERN.test(claimB);
  const unverifiable = !(left.sourceIds || []).length && !(right.sourceIds || []).length;
  const hedge = HEDGE_PATTERN.test(claimA) || HEDGE_PATTERN.test(claimB);

  const dimensions = [
    {
      key: "sameQuestion",
      status: sharedTopic ? "confirmed" : "suspected",
      detail: sharedTopic ? "两个主张共享主题关键词。" : "主题关键词重合不足，未必在回答同一个问题。",
    },
    {
      key: "scopeDiff",
      status: scopeDiff ? "confirmed" : (scopeA || scopeB ? "unknown" : "unknown"),
      detail: scopeDiff ? "两者适用条件不同，冲突可能来自范围差异。" : "未发现明确的适用条件差异。",
    },
    {
      key: "premiseDiff",
      status: premiseDiff ? "confirmed" : "unknown",
      detail: premiseDiff ? "两者依赖的前提不同。" : "前提差异无法确认。",
    },
    {
      key: "definitionDiff",
      status: hedge ? "suspected" : "unknown",
      detail: hedge ? "至少一方使用了限定词，可能对概念定义不同。" : "没有证据表明概念定义不同。",
    },
    {
      key: "metricDiff",
      status: dataA && dataB ? "suspected" : "unknown",
      detail: dataA && dataB ? "双方都引用了数据，需核对统计口径是否一致。" : "未同时出现可比较的数据口径。",
    },
    {
      key: "evidenceDiff",
      status: unverifiable ? "confirmed" : "unknown",
      detail: unverifiable ? "双方都没有可追溯来源，冲突无法判定。" : "双方均有来源，需逐条核对。",
    },
    {
      key: "factualConflict",
      status: sharedTopic && !scopeDiff && !premiseDiff && !unverifiable ? "suspected" : "unknown",
      detail: sharedTopic && !scopeDiff && !premiseDiff ? "在相同范围与前提下出现相反结论，可能构成事实冲突。" : "尚不足以判定为事实冲突。",
    },
  ];
  return {
    conflictId: `cf_${contentHash12(`${left.claimId || left.id || ""}|${right.claimId || right.id || ""}`)}`,
    claimIds: [left.claimId || "", right.claimId || ""].filter(Boolean),
    dimensions,
    resolution: dimensions.find((item) => item.key === "factualConflict")?.status === "suspected"
      ? "需补充证据后再判定"
      : "记录为条件性分歧或待核实",
  };
}

/**
 * 汇总：为每个观点绑定论据与风险，为冲突生成解释，并输出统计。
 */
export function buildArgumentAnalysis({ viewpoints = [], analyses = {}, evidence = [], relations = [] } = {}) {
  const argsByClaim = extractArguments({ viewpoints, analyses });
  const byViewpoint = new Map(viewpoints.map((viewpoint) => [viewpoint.id, viewpoint]));
  const claims = {};
  for (const viewpoint of viewpoints) {
    const claimId = viewpoint.claimId;
    if (!claimId) continue;
    const args = argsByClaim.get(claimId) || [];
    const bound = evidence.filter((item) => (item.supportsViewpoints || []).includes(viewpoint.id));
    const evaluation = evaluateArguments({ viewpoint, args, evidence });
    const strengths = bound.map((item) => ({ evidenceId: item.id, ...evidenceStrength(item, { viewpoint }) }));
    claims[claimId] = {
      claimId,
      viewpointId: viewpoint.id,
      claim: viewpoint.claim,
      argumentOrigin: viewpoint.argumentOrigin || "model",
      quoteCoverage: viewpoint.quoteCoverage ?? null,
      retrievedArgumentCount: args.filter((item) => item.origin === "retrieved_sentence").length,
      arguments: args,
      ...evaluation,
      evidenceStrength: strengths,
      averageStrength: strengths.length
        ? Math.round(strengths.reduce((sum, item) => sum + item.score, 0) / strengths.length)
        : null,
    };
  }
  const conflicts = relations
    .filter((relation) => ["conflicts", "opposes", "contradicts"].includes(relation.type))
    .slice(0, 12)
    .map((relation) => {
      const left = byViewpoint.get(relation.from) || {};
      const right = byViewpoint.get(relation.to) || {};
      return { ...explainConflict(left, right), relationId: relation.id, type: relation.type };
    });
  const riskCounts = {};
  let confirmed = 0;
  let suspected = 0;
  for (const item of Object.values(claims)) {
    for (const entry of item.risks) {
      riskCounts[entry.kind] = (riskCounts[entry.kind] || 0) + 1;
      if (entry.status === "confirmed") confirmed += 1;
      if (entry.status === "suspected") suspected += 1;
    }
  }
  return {
    version: "arguments-1.0",
    computedAt: new Date().toISOString(),
    claims,
    conflicts,
    counts: {
      claims: Object.keys(claims).length,
      arguments: Object.values(claims).reduce((sum, item) => sum + item.arguments.length, 0),
      confirmedRisks: confirmed,
      suspectedRisks: suspected,
      conflicts: conflicts.length,
      riskCounts,
    },
  };
}

export default buildArgumentAnalysis;
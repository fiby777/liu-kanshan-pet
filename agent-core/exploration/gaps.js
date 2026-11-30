/**
 * 知识缺口识别（P1-4）。
 *
 * 只报告**可观察**的缺口：每一项都带 provenance.basis（具体计数/ID），
 * 并且区分“直接观测到的缺口”（observed=true，confidence≥0.6）
 * 与“规则推测的缺口”（observed=false，confidence≤0.5）。
 * 不猜测用户偏好，不因为“可能有用”就制造缺口。
 */
import { normalizeGap } from "./schema.js";

const MAX_GAPS = 24;
const OUTDATED_MONTHS_FAST = 18;
const OUTDATED_MONTHS_DEFAULT = 36;
const PRIMARY_TYPES = ["primary", "official", "documentation", "academic"];

function cutAtBoundary(value, limit) {
  const text = String(value || "");
  if (text.length <= limit) return text;
  const clipped = text.slice(0, limit);
  // 英文/数字主题（如 iPhone 16）截断后常留下半个词，退到最后一个空格更可检索。
  const space = clipped.lastIndexOf(" ");
  const candidate = space > limit / 2 ? clipped.slice(0, space) : clipped;
  return candidate.trim();
}

function compact(value, limit = 24) {
  return cutAtBoundary(
    String(value || "")
      .replace(/[\s\u3000]+/g, " ")
      .replace(/[，。；：、！？“”"'（）()《》【】\[\],.!?;:]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
    limit,
  );
}

/** 检索词以研究主题为主、主张关键词为辅；不把整句主张直接当搜索词。 */
export function topicOf(topic, researchType) {
  const raw = compact(topic || researchType?.topic || researchType?.goal || "", 30);
  // 去掉“比较/如何/说明/请”等指令性开头，保留可用于检索的主题词。
  return cutAtBoundary(raw.replace(/^(请|帮我|比较一下|比较|分析一下|分析|说明|介绍一下|介绍|如何|怎样)\s*/u, ""), 24);
}

// P1.6-B1：无效查询识别。
// 背景：`incomplete_coverage` 曾经在缺少 missingQueries 时退化成固定占位串
// “补充 该子问题 资料”，而它会被 A3 强制 Web 检索直接拿去搜索，命中词典/百科页面。
// 这里把“泛词”列出来：只由泛词组成的查询视为不可执行，缺口标记 query_unavailable，
// 但**不伪造成查询失败**、也不为了填字段编造研究问题。
const GENERIC_QUERY_TOKENS = new Set([
  "补充", "充该", "该子", "子问", "问题", "资料", "内容", "介绍", "说明", "情况",
  "如何", "哪些", "什么", "相关", "信息", "研究", "究主", "主题", "官方", "文档",
  "不同", "观点", "证据", "案例", "数据", "方面", "方法", "分析",
]);

const STOP_WORDS = new Set(["the", "and", "for", "with", "how", "what", "why", "are", "is", "of", "to", "in", "on", "vs", "a", "an"]);

/** 查询是否包含至少一个“内容词”（非泛词、非停用词）。 */
export function isUsableQuery(query) {
  const value = String(query || "").replace(/\s+/g, " ").trim();
  if (value.length < 4) return false;
  const lower = value.toLowerCase();
  let content = 0;
  for (const word of lower.match(/[a-z][a-z0-9.+#-]{1,}/g) || []) {
    if (!STOP_WORDS.has(word) && !GENERIC_QUERY_TOKENS.has(word)) content += 1;
  }
  for (const run of lower.replace(/[^\u4e00-\u9fff]+/g, " ").split(/\s+/)) {
    if (run.length < 2) continue;
    for (let i = 0; i + 1 < run.length; i += 1) {
      if (!GENERIC_QUERY_TOKENS.has(run.slice(i, i + 2))) content += 1;
    }
  }
  return content >= 1;
}

/** 只保留可执行、去重、不超过 3 条的查询；全部不可用时返回空数组。 */
function gapQueries(candidates) {
  const list = [];
  for (const raw of candidates || []) {
    const query = String(raw || "").replace(/\s+/g, " ").trim();
    if (!query || !isUsableQuery(query) || list.includes(query)) continue;
    list.push(query.slice(0, 200));
    if (list.length >= 3) break;
  }
  return list;
}

// P1.7-C P0-1：缺口查询改为“前缀限定 + 主题”，避免 normalizeQuery() 把尾缀剥掉后
// 退化成与初始检索完全相同的主题查询（原实现 "<topic> 不同观点" 被剥成 "<topic>"）。
function queryFor(prefix, topic = "", fallbackClaim = "") {
  const base = String(topic || "").trim() || compact(fallbackClaim || "", 24);
  if (!base) return "";
  return `${prefix}：${base}`;
}

function monthsBetween(from, now) {
  const start = Date.parse(from);
  if (!Number.isFinite(start)) return null;
  return (now - start) / (1000 * 60 * 60 * 24 * 30.44);
}

function requiredTypesFor(researchType = {}) {
  const type = String(researchType.type || "topic");
  if (type === "technology") return ["documentation", "official"];
  if (type === "academic") return ["academic"];
  if (type === "commodity" || type === "product") return ["commercial", "official"];
  return [];
}

export function detectGaps({
  viewpoints = [],
  relations = [],
  evidence = [],
  researchType = {},
  sources = [],
  analyses = {},
  subQuestions = [],
  sourceAssessment = null,
  topic = "",
  now = Date.now(),
} = {}) {
  const gaps = [];
  const add = (gap) => {
    if (!gap?.description) return;
    // 所有缺口统一在这里过一遍查询有效性：无效即 query_unavailable，绝不带占位串进入搜索。
    const queries = gapQueries(gap.queryCandidates);
    gaps.push(normalizeGap({
      ...gap,
      queryCandidates: queries,
      queryStatus: queries.length ? "ready" : "query_unavailable",
    }));
  };
  const researchTopic = topicOf(topic, researchType);
  const sourceList = Array.isArray(sources) ? sources : [];
  const sourceTypes = new Map();
  for (const source of sourceList) {
    const type = source.sourceType || "unknown";
    sourceTypes.set(type, (sourceTypes.get(type) || 0) + 1);
  }

  // 1. missing_evidence：观点没有任何可追溯证据（直接观测）。
  const evidenceByView = new Map();
  for (const item of evidence) {
    for (const id of item.supportsViewpoints || []) {
      evidenceByView.set(id, [...(evidenceByView.get(id) || []), item]);
    }
  }
  for (const viewpoint of viewpoints) {
    const bound = (evidenceByView.get(viewpoint.id) || []).filter((item) => item.sourceId && item.sourceUrl);
    const sourceCount = new Set(bound.map((item) => item.sourceId).filter(Boolean)).size ||
      new Set(viewpoint.sourceIds || []).size;
    if (!bound.length && !viewpoint.evidenceIds?.length) {
      add({
        type: "missing_evidence",
        description: `观点缺少可追溯证据：${String(viewpoint.claim || "").slice(0, 80)}`,
        relatedViewpointIds: [viewpoint.id],
        relatedClaimIds: viewpoint.claimId ? [viewpoint.claimId] : [],
        queryCandidates: [queryFor("案例数据", researchTopic, viewpoint?.claim), queryFor("直接证据", researchTopic, viewpoint?.claim)].filter(Boolean),
        priority: "high",
        confidence: 0.9,
        provenance: { detector: "rule:evidence-binding", observed: true, basis: [`观点 ${viewpoint.id} 绑定证据 0 条`] },
      });
    } else if (sourceCount <= 1) {
      add({
        type: "single_source",
        description: `观点只有单一来源支持：${String(viewpoint.claim || "").slice(0, 80)}`,
        relatedViewpointIds: [viewpoint.id],
        relatedClaimIds: viewpoint.claimId ? [viewpoint.claimId] : [],
        queryCandidates: [queryFor("不同观点", researchTopic, viewpoint?.claim)].filter(Boolean),
        priority: "medium",
        confidence: 0.8,
        provenance: { detector: "rule:single-source", observed: true, basis: [`独立来源 ${sourceCount || 1} 个`] },
      });
    }
  }

  // 1b. missing_price：商品研究缺少可核实价格（直接观测；受限接口不伪造价格）。
  if (["product", "commodity"].includes(String(researchType.type || ""))) {
    const missingPrice = !evidence.some((item) => /价|price|￥|元/.test(`${item.claim || ""} ${item.excerpt || ""}`)) &&
      !sourceList.some((source) => /价|price|￥|元/.test(`${source.title || ""} ${source.snippet || ""}`));
    if (missingPrice) {
      add({
        type: "missing_price",
        description: "尚未获得可核实的公开价格；商品研究不能据此判断性价比。",
        queryCandidates: researchTopic ? [`官方价格：${researchTopic}`, `配置评测：${researchTopic}`].filter(Boolean) : [],
        priority: "medium",
        confidence: 0.8,
        blockedReason: "没有电商/价格 API，只能查询公开网页；不可伪造价格。",
        provenance: {
          detector: "rule:price",
          observed: true,
          basis: ["证据与来源中均未出现价格字段或价格文本"],
        },
      });
    }
  }

  // 2. unresolved_conflict：存在相反观点，且没有解释记录（直接观测）。
  const conflicts = relations.filter((item) => ["conflicts", "opposes", "contradicts"].includes(item.type));
  if (conflicts.length) {
    add({
      type: "unresolved_conflict",
      description: `存在 ${conflicts.length} 组未解释的相反观点，需要核对前提、范围与证据。`,
      relatedViewpointIds: [...new Set(conflicts.flatMap((item) => [item.fromId || item.from, item.toId || item.to]))].filter(Boolean),
      queryCandidates: [`争议焦点：${researchTopic}`, `争议前提：${researchTopic}`].filter(Boolean),
      priority: "high",
      confidence: 0.85,
      provenance: {
        detector: "rule:conflict",
        observed: true,
        basis: conflicts.slice(0, 5).map((item) => `${item.fromId || item.from}↔${item.toId || item.to}`),
      },
    });
  }

  // 3. missing_counterargument：有明确主张但没有任何反对来源/关系（直接观测）。
  const opposing = relations.filter((item) => ["opposes", "contradicts"].includes(item.type));
  const viewpointsWithEvidence = viewpoints.filter((viewpoint) =>
    (evidenceByView.get(viewpoint.id) || []).length || (viewpoint.sourceIds || []).length);
  if (viewpointsWithEvidence.length >= 2 && !opposing.length) {
    add({
      type: "missing_counterargument",
      description: `已识别 ${viewpointsWithEvidence.length} 条有来源的主张，但没有任何反对观点，可能存在确认偏误。`,
      relatedViewpointIds: viewpointsWithEvidence.slice(0, 5).map((viewpoint) => viewpoint.id),
      queryCandidates: [`反方观点：${researchTopic}`, `反例质疑：${researchTopic}`].filter(Boolean),
      priority: "medium",
      confidence: 0.7,
      provenance: {
        detector: "rule:counterargument",
        observed: true,
        basis: [`有来源主张 ${viewpointsWithEvidence.length} 条`, "反对关系 0 条"],
      },
    });
  }

  // 4. missing_primary_source：没有任何一手/官方/文档/学术来源（直接观测）。
  const hasPrimary = PRIMARY_TYPES.some((type) => (sourceTypes.get(type) || 0) > 0);
  if (sourceList.length && !hasPrimary) {
    add({
      type: "missing_primary_source",
      description: `当前 ${sourceList.length} 个来源均非一手/官方/文档/学术来源，关键结论缺少权威依据。`,
      requiredSourceTypes: requiredTypesFor(researchType).length ? requiredTypesFor(researchType) : PRIMARY_TYPES,
      queryCandidates: [`官方文档：${researchTopic}`, `官方说明：${researchTopic}`].filter(Boolean),
      priority: "high",
      confidence: 0.85,
      provenance: {
        detector: "rule:primary-source",
        observed: true,
        basis: [...sourceTypes.entries()].map(([type, count]) => `${type} ${count}`),
      },
    });
  }

  // 5. missing_source：研究类型要求的来源类型缺失（直接观测）。
  const required = requiredTypesFor(researchType);
  const missingRequired = required.filter((type) => !(sourceTypes.get(type) || 0));
  if (required.length && missingRequired.length) {
    add({
      type: "missing_source",
      description: `研究类型「${researchType.type}」要求 ${required.join("、")} 类来源，当前缺少：${missingRequired.join("、")}。`,
      requiredSourceTypes: missingRequired,
      queryCandidates: missingRequired.map((type) => `${type === "documentation" ? "官方文档" : type === "official" ? "官方说明" : type === "academic" ? "论文研究" : "评测数据"}：${researchTopic}`),
      priority: "high",
      confidence: 0.9,
      provenance: {
        detector: "rule:source-plan",
        observed: true,
        basis: [`必需类型 ${required.join("/")}`, `缺失 ${missingRequired.join("/")}`],
      },
    });
  }

  // 6. incomplete_coverage：子问题覆盖不足（用 sourceAssessment 的具体数字，不臆测）。
  const coverage = sourceAssessment?.coverage;
  if (coverage && Number.isFinite(Number(coverage.score)) && Number(coverage.score) < 60) {
    add({
      type: "incomplete_coverage",
      description: `研究覆盖度 ${coverage.score}/100（子问题覆盖 ${Math.round(Number(coverage.subQuestionCoverage || 0) * 100)}%），仍有子问题没有可用来源。`,
      requiredSourceTypes: Array.isArray(coverage.requiredMissing) ? coverage.requiredMissing : [],
      queryCandidates: Array.isArray(coverage.missingQueries) && coverage.missingQueries.length
        ? coverage.missingQueries.slice(0, 3)
        // 没有具体缺失子问题时，只能用“真实主题 + 真实缺失类型”拼查询；
        // 两者都没有就明确标记不可用，不使用占位串。
        : (researchTopic && Array.isArray(coverage.requiredMissing) && coverage.requiredMissing.length
          ? coverage.requiredMissing.slice(0, 3).map((type) => `${type === "documentation" ? "官方文档" : type === "official" ? "官方说明" : type === "academic" ? "论文研究" : "评测数据"}：${researchTopic}`)
          : []),
      priority: "medium",
      confidence: 0.8,
      provenance: {
        detector: "rule:coverage",
        observed: true,
        basis: [
          `coverage=${coverage.score}`,
          `subQuestionCoverage=${coverage.subQuestionCoverage ?? "unknown"}`,
          ...(coverage.reasons || []).slice(0, 3),
        ],
      },
    });
  } else if (!coverage && subQuestions.length) {
    const covered = new Set(sourceList.flatMap((source) => source.subQuestionIds || []));
    const missing = subQuestions.filter((question) => !covered.has(question.id));
    if (missing.length) {
      add({
        type: "incomplete_coverage",
        description: `${missing.length}/${subQuestions.length} 个子问题没有可用来源。`,
        requiredSourceTypes: [],
        queryCandidates: missing.slice(0, 3).map((question) => String(question.question || question.title || "").slice(0, 60)).filter(Boolean),
        priority: "medium",
        confidence: 0.75,
        provenance: {
          detector: "rule:subquestion",
          observed: true,
          basis: missing.slice(0, 5).map((question) => `子问题 ${question.id || question.question || "?"} 无来源`),
        },
      });
    }
  }

  // 7. insufficient_context：来源只有摘要/部分正文，且没有全文（直接观测）。
  const summaryOnly = sourceList.filter((source) => ["SUMMARY_ONLY", "PARTIAL_TEXT"].includes(source.contentStatus));
  const fullText = sourceList.filter((source) => source.contentStatus === "FULL_TEXT").length;
  if (sourceList.length && !fullText && summaryOnly.length) {
    add({
      type: "insufficient_context",
      description: `${summaryOnly.length} 个来源只有摘要或部分正文，没有任何全文来源，证据细节不足。`,
      queryCandidates: [`全文：${researchTopic}`, `原文：${researchTopic}`].filter(Boolean),
      priority: "medium",
      confidence: 0.8,
      provenance: {
        detector: "rule:content-status",
        observed: true,
        basis: [`SUMMARY_ONLY/PARTIAL_TEXT=${summaryOnly.length}`, "FULL_TEXT=0"],
      },
    });
  }

  // 8. outdated_information：有明确发布时间且可能过时（规则推测，confidence≤0.5）。
  const fastMoving = ["technology", "commodity", "product"].includes(String(researchType.type || ""));
  const threshold = fastMoving ? OUTDATED_MONTHS_FAST : OUTDATED_MONTHS_DEFAULT;
  const dated = sourceList.filter((source) => source.publishedAt);
  const stale = dated.filter((source) => {
    const months = monthsBetween(source.publishedAt, now);
    return Number.isFinite(months) && months > threshold;
  });
  if (stale.length) {
    add({
      type: "outdated_information",
      description: `${stale.length} 个来源发布时间超过 ${threshold} 个月，结论可能已过时。`,
      queryCandidates: [`最新进展：${researchTopic}`],
      priority: "low",
      confidence: 0.5,
      provenance: {
        detector: "rule:recency",
        observed: false,
        basis: stale.slice(0, 4).map((source) => `${source.url || source.id} publishedAt=${source.publishedAt}`),
      },
    });
  }

  const unique = new Map();
  for (const gap of gaps) {
    if (!gap.description) continue;
    const key = `${gap.type}|${gap.description}`;
    if (!unique.has(key)) unique.set(key, gap);
  }
  // 跨缺口去重：同一条查询只保留一次，避免两个缺口把同一个搜索词各搜一遍。
  const usedQueries = new Set();
  const deduped = [];
  for (const gap of unique.values()) {
    const queries = [];
    for (const query of gap.queryCandidates || []) {
      const key = String(query || "").toLowerCase();
      if (!key || usedQueries.has(key)) continue;
      usedQueries.add(key);
      queries.push(query);
    }
    // 原有候选但全部被前面的缺口用过 → 这是“重复查询”，不是“无法生成查询”，必须分开标。
    const hadCandidates = (gap.queryCandidates || []).length > 0;
    deduped.push({
      ...gap,
      queryCandidates: queries,
      queryStatus: queries.length ? "ready" : (hadCandidates ? "duplicate" : "query_unavailable"),
    });
  }
  return deduped.slice(0, MAX_GAPS);
}
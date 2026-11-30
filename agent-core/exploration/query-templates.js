/**
 * Stage 41：Web 检索的“主题化查询模板”。
 *
 * 目标：让一手来源（官方文档、代码仓库、论文、规范）在检索阶段就被优先命中，
 * 而不是先搜到门户/聚合页再指望相关性闸门放行。
 *
 * 约束：
 * - 只生成有限数量的候选查询（默认 3 条），不做递归扩展；
 * - 是否采用、采用几条仍由 executor 的预算与配额决定；
 * - 站点限定只用于“优先级更高的候选”，通用查询始终保留为兜底；
 * - 不访问网络，不做任何打分。
 */

export const QUERY_TEMPLATE_VERSION = "web-query-templates-1.0";

const TYPE_PLANS = Object.freeze({
  technology: [
    { suffix: "官方文档", kind: "official" },
    { site: "github.com", suffix: "", kind: "repository" },
    { suffix: "规范 RFC", kind: "spec" },
  ],
  academic: [
    { suffix: "论文", kind: "academic" },
    { site: "arxiv.org", suffix: "", kind: "preprint" },
    { suffix: "review 综述", kind: "review" },
  ],
  product: [
    { suffix: "官方 参数", kind: "official" },
    { suffix: "实测 评测", kind: "review" },
    { suffix: "价格 配置", kind: "price" },
  ],
  topic: [
    { suffix: "官方 说明", kind: "official" },
    { suffix: "数据 报告", kind: "data" },
    { suffix: "不同观点", kind: "perspective" },
  ],
});

const DEFAULT_PLAN = [
  { suffix: "官方 文档", kind: "official" },
  { suffix: "不同观点", kind: "perspective" },
  { suffix: "数据 报告", kind: "data" },
];

function clean(value, max = 120) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function planFor(researchType) {
  const type = String(researchType?.type || "");
  return TYPE_PLANS[type] || DEFAULT_PLAN;
}

/**
 * 生成按优先级排序的 Web 查询候选。
 * 第一条永远是“最可能命中一手来源”的查询，最后一条保留通用兜底。
 */
export function buildWebQueries({ topic = "", query = "", researchType = {}, limit = 3 } = {}) {
  const base = clean(topic) || clean(query);
  if (!base) return [];
  const plan = planFor(researchType);
  const rows = [];
  const seen = new Set();
  for (const entry of plan) {
    const text = entry.site ? `${base} site:${entry.site}`.trim() : `${base} ${entry.suffix}`.trim();
    const normalized = text.replace(/\s+/g, " ").toLowerCase();
    if (!text || seen.has(normalized)) continue;
    seen.add(normalized);
    rows.push({ query: text, kind: entry.kind, siteLimited: Boolean(entry.site) });
    if (rows.length >= Math.max(1, Number(limit) || 3)) break;
  }
  // 通用兜底：本轮所有模板都失败时，至少还有一个不带后缀的原始查询。
  const fallback = clean(query) || base;
  const normalizedFallback = fallback.replace(/\s+/g, " ").toLowerCase();
  if (rows.length < Math.max(1, Number(limit) || 3) && !seen.has(normalizedFallback)) {
    rows.push({ query: fallback, kind: "generic", siteLimited: false });
  }
  return rows;
}

export function firstWebQuery(options = {}) {
  const rows = buildWebQueries(options);
  return rows[0]?.query || clean(options.query) || "";
}

/** 在当前查询未带来新来源时，给出下一条候选（没有则返回空串）。 */
export function nextWebQuery(currentQuery, options = {}) {
  const rows = buildWebQueries(options);
  const current = clean(currentQuery).replace(/\s+/g, " ").toLowerCase();
  const index = rows.findIndex((row) => row.query.replace(/\s+/g, " ").toLowerCase() === current);
  if (index < 0) return rows[0]?.query || "";
  return rows[index + 1]?.query || "";
}
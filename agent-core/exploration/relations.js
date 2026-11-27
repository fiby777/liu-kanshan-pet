/**
 * 观点关系规则。模型不应把“不同意见”一律判为冲突：
 * 先看适用范围、前提和来源，再用相反词对判断真实冲突。
 */
import { normalizeViewpointRelation } from "./schema.js";

const OPPOSITE_PAIRS = [
  ["适合", "不适合"],
  ["推荐", "不推荐"],
  ["值得", "不值得"],
  ["支持", "反对"],
  ["需要", "不需要"],
  ["高", "低"],
  ["好", "差"],
  ["有效", "无效"],
  ["安全", "危险"],
];

const HEDGE_PATTERN = /(通常|一般|多数|往往|可能|大概|在.{0,12}(情况|条件|场景)下|对于.{0,12}而言|取决于)/;

const STOP = new Set(["这个", "那个", "一种", "可以", "应该", "因为", "所以", "但是", "以及", "就是", "比较", "认为", "观点", "对于", "用户"]);

function words(value) {
  const raw = String(value || "").toLowerCase();
  const tokens = raw.match(/[a-z0-9]{2,}|[一-鿿]{2,}/g) || [];
  const bigrams = [];
  for (const run of raw.match(/[一-鿿]+/g) || []) {
    for (let index = 0; index < run.length - 1; index += 1) bigrams.push(run.slice(index, index + 2));
  }
  return [...new Set([...tokens, ...bigrams].filter((token) => !STOP.has(token)))];
}
function overlap(a, b) {
  const set = new Set(a);
  return b.filter((token) => set.has(token)).length;
}

function broadOverlap(a, b) {
  const wa = words(a);
  const wb = words(b);
  return overlap(wa, wb) >= Math.min(2, Math.min(wa.length, wb.length));
}

function hasOpposite(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  for (const [x, y] of OPPOSITE_PAIRS) {
    if ((left.includes(x) && right.includes(y)) || (left.includes(y) && right.includes(x))) return true;
  }
  return false;
}

function sourceOverlap(a, b) {
  const set = new Set(a?.sourceIds || []);
  return (b?.sourceIds || []).some((id) => set.has(id));
}

export function classifyPair(left, right) {
  if (!left?.claim || !right?.claim || left.id === right.id) return null;
  const premiseDifferent = Boolean(left.premises?.length && right.premises?.length) &&
    !broadOverlap(left.premises.join(" "), right.premises.join(" "));
  const scopeDifferent = Boolean(left.scope?.length && right.scope?.length) &&
    !broadOverlap(left.scope.join(" "), right.scope.join(" "));
  const sameTopic = broadOverlap(left.claim, right.claim);

  if (scopeDifferent) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "different_scope", confidence: "medium",
      nuance: "qualifies", scopeDiff: true,
      rationale: "两者适用条件不同，不能直接判定为相反结论。",
    });
  }
  if (premiseDifferent) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "different_premises", confidence: "medium",
      nuance: "depends_on", premiseDiff: true,
      rationale: "两者依赖的前提不同，需分别验证前提。",
    });
  }
  if (sourceOverlap(left, right) && sameTopic) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "supplements", confidence: "high",
      nuance: "extends",
      rationale: "同一来源中的不同侧面，属于补充关系。",
    });
  }
  if (sameTopic && hasOpposite(left.claim, right.claim)) {
    const hedged = HEDGE_PATTERN.test(left.claim) || HEDGE_PATTERN.test(right.claim);
    const narrowed = Boolean(left.scope?.length || right.scope?.length || left.premises?.length || right.premises?.length);
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "conflicts", confidence: "medium",
      nuance: hedged || narrowed ? "qualifies" : "partially_supports",
      rationale: hedged || narrowed
        ? "同主题下出现相反倾向，但至少一方给出条件或前提，应视为条件性分歧。"
        : "同主题下出现相反倾向的主张，需核对证据与适用条件。",
    });
  }
  if (sameTopic) {
    const oneHasPremise = Boolean(left.premises?.length) !== Boolean(right.premises?.length);
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "supplements", confidence: "low",
      nuance: oneHasPremise ? "extends" : "",
      rationale: "主题相关，未发现直接相反表达。",
    });
  }
  const hasEvidence = Boolean(left.evidenceIds?.length) && Boolean(right.evidenceIds?.length);
  if (!hasEvidence) {
    const asymmetricPremise = Boolean(left.premises?.length) !== Boolean(right.premises?.length);
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "insufficient_evidence", confidence: "low",
      nuance: asymmetricPremise ? "depends_on" : "",
      rationale: "至少一方缺少可追溯证据，关系暂不确定。",
    });
  }
  // 双方都有可追溯证据但主张讨论对象不同：这是“不相关”，不能说成“证据不足”。
  return normalizeViewpointRelation({
    from: left.id, to: right.id, type: "unrelated", confidence: "low",
    nuance: "unrelated",
    rationale: "两个主张讨论对象不同，未形成直接支持或对立。",
  });
}

export function classifyViewpointRelations(viewpoints = []) {
  const output = [];
  const limited = viewpoints.slice(0, 24);
  for (let i = 0; i < limited.length; i += 1) {
    for (let j = i + 1; j < limited.length; j += 1) {
      const relation = classifyPair(limited[i], limited[j]);
      if (relation) output.push(relation);
      if (output.length >= 60) return output;
    }
  }
  return output;
}


/** Attach provenance to rule-derived relations. It never upgrades a relation to
 * verified: evidence IDs support the two viewpoints' claims, not the relation
 * itself, so the best non-manual status is "candidate". */
export function attachRelationEvidence(relations = [], viewpoints = [], evidence = []) {
  const evidenceIds = new Set(evidence.map((row) => String(row.id || row.evidenceId || "")).filter(Boolean));
  const byViewpoint = new Map();
  for (const row of evidence) {
    const id = String(row.id || row.evidenceId || "");
    if (!id) continue;
    for (const viewpointId of [...(row.supportsViewpoints || []), ...(row.opposesViewpoints || [])]) {
      const key = String(viewpointId);
      if (!byViewpoint.has(key)) byViewpoint.set(key, new Set());
      byViewpoint.get(key).add(id);
    }
  }
  return relations.map((relation) => {
    const from = String(relation.from || relation.sourceViewpointId || "");
    const to = String(relation.to || relation.targetViewpointId || "");
    const ids = [...new Set([...(byViewpoint.get(from) || []), ...(byViewpoint.get(to) || [])])]
      .filter((id) => evidenceIds.has(id));
    const fromIds = [...(byViewpoint.get(from) || [])].filter((id) => evidenceIds.has(id));
    const toIds = [...(byViewpoint.get(to) || [])].filter((id) => evidenceIds.has(id));
    const bothBound = Boolean(fromIds.length) && Boolean(toIds.length);
    // 分类时看不到关系级证据：双方其实都有可追溯证据时，“证据不足”是误判，改判为“不相关”。
    const retyped = relation.type === "insufficient_evidence" && bothBound;
    const status = relation.status === "unsupported" || relation.status === "rejected"
      ? relation.status
      : ids.length ? "candidate" : "inferred";
    const base = retyped
      ? "两个主张讨论对象不同，未形成直接支持或对立。"
      : (relation.rationale || relation.explanation || "");
    const explanation = ids.length
      ? `${base} 关联证据仅支持相关观点主张，尚未证明关系本身。`
      : `${base} 暂无关联证据，关系仅为推断。`;
    return normalizeViewpointRelation({
      ...relation,
      type: retyped ? "unrelated" : relation.type,
      relationType: retyped ? "unrelated" : relation.relationType,
      nuance: retyped ? "unrelated" : relation.nuance,
      evidenceIds: ids,
      evidenceScope: "viewpoint_claims",
      status,
      explanation,
      rationale: explanation,
    });
  });
}

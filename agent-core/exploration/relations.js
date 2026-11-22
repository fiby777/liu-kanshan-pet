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
      rationale: "两者适用条件不同，不能直接判定为相反结论。",
    });
  }
  if (premiseDifferent) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "different_premises", confidence: "medium",
      rationale: "两者依赖的前提不同，需分别验证前提。",
    });
  }
  if (sourceOverlap(left, right) && sameTopic) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "supplements", confidence: "high",
      rationale: "同一来源中的不同侧面，属于补充关系。",
    });
  }
  if (sameTopic && hasOpposite(left.claim, right.claim)) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "conflicts", confidence: "medium",
      rationale: "同主题下出现相反倾向的主张，需核对证据与适用条件。",
    });
  }
  if (sameTopic) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "supplements", confidence: "low",
      rationale: "主题相关，未发现直接相反表达。",
    });
  }
  if (!left.evidenceIds?.length || !right.evidenceIds?.length) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "insufficient_evidence", confidence: "low",
      rationale: "至少一方缺少可追溯证据，关系暂不确定。",
    });
  }
  return null;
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

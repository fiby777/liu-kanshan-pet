/**
 * 观点关系规则。模型不应把“不同意见”一律判为冲突：
 * 先看适用范围、前提和来源，再用相反词对判断真实冲突。
 */
import { normalizeViewpointRelation } from "./schema.js";

// P1.7-C P1-4：中英文立场词对。词对只是候选信号，是否构成冲突仍要看讨论对象与结论方向。
const OPPOSITE_PAIRS = [
  ["提升", "下降"],
  ["提高", "下降"],
  ["上升", "下降"],
  ["上升", "下滑"],
  ["增加", "下降"],
  ["适合", "不适合"],
  ["推荐", "不推荐"],
  ["值得", "不值得"],
  ["支持", "反对"],
  ["需要", "不需要"],
  ["高", "低"],
  ["好", "差"],
  ["有效", "无效"],
  ["安全", "危险"],
  ["提升", "降低"],
  ["提高", "降低"],
  ["增加", "减少"],
  ["增长", "下降"],
  ["上升", "下降"],
  ["取代", "创造"],
  ["取代", "保留"],
  ["有利", "不利"],
  ["增强", "削弱"],
  ["促进", "抑制"],
  ["替代", "补充"],
  ["替代", "并存"],
  ["加速", "延缓"],
  ["扩大", "缩小"],
  ["改善", "恶化"],
  ["乐观", "悲观"],
  ["必不可少", "可有可无"],
  ["increase", "decrease"],
  ["improve", "worsen"],
  ["raise", "lower"],
  ["replace", "create"],
  ["beneficial", "harmful"],
  ["strengthen", "weaken"],
  ["promote", "inhibit"],
  ["substitute", "complement"],
  ["effective", "ineffective"],
  ["support", "oppose"],
  ["positive", "negative"],
];

const STANCE_WORDS = [...new Set(OPPOSITE_PAIRS.flat())];

function stanceOnlyTokens(value) {
  const set = new Set();
  const raw = String(value || "").toLowerCase();
  for (const word of STANCE_WORDS) {
    if (raw.includes(word)) set.add(word);
  }
  return set;
}

/** 立场词 + 讨论对象 + 方向：同对象/同主语上方向相反才算冲突候选。 */
function stanceProfile(value) {
  const raw = String(value || "");
  const profile = [];
  const clauseStart = (index) => {
    const before = raw.slice(0, index);
    const stop = Math.max(before.lastIndexOf("，"), before.lastIndexOf(","), before.lastIndexOf("。"), before.lastIndexOf("；"), before.lastIndexOf(";"));
    return stop >= 0 ? stop + 1 : 0;
  };
  for (const [positive, negative] of OPPOSITE_PAIRS) {
    for (const [word, polarity] of [[positive, 1], [negative, -1]]) {
      let index = raw.indexOf(word);
      while (index >= 0) {
        const start = clauseStart(index);
        const subject = raw.slice(start, index).trim();
        let tail = raw.slice(index + word.length).replace(/^[的了着过被将把对在与和及、，,。.\s]+/u, "");
        let cut = tail.length;
        for (const other of STANCE_WORDS) {
          const at = tail.indexOf(other);
          if (at >= 0 && at < cut) cut = at;
        }
        const stop = tail.search(/[，,。.；;！!？?]/);
        if (stop >= 0 && stop < cut) cut = stop;
        tail = tail.slice(0, cut).trim();
        if (tail.length >= 2 || subject.length >= 2) {
          profile.push({ object: tail, subject: subject.slice(-24), polarity });
        }
        index = raw.indexOf(word, index + word.length);
      }
    }
  }
  return profile;
}

/** 去掉数字/百分比/量词后比较对象，避免“提升13% vs 下降19%”因数字不同而漏判。 */
function normalizeObject(value) {
  return String(value || "")
    .replace(/\d+(?:\.\d+)?\s*(?:%|％|分钟|小时|天|倍|个百分点|分)?/gu, " ")
    .replace(/[的了着过被将把对在与和及、]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function comparable(left, right) {
  const a = normalizeObject(left);
  const b = normalizeObject(right);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const bigrams = new Set(words(a));
  return words(b).some((token) => bigrams.has(token));
}

/** 情态/否定：用于识别“可以取代 vs 无法取代”这类同动词、不同模态的对立。 */
const MODAL_VERBS = ["取代", "替代", "提升", "提高", "增加", "减少", "降低", "支持", "反对", "有效", "无效", "增强", "削弱", "促进", "抑制"];
const NEGATION_PATTERN = /(无法|不能|不会|不可能|难以|未必|并非|不是|不足以)/u;
/** 明确的适用范围限定：这类差异不是逻辑矛盾，而是适用范围不同。 */
const SCOPE_QUALIFIER_PATTERN = /(门槛|以上|以下|在某些|在部分|在特定|条件|范围内|取决于|视情况|多数情况|少数情况)/u;

function modalProfile(value) {
  const raw = String(value || "");
  const entries = [];
  for (const verb of MODAL_VERBS) {
    let index = raw.indexOf(verb);
    while (index >= 0) {
      // 否定通常在同一个分句内，可能距离动词较远（“难以在…方面取代”），因此按分句起点截取。
      const before = raw.slice(0, index);
      const clauseStart = Math.max(
        before.lastIndexOf("，"), before.lastIndexOf(","), before.lastIndexOf("。"),
        before.lastIndexOf("；"), before.lastIndexOf(";"), before.lastIndexOf("："), before.lastIndexOf(":"),
      );
      const window = raw.slice(clauseStart >= 0 ? clauseStart + 1 : 0, index);
      const negative = NEGATION_PATTERN.test(window);
      let tail = raw.slice(index + verb.length).replace(/^[的了着过被将把对在与和及、，,。.\s]+/u, "");
      const stop = tail.search(/[，,。.；;！!？?]/);
      if (stop >= 0) tail = tail.slice(0, stop);
      if (tail.trim().length >= 2) {
        entries.push({ verb, object: tail.trim(), polarity: negative ? -1 : 1 });
      }
      index = raw.indexOf(verb, index + verb.length);
    }
  }
  return entries;
}

function sharesModalStance(leftClaim, rightClaim) {
  const left = modalProfile(leftClaim);
  const right = modalProfile(rightClaim);
  for (const a of left) {
    for (const b of right) {
      if (a.verb !== b.verb || a.polarity === b.polarity) continue;
      if (comparable(a.object, b.object)) return true;
    }
  }
  return false;
}

/** 只有方向相反且讨论对象（或主语）可比时才视为冲突候选。 */
function sharesStanceObject(leftClaim, rightClaim) {
  const leftProfile = stanceProfile(leftClaim);
  const rightProfile = stanceProfile(rightClaim);
  for (const a of leftProfile) {
    for (const b of rightProfile) {
      if (a.polarity === b.polarity) continue;
      if (comparable(a.object, b.object)) return true;
      if (!normalizeObject(a.object) && !normalizeObject(b.object) && comparable(a.subject, b.subject)) return true;
      if (comparable(a.subject, b.subject) && comparable(a.object, b.object)) return true;
      if (a.verb && a.verb === b.verb && comparable(a.object, b.object)) return true;
    }
  }
  return false;
}

/** 去掉立场词后剩下的“讨论对象”tokens，用于避免“提升效率 vs 降低价格”被误判为冲突。 */
/** 对象头部是否同一事物：只做包含/相等比较，避免“团队效率 vs 服务器效率”因共享“效率”被当成同对象。 */
function similarObjectHead(left, right) {
  const a = normalizeObject(left);
  const b = normalizeObject(right);
  if (!a || !b) return true;
  return a === b || a.includes(b) || b.includes(a);
}

/** 句首范围短语： “在制造业，” / “在中国市场，” 这类限定的是适用范围，不是结论冲突。 */
function leadingScopePhrase(value) {
  const raw = String(value || "").trim().replace(/[。！？!?]+$/u, "");
  const clause = raw.match(/^在([^，,。；;]{2,14})[，,]/u);
  if (clause) return clause[1].trim();
  const fit = raw.match(/(?:不适合|适合|适用于|针对)([^，,。；;]{1,14})$/u);
  if (fit) return fit[1].trim();
  return "";
}

/** 单侧条件句：一方以“如果/若/一旦”为前提，另一方是无条件断言。 */
function isConditionalClaim(value) {
  return /^(如果|若|假如|假设|一旦|倘若)/u.test(String(value || "").trim());
}

/** 拉丁字母主体（Node.js、Python、React…），用于跨领域判定。 */
const LATIN_STOP = new Set(["ai", "api", "ok", "the", "and"]);
function latinSubjects(value) {
  const raw = String(value || "").toLowerCase();
  const tokens = raw.match(/[a-z][a-z0-9.+_-]{1,}/g) || [];
  return [...new Set(tokens.filter((token) => !LATIN_STOP.has(token)))];
}

/** 动词开头的观点（“提升团队效率…”），取动词后的对象短语用于判断对象是否可比。 */
function leadingVerbObject(value) {
  const raw = String(value || "").trim();
  for (const verb of MODAL_VERBS) {
    if (!raw.startsWith(verb)) continue;
    const tail = raw.slice(verb.length).split(/[需要能够可以会将要，,。；;]/u)[0];
    return { verb, object: tail.trim() };
  }
  return null;
}

function coreTokens(value) {
  let raw = String(value || "").toLowerCase();
  for (const word of STANCE_WORDS) raw = raw.split(word).join(" ");
  return words(raw).filter((token) => !STANCE_WORDS.includes(token));
}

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

function classifyPairRule(left, right) {
  if (!left?.claim || !right?.claim || left.id === right.id) return null;
  const premiseDifferent = Boolean(left.premises?.length && right.premises?.length) &&
    !broadOverlap(left.premises.join(" "), right.premises.join(" "));
  const scopeDifferent = Boolean(left.scope?.length && right.scope?.length) &&
    !broadOverlap(left.scope.join(" "), right.scope.join(" "));
  const sameTopic = broadOverlap(left.claim, right.claim);

  const opposite = hasOpposite(left.claim, right.claim);
  // 冲突判定要早于“前提不同”：否则只要双方都写了前提，真实对立永远被归为 different_premises。
  // 但仍要求讨论对象重叠（去掉立场词后至少共享一个实词），避免“提升效率 vs 降低价格”这类假阳性。
  const coreShared = overlap(coreTokens(left.claim), coreTokens(right.claim));
  const coreComparable = coreShared >= 1 || (coreShared === 0 && sameTopic && opposite && words(left.claim).length <= 4 && words(right.claim).length <= 4);
  const explicitScopeDiff = Array.isArray(left.scope) && left.scope.length && Array.isArray(right.scope) && right.scope.length
    && !left.scope.some((item) => right.scope.includes(item));
  const sameObject = (opposite && sharesStanceObject(left.claim, right.claim)) || sharesModalStance(left.claim, right.claim);
  const scopeQualified = SCOPE_QUALIFIER_PATTERN.test(String(left.claim || "")) || SCOPE_QUALIFIER_PATTERN.test(String(right.claim || ""));
  // 优先级：双方显式声明不同范围 → different_scope（沿用既有契约）；
  // 仅单侧带适用限定（如“在…门槛以上”）→ different_premises + qualifies；否则继续判冲突。
  if (sameObject && scopeQualified && !explicitScopeDiff) {
    return {
      type: "different_premises",
      confidence: "medium",
      nuance: "qualifies",
      reason: "双方限定了不同的适用范围，不构成实质逻辑矛盾。",
      premiseDiff: Boolean(left.premises?.length || right.premises?.length) || scopeQualified,
      scopeDiff: true,
    };
  }
  if (sameObject && explicitScopeDiff) {
    return {
      type: "different_scope",
      confidence: "medium",
      nuance: "qualifies",
      reason: "双方声明的适用范围不同，属于范围差异而非结论冲突。",
      scopeDiff: true,
      premiseDiff: false,
    };
  }
  // 跨领域：两侧都有拉丁主体且完全不重叠、且双方都没有立场/情态词 → 不是同一讨论对象。
  const leftLatin = latinSubjects(left.claim);
  const rightLatin = latinSubjects(right.claim);
  const latinShared = leftLatin.filter((token) => rightLatin.includes(token));
  const stanceFree = !opposite && !modalProfile(left.claim).length && !modalProfile(right.claim).length;
  if (leftLatin.length && rightLatin.length && !latinShared.length && stanceFree) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "unrelated", confidence: "medium",
      nuance: "unrelated",
      rationale: "两侧讨论的是不同对象/技术栈，缺少同一比较维度。",
    });
  }

  // 动词开头且同方向、对象不同（“提升团队效率” vs “提升服务器效率”）→ 不构成互补或冲突。
  const leftVerb = leadingVerbObject(left.claim);
  const rightVerb = leadingVerbObject(right.claim);
  if (leftVerb && rightVerb && leftVerb.verb === rightVerb.verb &&
      !similarObjectHead(leftVerb.object, rightVerb.object) &&
      !hasOpposite(left.claim, right.claim)) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "unrelated", confidence: "medium",
      nuance: "unrelated",
      rationale: "两者作用对象不同，不能视为同一主张的补充或冲突。",
    });
  }

  // 单侧条件句：一方有“如果…”前提，另一方无条件断言 → 前提不同，不能直接判冲突。
  if (isConditionalClaim(left.claim) !== isConditionalClaim(right.claim)) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "different_premises", confidence: "medium",
      nuance: "depends_on", premiseDiff: true,
      rationale: "一方带有条件前提，另一方是无条件断言，需分别验证前提。",
    });
  }

  // 句首/句末的适用范围短语不同（“在制造业，” vs “在软件开发行业，”；“适合成熟团队” vs “不适合初创团队”）。
  const leftScope = leadingScopePhrase(left.claim);
  const rightScope = leadingScopePhrase(right.claim);
  const scopeClauseDiff = Boolean(leftScope && rightScope) &&
    normalizeObject(leftScope) !== normalizeObject(rightScope) &&
    !normalizeObject(leftScope).includes(normalizeObject(rightScope)) &&
    !normalizeObject(rightScope).includes(normalizeObject(leftScope));
  const scopeSharedCore = overlap(coreTokens(left.claim), coreTokens(right.claim)) >= 1;
  if (scopeClauseDiff && (opposite || sameObject || sharesStanceObject(left.claim, right.claim) || scopeSharedCore)) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "different_scope", confidence: "medium",
      nuance: "qualifies", scopeDiff: true,
      rationale: "双方限定了不同的适用范围，结论在各自范围内都可能成立。",
    });
  }

  const coreRatio = Math.max(1, Math.min(coreTokens(left.claim).length, coreTokens(right.claim).length));
  const sameSubject = coreShared / coreRatio >= 0.5;
  if (scopeDifferent && (sameObject || sameSubject)) {
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "different_scope", confidence: "medium",
      nuance: "qualifies", scopeDiff: true,
      rationale: "两者适用条件不同，不能直接判定为相反结论。",
    });
  }
  if (sameObject && coreComparable && (sameTopic || coreShared >= 2)) {
    const hedged = HEDGE_PATTERN.test(left.claim) || HEDGE_PATTERN.test(right.claim);
    const narrowed = Boolean(left.scope?.length || right.scope?.length || left.premises?.length || right.premises?.length);
    return normalizeViewpointRelation({
      from: left.id, to: right.id, type: "conflicts", confidence: hedged || narrowed ? "medium" : "high",
      nuance: hedged || narrowed ? "qualifies" : "",
      scopeDiff: scopeDifferent || undefined,
      premiseDiff: premiseDifferent || undefined,
      rationale: hedged || narrowed
        ? "同主题、同讨论对象下出现相反方向的主张，但至少一方限定条件，属于条件性冲突。"
        : "同主题、同讨论对象下出现方向相反的结论，构成实质冲突。",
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
/** 对外统一入口：补齐 from/to/status/confidenceScore 等关系字段。 */
export function classifyPair(left, right) {
  const relation = classifyPairRule(left, right);
  if (!relation || !left?.id || !right?.id) return null;
  return normalizeViewpointRelation({ from: left.id, to: right.id, ...relation });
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

const CONFLICT_TYPES = ["conflicts", "opposes", "contradicts", "evidence_against"];

/** P1.7-C P1-4：冲突统计只认真实字段，按观点对去重，并区分候选与已验证。 */
export function summarizeConflicts(relations = []) {
  const list = Array.isArray(relations) ? relations : [];
  const pairs = new Map();
  for (const row of list) {
    const type = String(row?.type || row?.relationType || "");
    if (!CONFLICT_TYPES.includes(type)) continue;
    const from = String(row?.from || row?.sourceViewpointId || "");
    const to = String(row?.to || row?.targetViewpointId || "");
    if (!from || !to || from === to) continue;
    const key = [from, to].sort().join("|");
    const status = String(row?.status || "");
    const verified = status === "verified" && Array.isArray(row?.evidenceIds) && row.evidenceIds.length > 0;
    const existing = pairs.get(key) || { from, to, types: new Set(), verified: false, candidate: false };
    existing.types.add(type);
    if (verified) existing.verified = true;
    else existing.candidate = true;
    pairs.set(key, existing);
  }
  const rows = [...pairs.values()];
  return {
    total: rows.length,
    verified: rows.filter((row) => row.verified).length,
    candidate: rows.filter((row) => !row.verified).length,
    types: rows.reduce((acc, row) => {
      for (const type of row.types) acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {}),
    pairs: rows.map((row) => ({ from: row.from, to: row.to, types: [...row.types], verified: row.verified })),
  };
}

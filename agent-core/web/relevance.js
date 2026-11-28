/**
 * 阶段四十 P1.6-B2：搜索相关性判断（分层，可解释，不按域名一刀切）。
 *
 * 五层：主题（topic）／研究问题（question）／标题（title）／摘要（snippet）／正文（body）。
 * 相关性判断只看内容文本，不看域名；域名只用于后续来源类型分类（B3），不参与准入。
 *
 * 三条硬约束（B2 验收点）：
 *   1) 单个词命中不等于相关：至少两个有区分度的词命中，或单个词覆盖了足够大的查询权重。
 *   2) 标题不匹配不能自动拒掉正文相关的页面（body 相关时判 accept 并注明）。
 *   3) 标题匹配不能自动接受正文无关的页面（body 明确无关时判 degrade/reject 并注明）。
 * 信息不足时返回 uncertain，不猜。
 */

export const RELEVANCE_VERSION = "relevance-2.0";

/** 判定等级：accept 直接进正常分析；degrade 保留但标记降级；reject 丢弃；uncertain 证据不足。 */
export const RELEVANCE_VERDICTS = ["accept", "degrade", "reject", "uncertain"];

/** 英文停用词：只去掉语法词，缩写与领域词一律保留。 */
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "how", "what", "why", "are", "was", "were", "is", "be", "been",
  "of", "to", "in", "on", "at", "by", "as", "or", "an", "a", "it", "its", "this", "that", "these",
  "those", "from", "into", "than", "then", "so", "such", "can", "could", "should", "would", "will",
  "vs", "versus", "about", "more", "most", "some", "any", "all", "not", "no",
]);

/** 技术缩写：两三个字母也要按内容词计权（AI/API/RAG 等）。 */
const TECH_ABBREVIATIONS = new Set([
  "ai", "ml", "dl", "nlp", "llm", "rag", "gpt", "api", "sdk", "cli", "ui", "ux", "db", "os",
  "js", "ts", "css", "html", "sql", "cpu", "gpu", "tpu", "ram", "ssd", "vm", "k8s", "ci", "cd",
  "cnn", "rnn", "lstm", "etl", "crm", "erp", "saas", "paas", "iaas", "cdn", "dns", "tcp", "udp",
  "http", "https", "json", "xml", "yaml", "csv", "pdf", "iot", "ar", "vr", "xr", "qps", "tps",
]);

/** 泛词：出现在查询里不代表主题（“补充/资料/官方/文档”这类占位词）。 */
const GENERIC_WORDS = new Set([
  "补充", "资料", "内容", "问题", "主题", "观点", "证据", "案例", "数据", "官方", "文档", "研究",
  "分析", "介绍", "相关", "方面", "情况", "信息", "进行", "以及", "我们", "他们", "可以", "需要",
  "如何", "什么", "哪些", "这个", "这些", "那些", "目前", "现在", "一种", "一些", "非常", "比较",
  "评测", "对比", "推荐", "最新", "全部", "详细", "具体", "主要", "基本",
  "该子", "子问", "子问题", "一下", "一点", "方面", "时候", "因为", "所以",
]);

/** 查询里出现但不能单独作为相关性依据的宽泛词（权重降低但不丢弃）。 */
const BROAD_WORDS = new Set(["agent", "agents", "system", "systems", "model", "models", "platform", "platforms", "tool", "tools", "框架", "系统", "平台", "模型", "工具", "技术", "路线", "架构"]);

/** 中文虚词：含这些字的二元组多为“语法粘合”（如 及其/构及/的技），不算主题词。 */
const FUNCTION_CHARS = new Set([..."的及和与在对中为是了着把被从到地得之其此该各每"]);

const CJK_RE = /[\u4e00-\u9fff]+/g;
const LATIN_RE = /[a-z][a-z0-9.+#-]*/g;

export function normText(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase()
    // “Node .js”“Python .org”这类排版空格会切断词形，还原成 node.js / python.org。
    .replace(/([a-z0-9])\s*\.\s*([a-z])/g, "$1.$2")
    .trim();
}

/** 英文/技术词按词边界匹配，避免 “ai” 命中 “artificial” 这类子串误判。 */
function containsToken(haystack, token) {
  if (/^[a-z0-9]/.test(token)) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack);
  }
  return haystack.includes(token);
}

/**
 * 把一段文本切成带权重的查询词。
 * 权重：领域中文二元组 3；技术缩写 2.5；普通英文词 2；宽泛词 1；其它两字母词 0.5；泛词 0（丢弃）。
 */
export function tokenize(text) {
  const source = normText(text);
  const out = new Map();
  const push = (token, weight) => {
    if (!token || weight <= 0) return;
    const previous = out.get(token) || 0;
    if (weight > previous) out.set(token, weight);
  };

  for (const word of source.match(LATIN_RE) || []) {
    const token = word.replace(/[.+#-]+$/, "");
    if (!token || STOP_WORDS.has(token)) continue;
    if (TECH_ABBREVIATIONS.has(token)) push(token, 2.5);
    else if (BROAD_WORDS.has(token)) push(token, 1);
    else if (token.length <= 2) push(token, 0.5);
    else push(token, 2);
  }

  for (const run of source.match(CJK_RE) || []) {
    if (run.length < 2) continue;
    // 标出被泛词覆盖的字符：泛词相邻时跨界的 bigram（“官方文档”里的“方文”）也不是主题词，
    // 否则会稀释真实命中词的覆盖率，把真正的官方页面判成不相关。
    const genericMask = new Array(run.length).fill(false);
    for (const word of GENERIC_WORDS) {
      if (word.length < 2) continue;
      let from = run.indexOf(word);
      while (from >= 0) {
        for (let offset = 0; offset < word.length; offset += 1) genericMask[from + offset] = true;
        from = run.indexOf(word, from + 1);
      }
    }
    for (let index = 0; index + 1 < run.length; index += 1) {
      const bigram = run.slice(index, index + 2);
      if (GENERIC_WORDS.has(bigram)) continue;
      if (genericMask[index] && genericMask[index + 1]) continue;
      if (FUNCTION_CHARS.has(bigram[0]) || FUNCTION_CHARS.has(bigram[1])) push(bigram, 0.5);
      else if (BROAD_WORDS.has(bigram)) push(bigram, 1);
      else push(bigram, 3);
    }
  }

  return [...out.entries()].map(([token, weight]) => ({ token, weight }));
}

/** 查询词集合：主题词权重最高，研究问题补充，原始查询兜底；同一词取最高权重。 */
export function buildQueryTokens({ topic = "", question = "", query = "" } = {}) {
  const merged = new Map();
  const add = (text, factor, layer) => {
    for (const item of tokenize(text)) {
      const weight = item.weight * factor;
      const previous = merged.get(item.token);
      if (!previous || weight > previous.weight) {
        merged.set(item.token, { token: item.token, weight, layers: previous ? [...new Set([...previous.layers, layer])] : [layer] });
      } else if (!previous.layers.includes(layer)) {
        previous.layers.push(layer);
      }
    }
  };
  if (topic) add(topic, 1, "topic");
  if (question) add(question, 0.8, "question");
  if (!topic && !question && query) add(query, 1, "query");
  if (topic && question && query) add(query, 0.5, "query");
  // “node.js”“vue-router”这类复合名整体命中算一个词，但页面也可能只写其中一部分
  // （“Node.js 中文网”与“Node 文档”）。拆出组成词单独计权，避免一个复合词
  // 因为凑不满两个命中词而被判成无关。
  for (const item of [...merged.values()]) {
    if (!/[a-z]/.test(item.token) || !/[.\-_]/.test(item.token)) continue;
    const parts = item.token.split(/[.\-_]+/).filter((part) => part.length >= 2 && /^[a-z0-9]+$/.test(part));
    if (parts.length < 2) continue;
    for (const part of parts) {
      if (!merged.has(part)) merged.set(part, { token: part, weight: 1.5, layers: [...item.layers] });
    }
  }
  return [...merged.values()];
}

function layerOf(tokens, text, factor = 1) {
  const haystack = normText(text);
  const total = tokens.reduce((sum, item) => sum + item.weight, 0);
  if (!haystack || !total) {
    return { coverage: 0, matched: 0, weight: 0, total, tokens: [] };
  }
  const matched = tokens.filter((item) => containsToken(haystack, item.token));
  const weight = matched.reduce((sum, item) => sum + item.weight, 0);
  return {
    coverage: Math.min(1, (weight / total) * factor),
    matched: matched.length,
    weight,
    total,
    tokens: matched.map((item) => item.token).slice(0, 12),
  };
}

/**
 * 单层是否“算命中”：至少两个词，或查询只有一个词时命中一个；
 * 同时覆盖率不能只是擦边（>= 0.2）。
 */
function layerHits(layer, tokenCount) {
  if (!layer.matched) return false;
  const enough = tokenCount <= 1 ? layer.matched >= 1 : layer.matched >= 2;
  if (!enough) return false;
  // 长问句会把分词分母撑得很大（30 个词时两个强词也只有 0.15 覆盖率），
  // 单看覆盖率会稳定误杀真实相关页。命中两个以上强词且命中权重 >= 4
  // 已经足以说明这一层说的是同一件事；否则再看覆盖率是否过线。
  if (layer.matched >= 2 && layer.weight >= 4) return true;
  return layer.coverage >= 0.2;
}

const SCORE_WEIGHTS = { title: 1, snippet: 0.95, body: 1 };

/**
 * 评估一条结果/页面的相关性。
 * @param {object} input {topic, question, query, title, snippet, url, body}
 * @returns {{version, verdict, score, reason, layers, queryTokens, topicCoverage}}
 */
export function evaluateRelevance(input = {}) {
  const { topic = "", question = "", query = "", title = "", snippet = "", url = "", body = "" } = input;
  const tokens = buildQueryTokens({ topic, question, query });
  const tokenCount = tokens.length;

  const layers = {
    title: layerOf(tokens, title),
    snippet: layerOf(tokens, snippet),
    body: layerOf(tokens, body),
  };

  const base = {
    version: RELEVANCE_VERSION,
    queryTokens: tokens.map((item) => item.token).slice(0, 20),
    layers,
    topicCoverage: topic ? layerOf(tokens.filter((item) => item.layers.includes("topic")), title + " " + snippet + " " + body).coverage : null,
  };

  if (!tokenCount) {
    const hasQueryText = Boolean(normText(topic) || normText(question) || normText(query));
    // 查询有文本但没有任何内容词（例如“补充 该子问题 资料”）：这类查询不可能判断相关，
    // 一律不接受；查询本身为空时才返回 uncertain。
    return hasQueryText
      ? { ...base, verdict: "reject", score: 0, reason: "query_unusable" }
      : { ...base, verdict: "uncertain", score: null, reason: "query_tokens_unavailable" };
  }

  const titleHits = layerHits(layers.title, tokenCount);
  const snippetHits = layerHits(layers.snippet, tokenCount);
  const bodyHits = layerHits(layers.body, tokenCount);
  const bodyProvided = Boolean(normText(body));

  // 中文查询 + 纯英文正文：词面重叠不足，既不能判相关也不能判不相关，交给人工/下一步。
  // 标题或摘要已经命中时不算“无法判断”。
  const cjkQuery = tokens.some((item) => /[\u4e00-\u9fff]/.test(item.token));
  const bodyText = normText(body);
  const bodyIsLatin = bodyProvided && !/[\u4e00-\u9fff]/.test(bodyText);
  if (cjkQuery && bodyIsLatin && bodyText.length >= 400 && !titleHits && !snippetHits) {
    return { ...base, verdict: "uncertain", score: null, reason: "cross_language_uncertain" };
  }

  // 正文明确相关：即使标题完全不匹配也接受（标题无关 ≠ 内容无关）。
  if (tokenCount >= 2 && bodyHits && !titleHits) {
    // 标题没命中、正文命中：只有正文覆盖足够强才接受，否则降级保留（不直接丢弃）。
    if (layers.body.coverage >= 0.6) {
      return {
        ...base,
        verdict: "accept",
        score: scoreOf(layers, { bonus: 0 }),
        reason: "body_relevant_title_mismatch",
      };
    }
    return {
      ...base,
      verdict: "degrade",
      score: Math.min(49, scoreOf(layers, { bonus: 0 })),
      reason: "partial_body_match",
    };
  }

  // 正文明确无关：即使标题命中也不能算接受。
  if (bodyProvided && normText(body).length >= 600 && layers.body.coverage < 0.15 && titleHits) {
    return {
      ...base,
      verdict: "degrade",
      score: Math.min(40, scoreOf(layers, { bonus: 0 })),
      reason: "title_match_body_irrelevant",
    };
  }

  // 命中两个以上强词（英文词/技术缩写/中文内容二元组）本身就是强信号：
  // 长问句下覆盖率被分母稀释，不能只用覆盖率决定去留，给这类命中一个分数下限。
  const strongHit = [layers.title, layers.snippet, layers.body].some(
    (layer) => layer.matched >= 2 && layer.weight >= 4,
  );
  const rawScore = scoreOf(layers, {
    bonus: [titleHits, snippetHits, bodyHits].filter(Boolean).length >= 2 ? 8 : 0,
    penalty: titleHits && !snippetHits && !bodyHits ? 8 : 0,
  });
  const score = strongHit ? Math.max(rawScore, 55) : rawScore;

  // 查询只有一个内容词时，仅正文命中不足以判“相关”：正文里顺带提到一个词太容易。
  if (tokenCount === 1 && !titleHits && !snippetHits && bodyHits) {
    return {
      ...base,
      verdict: "degrade",
      score: Math.min(45, scoreOf(layers, { bonus: 0 })),
      reason: "single_token_body_only",
    };
  }

  if (!titleHits && !snippetHits && !bodyHits) {
    return { ...base, verdict: "reject", score: Math.min(score, 20), reason: "no_layer_match" };
  }
  if (score >= 50) {
    return { ...base, verdict: "accept", score, reason: titleHits ? "title_match" : "snippet_match" };
  }
  if (score >= 25) {
    return { ...base, verdict: "degrade", score, reason: "partial_match" };
  }
  return { ...base, verdict: "reject", score, reason: "weak_match" };
}

function scoreOf(layers, { bonus = 0, penalty = 0 } = {}) {
  let best = 0;
  for (const [name, layer] of Object.entries(layers)) {
    best = Math.max(best, layer.coverage * (SCORE_WEIGHTS[name] || 1));
  }
  const raw = best * 100 + bonus - penalty;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/** 兼容旧接口：只有判定不是 reject 才算相关。 */
export function isRelevant(query, item) {
  // 空查询不拦（调用方本就会拒绝空查询）；这里不制造“误伤”。
  if (!String(query || "").trim()) return true;
  const result = evaluateRelevance({
    query,
    title: item?.title || "",
    snippet: item?.snippet || "",
    url: item?.url || "",
  });
  return result.verdict !== "reject" && result.verdict !== "uncertain";
}

/** 过滤：reject 丢弃；accept/degrade 保留并附带判定，uncertain 保留但标记待定。 */
export function filterRelevant(query, results) {
  return (results || [])
    .map((item) => {
      const relevance = evaluateRelevance({
        query,
        title: item.title || "",
        snippet: item.snippet || "",
        url: item.url || "",
      });
      return { ...item, relevance };
    })
    .filter((item) => item.relevance.verdict !== "reject");
}
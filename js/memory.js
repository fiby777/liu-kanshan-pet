/**
 * 刘看山 AI 桌宠 2.0 —— 阶段十三：本地长期记忆与短期上下文摘要。
 *
 * 本模块只做纯数据计算，不直接访问 DOM 或 chrome.storage，
 * 便于在浏览器测试与 Node 侧复用；所有写入都由调用方决定。
 */
(function initMemory(global) {
  "use strict";

  const CATEGORIES = ["preference", "learning", "project", "interaction", "task"];
  const CATEGORY_LABELS = {
    preference: "用户偏好",
    learning: "学习记忆",
    project: "项目记忆",
    interaction: "交互偏好",
    task: "临时任务",
  };
  const SOURCE_LABELS = {
    user_explicit: "用户明确要求",
    user_confirmed: "用户确认",
    inferred: "规则推断",
    manual: "手动添加",
    semantic_model: "语义记忆",
    local_rule: "本地规则",
    fallback: "降级结果",
  };

  const MEMORY_LIMIT = 100;
  const CANDIDATE_LIMIT = 5;
  const DISMISSED_LIMIT = 50;
  const MEMORY_CONTENT_LIMIT = 300;
  const MEMORY_SUMMARY_LIMIT = 80;
  const CONTEXT_SUMMARY_LIMIT = 600;
  const RETRIEVAL_LIMITS = { chat: 3, study: 5, reading: 4, task: 3, emotion: 2, project: 8 };

  const DEFAULT_SETTINGS = {
    autoCapture: true,
    useMemories: true,
    maxPerChat: 3,
    personalize: true,
    personalStyle: "auto",
    updated_at: null,
  };

  const MEMORY_STATES = ["current", "historical"];
  const PERSONAL_STYLES = ["auto", "concise", "detailed", "teaching", "technical"];

  // 只用于检索召回，不改变记忆原文；避免“高数/高等数学”这类同义表达完全召不回。
  const TERM_SYNONYMS = {
    高数: ["高等数学", "微积分", "数学"],
    高等数学: ["高数", "微积分", "数学"],
    桌宠: ["宠物", "看山", "桌宠项目"],
    编程: ["代码", "开发", "实现"],
    代码: ["编程", "开发", "实现"],
    复习: ["巩固", "练习"],
    模型: ["provider", "模型商"],
  };

  const SENSITIVE_RULES = [
    { id: "credential", re: /(api[\s_-]?key|access[\s_-]?token|secret|密码|口令|验证码|私钥)/i, label: "访问凭据或密码" },
    { id: "identity", re: /(身份证|护照号|银行卡|信用卡|社保号)/, label: "证件或金融信息" },
    { id: "address", re: /(家庭住址|具体住址|门牌号|实时定位|现在在.{0,6}(路|街|小区))/, label: "精确位置或住址" },
    { id: "contact", re: /(?:^|[^\d])1[3-9]\d{9}(?:[^\d]|$)/, label: "手机号码" },
    { id: "health", re: /(确诊|病历|用药|抑郁|焦虑症|心理疾病|身体状况)/, label: "健康或心理信息" },
    { id: "family", re: /(家庭矛盾|家暴|离婚|亲属的隐私)/, label: "家庭敏感信息" },
  ];

  const STOPWORDS = new Set([
    "这个", "那个", "什么", "怎么", "可以", "我们", "你们", "他们", "自己", "现在",
    "今天", "明天", "以后", "一个", "一下", "还是", "就是", "因为", "所以", "但是",
    "如果", "然后", "已经", "没有", "不是", "觉得", "希望", "帮我", "告诉", "知道",
  ]);

  const CATEGORY_HINTS = {
    project: /(项目|开发|代码|架构|技术栈|阶段|版本|仓库|桌宠|agent\s*core|bug|重构|接口|部署)/i,
    learning: /(学习|复习|课程|考试|知识点|数学|高数|微积分|英语|论文|读书|练习|题目|定理)/,
    interaction: /(回答|语气|简洁|详细|步骤|提醒|主动|风格|交流|讲解|解释|不要客服腔)/,
    preference: /(喜欢|偏好|习惯|更愿意|不喜欢|希望|请用|中文|英文)/,
    task: /(正在做|当前任务|接下来|这周|本周|今天要|目标|待办|计划)/,
  };

  const EXPLICIT_RE = /(记住|记一下|记下|帮我记|别忘|不要忘记|以后都|从今以后)/;
  const SUPPRESS_RE = /((不要|别|不用|不需要)(记住|记下|保存|记录))|(忘记(这条|它|刚才))|(删掉.{0,6}记忆)/;

  function nowIso() {
    return new Date().toISOString();
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeSpaces(text) {
    return String(text == null ? "" : text)
      .replace(/\s+/g, " ")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .trim();
  }

  function truncate(text, maxChars) {
    const chars = Array.from(normalizeSpaces(text));
    if (chars.length <= maxChars) return chars.join("");
    return chars.slice(0, Math.max(0, maxChars - 1)).join("") + "…";
  }

  function makeId(prefix) {
    const random = global.crypto && typeof global.crypto.randomUUID === "function"
      ? global.crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
    return `${prefix || "mem"}_${random}`;
  }

  function normalizeCategory(value) {
    const text = String(value || "").trim();
    if (CATEGORIES.includes(text)) return text;
    const found = CATEGORIES.find((key) => CATEGORY_LABELS[key] === text);
    return found || "preference";
  }

  function normalizeSource(value) {
    return ["user_explicit", "user_confirmed", "inferred", "manual", "semantic_model", "local_rule", "fallback"].includes(value)
      ? value
      : "inferred";
  }

  function normalizeDate(value) {
    if (!value) return null;
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
  }

  function normalizeMemory(raw, options) {
    if (!raw || typeof raw !== "object") return null;
    const content = truncate(raw.content, MEMORY_CONTENT_LIMIT);
    if (!content || content.length < 4) return null;
    const category = normalizeCategory(raw.category);
    const createdAt = normalizeDate(raw.created_at) || nowIso();
    const updatedAt = normalizeDate(raw.updated_at) || createdAt;
    const source = normalizeSource(raw.source);
    return {
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 80) : makeId("mem"),
      category,
      category_label: CATEGORY_LABELS[category],
      content,
      summary: truncate(raw.summary || content, MEMORY_SUMMARY_LIMIT),
      source,
      confidence: Number.isFinite(Number(raw.confidence)) ? clamp(Number(raw.confidence), 0, 1) : 1,
      importance: Number.isFinite(Number(raw.importance)) ? clamp(Number(raw.importance), 0, 1) : 0.6,
      created_at: createdAt,
      updated_at: updatedAt,
      last_used_at: normalizeDate(raw.last_used_at),
      expires_at: normalizeDate(raw.expires_at),
      status: raw.status === "expired" ? "expired" : "active",
      state: MEMORY_STATES.includes(raw.state) ? raw.state : "current",
      supersedes: typeof raw.supersedes === "string" && raw.supersedes.trim()
        ? raw.supersedes.trim().slice(0, 80)
        : null,
      temporary: raw.temporary === true || category === "task",
      history: normalizeHistory(raw.history),
    };
  }

  function normalizeHistory(value) {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => item && typeof item.content === "string" && item.content.trim())
      .map((item) => ({
        content: truncate(item.content, MEMORY_CONTENT_LIMIT),
        summary: truncate(item.summary || item.content, MEMORY_SUMMARY_LIMIT),
        updated_at: normalizeDate(item.updated_at) || nowIso(),
        reason: truncate(item.reason || "", 240),
      }))
      .slice(-5);
  }

  function normalizeMemories(list) {
    if (!Array.isArray(list)) return [];
    const output = [];
    const keys = new Set();
    for (const item of list) {
      const memory = normalizeMemory(item);
      if (!memory) continue;
      const key = `${memory.category}\u0000${memory.content}`;
      if (keys.has(key)) continue;
      keys.add(key);
      output.push(memory);
      if (output.length >= MEMORY_LIMIT) break;
    }
    return output;
  }

  function normalizeSettings(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      autoCapture: source.autoCapture !== false,
      useMemories: source.useMemories !== false,
      maxPerChat: clamp(Number.isFinite(Number(source.maxPerChat)) ? Number(source.maxPerChat) : 3, 1, 8),
      personalize: source.personalize !== false,
      personalStyle: PERSONAL_STYLES.includes(source.personalStyle) ? source.personalStyle : "auto",
      updated_at: normalizeDate(source.updated_at),
    };
  }

  function detectSensitive(text) {
    const value = normalizeSpaces(text);
    const reasons = [];
    for (const rule of SENSITIVE_RULES) {
      if (rule.re.test(value)) reasons.push(rule.label);
    }
    return { sensitive: reasons.length > 0, reasons };
  }

  function shouldSuppress(text) {
    return SUPPRESS_RE.test(normalizeSpaces(text));
  }

  // 人格元信息不是用户记忆：即使说“记住”，也不能把角色设定写进长期记忆。
  const PERSONA_META_RE = /(?:你|刘看山).{0,12}(?:身份|角色|人格|名字|是谁|叫什么|能力|设定|系统提示|桌面宠物|虚拟助手|通用助手|客服机器人|刘看山)/;

  function isPersonaMeta(text) {
    return PERSONA_META_RE.test(normalizeSpaces(text));
  }

  function bigrams(text) {
    const chars = Array.from(normalizeSpaces(text).replace(/[^\p{L}\p{N}]/gu, ""));
    const set = new Set();
    for (let index = 0; index < chars.length - 1; index += 1) {
      const gram = chars[index] + chars[index + 1];
      if (!STOPWORDS.has(gram)) set.add(gram);
    }
    return set;
  }

  function similarity(a, b) {
    const left = bigrams(a);
    const right = bigrams(b);
    if (!left.size || !right.size) return 0;
    let overlap = 0;
    for (const gram of left) if (right.has(gram)) overlap += 1;
    return (2 * overlap) / (left.size + right.size);
  }

  function isDuplicate(candidate, memories) {
    const content = candidate && candidate.content ? candidate.content : "";
    for (const memory of Array.isArray(memories) ? memories : []) {
      if (memory.status !== "active") continue;
      if (memory.content === content) return memory;
      if (similarity(memory.content, content) >= 0.72) return memory;
    }
    return null;
  }

  function detectCategory(text, explicit) {
    const value = normalizeSpaces(text);
    for (const key of ["project", "learning", "interaction", "preference", "task"]) {
      if (CATEGORY_HINTS[key].test(value)) return key;
    }
    return explicit ? "preference" : "preference";
  }

  function cleanMemoryContent(text) {
    let value = normalizeSpaces(text);
    value = value.replace(/^(请|麻烦)?(你)?(帮我)?(记住|记一下|记下|别忘记|不要忘记)[:：,，\s]*/u, "");
    value = value.replace(/^(以后|从今以后|今后)(都)?[，,\s]*/u, "");
    return normalizeSpaces(value);
  }

  function buildSummary(content) {
    const clean = normalizeSpaces(content).replace(/[。！？!?]+$/u, "");
    const clauses = clean.split(/[，,；;。]/).filter(Boolean);
    const first = clauses.slice(0, 2).join("，");
    return truncate(first || clean, MEMORY_SUMMARY_LIMIT);
  }

  function detectExpiry(category, text) {
    if (category !== "task") return null;
    const days = /(今天|今晚)/.test(text) ? 1 : /(这周|本周)/.test(text) ? 7 : 30;
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }

  /**
   * 从一条用户消息中提取一个记忆候选；不写入存储。
   * @returns {{candidate: object|null, reason: string, sensitive: boolean, suppressed: boolean}}
   */
  function extractCandidate(text, context) {
    const raw = normalizeSpaces(text);
    if (!raw) return { candidate: null, reason: "empty", sensitive: false, suppressed: false };
    if (shouldSuppress(raw)) {
      return { candidate: null, reason: "suppressed", sensitive: false, suppressed: true };
    }
    const sensitive = detectSensitive(raw);
    if (sensitive.sensitive) {
      return { candidate: null, reason: `sensitive:${sensitive.reasons.join(",")}`, sensitive: true, suppressed: false };
    }
    if (isPersonaMeta(raw)) {
      return { candidate: null, reason: "persona_meta", sensitive: false, suppressed: false };
    }

    const explicit = EXPLICIT_RE.test(raw);
    const category = detectCategory(raw, explicit);
    const categoryHint = CATEGORY_HINTS[category].test(raw);
    const content = cleanMemoryContent(raw);
    if (!content || Array.from(content).length < 6) {
      return { candidate: null, reason: "too_short", sensitive: false, suppressed: false };
    }
    // 普通问句、纯情绪表达不做长期记忆，除非用户明确要求记住。
    const looksLikeQuestion = /[?？]\s*$/.test(raw);
    const looksLikeEmotion = /^(今天|现在)?(好|有点|很)?(累|困|烦|焦虑|难过|开心)/.test(raw);
    if (!explicit && (looksLikeQuestion || looksLikeEmotion) && !categoryHint) {
      return { candidate: null, reason: "not_memorable", sensitive: false, suppressed: false };
    }
    if (!explicit && !categoryHint) {
      return { candidate: null, reason: "not_memorable", sensitive: false, suppressed: false };
    }

    const source = explicit ? "user_explicit" : "inferred";
    const importance = explicit ? 0.85 : category === "project" ? 0.78 : category === "task" ? 0.5 : 0.68;
    const candidate = {
      id: makeId("cand"),
      category,
      category_label: CATEGORY_LABELS[category],
      content: truncate(content, MEMORY_CONTENT_LIMIT),
      summary: buildSummary(content),
      source,
      confidence: explicit ? 1 : 0.65,
      importance,
      created_at: nowIso(),
      updated_at: nowIso(),
      last_used_at: null,
      expires_at: detectExpiry(category, raw),
      status: "active",
      reason: explicit ? "用户明确要求记住" : "检测到可能长期有效的信息",
      context: context && context.intent ? String(context.intent).slice(0, 40) : "",
    };
    return { candidate, reason: candidate.reason, sensitive: false, suppressed: false };
  }

  function memoryKey(memory) {
    return `${normalizeCategory(memory.category)}\u0000${normalizeSpaces(memory.content).toLowerCase()}`;
  }

  function candidateKey(candidate) {
    return memoryKey(candidate);
  }

  function stripSensitiveForExport(memories) {
    return normalizeMemories(memories).filter((memory) => !detectSensitive(memory.content).sensitive);
  }

  function extractKeywords(text) {
    const value = normalizeSpaces(text);
    const keywords = new Set();
    for (const word of value.match(/[a-zA-Z][a-zA-Z0-9_-]{1,20}/g) || []) {
      keywords.add(word.toLowerCase());
    }
    const runs = value.match(/[\u4e00-\u9fa5]{2,}/g) || [];
    for (const run of runs) {
      const chars = Array.from(run);
      for (let size = 2; size <= Math.min(4, chars.length); size += 1) {
        for (let index = 0; index + size <= chars.length; index += 1) {
          const token = chars.slice(index, index + size).join("");
          if (!STOPWORDS.has(token)) keywords.add(token);
        }
      }
    }
    return keywords;
  }

  function sceneForIntent(intent, text) {
    const category = intent && intent.category ? String(intent.category) : "";
    if (category === "learning" || category === "reading") return "study";
    if (category === "emotion") return "emotion";
    if (category === "local_tasks") return "task";
    if (/(项目|开发|阶段|架构)/.test(text)) return "project";
    return "chat";
  }

  function categoryForScene(scene, intent) {
    const category = intent && intent.category ? String(intent.category) : "";
    if (category === "learning" || category === "reading") return ["learning", "preference"];
    if (category === "local_tasks") return ["task"];
    if (category === "emotion") return ["interaction", "preference"];
    if (scene === "project") return ["project", "learning"];
    return ["preference", "interaction", "learning", "project"];
  }

  function isExpired(memory, now) {
    if (!memory.expires_at) return false;
    return Date.parse(memory.expires_at) <= (now || Date.now());
  }

  function isTemporaryMemory(memory) {
    if (!memory) return false;
    return memory.temporary === true || memory.category === "task";
  }

  /** 只把到期记忆标记为 expired，不删除原文；调用方决定是否持久化。 */
  function expireMemories(memories, now) {
    const time = now == null ? Date.now() : now;
    return normalizeMemories(memories).map((memory) => {
      if (memory.status === "active" && isExpired(memory, time)) {
        return { ...memory, status: "expired" };
      }
      return memory;
    });
  }

  /** 检索命中后更新最近使用时间；返回新数组，不原地修改调用方数据。 */
  function touchMemories(memories, ids, now) {
    const selected = new Set(Array.isArray(ids) ? ids : []);
    if (!selected.size) return normalizeMemories(memories);
    const at = new Date(now == null ? Date.now() : now).toISOString();
    return normalizeMemories(memories).map((memory) =>
      selected.has(memory.id) ? { ...memory, last_used_at: at } : memory
    );
  }

  function buildMemoryExport(memories, settings) {
    return {
      version: 2,
      exported_at: nowIso(),
      memories: normalizeMemories(memories),
      settings: normalizeSettings(settings),
    };
  }

  /** 合并导入；不删除现有记忆，同 id 仅接受更新时间不早于现有的版本。 */
  function importMemories(current, incoming) {
    const existing = normalizeMemories(current);
    const byId = new Map(existing.map((memory) => [memory.id, memory]));
    let imported = 0;
    let skipped = 0;
    for (const memory of normalizeMemories(incoming)) {
      const previous = byId.get(memory.id);
      if (previous && Date.parse(previous.updated_at) > Date.parse(memory.updated_at)) {
        skipped += 1;
        continue;
      }
      if (!previous && existing.some((item) => item.content === memory.content && item.category === memory.category)) {
        skipped += 1;
        continue;
      }
      byId.set(memory.id, memory);
      imported += 1;
    }
    return { memories: normalizeMemories(Array.from(byId.values())), imported, skipped };
  }

  function expandQueryKeywords(text) {
    const expanded = new Set(extractKeywords(text));
    for (const keyword of Array.from(expanded)) {
      const synonyms = TERM_SYNONYMS[keyword];
      if (Array.isArray(synonyms)) for (const synonym of synonyms) expanded.add(synonym);
    }
    return expanded;
  }

  function retrieveMemories(memories, text, intent, settings, limit) {
    const normalizedSettings = normalizeSettings(settings);
    if (!normalizedSettings.useMemories) return [];
    const scene = sceneForIntent(intent, text);
    const preferredCategories = categoryForScene(scene, intent);
    const queryKeywords = expandQueryKeywords(text);
    const max = Math.min(8, limit || normalizedSettings.maxPerChat || RETRIEVAL_LIMITS[scene] || 3);
    const now = Date.now();
    const scored = [];
    for (const memory of normalizeMemories(memories)) {
      if (memory.status !== "active" || isExpired(memory, now)) continue;
      if (memory.state === "historical" && scene !== "project") continue;
      let score = memory.importance * 3;
      if (preferredCategories.includes(memory.category)) score += 3;
      if (memory.state === "current") score += 0.8;
      if (isTemporaryMemory(memory) && scene !== "task") score -= 1.6;
      let hits = 0;
      for (const keyword of queryKeywords) {
        if (memory.content.includes(keyword)) hits += 1;
        if (hits >= 6) break;
      }
      score += Math.min(6, hits) * 0.9;
      if (memory.last_used_at) {
        const age = now - Date.parse(memory.last_used_at);
        if (Number.isFinite(age) && age < 7 * 24 * 60 * 60 * 1000) score += 0.5;
      } else if (memory.created_at) {
        const age = now - Date.parse(memory.created_at);
        if (Number.isFinite(age) && age < 7 * 24 * 60 * 60 * 1000) score += 0.3;
      }
      score += memory.confidence * 0.5;
      if (hits > 0 || preferredCategories.includes(memory.category)) scored.push({ memory, score });
    }
    scored.sort((a, b) => b.score - a.score || b.memory.importance - a.memory.importance);
    const selected = scored.slice(0, max).map((item) => item.memory);
    // 只在确实相关时注入；普通聊天不强行塞入无关记忆。
    return selected.filter((memory, index) => index === 0 || scored[index].score > 3.4);
  }

  function buildPromptMemories(memories) {
    return normalizeMemories(memories)
      .filter((memory) => memory.status === "active" && !isExpired(memory) && memory.state !== "historical")
      .slice(0, 8)
      .map((memory) => ({
        category: memory.category,
        content: truncate(memory.content, 220),
      }));
  }

  function buildConversationSummary(display, context) {
    const items = Array.isArray(display) ? display : [];
    const turns = items.filter((item) => item && (item.role === "user" || item.role === "assistant"));
    if (turns.length <= 12) return "";
    const older = turns.slice(0, Math.max(0, turns.length - 8));
    const users = older.filter((item) => item.role === "user").map((item) => normalizeSpaces(item.text)).filter(Boolean);
    if (!users.length) return "";

    const frequency = new Map();
    for (const text of users) {
      for (const keyword of extractKeywords(text)) {
        frequency.set(keyword, (frequency.get(keyword) || 0) + 1);
      }
    }
    const topics = Array.from(frequency.entries())
      .filter(([word, count]) => count >= 2 && Array.from(word).length >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([word]) => word);
    const confirmed = users.filter((text) => /(记住|确定|以后|不喜欢|改成|偏好|希望)/.test(text)).slice(-2);
    const questions = users.filter((text) => /[?？]\s*$/.test(text)).slice(-1);

    const lines = [];
    if (topics.length) lines.push(`较早聊过的主题：${topics.join("、")}。`);
    if (confirmed.length) lines.push(`已确认的信息：${confirmed.map((text) => truncate(text, 80)).join("；")}`);
    if (questions.length) lines.push(`尚未完全解决的问题：${truncate(questions[0], 100)}`);
    if (context && Array.isArray(context.pendingTasks) && context.pendingTasks.length) {
      lines.push(`当前未完成任务：${context.pendingTasks.slice(0, 3).join("、")}。`);
    }
    return truncate(lines.join("\n"), CONTEXT_SUMMARY_LIMIT);
  }

  function mergeCandidates(candidates, next) {
    const list = Array.isArray(candidates) ? candidates.slice() : [];
    if (!next) return list.slice(-CANDIDATE_LIMIT);
    const duplicate = list.find((item) => candidateKey(item) === candidateKey(next));
    if (duplicate) {
      duplicate.updated_at = nowIso();
      duplicate.confidence = Math.max(duplicate.confidence, next.confidence);
      return list.slice(-CANDIDATE_LIMIT);
    }
    list.push(next);
    return list.slice(-CANDIDATE_LIMIT);
  }

  global.LiuKanshanMemory = {
    CATEGORIES,
    CATEGORY_LABELS,
    SOURCE_LABELS,
    MEMORY_LIMIT,
    CANDIDATE_LIMIT,
    DISMISSED_LIMIT,
    MEMORY_CONTENT_LIMIT,
    MEMORY_SUMMARY_LIMIT,
    CONTEXT_SUMMARY_LIMIT,
    RETRIEVAL_LIMITS,
    DEFAULT_SETTINGS,
    MEMORY_STATES,
    PERSONAL_STYLES,
    normalizeMemory,
    normalizeMemories,
    normalizeSettings,
    detectSensitive,
    shouldSuppress,
    isPersonaMeta,
    extractCandidate,
    isDuplicate,
    similarity,
    memoryKey,
    candidateKey,
    stripSensitiveForExport,
    isTemporaryMemory,
    expireMemories,
    touchMemories,
    buildMemoryExport,
    importMemories,
    retrieveMemories,
    buildPromptMemories,
    buildConversationSummary,
    mergeCandidates,
    truncate,
    makeId,
    _internal: { extractKeywords, expandQueryKeywords, sceneForIntent, categoryForScene, isExpired, cleanMemoryContent, buildSummary, detectCategory },
  };
})(typeof window !== "undefined" ? window : globalThis);

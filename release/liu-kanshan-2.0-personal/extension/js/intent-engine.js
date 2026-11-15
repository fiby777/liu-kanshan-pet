/**
 * 阶段十二：浏览器端细粒度意图识别引擎。
 *
 * 与 Agent Core 共用 shared/intent-catalog.json；只做本地规则识别，
 * 不调用模型，不直接执行功能。模型辅助识别只在规则低置信度时由路由层调用。
 */
(function (global) {
  "use strict";

  const CATALOG_PATH = "shared/intent-catalog.json";
  const MAX_TEXT_CHARS = 500;
  const MIN_SCORE = 22;

  let catalog = null;
  let loadPromise = null;

  function compileCatalog(raw) {
    if (!raw || !Array.isArray(raw.intents)) {
      throw new Error("意图目录格式不正确");
    }
    const targets = new Set(raw.target_modules || []);
    const categories = raw.categories || {};
    const seen = new Set();
    const intents = raw.intents.map((item) => {
      if (!item || typeof item.id !== "string" || !item.id) {
        throw new Error("意图缺少 id");
      }
      if (seen.has(item.id)) throw new Error(`意图 id 重复：${item.id}`);
      seen.add(item.id);
      if (!categories[item.category]) {
        throw new Error(`意图 ${item.id} 的分类不存在`);
      }
      if (!targets.has(item.target_module)) {
        throw new Error(`意图 ${item.id} 的目标模块不在白名单`);
      }
      const patterns = [];
      for (const source of Array.isArray(item.patterns) ? item.patterns : []) {
        try {
          patterns.push(new RegExp(source, "i"));
        } catch {
          // 单个坏正则不影响其余规则。
        }
      }
      return Object.freeze({
        ...item,
        keywords: Object.freeze(
          (Array.isArray(item.keywords) ? item.keywords : [])
            .map((word) => String(word).trim())
            .filter(Boolean)
        ),
        patterns: Object.freeze(patterns),
        priority: Number.isInteger(item.priority) ? item.priority : 0,
      });
    });

    return Object.freeze({
      version: raw.version || 1,
      categories: Object.freeze(categories),
      targetModules: Object.freeze([...targets]),
      intents: Object.freeze(intents),
    });
  }

  function loadCatalog() {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      if (typeof chrome === "undefined" || !chrome.runtime?.getURL) {
        throw new Error("扩展运行时不可用");
      }
      const response = await fetch(chrome.runtime.getURL(CATALOG_PATH), {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`意图目录加载失败：${response.status}`);
      catalog = compileCatalog(await response.json());
      return catalog;
    })().catch((error) => {
      loadPromise = null;
      throw error;
    });
    return loadPromise;
  }

  async function ready() {
    try {
      await loadCatalog();
      return true;
    } catch {
      return false;
    }
  }

  function listIntents() {
    return catalog ? catalog.intents.map((item) => item.id) : [];
  }

  function getIntent(id) {
    return catalog ? catalog.intents.find((item) => item.id === id) || null : null;
  }

  function toLegacyIntent(categoryOrId) {
    const item = getIntent(categoryOrId);
    const category = item ? item.category : categoryOrId;
    switch (category) {
      case "social":
      case "knowledge":
      case "pet":
        return "chat";
      case "learning":
      case "reading":
        return "study";
      case "local_tasks":
        return "task";
      case "local_pomodoro":
        return "timer";
      case "local_notes":
        return "knowledge";
      case "emotion":
      case "local_mood":
        return "emotion";
      default:
        return "unknown";
    }
  }

  function normalizeText(input) {
    return String(input == null ? "" : input)
      .replace(/\u3000/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_TEXT_CHARS);
  }

  function normalizeContext(input) {
    const source = input && typeof input === "object" ? input : {};
    const clampString = (value, max) =>
      typeof value === "string" ? value.trim().slice(0, max) : "";
    return {
      hasReading: source.hasReading === true,
      readingTitle: clampString(source.readingTitle, 120),
      readingSection: clampString(source.readingSection, 80),
      pomodoroRunning: source.pomodoroRunning === true,
      pomodoroStatus: clampString(source.pomodoroStatus, 20),
      taskCount: Number.isInteger(source.taskCount)
        ? Math.max(0, Math.min(999, source.taskCount))
        : 0,
      pendingTasks: Number.isInteger(source.pendingTasks)
        ? Math.max(0, Math.min(999, source.pendingTasks))
        : 0,
      recentTask: source.recentTask === true,
      mood: clampString(source.mood, 20),
    };
  }

  function contextSatisfied(intent, context) {
    if (intent.category === "reading") return context.hasReading;
    if (intent.id === "pomodoro_status") {
      return context.pomodoroRunning || context.pomodoroStatus === "paused";
    }
    return true;
  }

  function isQuestionLike(text) {
    return /[?？]\s*$/.test(text) || /(吗|呢|怎么|为什么|什么|哪|谁|多少)\s*[?？]?$/.test(text);
  }

  function scoreIntent(intent, text, lower, context) {
    let score = 0;
    const matches = [];
    let longest = 0;

    for (const keyword of intent.keywords) {
      if (!keyword) continue;
      if (lower.includes(keyword.toLowerCase())) {
        matches.push(keyword);
        longest = Math.max(longest, keyword.length);
        score += 30 + Math.min(18, keyword.length * 2);
      }
    }

    let patternHit = false;
    for (const pattern of intent.patterns) {
      if (pattern.test(text)) {
        patternHit = true;
        score += 45;
        break;
      }
    }
    if (matches.length === 0 && !patternHit) return null;

    if (matches.length > 1) score += (matches.length - 1) * 6;
    if (longest > 0 && (text === matches[0] || text.startsWith(matches[0]))) {
      score += 20;
    }

    if (intent.requires_context) {
      score += contextSatisfied(intent, context) ? 12 : -32;
    }
    if (intent.category === "reading" && context.hasReading) score += 8;
    if (intent.category === "reading" && !context.hasReading) score -= 10;
    if (
      intent.id === "pomodoro_status" &&
      !context.pomodoroRunning &&
      context.pomodoroStatus !== "paused"
    ) {
      score -= 8;
    }
    if (intent.id === "task_update" && context.recentTask) score += 10;
    if (intent.id === "task_delete" && context.taskCount > 0) score += 5;

    const localWrite = [
      "local_tasks",
      "local_pomodoro",
      "local_notes",
      "local_mood",
    ].includes(intent.category);
    if (localWrite && isQuestionLike(text) && !patternHit) score -= 10;

    return { score, matches, patternHit, longest };
  }

  function extractEntity(text, patterns) {
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match && match[1]) return match[1].trim();
    }
    return "";
  }

  function extractIndex(text) {
    const match = text.match(/第\s*([0-9一二三四五六七八九十]+)\s*(个|条|项)/);
    if (!match) return null;
    const raw = match[1];
    if (/^[0-9]+$/.test(raw)) return Number(raw);
    const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    return map[raw] || null;
  }

  function extractEntities(intent, text) {
    const entities = {};
    if (intent.id === "task_create") {
      entities.text = extractEntity(text, [
        /^(?:帮我)?(?:创建|添加|新建|加|记)(?:一个|一条|个)?(?:今天|今日)?任务[：:，,\s]*(.+)$/,
        /^提醒我[：:，,\s]*(.+)$/,
      ]);
    }
    if (intent.id === "task_update") {
      entities.text = extractEntity(text, [
        /^(?:把)?(?:今天|今日)?的?任务(?:内容)?(?:改成|改为)[：:，,\s]*(.+)$/,
        /^内容(?:改成|改为)[：:，,\s]*(.+)$/,
        /^(?:修改|改)(?:一下)?任务[：:，,\s]*(.+)$/,
      ]);
      entities.targetIndex = extractIndex(text);
      entities.targetKeyword = extractEntity(text, [
        /把(?:任务)?[「“"]([^」”"]+)[」”"]/,
      ]);
    }
    if (intent.id === "task_delete") {
      entities.all = /(所有|全部|全都)/.test(text);
      entities.targetIndex = extractIndex(text);
      entities.targetKeyword = extractEntity(text, [
        /^(?:删除|删掉|移除|清除)(?:今天|今日)?的?任务[：:，,\s]*(.+)$/,
        /^(?:删除|删掉|移除|清除)[：:，,\s]*(.+)$/,
      ]);
    }
    if (intent.id === "task_query") entities.empty = false;
    if (intent.id === "pomodoro_start") {
      const match = text.match(/([0-9]{1,3})\s*分钟/);
      entities.minutes = match ? Math.max(1, Math.min(120, Number(match[1]))) : 25;
    }
    if (intent.id === "note_save") {
      entities.text = extractEntity(text, [
        /(?:记|保存)(?:一张|一条)?(?:知识)?纸条[：:，,\s]*(.+)$/,
        /^(?:把|将)(.+?)(?:保存|存)(?:为|成)?(?:知识)?纸条$/,
      ]);
    }
    if (intent.id === "article_question" || intent.id === "explain_article") {
      entities.question = text;
    }
    return entities;
  }

  function makeUnknown(reason = "未匹配到明确意图") {
    return {
      intent: "unknown",
      category: "other",
      label: "无法识别",
      confidence: 0,
      target_module: "none",
      scene: "chat",
      requires_model: false,
      requires_context: false,
      requires_confirmation: false,
      entities: {},
      matched: [],
      reason,
      ambiguous: false,
      unknown: true,
      legacy_intent: "unknown",
    };
  }

  function recognizeIntent(input, context = {}) {
    if (!catalog) return makeUnknown("意图目录尚未加载");
    const text = normalizeText(input);
    if (!text) return makeUnknown("输入为空");

    const lower = text.toLowerCase();
    const ctx = normalizeContext(context);
    const scored = [];

    for (const intent of catalog.intents) {
      if (intent.id === "unknown") continue;
      const result = scoreIntent(intent, text, lower, ctx);
      if (!result) continue;
      scored.push({ intent, ...result });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.intent.priority !== a.intent.priority) {
        return b.intent.priority - a.intent.priority;
      }
      return b.longest - a.longest;
    });

    const top = scored[0];
    if (!top || top.score < MIN_SCORE) {
      if (/(总结|概括|重点|概念|章节|文章)/.test(text)) {
        return {
          ...makeUnknown("需要阅读上下文才能判断阅读意图"),
          intent: "ambiguous",
          label: "意图不明确",
          ambiguous: true,
        };
      }
      return makeUnknown();
    }

    const second = scored[1];
    const close = second && top.score - second.score < 8 && top.score < 55;
    const contextMissing =
      top.intent.requires_context === true && !contextSatisfied(top.intent, ctx);
    const ambiguous = Boolean(close || contextMissing);

    const rawConfidence = Math.max(
      0.35,
      Math.min(0.97, 0.4 + top.score / 150 - (ambiguous ? 0.08 : 0))
    );
    const confidence = contextMissing ? Math.min(0.55, rawConfidence) : rawConfidence;

    const intent = top.intent;
    return {
      intent: intent.id,
      category: intent.category,
      label: intent.label,
      confidence: Number(confidence.toFixed(2)),
      target_module: intent.target_module,
      scene: intent.scene,
      requires_model: intent.requires_model === true,
      requires_context: intent.requires_context === true,
      requires_confirmation: intent.requires_confirmation === true,
      entities: extractEntities(intent, text),
      matched: top.matches.slice(0, 6),
      reason: `规则命中：${top.matches.join("、") || "正则"}`,
      ambiguous,
      unknown: false,
      legacy_intent: toLegacyIntent(intent.category),
    };
  }

  function sanitizeExternalIntent(raw) {
    if (!raw || typeof raw !== "object") return makeUnknown("空分类结果");
    const intent = getIntent(raw.intent);
    if (!intent) return makeUnknown("意图不在白名单");
    const confidence = Number(raw.confidence);
    return {
      intent: intent.id,
      category: intent.category,
      label: intent.label,
      confidence: Number.isFinite(confidence)
        ? Math.max(0, Math.min(1, confidence))
        : 0.5,
      target_module: intent.target_module,
      scene: intent.scene,
      requires_model: intent.requires_model === true,
      requires_context: intent.requires_context === true,
      requires_confirmation: intent.requires_confirmation === true,
      entities: {},
      matched: [],
      reason: "模型辅助分类",
      ambiguous: false,
      unknown: false,
      legacy_intent: toLegacyIntent(intent.category),
    };
  }

  global.LiuKanshanIntentEngine = {
    ready,
    loadCatalog,
    recognizeIntent,
    sanitizeExternalIntent,
    listIntents,
    getIntent,
    toLegacyIntent,
    normalizeText,
  };
})(window);

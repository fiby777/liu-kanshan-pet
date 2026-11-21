/**
 * 刘看山桌宠 - 本地存储模块（阶段 3）
 *
 * 只使用 chrome.storage.local，不发送网络请求。
 * 保存内容：今日任务、番茄钟设置、最近一次情绪签到、简单使用日期。
 *
 * 如果扩展环境里暂时没有 chrome.storage（例如静态测试），
 * 会自动退回内存存储，避免整个桌宠无法运行。
 */
(() => {
  "use strict";

  const TASK_LIMIT = 50;
  const TASK_TEXT_LIMIT = 80;
  const SEARCH_LEVELS = ["L1", "L2", "L3", "L4"];
  const USAGE_LIMIT = 30;
  const FOCUS_MINUTES = [5, 15, 25, 45, 60];
  const FOCUS_MINUTES_MIN = 1;
  const FOCUS_MINUTES_MAX = 120;
  const MOODS = ["happy", "calm", "tired", "worried"];
  const CHAT_DISPLAY_LIMIT = 60;
  const CHAT_CONTEXT_LIMIT = 16;
  const CHAT_TEXT_LIMIT = 8000;
  const CHAT_CONVERSATION_KEY = "chatConversationId";
  const CHAT_MODE_KEY = "chatMode";
  const AGENT_CONTEXT_KEY = "agentContext";
  const AGENT_CONVERSATION_KEY = "agentConversationId";
  const CHAT_MODES = ["chat", "agent"];
  const CHAT_CONVERSATION_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
  const CHAT_CONTEXT_TOTAL_LIMIT = 12000;
  const CHAT_KINDS = ["welcome", "chat", "feature", "error"];
  const READ_HISTORY_LIMIT = 20;
  const READING_NOTE_LIMIT = 50;
  const QUICK_NOTE_LIMIT = 50;
  const EMOTION_POSES = [
    "idle",
    "observing",
    "thinking",
    "focus",
    "happy_wave",
    "worried_hold",
    "tired",
    "rest",
    "note_push",
  ];

  const memoryStore = {};
  // 阶段十七：串行化写入，避免连续聊天时旧快照覆盖新快照。
  let writeChain = Promise.resolve();

  function hasChromeStorage() {
    return Boolean(
      typeof chrome !== "undefined" &&
        chrome.storage &&
        chrome.storage.local &&
        typeof chrome.storage.local.get === "function" &&
        typeof chrome.storage.local.set === "function"
    );
  }

  function readMemory(keys) {
    if (keys === null || keys === undefined) {
      return Object.assign({}, memoryStore);
    }

    const result = {};
    const list = Array.isArray(keys) ? keys : [keys];
    list.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(memoryStore, key)) {
        result[key] = memoryStore[key];
      }
    });
    return result;
  }

  function storageGet(keys) {
    if (!hasChromeStorage()) {
      return Promise.resolve(readMemory(keys));
    }

    return new Promise((resolve, reject) => {
      chrome.storage.local.get(keys, (result) => {
        const error = chrome.runtime && chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message || "读取本地存储失败"));
          return;
        }
        resolve(result || {});
      });
    });
  }

  function storageSet(items) {
    const payload = Object.assign({}, items);
    const run = () => {
      if (!hasChromeStorage()) {
        Object.assign(memoryStore, payload);
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        chrome.storage.local.set(payload, () => {
          const error = chrome.runtime && chrome.runtime.lastError;
          if (error) {
            reject(new Error(error.message || "写入本地存储失败"));
            return;
          }
          resolve();
        });
      });
    };
    const next = writeChain.then(run, run);
    writeChain = next.catch(() => {});
    return next;
  }

  function clone(value) {
    return value === null || value === undefined
      ? value
      : JSON.parse(JSON.stringify(value));
  }

  function getDateKey(date) {
    const target = date instanceof Date ? date : new Date();
    const year = target.getFullYear();
    const month = String(target.getMonth() + 1).padStart(2, "0");
    const day = String(target.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  }

  function normalizeTaskText(text) {
    if (typeof text !== "string") {
      return "";
    }
    return text.trim().slice(0, TASK_TEXT_LIMIT);
  }

  function normalizeTaskMeta(item) {
    const meta = {};
    const subject = String(item.subject == null ? "" : item.subject).trim().slice(0, 24);
    const topic = String(item.topic == null ? "" : item.topic).trim().slice(0, 40);
    const source = String(item.source == null ? "" : item.source).trim().slice(0, 24);
    const linked = String(item.linked_note_id == null ? "" : item.linked_note_id).trim().slice(0, 64);
    const level = String(item.level == null ? "" : item.level).trim().toUpperCase();
    const priority = String(item.priority == null ? "" : item.priority).trim().toLowerCase();
    const minutes = Number(item.estimated_minutes);
    const learningId = String(item.learningId == null ? "" : item.learningId).trim().slice(0, 80);
    const learningStatus = String(item.learningStatus == null ? "" : item.learningStatus).trim().slice(0, 24);
    const learningTopicId = String(item.learningTopicId == null ? "" : item.learningTopicId).trim().slice(0, 80);
    const learningKbAssetIds = Array.isArray(item.learningKbAssetIds)
      ? item.learningKbAssetIds.map((id) => String(id || "").trim().slice(0, 80)).filter((id) => /^(kb|asset)_[a-z0-9]{6,60}$/i.test(id)).slice(0, 20)
      : [];
    if (subject) meta.subject = subject;
    if (topic) meta.topic = topic;
    if (source) meta.source = source;
    if (linked) meta.linked_note_id = linked;
    if (/^task_[a-z0-9]{8,60}$/i.test(learningId)) meta.learningId = learningId;
    if (["pending", "in_progress", "done", "paused"].includes(learningStatus)) {
      meta.learningStatus = learningStatus;
    }
    if (learningKbAssetIds.length) meta.learningKbAssetIds = learningKbAssetIds;
    if (/^(topic|kb_topic)_[a-z0-9]{6,60}$/i.test(learningTopicId)) meta.learningTopicId = learningTopicId;
    if (SEARCH_LEVELS && SEARCH_LEVELS.indexOf(level) >= 0) meta.level = level;
    if (priority === "high" || priority === "normal" || priority === "low") {
      meta.priority = priority;
    }
    if (Number.isFinite(minutes) && minutes > 0) {
      meta.estimated_minutes = Math.min(480, Math.round(minutes));
    }
    return meta;
  }

  function normalizeTasks(value) {
    if (!value || typeof value !== "object" || !Array.isArray(value.items)) {
      return null;
    }

    const items = value.items
      .filter((item) => item && typeof item === "object")
      .map((item) => Object.assign(
        {
          id: typeof item.id === "string" ? item.id : createId(),
          text: normalizeTaskText(item.text),
          done: Boolean(item.done),
        },
        normalizeTaskMeta(item)
      ))
      .filter((item) => item.text)
      .slice(0, TASK_LIMIT);

    return {
      date: typeof value.date === "string" ? value.date : getDateKey(),
      items,
    };
  }

  function normalizePomodoro(value) {
    const minutes = Number(value && value.focusMinutes);
    if (!Number.isFinite(minutes)) {
      return { focusMinutes: 25 };
    }

    return {
      focusMinutes: Math.min(
        FOCUS_MINUTES_MAX,
        Math.max(FOCUS_MINUTES_MIN, Math.round(minutes))
      ),
    };
  }

  function normalizeMood(value) {
    if (!value || typeof value !== "object") {
      return { date: "", mood: "" };
    }

    const date = typeof value.date === "string" ? value.date : "";
    const mood = MOODS.includes(value.mood) ? value.mood : "";
    return { date, mood };
  }

  function normalizeUsage(value) {
    if (!value || typeof value !== "object") {
      return { firstDate: "", lastDate: "", dates: [] };
    }

    const dates = Array.isArray(value.dates)
      ? value.dates
          .filter((item) => typeof item === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item))
          .sort()
          .slice(-USAGE_LIMIT)
      : [];

    return {
      firstDate: typeof value.firstDate === "string" ? value.firstDate : "",
      lastDate: typeof value.lastDate === "string" ? value.lastDate : "",
      dates,
    };
  }

  /** 归一化一条展示用聊天记录。 */
  function normalizeChatDisplayEntry(item) {
    if (!item || typeof item !== "object") return null;
    const role = item.role === "user" || item.role === "assistant" ? item.role : "";
    const text =
      typeof item.text === "string" ? item.text.trim().slice(0, CHAT_TEXT_LIMIT) : "";
    if (!role || !text) return null;

    const kind = CHAT_KINDS.includes(item.kind) ? item.kind : "chat";
    const entry = {
      role,
      text,
      kind,
      at: Number.isFinite(item.at) ? item.at : null,
      mode: CHAT_MODES.includes(item.mode) ? item.mode : "chat",
    };

    if (typeof item.provider === "string" && item.provider.trim()) {
      entry.provider = item.provider.trim().slice(0, 32);
    }
    if ([1, 2, 3].includes(item.fallbackLevel)) {
      entry.fallbackLevel = item.fallbackLevel;
    }
    if (item.modelInfo && typeof item.modelInfo === "object" && !Array.isArray(item.modelInfo)) {
      entry.modelInfo = item.modelInfo;
    }

    return entry;
  }

  /** 归一化发送给模型的上下文；只保留 role/content，绝不混入展示字段。 */
  function normalizeChatContextEntry(item) {
    if (!item || typeof item !== "object") return null;
    const role = item.role === "user" || item.role === "assistant" ? item.role : "";
    const content =
      typeof item.content === "string" ? item.content.trim().slice(0, CHAT_TEXT_LIMIT) : "";
    if (!role || !content) return null;
    return { role, content };
  }

  /** 上下文最多 16 条（8 轮），并保证从 user 开始、总字符数不超限。 */
  function normalizeChatContext(value) {
    if (!Array.isArray(value)) return [];

    const list = value
      .map(normalizeChatContextEntry)
      .filter(Boolean)
      .slice(-CHAT_CONTEXT_LIMIT);

    while (list.length > 0 && list[0].role !== "user") {
      list.shift();
    }

    let total = list.reduce((sum, item) => sum + item.content.length, 0);
    while (list.length > 2 && total > CHAT_CONTEXT_TOTAL_LIMIT) {
      const removed = list.shift();
      total -= removed.content.length;
      while (list.length > 0 && list[0].role !== "user") {
        total -= list[0].content.length;
        list.shift();
      }
    }

    return list;
  }

  function normalizeChatDisplay(value) {
    if (!Array.isArray(value)) return [];
    return value.map(normalizeChatDisplayEntry).filter(Boolean).slice(-CHAT_DISPLAY_LIMIT);
  }

  function normalizeChatConversationId(value) {
    return typeof value === "string" && CHAT_CONVERSATION_PATTERN.test(value.trim())
      ? value.trim()
      : "";
  }

  function normalizeChatMode(value) {
    return CHAT_MODES.includes(value) ? value : "chat";
  }

  function createChatConversationId() {
    const random =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "")
        : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    return normalizeChatConversationId(`conv_${Date.now().toString(36)}${random}`);
  }

  /** 读取聊天展示记录与模型上下文。两者用途不同，不能互相替代。 */
  async function loadChat() {
    const raw = await storageGet([
      "chatDisplay",
      "chatContext",
      CHAT_CONVERSATION_KEY,
      CHAT_MODE_KEY,
      AGENT_CONTEXT_KEY,
      AGENT_CONVERSATION_KEY,
    ]);
    return {
      display: normalizeChatDisplay(raw.chatDisplay),
      context: normalizeChatContext(raw.chatContext),
      conversationId: normalizeChatConversationId(raw[CHAT_CONVERSATION_KEY]),
      mode: normalizeChatMode(raw[CHAT_MODE_KEY]),
      agentContext: normalizeChatContext(raw[AGENT_CONTEXT_KEY]),
      agentConversationId: normalizeChatConversationId(raw[AGENT_CONVERSATION_KEY]),
    };
  }

  async function saveChat(chat) {
    const display = normalizeChatDisplay(chat && chat.display);
    const context = normalizeChatContext(chat && chat.context);
    const conversationId = normalizeChatConversationId(chat && chat.conversationId);
    const mode = normalizeChatMode(chat && chat.mode);
    const agentContext = normalizeChatContext(chat && chat.agentContext);
    const agentConversationId = normalizeChatConversationId(chat && chat.agentConversationId);
    const payload = {
      chatDisplay: display,
      chatContext: context,
      [CHAT_MODE_KEY]: mode,
      [AGENT_CONTEXT_KEY]: agentContext,
    };
    if (conversationId) payload[CHAT_CONVERSATION_KEY] = conversationId;
    if (agentConversationId) payload[AGENT_CONVERSATION_KEY] = agentConversationId;
    await storageSet(payload);
    return {
      display: clone(display),
      context: clone(context),
      conversationId,
      mode,
      agentContext: clone(agentContext),
      agentConversationId,
    };
  }

  /**
   * 清空聊天：展示记录与模型上下文一起清掉。
   * 阶段八要求「清空聊天 = 真正清空上下文」，所以两个键必须同时写空。
   * 只清聊天，不动任务、番茄钟、情绪与统计。
   */
  async function clearChat() {
    const conversationId = createChatConversationId();
    const agentConversationId = createChatConversationId();
    await storageSet({
      chatDisplay: [],
      chatContext: [],
      [CHAT_CONVERSATION_KEY]: conversationId,
      [AGENT_CONTEXT_KEY]: [],
      [AGENT_CONVERSATION_KEY]: agentConversationId,
    });
    return { display: [], context: [], conversationId, agentContext: [], agentConversationId };
  }


  function normalizeReadingStrings(value, limit) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const result = [];
    value.forEach((item) => {
      const text = typeof item === "string" ? item.trim().slice(0, 500) : "";
      if (!text || seen.has(text)) return;
      seen.add(text);
      result.push(text);
    });
    return result.slice(0, limit);
  }

  function normalizeReadingNote(item) {
    if (!item || typeof item !== "object") return null;
    const title =
      typeof item.title === "string" ? item.title.trim().slice(0, 200) : "";
    if (!title) return null;
    const mode = ["quick", "full", "focus"].includes(item.mode)
      ? item.mode
      : "full";
    return {
      id: typeof item.id === "string" && item.id ? item.id : createId(),
      title,
      url:
        typeof item.url === "string" ? item.url.trim().slice(0, 2048) : "",
      content_type:
        typeof item.content_type === "string"
          ? item.content_type.trim().slice(0, 32)
          : "unknown",
      mode,
      overview:
        typeof item.overview === "string"
          ? item.overview.trim().slice(0, 600)
          : "",
      full_summary:
        typeof item.full_summary === "string"
          ? item.full_summary.trim().slice(0, 4000)
          : "",
      key_points: normalizeReadingStrings(item.key_points, 8),
      concepts: normalizeReadingStrings(item.concepts, 6),
      created_at: Number.isFinite(item.created_at)
        ? item.created_at
        : Date.now(),
      source: typeof item.source === "string" ? item.source.slice(0, 32) : "",
    };
  }

  function normalizeReadingHistoryEntry(item) {
    if (!item || typeof item !== "object") return null;
    const title =
      typeof item.title === "string" ? item.title.trim().slice(0, 200) : "";
    if (!title) return null;
    const mode = ["quick", "full", "focus"].includes(item.mode)
      ? item.mode
      : "full";
    return {
      id: typeof item.id === "string" && item.id ? item.id : createId(),
      title,
      url:
        typeof item.url === "string" ? item.url.trim().slice(0, 2048) : "",
      content_type:
        typeof item.content_type === "string"
          ? item.content_type.trim().slice(0, 32)
          : "unknown",
      mode,
      status: ["success", "partial", "local"].includes(item.status)
        ? item.status
        : "success",
      coverage: item.coverage === "partial" ? "partial" : "complete",
      at: Number.isFinite(item.at) ? item.at : null,
      saved: Boolean(item.saved),
    };
  }

  function normalizeQuickNote(item) {
    if (!item || typeof item !== "object") return null;
    const text =
      typeof item.text === "string" ? item.text.trim().slice(0, 500) : "";
    if (!text) return null;
    return {
      id: typeof item.id === "string" && item.id ? item.id : createId(),
      text,
      created_at: Number.isFinite(item.created_at)
        ? item.created_at
        : Date.now(),
    };
  }

  /** 阅读笔记与阅读历史是独立键，删除历史不会影响笔记。 */
  const MEMORY_LIMIT = 100;
  const MEMORY_CANDIDATE_LIMIT = 5;
  const MEMORY_TEXT_LIMIT = 300;
  const MEMORY_SUMMARY_LIMIT = 80;
  const CONTEXT_SUMMARY_LIMIT = 600;
  const MEMORY_DISMISSED_LIMIT = 50;
  const MEMORY_UPDATES_LIMIT = 20;
  const MEMORY_ANALYZED_LIMIT = 100;
  const MEMORY_CATEGORIES = ["preference", "learning", "project", "interaction", "task"];
  const MEMORY_SOURCES = [
    "user_explicit",
    "user_confirmed",
    "inferred",
    "manual",
    "semantic_model",
    "local_rule",
    "fallback",
  ];
  const MEMORY_RELATIONS = ["replace", "refine", "conflict"];

  function normalizeIsoDate(value) {
    if (typeof value !== "string" || !value) return null;
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
  }

  function normalizeMemoryItem(item) {
    if (!item || typeof item !== "object") return null;
    const content =
      typeof item.content === "string" ? item.content.trim().slice(0, MEMORY_TEXT_LIMIT) : "";
    if (content.length < 4) return null;
    const category = MEMORY_CATEGORIES.includes(item.category) ? item.category : "preference";
    const createdAt = normalizeIsoDate(item.created_at) || new Date().toISOString();
    return {
      id: typeof item.id === "string" && item.id ? item.id.slice(0, 80) : createId(),
      category,
      content,
      summary:
        typeof item.summary === "string" && item.summary.trim()
          ? item.summary.trim().slice(0, MEMORY_SUMMARY_LIMIT)
          : content.slice(0, MEMORY_SUMMARY_LIMIT),
      source: MEMORY_SOURCES.includes(item.source) ? item.source : "inferred",
      confidence: Number.isFinite(item.confidence)
        ? Math.min(1, Math.max(0, item.confidence))
        : 1,
      importance: Number.isFinite(item.importance)
        ? Math.min(1, Math.max(0, item.importance))
        : 0.6,
      created_at: createdAt,
      updated_at: normalizeIsoDate(item.updated_at) || createdAt,
      last_used_at: normalizeIsoDate(item.last_used_at),
      expires_at: normalizeIsoDate(item.expires_at),
      status: item.status === "expired" ? "expired" : "active",
      state: item.state === "historical" ? "historical" : "current",
      supersedes: typeof item.supersedes === "string" && item.supersedes ? item.supersedes.slice(0, 80) : null,
      temporary: item.temporary === true || category === "task",
      history: normalizeMemoryHistory(item.history),
    };
  }

  function normalizeMemoryHistory(value) {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => item && typeof item.content === "string" && item.content.trim())
      .map((item) => ({
        content: item.content.trim().slice(0, MEMORY_TEXT_LIMIT),
        summary: String(item.summary || item.content).trim().slice(0, MEMORY_SUMMARY_LIMIT),
        updated_at: normalizeIsoDate(item.updated_at) || new Date().toISOString(),
        reason: String(item.reason || "").trim().slice(0, 240),
      }))
      .slice(-5);
  }

  function normalizeMemoryCandidate(item) {
    const base = normalizeMemoryItem(item);
    if (!base) return null;
    return Object.assign(base, {
      reason:
        typeof item.reason === "string" ? item.reason.trim().slice(0, 120) : "",
      context: typeof item.context === "string" ? item.context.slice(0, 40) : "",
    });
  }

  function normalizeMemoryUpdate(item) {
    if (!item || typeof item !== "object") return null;
    const relation = MEMORY_RELATIONS.includes(item.relation)
      ? item.relation
      : MEMORY_RELATIONS.includes(item.action)
        ? item.action
        : "";
    if (!relation) return null;
    if (typeof item.target_memory_id !== "string" || !item.target_memory_id) return null;
    const newContent =
      typeof item.new_content === "string" ? item.new_content.trim().slice(0, MEMORY_TEXT_LIMIT) : "";
    if (newContent.length < 4) return null;
    const fingerprint =
      typeof item.fingerprint === "string" && item.fingerprint
        ? item.fingerprint.slice(0, 80)
        : `${relation}:${item.target_memory_id}:${newContent}`.slice(0, 80);
    return {
      id: typeof item.id === "string" && item.id ? item.id.slice(0, 100) : `upd_${fingerprint}`,
      action: relation,
      relation,
      target_memory_id: item.target_memory_id.slice(0, 80),
      category: MEMORY_CATEGORIES.includes(item.category) ? item.category : "preference",
      old_content: String(item.old_content || "").trim().slice(0, MEMORY_TEXT_LIMIT),
      new_content: newContent,
      reason: String(item.reason || "").trim().slice(0, 240),
      confidence: Number.isFinite(item.confidence)
        ? Math.min(1, Math.max(0, item.confidence))
        : 0.6,
      evidence: Array.isArray(item.evidence)
        ? item.evidence.filter((entry) => typeof entry === "string").slice(0, 5)
        : [],
      source_text: String(item.source_text || "").trim().slice(0, 300),
      source: MEMORY_SOURCES.includes(item.source) ? item.source : "semantic_model",
      needs_confirmation: true,
      created_at: normalizeIsoDate(item.created_at) || new Date().toISOString(),
      status: "pending",
      fingerprint,
    };
  }

  function normalizeMemorySettings(item) {
    const source = item && typeof item === "object" ? item : {};
    return {
      autoCapture: source.autoCapture !== false,
      useMemories: source.useMemories !== false,
      maxPerChat: Number.isFinite(source.maxPerChat)
        ? Math.min(8, Math.max(1, Math.round(source.maxPerChat)))
        : 3,
      personalize: source.personalize !== false,
      personalStyle: ["auto", "concise", "detailed", "teaching", "technical"].includes(source.personalStyle)
        ? source.personalStyle
        : "auto",
      updated_at: normalizeIsoDate(source.updated_at),
    };
  }

  function normalizeEmotionSettings(item) {
    const source = item && typeof item === "object" ? item : {};
    return {
      enabled: source.enabled !== false,
      aiEmotion: source.aiEmotion !== false,
      localEvents: source.localEvents !== false,
      animations: source.animations !== false,
      frequency: ["low", "normal", "high"].includes(source.frequency)
        ? source.frequency
        : "normal",
      dnd: source.dnd === true,
      manualPose: EMOTION_POSES.includes(source.manualPose)
        ? source.manualPose
        : "",
      updated_at: normalizeIsoDate(source.updated_at),
    };
  }

  function normalizeIdleSettings(item) {
    const source = item && typeof item === "object" ? item : {};
    return {
      enabled: source.enabled !== false,
      randomEnabled: source.randomEnabled !== false,
      intensity: ["low", "standard", "high"].includes(source.intensity)
        ? source.intensity
        : "standard",
      frequency: ["low", "normal", "high"].includes(source.frequency)
        ? source.frequency
        : "normal",
      updated_at: normalizeIsoDate(source.updated_at),
    };
  }

  async function loadIdleSettings() {
    const raw = await storageGet("idleSettings");
    return normalizeIdleSettings(raw.idleSettings);
  }

  async function saveIdleSettings(settings) {
    const normalized = normalizeIdleSettings(settings);
    normalized.updated_at = new Date().toISOString();
    await storageSet({ idleSettings: normalized });
    return clone(normalized);
  }

  async function loadEmotionSettings() {
    const raw = await storageGet("emotionSettings");
    return normalizeEmotionSettings(raw.emotionSettings);
  }

  async function saveEmotionSettings(settings) {
    const normalized = normalizeEmotionSettings(settings);
    normalized.updated_at = new Date().toISOString();
    await storageSet({ emotionSettings: normalized });
    return clone(normalized);
  }

  async function loadProactiveData() {
    const raw = await storageGet(["proactiveSettings", "proactiveState"]);
    return {
      settings: raw.proactiveSettings || null,
      state: raw.proactiveState || null,
    };
  }

  async function saveProactiveSettings(settings) {
    await storageSet({ proactiveSettings: clone(settings || {}) });
    return clone(settings || {});
  }

  async function saveProactiveState(state) {
    await storageSet({ proactiveState: clone(state || {}) });
    return clone(state || {});
  }

  function normalizePetPosition(item) {
    if (!item || typeof item !== "object") return null;
    const x = Number(item.x);
    const y = Number(item.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
      x: Math.round(x),
      y: Math.round(y),
      positionMode: "fixed",
      updatedAt: Number(item.updatedAt) || Date.now(),
    };
  }

  async function loadPetPosition() {
    const raw = await storageGet(["petPosition"]);
    return normalizePetPosition(raw.petPosition);
  }

  async function savePetPosition(position) {
    const normalized = normalizePetPosition(position);
    if (!normalized) return null;
    normalized.updatedAt = Date.now();
    await storageSet({ petPosition: normalized });
    return clone(normalized);
  }

  async function clearPetPosition() {
    await storageSet({ petPosition: null });
    return true;
  }

  async function loadMemoryState() {
    const raw = await storageGet([
      "memories",
      "memoryCandidates",
      "memorySettings",
      "memoryDismissed",
      "memoryUpdates",
      "memoryAnalyzed",
      "chatSummary",
    ]);
    return {
      memories: (Array.isArray(raw.memories) ? raw.memories : [])
        .map(normalizeMemoryItem)
        .filter(Boolean)
        .slice(0, MEMORY_LIMIT),
      candidates: (Array.isArray(raw.memoryCandidates) ? raw.memoryCandidates : [])
        .map(normalizeMemoryCandidate)
        .filter(Boolean)
        .slice(0, MEMORY_CANDIDATE_LIMIT),
      settings: normalizeMemorySettings(raw.memorySettings),
      dismissed: (Array.isArray(raw.memoryDismissed) ? raw.memoryDismissed : [])
        .filter((item) => typeof item === "string")
        .slice(-MEMORY_DISMISSED_LIMIT),
      updates: (Array.isArray(raw.memoryUpdates) ? raw.memoryUpdates : [])
        .map(normalizeMemoryUpdate)
        .filter(Boolean)
        .slice(0, MEMORY_UPDATES_LIMIT),
      analyzed: (Array.isArray(raw.memoryAnalyzed) ? raw.memoryAnalyzed : [])
        .filter((item) => typeof item === "string")
        .slice(-MEMORY_ANALYZED_LIMIT),
      chatSummary:
        typeof raw.chatSummary === "string"
          ? raw.chatSummary.trim().slice(0, CONTEXT_SUMMARY_LIMIT)
          : "",
    };
  }

  async function saveMemories(list) {
    const normalized = (Array.isArray(list) ? list : [])
      .map(normalizeMemoryItem)
      .filter(Boolean)
      .slice(0, MEMORY_LIMIT);
    await storageSet({ memories: normalized });
    return clone(normalized);
  }

  async function saveMemoryCandidates(list) {
    const normalized = (Array.isArray(list) ? list : [])
      .map(normalizeMemoryCandidate)
      .filter(Boolean)
      .slice(0, MEMORY_CANDIDATE_LIMIT);
    await storageSet({ memoryCandidates: normalized });
    return clone(normalized);
  }

  async function saveMemoryUpdates(list) {
    const normalized = (Array.isArray(list) ? list : [])
      .map(normalizeMemoryUpdate)
      .filter(Boolean)
      .slice(0, MEMORY_UPDATES_LIMIT);
    await storageSet({ memoryUpdates: normalized });
    return clone(normalized);
  }

  async function saveMemoryAnalyzed(list) {
    const normalized = (Array.isArray(list) ? list : [])
      .filter((item) => typeof item === "string")
      .slice(-MEMORY_ANALYZED_LIMIT);
    await storageSet({ memoryAnalyzed: normalized });
    return normalized.slice();
  }

  async function saveMemorySettings(settings) {
    const normalized = normalizeMemorySettings(settings);
    await storageSet({ memorySettings: normalized });
    return clone(normalized);
  }

  async function saveMemoryDismissed(list) {
    const normalized = (Array.isArray(list) ? list : [])
      .filter((item) => typeof item === "string")
      .slice(-MEMORY_DISMISSED_LIMIT);
    await storageSet({ memoryDismissed: normalized });
    return normalized.slice();
  }

  async function clearMemories() {
    await storageSet({ memories: [], memoryCandidates: [], memoryUpdates: [] });
    return { memories: [], candidates: [], updates: [] };
  }

  async function loadChatSummary() {
    const raw = await storageGet("chatSummary");
    return typeof raw.chatSummary === "string"
      ? raw.chatSummary.trim().slice(0, CONTEXT_SUMMARY_LIMIT)
      : "";
  }

  async function saveChatSummary(summary) {
    const text =
      typeof summary === "string" ? summary.trim().slice(0, CONTEXT_SUMMARY_LIMIT) : "";
    await storageSet({ chatSummary: text });
    return text;
  }

  async function loadReading() {
    const raw = await storageGet([
      "readingNotes",
      "readingHistory",
      "quickNotes",
    ]);
    return {
      notes: (Array.isArray(raw.readingNotes) ? raw.readingNotes : [])
        .map(normalizeReadingNote)
        .filter(Boolean)
        .slice(0, READING_NOTE_LIMIT),
      history: (Array.isArray(raw.readingHistory) ? raw.readingHistory : [])
        .map(normalizeReadingHistoryEntry)
        .filter(Boolean)
        .slice(0, READ_HISTORY_LIMIT),
      quickNotes: (Array.isArray(raw.quickNotes) ? raw.quickNotes : [])
        .map(normalizeQuickNote)
        .filter(Boolean)
        .slice(0, QUICK_NOTE_LIMIT),
    };
  }

  async function saveQuickNotes(notes) {
    const normalized = (Array.isArray(notes) ? notes : [])
      .map(normalizeQuickNote)
      .filter(Boolean)
      .slice(0, QUICK_NOTE_LIMIT);
    await storageSet({ quickNotes: normalized });
    return clone(normalized);
  }

  async function deleteQuickNote(id) {
    const raw = await storageGet("quickNotes");
    const list = (Array.isArray(raw.quickNotes) ? raw.quickNotes : [])
      .map(normalizeQuickNote)
      .filter(Boolean)
      .filter((item) => item.id !== id);
    await storageSet({ quickNotes: list.slice(0, QUICK_NOTE_LIMIT) });
    return clone(list);
  }

  async function saveReadingNotes(notes) {
    const normalized = (Array.isArray(notes) ? notes : [])
      .map(normalizeReadingNote)
      .filter(Boolean)
      .slice(0, READING_NOTE_LIMIT);
    await storageSet({ readingNotes: normalized });
    return clone(normalized);
  }

  async function saveReadingHistory(history) {
    const normalized = (Array.isArray(history) ? history : [])
      .map(normalizeReadingHistoryEntry)
      .filter(Boolean)
      .slice(0, READ_HISTORY_LIMIT);
    await storageSet({ readingHistory: normalized });
    return clone(normalized);
  }

  async function deleteReadingHistory(id) {
    const raw = await storageGet("readingHistory");
    const list = (Array.isArray(raw.readingHistory) ? raw.readingHistory : [])
      .map(normalizeReadingHistoryEntry)
      .filter(Boolean)
      .filter((item) => item.id !== id);
    await storageSet({ readingHistory: list.slice(0, READ_HISTORY_LIMIT) });
    return clone(list);
  }

  async function clearReadingHistory() {
    await storageSet({ readingHistory: [] });
    return [];
  }

  async function deleteReadingNote(id) {
    const raw = await storageGet("readingNotes");
    const list = (Array.isArray(raw.readingNotes) ? raw.readingNotes : [])
      .map(normalizeReadingNote)
      .filter(Boolean)
      .filter((item) => item.id !== id);
    await storageSet({ readingNotes: list });
    return clone(list);
  }

  function createId() {
    return (
      Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    );
  }

  /**
   * 一次读取阶段 3 需要的全部数据，并补上默认值。
   * 如果任务日期不是今天，会新建今天的空任务列表（旧的今日任务不跨天混用）。
   */
  async function loadAll() {
    const raw = await storageGet([
      "tasks",
      "pomodoro",
      "mood",
      "usage",
      "emotionSettings",
      "idleSettings",
    ]);
    const today = getDateKey();

    let tasks = normalizeTasks(raw.tasks);
    if (!tasks || tasks.date !== today) {
      tasks = { date: today, items: [] };
      await storageSet({ tasks });
    }

    return {
      tasks,
      pomodoro: normalizePomodoro(raw.pomodoro),
      mood: normalizeMood(raw.mood),
      usage: normalizeUsage(raw.usage),
      emotionSettings: normalizeEmotionSettings(raw.emotionSettings),
      idleSettings: normalizeIdleSettings(raw.idleSettings),
    };
  }

  async function saveTasks(tasks) {
    const normalized = normalizeTasks(tasks) || {
      date: getDateKey(),
      items: [],
    };
    normalized.date = getDateKey();
    await storageSet({ tasks: normalized });
    return clone(normalized);
  }

  async function savePomodoroSettings(settings) {
    const normalized = normalizePomodoro(settings);
    await storageSet({ pomodoro: normalized });
    return clone(normalized);
  }

  async function saveMood(mood) {
    const normalized = normalizeMood(mood);
    await storageSet({ mood: normalized });
    return clone(normalized);
  }

  /**
   * 记录使用日期。只保存最近 30 个使用日期，不记录浏览内容或浏览历史。
   */
  async function recordUsage() {
    const raw = await storageGet("usage");
    const usage = normalizeUsage(raw.usage);
    const today = getDateKey();
    const dates = usage.dates.filter((item) => item !== today);
    dates.push(today);
    dates.sort();

    const next = {
      firstDate: usage.firstDate || today,
      lastDate: today,
      dates: dates.slice(-USAGE_LIMIT),
    };

    await storageSet({ usage: next });
    return clone(next);
  }

  window.LiuKanshanStorage = {
    FOCUS_MINUTES,
    FOCUS_MINUTES_MIN,
    FOCUS_MINUTES_MAX,
    MOODS,
    TASK_LIMIT,
    TASK_TEXT_LIMIT,
    CHAT_DISPLAY_LIMIT,
    CHAT_CONTEXT_LIMIT,
    READ_HISTORY_LIMIT,
    READING_NOTE_LIMIT,
    QUICK_NOTE_LIMIT,
    EMOTION_POSES,
    MEMORY_LIMIT,
    MEMORY_UPDATES_LIMIT,
    MEMORY_ANALYZED_LIMIT,
    MEMORY_CANDIDATE_LIMIT,
    MEMORY_TEXT_LIMIT,
    MEMORY_SUMMARY_LIMIT,
    CONTEXT_SUMMARY_LIMIT,
    MEMORY_DISMISSED_LIMIT,
    CHAT_CONVERSATION_PATTERN,
    createId,
    createChatConversationId,
    getDateKey,
    loadAll,
    loadChat,
    saveChat,
    clearChat,
    loadMemoryState,
    loadProactiveData,
    loadPetPosition,
    savePetPosition,
    clearPetPosition,
    saveProactiveSettings,
    saveProactiveState,
    loadEmotionSettings,
    saveEmotionSettings,
    loadIdleSettings,
    saveIdleSettings,
    saveMemories,
    saveMemoryCandidates,
    saveMemoryUpdates,
    saveMemoryAnalyzed,
    saveMemorySettings,
    saveMemoryDismissed,
    clearMemories,
    loadChatSummary,
    saveChatSummary,
    loadReading,
    saveReadingNotes,
    saveReadingHistory,
    deleteReadingHistory,
    clearReadingHistory,
    deleteReadingNote,
    saveQuickNotes,
    deleteQuickNote,
    saveTasks,
    savePomodoroSettings,
    saveMood,
    recordUsage,
  };
})();

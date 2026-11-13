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
  const USAGE_LIMIT = 30;
  const FOCUS_MINUTES = [5, 15, 25, 45, 60];
  const FOCUS_MINUTES_MIN = 1;
  const FOCUS_MINUTES_MAX = 120;
  const MOODS = ["happy", "calm", "tired", "worried"];
  const CHAT_DISPLAY_LIMIT = 60;
  const CHAT_CONTEXT_LIMIT = 16;
  const CHAT_TEXT_LIMIT = 8000;
  const CHAT_CONTEXT_TOTAL_LIMIT = 12000;
  const CHAT_KINDS = ["welcome", "chat", "feature", "error"];

  const memoryStore = {};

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
    if (!hasChromeStorage()) {
      Object.assign(memoryStore, items);
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      chrome.storage.local.set(items, () => {
        const error = chrome.runtime && chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message || "写入本地存储失败"));
          return;
        }
        resolve();
      });
    });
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

  function normalizeTasks(value) {
    if (!value || typeof value !== "object" || !Array.isArray(value.items)) {
      return null;
    }

    const items = value.items
      .filter((item) => item && typeof item === "object")
      .map((item) => ({
        id: typeof item.id === "string" ? item.id : createId(),
        text: normalizeTaskText(item.text),
        done: Boolean(item.done),
      }))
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
      at: Number.isFinite(item.at) ? item.at : Date.now(),
    };

    if (typeof item.provider === "string" && item.provider.trim()) {
      entry.provider = item.provider.trim().slice(0, 32);
    }
    if ([1, 2, 3].includes(item.fallbackLevel)) {
      entry.fallbackLevel = item.fallbackLevel;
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

  /** 读取聊天展示记录与模型上下文。两者用途不同，不能互相替代。 */
  async function loadChat() {
    const raw = await storageGet(["chatDisplay", "chatContext"]);
    return {
      display: normalizeChatDisplay(raw.chatDisplay),
      context: normalizeChatContext(raw.chatContext),
    };
  }

  async function saveChat(chat) {
    const display = normalizeChatDisplay(chat && chat.display);
    const context = normalizeChatContext(chat && chat.context);
    await storageSet({ chatDisplay: display, chatContext: context });
    return { display: clone(display), context: clone(context) };
  }

  /**
   * 清空聊天：展示记录与模型上下文一起清掉。
   * 阶段八要求「清空聊天 = 真正清空上下文」，所以两个键必须同时写空。
   * 只清聊天，不动任务、番茄钟、情绪与统计。
   */
  async function clearChat() {
    await storageSet({ chatDisplay: [], chatContext: [] });
    return { display: [], context: [] };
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
    const raw = await storageGet(["tasks", "pomodoro", "mood", "usage"]);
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
    createId,
    getDateKey,
    loadAll,
    loadChat,
    saveChat,
    clearChat,
    saveTasks,
    savePomodoroSettings,
    saveMood,
    recordUsage,
  };
})();

/**
 * 刘看山桌宠 - 阶段十六：主动交互与个性化
 *
 * 设计边界：
 * - 只在页面内运行，不依赖常驻 Service Worker / alarms。
 * - 默认使用本地模板，不为普通提醒调用模型。
 * - 所有主动姿态都交给阶段十四的 Emotion / Animation Controller。
 * - 事件 ID 持久去重，页面刷新不会重复提醒。
 */
(function (global) {
  "use strict";

  const STYLES = ["brief", "detailed", "encouraging", "rational", "casual"];
  const STYLE_LABELS = {
    brief: "简洁型",
    detailed: "详细型",
    encouraging: "鼓励型",
    rational: "理性型",
    casual: "轻松型",
  };
  const TYPE_LABELS = {
    study: "学习提醒",
    pomodoro: "番茄钟提醒",
    task: "今日任务提醒",
    completion: "完成反馈",
    greeting: "轻量问候",
    idle: "长时间未交互提示",
  };
  const FREQUENCIES = ["low", "normal", "custom"];
  const PRIORITIES = ["normal", "important", "immediate"];
  const TYPE_POSE = {
    study: "observing",
    pomodoro: "happy_wave",
    task: "note_push",
    completion: "happy_wave",
    task_completed: "happy_wave",
    learning_completed: "happy_wave",
    pomodoro_focus_end: "happy_wave",
    pomodoro_break_end: "happy_wave",
    greeting: "happy_wave",
    idle: "observing",
    merged: "observing",
    scheduled_task: "observing",
    scheduled_study: "observing",
  };
  const TYPE_CATEGORY = {
    task_completed: "completion",
    learning_completed: "completion",
    scheduled_task: "task",
    scheduled_study: "study",
    pomodoro_focus_end: "pomodoro",
    pomodoro_break_end: "pomodoro",
    task_pending: "task",
    study_pending: "study",
  };
  const TYPE_PRIORITY = {
    study: "normal",
    pomodoro: "immediate",
    task: "normal",
    completion: "immediate",
    greeting: "normal",
    idle: "normal",
    scheduled_task: "important",
    scheduled_study: "important",
  };
  const MAX_SEEN = 120;
  const MAX_RECORDS = 80;
  const NORMAL_MERGE_DELAY_MS = 700;
  const IMMEDIATE_MIN_GAP_MS = 5 * 60 * 1000;

  const DEFAULT_SETTINGS = {
    enabled: true,
    style: "brief",
    types: {
      study: true,
      pomodoro: true,
      task: true,
      completion: true,
      greeting: false,
      idle: false,
    },
    frequency: "low",
    hourlyLimit: 1,
    dailyLimit: 3,
    sameTypeIntervalMin: 60,
    quiet: {
      enabled: false,
      start: "22:00",
      end: "08:00",
    },
    manualDnd: false,
    idleMinutes: 30,
    updatedAt: 0,
  };

  const DEFAULT_STATE = {
    seenEventIds: [],
    records: [],
    lastByType: {},
    lastGreetingDay: "",
    lastPanelDay: "",
    lastInteractionAt: 0,
    reminders: [],
    updatedAt: 0,
  };

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, Math.round(number)));
  }

  function normalizeTime(value, fallback) {
    const text = String(value || "").trim();
    const match = /^(\d{1,2}):(\d{2})$/.exec(text);
    if (!match) {
      return fallback;
    }
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return fallback;
    }
    return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  }

  function normalizeTypes(input) {
    const source = input && typeof input === "object" ? input : {};
    const types = {};
    Object.keys(DEFAULT_SETTINGS.types).forEach((key) => {
      types[key] = source[key] === undefined
        ? DEFAULT_SETTINGS.types[key]
        : source[key] === true;
    });
    return types;
  }

  function frequencyDefaults(mode) {
    if (mode === "normal") {
      return { hourlyLimit: 2, dailyLimit: 6, sameTypeIntervalMin: 30 };
    }
    return { hourlyLimit: 1, dailyLimit: 3, sameTypeIntervalMin: 60 };
  }

  function normalizeSettings(input) {
    const source = input && typeof input === "object" ? input : {};
    const frequency = FREQUENCIES.includes(source.frequency)
      ? source.frequency
      : DEFAULT_SETTINGS.frequency;
    const defaults = frequencyDefaults(frequency);
    const quiet = source.quiet && typeof source.quiet === "object" ? source.quiet : {};
    return {
      enabled: source.enabled === undefined ? DEFAULT_SETTINGS.enabled : source.enabled === true,
      style: STYLES.includes(source.style) ? source.style : DEFAULT_SETTINGS.style,
      types: normalizeTypes(source.types),
      frequency,
      hourlyLimit: clampNumber(
        source.hourlyLimit,
        1,
        12,
        source.frequency === "custom" ? defaults.hourlyLimit : defaults.hourlyLimit
      ),
      dailyLimit: clampNumber(source.dailyLimit, 1, 30, defaults.dailyLimit),
      sameTypeIntervalMin: clampNumber(
        source.sameTypeIntervalMin,
        5,
        1440,
        defaults.sameTypeIntervalMin
      ),
      quiet: {
        enabled: quiet.enabled === true,
        start: normalizeTime(quiet.start, DEFAULT_SETTINGS.quiet.start),
        end: normalizeTime(quiet.end, DEFAULT_SETTINGS.quiet.end),
      },
      manualDnd: source.manualDnd === true,
      idleMinutes: clampNumber(source.idleMinutes, 10, 240, DEFAULT_SETTINGS.idleMinutes),
      updatedAt: Number(source.updatedAt) || 0,
    };
  }

  function normalizeState(input) {
    const source = input && typeof input === "object" ? input : {};
    const seen = Array.isArray(source.seenEventIds)
      ? source.seenEventIds.map((item) => String(item || "")).filter(Boolean)
      : [];
    const records = Array.isArray(source.records)
      ? source.records
          .filter((item) => item && Number(item.at) > 0 && item.type)
          .map((item) => ({
            at: Number(item.at),
            type: String(item.type),
            priority: PRIORITIES.includes(item.priority) ? item.priority : "normal",
            eventId: String(item.eventId || ""),
          }))
      : [];
    const lastByType = {};
    if (source.lastByType && typeof source.lastByType === "object") {
      Object.keys(source.lastByType).forEach((key) => {
        const value = Number(source.lastByType[key]);
        if (value > 0) {
          lastByType[key] = value;
        }
      });
    }
    const reminders = Array.isArray(source.reminders)
      ? source.reminders
          .filter((item) => item && Number(item.at) > 0 && String(item.text || "").trim())
          .map((item) => ({
            id: String(item.id || "rem_" + Number(item.at) + "_" + Math.random().toString(36).slice(2, 7)),
            text: truncate(item.text, 120),
            at: Number(item.at),
            type: item.type === "study" ? "study" : "task",
            createdAt: Number(item.createdAt) || Number(item.at),
            firedAt: Number(item.firedAt) || 0,
          }))
          .slice(-20)
      : [];
    return {
      seenEventIds: seen.slice(-MAX_SEEN),
      records: records.slice(-MAX_RECORDS),
      lastByType,
      lastGreetingDay: String(source.lastGreetingDay || ""),
      lastPanelDay: String(source.lastPanelDay || ""),
      lastInteractionAt: Number(source.lastInteractionAt) || 0,
      reminders,
      updatedAt: Number(source.updatedAt) || 0,
    };
  }

  function timeToMinutes(value) {
    const normalized = normalizeTime(value, "");
    if (!normalized) {
      return null;
    }
    const parts = normalized.split(":");
    return Number(parts[0]) * 60 + Number(parts[1]);
  }

  function isQuietAt(settings, date) {
    const safe = normalizeSettings(settings);
    if (!safe.quiet.enabled) {
      return false;
    }
    const start = timeToMinutes(safe.quiet.start);
    const end = timeToMinutes(safe.quiet.end);
    if (start === null || end === null) {
      return false;
    }
    const now = date instanceof Date ? date : new Date(date || Date.now());
    const minutes = now.getHours() * 60 + now.getMinutes();
    if (start === end) {
      return true;
    }
    if (start < end) {
      return minutes >= start && minutes < end;
    }
    // 跨午夜：22:00 到 08:00。
    return minutes >= start || minutes < end;
  }

  function dayKey(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    return (
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0")
    );
  }

  function truncate(text, max) {
    const value = String(text || "").replace(/\s+/g, " ").trim();
    if (value.length <= max) {
      return value;
    }
    return value.slice(0, max - 1) + "…";
  }

  function styleText(style, parts) {
    const text = parts.filter(Boolean).join(" ");
    if (style === "detailed") {
      return text + " 需要的话，我可以继续帮你拆成下一步。";
    }
    if (style === "encouraging") {
      return text + " 你已经做得很好了，按自己的节奏来。";
    }
    if (style === "rational") {
      return text + " 你可以根据当前安排决定是否继续。";
    }
    if (style === "casual") {
      return text + " 不急，慢慢来。";
    }
    return text;
  }

  function buildText(type, payload, settings) {
    const style = settings.style;
    const data = payload || {};
    if (type === "task_completed") {
      const title = truncate(data.title, 42);
      return styleText(style, [
        title ? "「" + title + "」完成了。" : "这项任务完成了。",
        "接下来可以看看还有什么安排。",
      ]);
    }
    if (type === "pomodoro_focus_end") {
      return styleText(style, ["这一轮专注结束了，可以休息一下。", "起来活动活动，喝口水。"]);
    }
    if (type === "pomodoro_break_end") {
      return styleText(style, ["休息结束了。", "准备好再开始下一轮专注。"]);
    }
    if (type === "learning_completed") {
      return styleText(style, ["这次学习内容整理好了。", "需要的话可以回学习页看看笔记。"]);
    }
    if (type === "scheduled_task" || type === "scheduled_study") {
      return truncate(data.text, 140) || "你设置的提醒时间到了。";
    }
    if (type === "task_pending") {
      const count = clampNumber(data.count, 0, 99, 0);
      return styleText(style, [
        "今天还有 " + count + " 项任务没完成。",
        "按自己的节奏来，不用一次做完。",
      ]);
    }
    if (type === "study_pending") {
      const count = clampNumber(data.count, 0, 99, 0);
      return styleText(style, [
        "今天还有 " + count + " 个学习任务。",
        "如果现在方便，可以继续一点。",
      ]);
    }
    if (type === "greeting") {
      return styleText(style, ["我在。", "今天想先做哪件事？"]);
    }
    if (type === "idle") {
      return styleText(style, ["有一阵没见你了。", "需要的话我在这儿，不用勉强回应。"]);
    }
    if (type === "merged") {
      return Array.isArray(data.lines) ? data.lines.join(" ") : "";
    }
    return "";
  }

  function categoryFor(type) {
    return TYPE_CATEGORY[type] || type;
  }

  function createManager(options) {
    const opts = options || {};
    const storage = opts.storage || global.LiuKanshanStorage || null;
    const onNotify = typeof opts.onNotify === "function" ? opts.onNotify : function () {};
    const onPose = typeof opts.onPose === "function" ? opts.onPose : function () {};
    const onStateChange = typeof opts.onStateChange === "function" ? opts.onStateChange : function () {};
    const now = typeof opts.now === "function" ? opts.now : function () { return Date.now(); };

    let settings = normalizeSettings(opts.settings || DEFAULT_SETTINGS);
    let state = normalizeState(opts.state || DEFAULT_STATE);
    let started = false;
    let busy = false;
    let destroyed = false;
    let pendingNormal = [];
    let flushTimer = null;
    let saveTimer = null;
    let idleTimer = null;
    let lastActivityAt = now();
    let stats = {
      shown: 0,
      blocked: 0,
      merged: 0,
      lastBlocked: "",
      lastShownAt: 0,
    };

    function dateAt(timestamp) {
      return new Date(timestamp);
    }

    function saveStateSoon() {
      if (!storage || typeof storage.saveProactiveState !== "function") {
        return;
      }
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
      }
      saveTimer = setTimeout(() => {
        saveTimer = null;
        state.updatedAt = now();
        Promise.resolve(storage.saveProactiveState(state)).catch((error) => {
          console.warn("[刘看山] 保存主动交互状态失败：", error && error.message);
        });
      }, 240);
    }

    function flushState() {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      state.updatedAt = now();
      if (!storage || typeof storage.saveProactiveState !== "function") {
        return Promise.resolve();
      }
      return Promise.resolve(storage.saveProactiveState(state)).catch((error) => {
        console.warn("[刘看山] 保存主动交互状态失败：", error && error.message);
      });
    }

    /**
     * 提醒增删需要“先落盘、再更新界面”，失败必须回滚。
     * 与 saveStateSoon 的合并写入分开，避免界面显示成功但实际未保存。
     */
    async function persistStateNow() {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      state.updatedAt = now();
      if (!storage || typeof storage.saveProactiveState !== "function") {
        return true;
      }
      try {
        await Promise.resolve(storage.saveProactiveState(state));
        return true;
      } catch (error) {
        console.warn("[刘看山] 保存主动交互状态失败：", error && error.message);
        return false;
      }
    }

    function isSameDay(timestamp, reference) {
      return dayKey(dateAt(timestamp)) === dayKey(dateAt(reference));
    }

    function recordsWithin(ms) {
      const boundary = now() - ms;
      return state.records.filter((item) => item.at >= boundary);
    }

    function countSinceToday() {
      const today = dayKey(dateAt(now()));
      return state.records.filter((item) => dayKey(dateAt(item.at)) === today).length;
    }

    function normalCountSince(hours) {
      return recordsWithin(hours * 3600 * 1000).filter(
        (item) => item.priority === "normal"
      ).length;
    }

    function limitFor(type, priority) {
      const values = {
        normal: {
          hourly: settings.hourlyLimit,
          daily: settings.dailyLimit,
          interval: settings.sameTypeIntervalMin * 60 * 1000,
        },
        important: {
          hourly: Math.max(settings.hourlyLimit, 4),
          daily: Math.max(settings.dailyLimit, 6),
          interval: Math.max(10, Math.round(settings.sameTypeIntervalMin / 2)) * 60 * 1000,
        },
        immediate: {
          hourly: 99,
          daily: 99,
          interval: IMMEDIATE_MIN_GAP_MS,
        },
      };
      return values[priority] || values.normal;
    }

    function evaluate(event) {
      const type = event.eventType;
      const priority = PRIORITIES.includes(event.priority)
        ? event.priority
        : TYPE_PRIORITY[type] || "normal";
      if (!settings.enabled) {
        return { allowed: false, reason: "disabled" };
      }
      if (settings.manualDnd) {
        return { allowed: false, reason: "dnd" };
      }
      if (isQuietAt(settings, dateAt(now()))) {
        return { allowed: false, reason: "quiet" };
      }
      if (type !== "merged" && settings.types[categoryFor(type)] !== true) {
        return { allowed: false, reason: "type_disabled" };
      }
      if (event.expiresAt && event.expiresAt < now()) {
        return { allowed: false, reason: "expired" };
      }
      if (state.seenEventIds.includes(event.eventId)) {
        return { allowed: false, reason: "duplicate" };
      }
      const limits = limitFor(type, priority);
      const last = state.lastByType[categoryFor(type)] || 0;
      if (last && now() - last < limits.interval) {
        return { allowed: false, reason: "same_type_interval" };
      }
      if (priority === "normal") {
        if (normalCountSince(1) >= limits.hourly) {
          return { allowed: false, reason: "hourly_limit" };
        }
        if (countSinceToday() >= limits.daily) {
          return { allowed: false, reason: "daily_limit" };
        }
        if (busy) {
          return { allowed: false, reason: "busy" };
        }
      }
      return { allowed: true, reason: "" };
    }

    function remember(event, priority) {
      const timestamp = now();
      state.seenEventIds.push(event.eventId);
      state.seenEventIds = state.seenEventIds.slice(-MAX_SEEN);
      state.records.push({
        at: timestamp,
        type: event.eventType,
        priority,
        eventId: event.eventId,
      });
      state.records = state.records.slice(-MAX_RECORDS);
      state.lastByType[categoryFor(event.eventType)] = timestamp;
      state.lastInteractionAt = timestamp;
      if (event.eventType === "greeting") {
        state.lastGreetingDay = dayKey(dateAt(timestamp));
      }
      if (event.eventType === "panel_open") {
        state.lastPanelDay = dayKey(dateAt(timestamp));
      }
      stats.shown += 1;
      stats.lastShownAt = timestamp;
      saveStateSoon();
    }

    function deliver(event, priority, textOverride) {
      const text = textOverride || buildText(event.eventType, event.payload, settings);
      if (!text) {
        return { shown: false, reason: "empty" };
      }
      remember(event, priority);
      const pose = TYPE_POSE[event.eventType] || "observing";
      try {
        onPose(pose, {
          type: event.eventType,
          priority: priority === "immediate" ? 58 : 46,
          source: "proactive",
          duration_ms: priority === "immediate" ? 2600 : 4200,
        });
      } catch (error) {
        console.warn("[刘看山] 主动姿态播放失败：", error && error.message);
      }
      try {
        onNotify({
          text,
          eventType: event.eventType,
          category: categoryFor(event.eventType),
          priority,
          eventId: event.eventId,
          pose,
        });
      } catch (error) {
        console.warn("[刘看山] 主动气泡展示失败：", error && error.message);
      }
      onStateChange(snapshot());
      flushState();
      return { shown: true, reason: "shown", text };
    }

    function flushPending() {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      const queue = pendingNormal.slice(0, 3);
      pendingNormal = [];
      if (queue.length === 0 || busy) {
        return { shown: false, reason: "empty" };
      }
      if (queue.length === 1) {
        const item = queue[0];
        const gate = evaluate(item.event);
        if (!gate.allowed) {
          stats.blocked += 1;
          stats.lastBlocked = gate.reason;
          onStateChange(snapshot());
          return { shown: false, reason: gate.reason };
        }
        return deliver(item.event, "normal");
      }
      const lines = queue
        .map((item) => buildText(item.event.eventType, item.event.payload, settings))
        .filter(Boolean);
      if (lines.length === 0) {
        return { shown: false, reason: "empty" };
      }
      const mergedEvent = {
        eventId: queue.map((item) => item.event.eventId).join("|"),
        eventType: "merged",
        payload: { lines },
        priority: "normal",
        expiresAt: Math.max.apply(
          null,
          queue.map((item) => item.event.expiresAt || 0)
        ),
      };
      const gate = evaluate(mergedEvent);
      if (!gate.allowed) {
        stats.blocked += 1;
        stats.lastBlocked = gate.reason;
        onStateChange(snapshot());
        return { shown: false, reason: gate.reason };
      }
      stats.merged += lines.length;
      const result = deliver(mergedEvent, "normal", lines.join(" "));
      if (result.shown) {
        queue.forEach((item) => {
          if (!state.seenEventIds.includes(item.event.eventId)) {
            state.seenEventIds.push(item.event.eventId);
          }
        });
        state.seenEventIds = state.seenEventIds.slice(-MAX_SEEN);
        flushState();
      }
      return result;
    }

    function scheduleFlush() {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
      }
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flushPending();
      }, NORMAL_MERGE_DELAY_MS);
    }

    function submit(event, optionsForSubmit) {
      const submitOptions = optionsForSubmit || {};
      if (destroyed) {
        return Promise.resolve({ shown: false, reason: "destroyed" });
      }
      const normalized = event && typeof event === "object" ? event : {};
      const priority = PRIORITIES.includes(normalized.priority)
        ? normalized.priority
        : TYPE_PRIORITY[normalized.eventType] || "normal";
      const item = {
        event: {
          eventId: String(normalized.eventId || ""),
          eventType: String(normalized.eventType || ""),
          timestamp: Number(normalized.timestamp) || now(),
          source: String(normalized.source || "page"),
          payload: normalized.payload || {},
          priority,
          expiresAt: Number(normalized.expiresAt) || 0,
        },
        priority,
      };
      if (!item.event.eventId || !item.event.eventType) {
        return Promise.resolve({ shown: false, reason: "invalid" });
      }
      const gate = evaluate(item.event);
      if (!gate.allowed) {
        stats.blocked += 1;
        stats.lastBlocked = gate.reason;
        onStateChange(snapshot());
        return Promise.resolve({ shown: false, reason: gate.reason });
      }
      if (priority === "normal" && !submitOptions.immediateFlush) {
        pendingNormal.push(item);
        if (pendingNormal.length > 3) {
          pendingNormal = pendingNormal.slice(-3);
        }
        scheduleFlush();
        return Promise.resolve({ shown: false, reason: "queued" });
      }
      if (priority === "normal") {
        pendingNormal.push(item);
        return Promise.resolve(flushPending());
      }
      flushPending();
      return Promise.resolve(deliver(item.event, priority));
    }

    async function notifyPanelOpen(context) {
      if (!settings.enabled || settings.manualDnd || isQuietAt(settings, dateAt(now()))) {
        return { shown: false, reason: "blocked" };
      }
      const tasks = context && Array.isArray(context.tasks) ? context.tasks : [];
      const pending = tasks.filter((item) => item && !item.done);
      const pendingStudy = pending.filter((item) => item.source === "learning");
      const pendingNormal = pending.filter((item) => item.source !== "learning");
      const today = dayKey(dateAt(now()));
      const greeting = settings.types.greeting && state.lastGreetingDay !== today;
      if (!greeting && pending.length === 0) {
        return { shown: false, reason: "nothing" };
      }
      const lines = [];
      if (greeting) {
        lines.push(buildText("greeting", {}, { ...settings, style: settings.style }));
      }
      if (settings.types.task && pendingNormal.length > 0) {
        lines.push(
          buildText("task_pending", { count: pendingNormal.length }, settings)
        );
      }
      if (settings.types.study && pendingStudy.length > 0) {
        lines.push(
          buildText("study_pending", { count: pendingStudy.length }, settings)
        );
      }
      if (lines.length === 0) {
        return { shown: false, reason: "type_disabled" };
      }
      const eventId = "panel:" + today + ":" + pending.length + ":" + (greeting ? 1 : 0);
      if (state.seenEventIds.includes(eventId)) {
        return { shown: false, reason: "duplicate" };
      }
      const type = greeting ? "greeting" : pendingStudy.length > 0 ? "study" : "task";
      const event = {
        eventId,
        eventType: "panel_open",
        payload: { lines, count: pending.length, greeting },
        priority: "normal",
        source: "panel",
        expiresAt: now() + 15 * 60 * 1000,
      };
      const gate = evaluate({ ...event, eventType: type });
      if (!gate.allowed) {
        stats.blocked += 1;
        stats.lastBlocked = gate.reason;
        onStateChange(snapshot());
        return { shown: false, reason: gate.reason };
      }
      stats.merged += lines.length;
      return deliver({ ...event, eventType: type }, "normal", lines.join(" "));
    }

    function notifyTaskCompleted(task) {
      const item = task && typeof task === "object" ? task : {};
      return submit({
        eventId: "task_completed:" + String(item.id || item.text || now()),
        eventType: "task_completed",
        priority: "immediate",
        source: "task",
        payload: { title: item.text || "" },
        expiresAt: now() + 10 * 60 * 1000,
      });
    }

    function notifyPomodoroEnd(phase) {
      const timestamp = now();
      return submit({
        eventId: "pomodoro:" + String(phase || "focus") + ":" + timestamp,
        eventType: phase === "break" ? "pomodoro_break_end" : "pomodoro_focus_end",
        priority: "immediate",
        source: "pomodoro",
        payload: { phase: phase || "focus" },
        expiresAt: timestamp + 5 * 60 * 1000,
      });
    }

    function notifyLearningCompleted(payload) {
      const data = payload && typeof payload === "object" ? payload : {};
      return submit({
        eventId: "learning_completed:" + String(data.id || now()),
        eventType: "learning_completed",
        priority: "immediate",
        source: "learning",
        payload: { topic: data.topic || "" },
        expiresAt: now() + 10 * 60 * 1000,
      });
    }

    async function checkScheduled() {
      const due = state.reminders.filter(
        (item) => item && !item.firedAt && Number(item.at) <= now()
      );
      const results = [];
      for (const reminder of due) {
        const eventType = reminder.type === "study" ? "scheduled_study" : "scheduled_task";
        const result = await submit(
          {
            eventId: "reminder:" + reminder.id,
            eventType,
            priority: "important",
            source: "reminder",
            payload: { text: reminder.text },
            expiresAt: Number(reminder.at) + 15 * 60 * 1000,
          },
          { immediateFlush: true }
        );
        reminder.firedAt = now();
        results.push(result);
      }
      if (due.length > 0) {
        saveStateSoon();
      }
      return results;
    }

    async function addReminder(input) {
      const data = input && typeof input === "object" ? input : {};
      const text = truncate(data.text, 120);
      const at = Number(data.at);
      if (!text || !Number.isFinite(at) || at <= 0) {
        return { ok: false, reason: "invalid_reminder" };
      }
      const previous = state.reminders;
      const reminder = {
        id: "rem_" + now() + "_" + Math.random().toString(36).slice(2, 7),
        text,
        at,
        type: data.type === "study" ? "study" : "task",
        createdAt: now(),
        firedAt: 0,
      };
      state.reminders = previous.concat(reminder).slice(-20);
      if (!(await persistStateNow())) {
        state.reminders = previous;
        onStateChange(snapshot());
        return { ok: false, reason: "storage_failed", snapshot: snapshot() };
      }
      onStateChange(snapshot());
      return { ok: true, persisted: true, reminder, snapshot: snapshot() };
    }

    async function removeReminder(id) {
      const target = String(id || "");
      const previous = state.reminders;
      const next = previous.filter((item) => item.id !== target);
      if (next.length === previous.length) {
        return { ok: false, reason: "not_found", snapshot: snapshot() };
      }
      state.reminders = next;
      if (!(await persistStateNow())) {
        state.reminders = previous;
        onStateChange(snapshot());
        return { ok: false, reason: "storage_failed", snapshot: snapshot() };
      }
      onStateChange(snapshot());
      return { ok: true, persisted: true, snapshot: snapshot() };
    }

    function checkIdle() {
      if (!settings.types.idle || !settings.enabled || settings.manualDnd) {
        return null;
      }
      if (isQuietAt(settings, dateAt(now()))) {
        return null;
      }
      const idleMs = settings.idleMinutes * 60 * 1000;
      if (now() - lastActivityAt < idleMs) {
        return null;
      }
      const bucket = Math.floor(now() / (60 * 60 * 1000));
      return submit({
        eventId: "idle:" + bucket,
        eventType: "idle",
        priority: "normal",
        source: "idle",
        payload: {},
        expiresAt: now() + 20 * 60 * 1000,
      });
    }

    function noteActivity() {
      lastActivityAt = now();
    }

    function setBusy(value) {
      busy = value === true;
      if (!busy && pendingNormal.length > 0) {
        scheduleFlush();
      }
    }

    async function updateSettings(patch) {
      const next = Object.assign({}, settings, patch || {});
      if (patch && patch.types) {
        next.types = Object.assign({}, settings.types, patch.types);
      }
      if (patch && patch.quiet) {
        next.quiet = Object.assign({}, settings.quiet, patch.quiet);
      }
      settings = normalizeSettings(next);
      if (storage && typeof storage.saveProactiveSettings === "function") {
        try {
          await storage.saveProactiveSettings(settings);
        } catch (error) {
          console.warn("[刘看山] 保存主动交互设置失败：", error && error.message);
        }
      }
      onStateChange(snapshot());
      return settings;
    }

    async function resetSettings() {
      settings = normalizeSettings(DEFAULT_SETTINGS);
      state = normalizeState(DEFAULT_STATE);
      stats = { shown: 0, blocked: 0, merged: 0, lastBlocked: "", lastShownAt: 0 };
      if (storage && typeof storage.saveProactiveSettings === "function") {
        await storage.saveProactiveSettings(settings);
      }
      if (storage && typeof storage.saveProactiveState === "function") {
        await storage.saveProactiveState(state);
      }
      onStateChange(snapshot());
      return settings;
    }

    function snapshot() {
      return {
        settings,
        state,
        stats,
        busy,
        quiet: isQuietAt(settings, dateAt(now())),
        paused: settings.manualDnd || !settings.enabled,
        lastActivityAt,
      };
    }

    async function init() {
      if (started) {
        return snapshot();
      }
      started = true;
      if (storage) {
        try {
          if (typeof storage.loadProactiveData === "function") {
            const data = await storage.loadProactiveData();
            if (data) {
              settings = normalizeSettings(data.settings || settings);
              state = normalizeState(data.state || state);
            }
          }
        } catch (error) {
          console.warn("[刘看山] 读取主动交互设置失败，使用默认值：", error && error.message);
          settings = normalizeSettings(DEFAULT_SETTINGS);
          state = normalizeState(DEFAULT_STATE);
        }
      }
      if (idleTimer !== null) {
        clearInterval(idleTimer);
      }
      idleTimer = setInterval(() => {
        checkIdle();
        checkScheduled().catch(() => {});
      }, 60 * 1000);
      await checkScheduled();
      onStateChange(snapshot());
      return snapshot();
    }

    function defer(type, minutes) {
      const category = categoryFor(type) || type;
      const wait = Math.max(5, Math.min(180, Number(minutes) || 30));
      state.lastByType[category] = now() + wait * 60 * 1000;
      flushState();
      onStateChange(snapshot());
      return { ok: true, category, minutes: wait };
    }

    function destroy() {
      destroyed = true;
      if (flushTimer !== null) clearTimeout(flushTimer);
      if (saveTimer !== null) clearTimeout(saveTimer);
      if (idleTimer !== null) clearInterval(idleTimer);
      flushTimer = null;
      saveTimer = null;
      idleTimer = null;
    }

    return {
      init,
      updateSettings,
      resetSettings,
      submit,
      notifyPanelOpen,
      notifyTaskCompleted,
      notifyPomodoroEnd,
      notifyLearningCompleted,
      checkScheduled,
      addReminder,
      removeReminder,
      checkIdle,
      noteActivity,
      setBusy,
      defer,
      flushState,
      getSettings() {
        return settings;
      },
      getState() {
        return state;
      },
      getStats() {
        return stats;
      },
      getSnapshot: snapshot,
      destroy,
    };
  }

  // ---------------------------------------------------------------------
  // 设置面板与气泡（仅在浏览器 DOM 环境调用）
  // ---------------------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function createSwitch(labelText, description, checked, onChange) {
    const row = el("label", "lks-proactive-switch");
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked === true;
    input.addEventListener("change", () => onChange(input.checked));
    const text = el("span", "lks-proactive-switch-text");
    text.appendChild(el("strong", "", labelText));
    if (description) {
      text.appendChild(el("small", "", description));
    }
    row.appendChild(input);
    row.appendChild(text);
    return row;
  }

  function createSelect(labelText, options, value, onChange) {
    const row = el("label", "lks-proactive-field");
    row.appendChild(el("span", "lks-proactive-field-label", labelText));
    const select = el("select", "lks-proactive-select");
    options.forEach((item) => {
      const option = el("option", "", item.label);
      option.value = item.value;
      if (item.value === value) {
        option.selected = true;
      }
      select.appendChild(option);
    });
    select.addEventListener("change", () => onChange(select.value));
    row.appendChild(select);
    return row;
  }

  function createNumberField(labelText, value, min, max, onChange) {
    const row = el("label", "lks-proactive-field");
    row.appendChild(el("span", "lks-proactive-field-label", labelText));
    const input = el("input", "lks-proactive-number");
    input.type = "number";
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    input.addEventListener("change", () => onChange(input.value));
    row.appendChild(input);
    return row;
  }

  function mountSettings(container, manager, options) {
    if (!container) {
      return null;
    }
    const opts = options || {};
    container.textContent = "";
    const wrap = el("div", "lks-proactive");
    wrap.appendChild(
      el(
        "p",
        "lks-proactive-intro",
        "主动互动只在你允许的范围内运行。默认低频、本地模板、不调用模型；可随时暂停。"
      )
    );

    const status = el("div", "lks-proactive-status");
    status.id = "lks-proactive-status";
    status.setAttribute("role", "status");
    wrap.appendChild(status);

    const master = createSwitch(
      "开启主动互动",
      "关闭后不再产生任何普通提醒和问候。",
      manager.getSettings().enabled,
      (checked) => {
        manager.updateSettings({ enabled: checked }).then(render);
      }
    );
    master.querySelector("input").id = "lks-proactive-enabled";
    wrap.appendChild(master);

    const pauseButton = el(
      "button",
      "lks-btn lks-btn--mini lks-proactive-pause",
      manager.getSettings().manualDnd ? "恢复互动" : "立即暂停"
    );
    pauseButton.type = "button";
    pauseButton.id = "lks-proactive-pause";
    pauseButton.addEventListener("click", () => {
      manager
        .updateSettings({ manualDnd: !manager.getSettings().manualDnd })
        .then(render);
    });
    wrap.appendChild(pauseButton);

    const types = el("div", "lks-proactive-types");
    types.appendChild(el("div", "lks-proactive-section-title", "提醒类型"));
    Object.keys(TYPE_LABELS).forEach((key) => {
      const row = createSwitch(
        TYPE_LABELS[key],
        "",
        manager.getSettings().types[key],
        (checked) => {
          const patch = { types: {} };
          patch.types[key] = checked;
          manager.updateSettings(patch).then(render);
        }
      );
      row.querySelector("input").id = "lks-proactive-type-" + key;
      types.appendChild(row);
    });
    wrap.appendChild(types);

    wrap.appendChild(el("div", "lks-proactive-section-title", "互动风格"));
    const styleField = createSelect(
      "表达方式",
      STYLES.map((item) => ({ value: item, label: STYLE_LABELS[item] })),
      manager.getSettings().style,
      (value) => manager.updateSettings({ style: value }).then(render)
    );
    styleField.querySelector("select").id = "lks-proactive-style";
    wrap.appendChild(styleField);

    wrap.appendChild(el("div", "lks-proactive-section-title", "频率"));
    const frequencyField = createSelect(
      "提醒频率",
      [
        { value: "low", label: "低频（每小时 1 次 / 每日 3 次）" },
        { value: "normal", label: "标准（每小时 2 次 / 每日 6 次）" },
        { value: "custom", label: "自定义" },
      ],
      manager.getSettings().frequency,
      (value) => {
        const patch = { frequency: value };
        if (value === "low") {
          patch.hourlyLimit = 1;
          patch.dailyLimit = 3;
          patch.sameTypeIntervalMin = 60;
        } else if (value === "normal") {
          patch.hourlyLimit = 2;
          patch.dailyLimit = 6;
          patch.sameTypeIntervalMin = 30;
        }
        manager.updateSettings(patch).then(rebuild);
      }
    );
    frequencyField.querySelector("select").id = "lks-proactive-frequency";
    wrap.appendChild(frequencyField);
    if (manager.getSettings().frequency === "custom") {
      const hourlyField = createNumberField("每小时上限", manager.getSettings().hourlyLimit, 1, 12, (value) =>
        manager.updateSettings({ hourlyLimit: value }).then(render)
      );
      hourlyField.querySelector("input").id = "lks-proactive-hourly";
      wrap.appendChild(hourlyField);
      const dailyField = createNumberField("每日上限", manager.getSettings().dailyLimit, 1, 30, (value) =>
        manager.updateSettings({ dailyLimit: value }).then(render)
      );
      dailyField.querySelector("input").id = "lks-proactive-daily";
      wrap.appendChild(dailyField);
      const intervalField = createNumberField(
        "同类最小间隔（分钟）",
        manager.getSettings().sameTypeIntervalMin,
        5,
        1440,
        (value) => manager.updateSettings({ sameTypeIntervalMin: value }).then(render)
      );
      intervalField.querySelector("input").id = "lks-proactive-same-type";
      wrap.appendChild(intervalField);
    }

    wrap.appendChild(el("div", "lks-proactive-section-title", "勿扰"));
    const quietSwitch = createSwitch(
      "启用每日勿扰时段",
      "支持跨午夜，例如 22:00 到 08:00。",
      manager.getSettings().quiet.enabled,
      (checked) => {
        manager.updateSettings({ quiet: { enabled: checked } }).then(render);
      }
    );
    quietSwitch.querySelector("input").id = "lks-proactive-quiet";
    wrap.appendChild(quietSwitch);
    const timeRow = el("div", "lks-proactive-time-row");
    const startLabel = el("label", "lks-proactive-field");
    startLabel.appendChild(el("span", "lks-proactive-field-label", "开始"));
    const startInput = el("input", "lks-proactive-time");
    startInput.type = "time";
    startInput.id = "lks-proactive-quiet-start";
    startInput.value = manager.getSettings().quiet.start;
    startInput.addEventListener("change", () =>
      manager.updateSettings({ quiet: { start: startInput.value } }).then(render)
    );
    startLabel.appendChild(startInput);
    const endLabel = el("label", "lks-proactive-field");
    endLabel.appendChild(el("span", "lks-proactive-field-label", "结束"));
    const endInput = el("input", "lks-proactive-time");
    endInput.type = "time";
    endInput.id = "lks-proactive-quiet-end";
    endInput.value = manager.getSettings().quiet.end;
    endInput.addEventListener("change", () =>
      manager.updateSettings({ quiet: { end: endInput.value } }).then(render)
    );
    endLabel.appendChild(endInput);
    timeRow.appendChild(startLabel);
    timeRow.appendChild(endLabel);
    wrap.appendChild(timeRow);

    wrap.appendChild(el("div", "lks-proactive-section-title", "定时提醒（仅页面打开时检查）"));
    const reminderBox = el("div", "lks-proactive-reminder");
    const reminderText = el("input", "lks-proactive-input");
    reminderText.type = "text";
    reminderText.id = "lks-proactive-reminder-text";
    reminderText.maxLength = 120;
    reminderText.placeholder = "提醒内容，例如：复习矩阵";
    const reminderAt = el("input", "lks-proactive-time");
    reminderAt.type = "datetime-local";
    reminderAt.id = "lks-proactive-reminder-at";
    const reminderType = el("select", "lks-proactive-select");
    reminderType.id = "lks-proactive-reminder-type";
    reminderType.appendChild(new Option("学习提醒", "study"));
    reminderType.appendChild(new Option("任务提醒", "task"));
    const reminderAdd = el("button", "lks-btn lks-btn--mini lks-btn--primary", "添加提醒");
    reminderAdd.type = "button";
    reminderAdd.id = "lks-proactive-reminder-add";
    const reminderRow = el("div", "lks-proactive-reminder-row");
    reminderRow.appendChild(reminderText);
    reminderRow.appendChild(reminderAt);
    reminderRow.appendChild(reminderType);
    reminderRow.appendChild(reminderAdd);
    reminderBox.appendChild(reminderRow);
    const reminderList = el("div", "lks-proactive-reminder-list");
    reminderList.id = "lks-proactive-reminder-list";
    reminderBox.appendChild(reminderList);
    function setSettingsStatus(message) {
      if (status && status.isConnected) {
        status.textContent = message;
      }
    }

    function renderReminderItems() {
      const currentReminders = manager.getSnapshot().state.reminders || [];
      reminderList.textContent = "";
      if (currentReminders.length === 0) {
        reminderList.appendChild(el("div", "lks-proactive-empty", "还没有定时提醒。"));
        return;
      }
      currentReminders.forEach((reminder) => {
        const item = el("div", "lks-proactive-reminder-item");
        const main = el("div", "lks-proactive-reminder-main");
        main.appendChild(el("strong", "", reminder.text));
        main.appendChild(
          el(
            "small",
            "",
            new Date(reminder.at).toLocaleString("zh-CN", { hour12: false }) +
              " · " +
              (reminder.type === "study" ? "学习" : "任务")
          )
        );
        const del = el("button", "lks-btn lks-btn--mini lks-btn--ghost", "删除");
        del.type = "button";
        del.addEventListener("click", () => deleteReminderItem(reminder.id, del));
        item.appendChild(main);
        item.appendChild(del);
        reminderList.appendChild(item);
      });
    }

    async function deleteReminderItem(id, button) {
      if (!button || button.disabled) {
        return;
      }
      const original = button.textContent;
      button.disabled = true;
      button.textContent = "删除中…";
      try {
        const result = await manager.removeReminder(id);
        if (result && result.ok) {
          renderReminderItems();
          setSettingsStatus("提醒已删除。");
          return;
        }
        renderReminderItems();
        setSettingsStatus(
          result && result.reason === "storage_failed"
            ? "删除失败：本地存储不可用，提醒已保留。"
            : "删除失败：提醒不存在或已被移除。"
        );
      } catch (error) {
        console.warn("[刘看山] 删除定时提醒失败：", error && error.message);
        renderReminderItems();
        setSettingsStatus("删除失败，请稍后重试。");
      } finally {
        if (button.isConnected) {
          button.disabled = false;
          button.textContent = original;
        }
      }
    }

    renderReminderItems();
    reminderAdd.addEventListener("click", async () => {
      if (reminderAdd.disabled) {
        return;
      }
      const at = Date.parse(reminderAt.value);
      if (!reminderAt.value || !Number.isFinite(at)) {
        status.textContent = "请选择提醒时间。";
        return;
      }
      const value = reminderText.value.trim();
      if (!value) {
        status.textContent = "请填写提醒内容。";
        return;
      }
      const original = reminderAdd.textContent;
      reminderAdd.disabled = true;
      reminderAdd.textContent = "保存中…";
      try {
        const result = await manager.addReminder({
          text: value,
          at,
          type: reminderType.value,
        });
        if (result && result.ok) {
          renderReminderItems();
          setSettingsStatus("提醒已添加。");
          return;
        }
        setSettingsStatus(
          result && result.reason === "storage_failed"
            ? "提醒保存失败：本地存储不可用，未添加。"
            : "提醒保存失败，请检查内容。"
        );
      } catch (error) {
        console.warn("[刘看山] 添加定时提醒失败：", error && error.message);
        setSettingsStatus("提醒保存失败，请稍后重试。");
      } finally {
        reminderAdd.disabled = false;
        reminderAdd.textContent = original;
      }
    });
    wrap.appendChild(reminderBox);

    const resetButton = el("button", "lks-btn lks-btn--mini", "恢复默认");
    resetButton.type = "button";
    resetButton.id = "lks-proactive-reset";
    resetButton.addEventListener("click", () => manager.resetSettings().then(rebuild));
    wrap.appendChild(resetButton);

    const stats = el("div", "lks-proactive-stats");
    stats.id = "lks-proactive-stats";
    wrap.appendChild(stats);

    container.appendChild(wrap);

    const builtFrequency = manager.getSettings().frequency;

    function render() {
      if (manager.getSettings().frequency !== builtFrequency) {
        mountSettings(container, manager, opts);
        return;
      }
      const snapshot = manager.getSnapshot();
      const settings = snapshot.settings;
      status.textContent = !settings.enabled
        ? "主动互动已关闭。"
        : settings.manualDnd
          ? "已暂停主动互动。"
          : snapshot.quiet
            ? "当前处于勿扰时间，普通提醒会暂停。"
            : "主动互动运行中，低频、仅本地模板。";
      pauseButton.textContent = settings.manualDnd ? "恢复互动" : "立即暂停";
      master.querySelector("input").checked = settings.enabled;
      status.dataset.state = !settings.enabled
        ? "off"
        : settings.manualDnd
          ? "paused"
          : snapshot.quiet
            ? "quiet"
            : "on";
      stats.textContent =
        "已展示 " +
        snapshot.stats.shown +
        " 次 · 已拦截 " +
        snapshot.stats.blocked +
        " 次" +
        (snapshot.stats.lastBlocked ? " · 最近原因：" + snapshot.stats.lastBlocked : "");
      if (typeof opts.onRendered === "function") {
        opts.onRendered(snapshot);
      }
    }

    function rebuild() {
      container.textContent = "";
      mountSettings(container, manager, opts);
    }

    render();
    return { render, rebuild };
  }

  function mountBubble(host, manager, options) {
    if (!host) {
      return null;
    }
    const opts = options || {};
    const bubble = el("div", "lks-proactive-bubble");
    bubble.id = "lks-proactive-bubble";
    bubble.hidden = true;
    bubble.setAttribute("role", "status");
    bubble.setAttribute("aria-live", "polite");
    const text = el("div", "lks-proactive-bubble-text");
    const actions = el("div", "lks-proactive-bubble-actions");
    const helpful = el("button", "lks-btn lks-btn--mini lks-btn--primary", "有帮助");
    helpful.type = "button";
    helpful.dataset.action = "helpful";
    const later = el("button", "lks-btn lks-btn--mini", "暂不需要");
    later.type = "button";
    later.dataset.action = "later";
    const mute = el("button", "lks-btn lks-btn--mini", "不再提醒此类");
    mute.type = "button";
    mute.dataset.action = "mute";
    const close = el("button", "lks-proactive-bubble-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "关闭主动提示");
    actions.appendChild(helpful);
    actions.appendChild(later);
    actions.appendChild(mute);
    bubble.appendChild(close);
    bubble.appendChild(text);
    bubble.appendChild(actions);
    host.appendChild(bubble);

    let hideTimer = null;
    let current = null;

    function hide() {
      bubble.hidden = true;
      current = null;
      if (hideTimer !== null) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    }

    function reposition() {
      if (bubble.hidden) return;
      const rect = host.getBoundingClientRect();
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      const nearLeft = rect.left < 260;
      bubble.classList.toggle("is-right", nearLeft);
      bubble.classList.toggle("is-below", rect.top < 230);
      const available = nearLeft
        ? viewportWidth - rect.right - 20
        : rect.left - 20;
      bubble.style.maxWidth = Math.max(150, Math.min(232, available)) + "px";
      bubble.style.maxHeight = Math.max(120, Math.min(220, viewportHeight - 24)) + "px";
    }

    function show(payload) {
      current = payload;
      text.textContent = payload.text;
      bubble.hidden = false;
      reposition();
      if (hideTimer !== null) {
        clearTimeout(hideTimer);
      }
      hideTimer = setTimeout(hide, 12000);
    }

    helpful.addEventListener("click", () => {
      manager.noteActivity();
      if (current && typeof opts.onFeedback === "function") {
        opts.onFeedback("helpful", current);
      }
      hide();
    });
    later.addEventListener("click", () => {
      manager.noteActivity();
      if (current) {
        manager.defer(current.category || current.eventType, 30);
      }
      if (current && typeof opts.onFeedback === "function") {
        opts.onFeedback("later", current);
      }
      hide();
    });
    mute.addEventListener("click", () => {
      manager.noteActivity();
      if (current && current.eventType) {
        const patch = { types: {} };
        patch.types[current.category || current.eventType] = false;
        manager.updateSettings(patch).then(() => {
          if (typeof opts.onFeedback === "function") {
            opts.onFeedback("mute", current);
          }
        });
      }
      hide();
    });
    close.addEventListener("click", hide);

    function onResize() {
      reposition();
    }
    window.addEventListener("resize", onResize);

    return {
      show,
      hide,
      reposition,
      destroy() {
        window.removeEventListener("resize", onResize);
        hide();
        if (bubble.parentNode) bubble.parentNode.removeChild(bubble);
      },
    };
  }

  const API = {
    DEFAULT_SETTINGS,
    DEFAULT_STATE,
    STYLES,
    STYLE_LABELS,
    TYPE_LABELS,
    TYPE_POSE,
    normalizeSettings,
    normalizeState,
    isQuietAt,
    timeToMinutes,
    buildText,
    createManager,
    mountSettings,
    mountBubble,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = API;
  }
  global.LiuKanshanProactive = API;
})(typeof window !== "undefined" ? window : globalThis);

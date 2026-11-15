/**
 * 阶段十四：情绪与动作联动控制器。
 *
 * 职责边界：
 * - 把后端结构化情绪建议、本地功能事件、旧版 pet_state 统一转成
 *   animation-controller 能理解的“姿态 + 动画 + 时长 + 优先级”。
 * - 不直接操作 DOM，不解析自然语言，不调用模型。
 * - 用户设置（关闭联动、关闭动画、勿扰、手动姿态）优先。
 */
(function initEmotionController(global) {
  "use strict";

  const EMOTIONS = Object.freeze([
    "neutral",
    "curious",
    "happy",
    "thinking",
    "focused",
    "concerned",
    "tired",
    "resting",
  ]);

  const EMOTION_POSE = Object.freeze({
    neutral: "idle",
    curious: "observing",
    happy: "happy_wave",
    thinking: "thinking",
    focused: "focus",
    concerned: "worried_hold",
    tired: "tired",
    resting: "rest",
  });

  const EMOTION_ANIMATION = Object.freeze({
    neutral: "none",
    curious: "peek",
    happy: "wave",
    thinking: "think",
    focused: "focus",
    concerned: "hold",
    tired: "droop",
    resting: "sleep",
  });

  const EMOTION_PRIORITY = Object.freeze({
    neutral: 10,
    curious: 45,
    happy: 50,
    thinking: 55,
    concerned: 55,
    focused: 70,
    tired: 40,
    resting: 90,
  });

  const POSE_EMOTION = Object.freeze({
    idle: "neutral",
    observing: "curious",
    thinking: "thinking",
    focus: "focused",
    happy_wave: "happy",
    worried_hold: "concerned",
    tired: "tired",
    rest: "resting",
    note_push: "curious",
  });

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    aiEmotion: true,
    localEvents: true,
    frequency: "normal",
    dnd: false,
    manualPose: "",
    animations: true,
  });

  function isObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function normalizeSettings(input) {
    const source = isObject(input) ? input : {};
    return {
      enabled: source.enabled !== false,
      aiEmotion: source.aiEmotion !== false,
      localEvents: source.localEvents !== false,
      frequency: ["low", "normal", "high"].includes(source.frequency)
        ? source.frequency
        : DEFAULT_SETTINGS.frequency,
      dnd: source.dnd === true,
      manualPose: Object.values(EMOTION_POSE).includes(source.manualPose)
        ? source.manualPose
        : "",
      animations: source.animations !== false,
    };
  }

  function clamp(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function normalizeEmotionType(value) {
    const type = typeof value === "string" ? value.trim().toLowerCase() : "";
    return EMOTIONS.includes(type) ? type : "";
  }

  function normalizePose(value) {
    const poses =
      global.LiuKanshanAnimation && Array.isArray(global.LiuKanshanAnimation.POSES)
        ? global.LiuKanshanAnimation.POSES
        : Object.values(EMOTION_POSE);
    return poses.includes(value) ? value : "";
  }

  function create(options = {}) {
    const animation = options.animation;
    if (!animation || typeof animation.play !== "function") {
      throw new Error("emotion-controller 需要 animation-controller 实例");
    }

    let settings = normalizeSettings(options.settings);
    // animation-controller 自身不处理“AI/本地开关”，只处理动画和用户控制。
    animation.configure({
      animations: settings.animations,
      frequency: settings.frequency,
      dnd: settings.dnd,
      manualPose: settings.manualPose,
    });

    const stats = {
      aiReplies: 0,
      aiAccepted: 0,
      localEvents: 0,
      localAccepted: 0,
      invalidSuggestions: 0,
      disabled: 0,
      blocked: 0,
    };

    function updateAnimationSettings() {
      animation.configure({
        animations: settings.animations,
        frequency: settings.frequency,
        dnd: settings.dnd,
        manualPose: settings.manualPose,
      });
    }

    function configure(patch) {
      const wasEnabled = settings.enabled;
      settings = normalizeSettings({ ...settings, ...(isObject(patch) ? patch : {}) });
      updateAnimationSettings();
      if (wasEnabled && !settings.enabled) {
        animation.restore();
      }
      return { ...settings };
    }

    function makeSuggestion(emotionType, raw = {}, extra = {}) {
      const pose =
        normalizePose(raw.pose) ||
        normalizePose(raw.pet_state) ||
        EMOTION_POSE[emotionType] ||
        "idle";
      const animationName =
        typeof raw.animation === "string" &&
        global.LiuKanshanAnimation &&
        global.LiuKanshanAnimation.ANIMATIONS.includes(raw.animation)
          ? raw.animation
          : EMOTION_ANIMATION[emotionType] || "none";
      const intensity = clamp(raw.intensity, 0, 1, 0.55);
      const duration = clamp(
        raw.duration_ms,
        800,
        6000,
        1600 + Math.round(intensity * 2200)
      );
      return {
        pose,
        animation: animationName,
        duration_ms: duration,
        priority:
          Number.isFinite(Number(extra.priority))
            ? Number(extra.priority)
            : EMOTION_PRIORITY[emotionType] ?? EMOTION_PRIORITY.neutral,
        source: extra.source || "emotion",
        emotion: emotionType,
        reason: typeof raw.reason === "string" ? raw.reason : "",
        interruptible: extra.interruptible !== false,
      };
    }

    function handleAIReply(data, meta = {}) {
      if (!settings.enabled || !settings.aiEmotion) {
        stats.disabled += 1;
        return { accepted: false, blocked: "disabled" };
      }
      stats.aiReplies += 1;

      const source = isObject(data) ? data : {};
      const emotionRaw = isObject(source.emotion) ? source.emotion : null;
      const actionRaw = isObject(source.action) ? source.action : {};
      let emotionType = normalizeEmotionType(emotionRaw && emotionRaw.type);
      let petState = normalizePose(source.pet_state);
      if (!emotionType && petState) {
        emotionType = POSE_EMOTION[petState] || "neutral";
      }
      if (!emotionType) {
        stats.invalidSuggestions += 1;
        return { accepted: false, blocked: "invalid_emotion" };
      }
      if (!petState) petState = EMOTION_POSE[emotionType];

      const suggestion = makeSuggestion(
        emotionType,
        {
          ...actionRaw,
          pet_state: petState,
          intensity: emotionRaw ? emotionRaw.intensity : 0.5,
          reason: emotionRaw ? emotionRaw.reason : "",
          duration_ms:
            actionRaw.duration_ms !== undefined
              ? actionRaw.duration_ms
              : emotionRaw
                ? undefined
                : 1800,
        },
        { source: "ai", priority: EMOTION_PRIORITY[emotionType] }
      );

      const result = animation.play(suggestion);
      if (result.accepted) stats.aiAccepted += 1;
      else stats.blocked += 1;
      return { ...result, suggestion, intent: meta.intent || "" };
    }

    function handleLocalEvent(eventName, payload = {}) {
      if (!settings.enabled || !settings.localEvents) {
        stats.disabled += 1;
        return { accepted: false, blocked: "disabled" };
      }
      stats.localEvents += 1;
      const name = typeof eventName === "string" ? eventName : "";
      const data = isObject(payload) ? payload : {};
      let result;
      let suggestion = null;

      switch (name) {
        case "task_added":
          suggestion = makeSuggestion("curious", { pose: "observing" }, { source: "local", priority: 45 });
          result = animation.play(suggestion);
          break;
        case "task_completed":
          suggestion = makeSuggestion(
            "happy",
            { pose: "happy_wave", duration_ms: 3200, reason: "task_completed" },
            { source: "local", priority: 75 }
          );
          result = animation.play(suggestion);
          break;
        case "task_removed":
          suggestion = makeSuggestion("neutral", { pose: "idle", duration_ms: 1600 }, { source: "local", priority: 10 });
          result = animation.play(suggestion);
          break;
        case "pomodoro_started":
        case "pomodoro_resumed":
          animation.setBaseState("focus", { priority: 70, source: "pomodoro" });
          suggestion = makeSuggestion("focused", { pose: "focus" }, { source: "local", priority: 70 });
          result = animation.play(suggestion);
          break;
        case "pomodoro_paused":
        case "pomodoro_reset":
          animation.releaseBaseState("pomodoro");
          animation.restore();
          result = { accepted: true, blocked: "", restored: true };
          break;
        case "focus_end":
          animation.releaseBaseState("pomodoro");
          suggestion = makeSuggestion(
            "happy",
            { pose: "happy_wave", duration_ms: 3400, reason: "focus_end" },
            { source: "local", priority: 75 }
          );
          result = animation.play(suggestion);
          break;
        case "break_start":
          animation.setBaseState("rest", { priority: 60, source: "pomodoro" });
          suggestion = makeSuggestion("resting", { pose: "rest" }, { source: "local", priority: 60 });
          result = animation.play(suggestion);
          break;
        case "break_end":
          animation.releaseBaseState("pomodoro");
          animation.restore();
          suggestion = makeSuggestion("neutral", { pose: "idle", duration_ms: 1200 }, { source: "local", priority: 10 });
          result = { accepted: true, blocked: "", restored: true };
          break;
        case "note_show":
          suggestion = makeSuggestion(
            "curious",
            { pose: "note_push", animation: "note", duration_ms: 3200, reason: "knowledge_note" },
            { source: "local", priority: 45 }
          );
          result = animation.play(suggestion);
          break;
        case "note_close":
          animation.restore();
          result = { accepted: true, blocked: "", restored: true };
          break;
        case "reading_start":
          animation.setBaseState("observing", { priority: 40, source: "reading" });
          suggestion = makeSuggestion("curious", { pose: "observing" }, { source: "local", priority: 40 });
          result = animation.play(suggestion);
          break;
        case "reading_analyzing":
          animation.setBaseState("thinking", { priority: 55, source: "reading" });
          suggestion = makeSuggestion("thinking", { pose: "thinking" }, { source: "local", priority: 55 });
          result = animation.play(suggestion);
          break;
        case "reading_done":
          animation.releaseBaseState("reading");
          suggestion = makeSuggestion(
            "happy",
            {
              pose: "note_push",
              animation: "note",
              duration_ms: 3200,
              reason: "reading_done",
            },
            { source: "local", priority: 75 }
          );
          result = animation.play(suggestion);
          break;
        case "reading_error":
          animation.releaseBaseState("reading");
          suggestion = makeSuggestion(
            "concerned",
            { pose: "worried_hold", duration_ms: 2800, reason: "reading_error" },
            { source: "local", priority: 55 }
          );
          result = animation.play(suggestion);
          break;
        case "mood_checkin": {
          const pose = normalizePose(data.pose) || "observing";
          suggestion = makeSuggestion(POSE_EMOTION[pose] || "neutral", { pose, duration_ms: 2400 }, { source: "local", priority: 50 });
          result = animation.play(suggestion);
          break;
        }
        default:
          return { accepted: false, blocked: "unknown_event" };
      }

      if (result && result.accepted) stats.localAccepted += 1;
      else if (result) stats.blocked += 1;
      return { ...result, suggestion };
    }

    function handlePose(pose, meta = {}) {
      if (!settings.enabled) {
        stats.disabled += 1;
        return { accepted: false, blocked: "disabled" };
      }
      const next = normalizePose(pose);
      if (!next) {
        stats.invalidSuggestions += 1;
        return { accepted: false, blocked: "invalid_pose" };
      }
      const type = POSE_EMOTION[next] || "neutral";
      const suggestion = makeSuggestion(
        type,
        { pose: next, animation: meta.animation || EMOTION_ANIMATION[type], duration_ms: meta.duration_ms },
        {
          source: meta.source || "legacy",
          priority: meta.priority ?? EMOTION_PRIORITY[type],
        }
      );
      if (meta.asBase) {
        animation.setBaseState(next, {
          priority: meta.priority ?? EMOTION_PRIORITY[type],
          source: meta.source || "legacy",
        });
        return { accepted: true, base: true, suggestion };
      }
      const result = animation.play(suggestion);
      return { ...result, suggestion };
    }

    function setBaseState(pose, meta = {}) {
      return animation.setBaseState(pose, meta);
    }

    function releaseBaseState(source) {
      return animation.releaseBaseState(source);
    }

    function setManualPose(pose) {
      settings.manualPose = animation.setManualPose(pose);
      return settings.manualPose;
    }

    function setDnd(enabled) {
      settings.dnd = animation.setDnd(enabled);
      return settings.dnd;
    }

    function reset() {
      animation.reset();
      settings = { ...DEFAULT_SETTINGS };
      updateAnimationSettings();
      return { ...settings };
    }

    function restore() {
      animation.restore();
    }

    function getSettings() {
      return { ...settings };
    }

    function getStats() {
      return { ...stats, animation: animation.getSnapshot().stats };
    }

    return {
      EMOTIONS,
      EMOTION_POSE,
      handleAIReply,
      handleLocalEvent,
      handlePose,
      configure,
      setBaseState,
      releaseBaseState,
      setManualPose,
      setDnd,
      reset,
      restore,
      getSettings,
      getStats,
      getAnimation: () => animation,
    };
  }

  global.LiuKanshanEmotion = {
    create,
    EMOTIONS,
    EMOTION_POSE,
    EMOTION_PRIORITY,
    POSE_EMOTION,
    DEFAULT_SETTINGS,
  };
})(typeof window !== "undefined" ? window : globalThis);

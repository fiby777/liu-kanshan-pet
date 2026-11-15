/**
 * 阶段十四：前端动画调度器。
 *
 * 这一层只负责“什么时候显示哪个姿态、播放哪个动画、什么时候恢复”，
 * 不判断聊天语义，也不直接操作 DOM。真正的图片切换仍由 content.js 的
 * renderState（通过 onPose 回调）完成。
 *
 * 核心约束：
 * 1. 姿态/动画必须来自白名单，未知值安全回退。
 * 2. 基础状态（focus/rest/idle）与瞬时动作分离，动作结束恢复基础状态。
 * 3. 手动姿态/勿扰优先级最高，自动情绪不能覆盖。
 * 4. 同姿态冷却、动画锁与最多 3 条重要队列，避免高频闪烁。
 * 5. 关闭动画时仍可切换姿态，只是不添加动画类。
 */
(function initAnimationController(global) {
  "use strict";

  const POSES = Object.freeze([
    "idle",
    "observing",
    "thinking",
    "focus",
    "happy_wave",
    "worried_hold",
    "tired",
    "rest",
    "note_push",
  ]);

  const ANIMATIONS = Object.freeze([
    "none",
    "breathe",
    "wave",
    "peek",
    "think",
    "focus",
    "hold",
    "droop",
    "sleep",
    "note",
    "sway",
    "tilt",
    "look",
    "nod",
    "settle",
    "perk",
  ]);

  const PRIORITIES = Object.freeze({
    manual: 100,
    dnd: 90,
    completion: 75,
    focus: 70,
    care: 55,
    ai: 50,
    curious: 45,
    default: 10,
  });

  const FREQUENCY_COOLDOWN = Object.freeze({
    low: 6000,
    normal: 3000,
    high: 1500,
  });

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    animations: true,
    frequency: "normal",
    dnd: false,
    manualPose: "",
  });

  const MAX_QUEUE = 3;
  const GLOBAL_SWITCH_MS = 260;

  function isObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function normalizeSettings(input) {
    const source = isObject(input) ? input : {};
    return {
      enabled: source.enabled !== false,
      animations: source.animations !== false,
      frequency: ["low", "normal", "high"].includes(source.frequency)
        ? source.frequency
        : DEFAULT_SETTINGS.frequency,
      dnd: source.dnd === true,
      manualPose: POSES.includes(source.manualPose) ? source.manualPose : "",
    };
  }

  function normalizePose(value, fallback = "idle") {
    return POSES.includes(value) ? value : fallback;
  }

  function normalizeAnimation(value, fallback = "none") {
    return ANIMATIONS.includes(value) ? value : fallback;
  }

  function normalizeDuration(value, fallback = 2400) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    if (number === 0) return 0;
    return Math.min(6000, Math.max(800, Math.round(number)));
  }

  function create(options = {}) {
    const onPose = typeof options.onPose === "function" ? options.onPose : function noop() {};
    const onAnimation =
      typeof options.onAnimation === "function" ? options.onAnimation : function noop() {};
    const setTimer = typeof options.setTimeout === "function"
      ? options.setTimeout
      : global.setTimeout.bind(global);
    const clearTimer = typeof options.clearTimeout === "function"
      ? options.clearTimeout
      : global.clearTimeout.bind(global);
    const now = typeof options.now === "function" ? options.now : Date.now;

    let settings = { ...DEFAULT_SETTINGS };
    let base = { pose: "idle", priority: PRIORITIES.default, source: "default" };
    let current = null;
    let timer = null;
    let token = 0;
    let queue = [];
    let lastPose = "";
    let lastPoseAt = 0;
    let lastPlayedAt = 0;
    let destroyed = false;

    const stats = {
      events: 0,
      played: 0,
      blocked: 0,
      queued: 0,
      interrupted: 0,
      failed: 0,
      blockReasons: {},
    };

    function countBlock(reason) {
      stats.blocked += 1;
      stats.blockReasons[reason] = (stats.blockReasons[reason] || 0) + 1;
    }

    function clearTransientTimer() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    }

    function emitPose(pose, info = {}) {
      try {
        onPose(pose, info);
      } catch (error) {
        stats.failed += 1;
        // 显示层异常不能反过来破坏调度器；保持基础状态仍可恢复。
        console.warn("[刘看山] 动画控制器应用姿态失败：", error);
      }
    }

    function emitAnimation(name, phase, info = {}) {
      try {
        onAnimation(name, phase, info);
      } catch (error) {
        stats.failed += 1;
      }
    }

    function baseTarget() {
      if (settings.manualPose) {
        return { pose: settings.manualPose, priority: PRIORITIES.manual, source: "manual" };
      }
      if (settings.dnd) {
        return { pose: "rest", priority: PRIORITIES.dnd, source: "dnd" };
      }
      return base;
    }

    function applyBase() {
      if (destroyed || current) return;
      const target = baseTarget();
      if (lastPose === target.pose) return;
      lastPose = target.pose;
      lastPoseAt = now();
      emitPose(target.pose, {
        kind: "base",
        source: target.source,
        priority: target.priority,
        animation: "none",
      });
    }

    function restoreAfterTransient() {
      current = null;
      applyBase();
      drainQueue();
    }

    function finish(tokenAtStart) {
      if (tokenAtStart !== token || !current) return;
      clearTransientTimer();
      emitAnimation(current.animation, "end", { ...current });
      restoreAfterTransient();
    }

    function endCurrent(reason) {
      if (!current) return;
      clearTransientTimer();
      emitAnimation(current.animation, "end", {
        ...current,
        interrupted: true,
        reason: reason || "override",
      });
      current = null;
      token += 1;
    }

    function startTransient(item) {
      clearTransientTimer();
      token += 1;
      const tokenAtStart = token;
      const animation = settings.animations ? item.animation : "none";
      current = { ...item, animation, startedAt: now(), token: tokenAtStart };
      // 待机小动作是背景表现，不占用“真实姿态切换”的全局冷却；
      // 否则刚播放的待机动作会把随后到达的 AI/本地反馈挤掉。
      if (item.source !== "idle") {
        lastPose = item.pose;
        lastPoseAt = now();
        lastPlayedAt = now();
      }
      stats.played += 1;

      emitPose(item.pose, {
        kind: "transient",
        source: item.source,
        priority: item.priority,
        emotion: item.emotion,
        reason: item.reason,
        animation,
      });
      if (animation !== "none") {
        emitAnimation(animation, "start", { ...current });
      }

      if (item.duration_ms > 0) {
        timer = setTimer(() => finish(tokenAtStart), item.duration_ms);
      }
    }

    function drainQueue() {
      if (destroyed || current || !queue.length) return;
      queue.sort((a, b) => b.priority - a.priority);
      const next = queue.shift();
      if (!next) return;
      attempt(next, true);
    }

    function shouldBlock(item) {
      if (!settings.enabled) return "disabled";
      if (settings.manualPose && item.priority < PRIORITIES.manual) return "manual";
      if (settings.dnd && item.priority < PRIORITIES.dnd) return "dnd";

      const target = baseTarget();
      if (!current && item.priority < target.priority) return "base_priority";

      if (current) {
        if (!current.interruptible && item.priority <= current.priority) {
          return "locked";
        }
        if (item.priority < current.priority) return "lower_priority";
      }

      const cooldown = FREQUENCY_COOLDOWN[settings.frequency] || FREQUENCY_COOLDOWN.normal;
      if (item.priority < PRIORITIES.completion && lastPose === item.pose) {
        if (now() - lastPoseAt < cooldown) return "cooldown";
      }
      if (item.priority < PRIORITIES.completion && now() - lastPlayedAt < GLOBAL_SWITCH_MS) {
        // AI 回复紧跟在 chat thinking 之后，属于同一次交互，不应被防抖挡住。
        const sameTurn =
          (current && current.source === "chat" && item.source === "ai") ||
          (current && current.source === "click");
        if (!sameTurn) return "switch_cooldown";
      }
      return "";
    }

    function attempt(rawItem, fromQueue = false) {
      if (destroyed) return { accepted: false, blocked: "destroyed" };
      const item = {
        pose: normalizePose(rawItem.pose),
        animation: normalizeAnimation(rawItem.animation),
        duration_ms: normalizeDuration(rawItem.duration_ms),
        priority: Number.isFinite(Number(rawItem.priority))
          ? Number(rawItem.priority)
          : PRIORITIES.ai,
        source: typeof rawItem.source === "string" ? rawItem.source : "unknown",
        emotion: typeof rawItem.emotion === "string" ? rawItem.emotion : "",
        reason: typeof rawItem.reason === "string" ? rawItem.reason : "",
        interruptible: rawItem.interruptible !== false,
        force: rawItem.force === true,
      };

      stats.events += 1;
      const blocked = item.force ? (!settings.enabled ? "disabled" : "") : shouldBlock(item);
      if (blocked) {
        countBlock(blocked);
        return { accepted: false, blocked };
      }

      if (current) {
        if (current.interruptible === false) {
          if (queue.length >= MAX_QUEUE) {
            countBlock("queue_full");
            return { accepted: false, blocked: "queue_full" };
          }
          queue.push(item);
          stats.queued += 1;
          return { accepted: true, queued: true };
        }
        clearTransientTimer();
        emitAnimation(current.animation, "end", { ...current, interrupted: true });
        stats.interrupted += 1;
      }

      startTransient(item);
      if (fromQueue) {
        // 队列项已经计入 queued，不再重复统计 events。
      }
      return { accepted: true, queued: false };
    }

    function play(suggestion, meta = {}) {
      const input = isObject(suggestion) ? suggestion : {};
      return attempt({
        ...input,
        ...meta,
        pose: meta.pose || input.pose,
        animation: meta.animation || input.animation,
        priority: meta.priority ?? input.priority,
      });
    }

    function setBaseState(pose, meta = {}) {
      const nextPose = normalizePose(pose);
      base = {
        pose: nextPose,
        priority: Number.isFinite(Number(meta.priority))
          ? Number(meta.priority)
          : PRIORITIES.default,
        source: typeof meta.source === "string" ? meta.source : "base",
      };
      // 基础状态变化时，如果当前没有瞬时动作，立即显示新基础状态。
      if (!current) applyBase();
      return { ...base };
    }

    function releaseBaseState(source) {
      if (source && base.source !== source) return { ...base };
      base = { pose: "idle", priority: PRIORITIES.default, source: "default" };
      if (!current) applyBase();
      return { ...base };
    }

    function configure(next) {
      const previous = settings;
      settings = normalizeSettings({ ...settings, ...(isObject(next) ? next : {}) });

      if (previous.animations && !settings.animations) {
        endCurrent("animations_disabled");
      }
      if (!settings.enabled || settings.dnd || settings.manualPose) {
        queue = [];
        endCurrent("settings_override");
        applyBase();
      } else if (previous.dnd || previous.manualPose || !previous.enabled) {
        applyBase();
      }
      return { ...settings };
    }

    function setManualPose(pose) {
      settings.manualPose = POSES.includes(pose) ? pose : "";
      queue = [];
      endCurrent("manual_pose");
      applyBase();
      return settings.manualPose;
    }

    function setDnd(enabled) {
      settings.dnd = enabled === true;
      if (settings.dnd) {
        queue = [];
        endCurrent("dnd");
      }
      applyBase();
      return settings.dnd;
    }

    function reset() {
      queue = [];
      endCurrent("reset");
      settings = { ...DEFAULT_SETTINGS };
      base = { pose: "idle", priority: PRIORITIES.default, source: "default" };
      lastPose = "";
      lastPoseAt = now();
      lastPlayedAt = 0;
      applyBase();
    }

    function restore() {
      queue = [];
      endCurrent("restore");
      applyBase();
    }

    function destroy() {
      destroyed = true;
      clearTransientTimer();
      queue = [];
      current = null;
    }

    function getSnapshot() {
      return {
        settings: { ...settings },
        base: { ...base },
        current: current ? { ...current } : null,
        queue: queue.map((item) => ({ ...item })),
        stats: { ...stats, blockReasons: { ...stats.blockReasons } },
      };
    }

    return {
      POSES,
      ANIMATIONS,
      PRIORITIES,
      play,
      setBaseState,
      releaseBaseState,
      configure,
      setManualPose,
      setDnd,
      reset,
      restore,
      destroy,
      getSnapshot,
      getSettings: () => ({ ...settings }),
      getBase: () => ({ ...base }),
      getCurrent: () => (current ? { ...current } : null),
    };
  }

  const API = {
    create,
    POSES,
    ANIMATIONS,
    PRIORITIES,
    FREQUENCY_COOLDOWN,
    DEFAULT_SETTINGS,
  };
  global.LiuKanshanAnimation = API;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = API;
  }
})(typeof window !== "undefined" ? window : globalThis);

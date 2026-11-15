/**
 * 阶段十九：自然待机动作调度器。
 *
 * 这一层只负责“什么时候从动作注册表里挑一个小动作”，真正的姿态/动画执行仍
 * 交给 animation-controller.js。这样不会出现第二个 DOM 控制入口，也能复用
 * 既有的优先级、冷却、动画锁和基础态恢复。
 *
 * 设计约束：
 * 1. 只有单一定时器，所有随机动作都经过同一个调度器；
 * 2. 动作、概率、冷却、场景全部集中在这里，不在 content.js 散落魔法数字；
 * 3. 专注/阅读/休息/勿扰/页面隐藏时默认不调度；
 * 4. 动画控制器拒绝动作时安静退避，不重试、不抢高优先级动作；
 * 5. 任何异常都不能影响桌宠显示和点击。
 */
(function initIdleActions(global) {
  "use strict";

  const SCENES = Object.freeze([
    "normal",
    "active",
    "longIdle",
    "focus",
    "reading",
    "rest",
  ]);

  const INTENSITIES = Object.freeze(["low", "standard", "high"]);
  const FREQUENCIES = Object.freeze(["low", "normal", "high"]);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    randomEnabled: true,
    intensity: "standard",
    frequency: "normal",
  });

  const FREQUENCY_RANGE = Object.freeze({
    low: { min: 18000, max: 28000, factor: 1.15 },
    normal: { min: 10000, max: 17000, factor: 1 },
    high: { min: 6500, max: 11000, factor: 0.85 },
  });

  const INTENSITY_FACTOR = Object.freeze({
    low: 0.55,
    standard: 1,
    high: 1.3,
  });

  // 场景只决定“是否允许”和“间隔倍率”，不改变动作本身的时长。
  const SCENE_POLICY = Object.freeze({
    normal: { allowed: true, factor: 1 },
    active: { allowed: true, factor: 0.9 },
    longIdle: { allowed: true, factor: 1.35 },
    focus: { allowed: false, factor: 1 },
    reading: { allowed: false, factor: 1 },
    rest: { allowed: false, factor: 1 },
  });

  /**
   * 注册表。所有动作都用现有的 animation-controller 动画白名单。
   * pose 为 null 时跟随当前基础姿态，避免待机小动作把角色切换成别的姿态。
   */
  const ACTIONS = Object.freeze([
    {
      actionId: "idle_sway",
      category: "idle",
      priority: 18,
      duration: 2600,
      cooldown: 12000,
      weight: 3,
      scenes: ["normal", "active", "longIdle"],
      interruptible: true,
      pose: null,
      animation: "sway",
    },
    {
      actionId: "idle_tilt",
      category: "curious",
      priority: 20,
      duration: 1800,
      cooldown: 16000,
      weight: 2,
      scenes: ["normal", "active"],
      interruptible: true,
      pose: null,
      animation: "tilt",
    },
    {
      actionId: "idle_look",
      category: "curious",
      priority: 20,
      duration: 2000,
      cooldown: 18000,
      weight: 2,
      scenes: ["normal", "active"],
      interruptible: true,
      pose: null,
      animation: "look",
    },
    {
      actionId: "idle_nod",
      category: "settle",
      priority: 17,
      duration: 1400,
      cooldown: 20000,
      weight: 1,
      scenes: ["normal", "active", "longIdle"],
      interruptible: true,
      pose: null,
      animation: "nod",
    },
    {
      actionId: "idle_settle",
      category: "rest",
      priority: 16,
      duration: 3000,
      cooldown: 28000,
      weight: 1,
      scenes: ["normal", "longIdle"],
      interruptible: true,
      pose: null,
      animation: "settle",
    },
    {
      actionId: "idle_perk",
      category: "perk",
      priority: 22,
      duration: 1100,
      cooldown: 30000,
      weight: 1,
      scenes: ["normal", "active"],
      interruptible: true,
      pose: null,
      animation: "perk",
    },
  ]);

  const MAX_STATS_ACTIONS = 8;

  function isObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function normalizeSettings(input) {
    const source = isObject(input) ? input : {};
    return {
      enabled: source.enabled !== false,
      randomEnabled: source.randomEnabled !== false,
      intensity: INTENSITIES.includes(source.intensity)
        ? source.intensity
        : DEFAULT_SETTINGS.intensity,
      frequency: FREQUENCIES.includes(source.frequency)
        ? source.frequency
        : DEFAULT_SETTINGS.frequency,
    };
  }

  function cloneAction(action) {
    return {
      ...action,
      scenes: Array.isArray(action.scenes) ? action.scenes.slice() : [],
    };
  }

  function create(options = {}) {
    const animation = options.animation;
    if (!animation || typeof animation.play !== "function") {
      throw new Error("idle-actions 需要 animation-controller 实例");
    }

    const setTimer =
      typeof options.setTimeout === "function"
        ? options.setTimeout
        : global.setTimeout.bind(global);
    const clearTimer =
      typeof options.clearTimeout === "function"
        ? options.clearTimeout
        : global.clearTimeout.bind(global);
    const now = typeof options.now === "function" ? options.now : Date.now;
    const random = typeof options.random === "function" ? options.random : Math.random;
    const reducedMotion =
      typeof options.reducedMotion === "function"
        ? options.reducedMotion
        : function noop() {
            return false;
          };

    let settings = normalizeSettings(options.settings);
    let timer = null;
    let paused = false;
    let busy = false;
    let stopped = true;
    let destroyed = false;
    let sceneOverride = "";
    let lastInteractionAt = now();
    let lastClickAt = 0;
    let scheduledAt = 0;
    let nextAt = 0;
    const cooldowns = Object.create(null);
    let lastRun = null;
    const stats = {
      scheduled: 0,
      played: 0,
      blocked: 0,
      skipped: 0,
      failed: 0,
      lastAction: "",
      byAction: Object.create(null),
    };

    function countAction(actionId) {
      stats.byAction[actionId] = (stats.byAction[actionId] || 0) + 1;
      const keys = Object.keys(stats.byAction);
      if (keys.length > MAX_STATS_ACTIONS) {
        delete stats.byAction[keys[0]];
      }
    }

    function getBasePose() {
      try {
        const base = animation.getBase();
        return base && base.pose ? base.pose : "idle";
      } catch (error) {
        return "idle";
      }
    }

    function sceneFromBase() {
      if (sceneOverride && SCENES.includes(sceneOverride)) return sceneOverride;
      const pose = getBasePose();
      if (pose === "focus") return "focus";
      if (pose === "rest" || pose === "tired") return "rest";
      if (now() - lastInteractionAt >= 60000) return "longIdle";
      if (now() - lastInteractionAt <= 8000) return "active";
      return "normal";
    }

    function setScene(scene) {
      sceneOverride = SCENES.includes(scene) ? scene : "";
      return sceneFromBase();
    }

    function isActive() {
      if (destroyed || stopped || paused || busy) return false;
      if (documentHidden()) return false;
      if (!settings.enabled || !settings.randomEnabled) return false;
      if (reducedMotion()) return false;
      return SCENE_POLICY[sceneFromBase()].allowed;
    }

    function documentHidden() {
      return typeof document !== "undefined" && document.hidden === true;
    }

    function clearScheduledTimer() {
      if (timer !== null) {
        clearTimerRef(timer);
        timer = null;
      }
      nextAt = 0;
    }

    function clearTimerRef(ref) {
      try {
        clearTimer(ref);
      } catch (error) {
        // 定时器句柄失效不能影响桌宠。
      }
    }

    function delayForScene(scene) {
      const range = FREQUENCY_RANGE[settings.frequency] || FREQUENCY_RANGE.normal;
      const intensity = INTENSITY_FACTOR[settings.intensity] || 1;
      const policy = SCENE_POLICY[scene] || SCENE_POLICY.normal;
      const span = range.max - range.min;
      const base = range.min + Math.max(0, Math.min(1, random())) * span;
      return Math.max(3000, Math.round(base * policy.factor / intensity));
    }

    function isEligible(action, scene) {
      if (!action.scenes.includes(scene)) return false;
      const cooldown = action.cooldown || 0;
      const last = cooldowns[action.actionId];
      return last === undefined || now() - last >= cooldown;
    }

    function pickAction(scene) {
      const eligible = ACTIONS.filter((action) => isEligible(action, scene));
      if (!eligible.length) return null;
      const total = eligible.reduce((sum, action) => sum + action.weight, 0);
      let roll = Math.max(0, Math.min(0.999999, random())) * total;
      for (const action of eligible) {
        roll -= action.weight;
        if (roll <= 0) return action;
      }
      return eligible[eligible.length - 1];
    }

    function schedule(delay, reason) {
      clearScheduledTimer();
      if (!isActive()) return;
      scheduledAt = now();
      nextAt = scheduledAt + delay;
      timer = setTimer(() => {
        timer = null;
        runNext({ reason: reason || "timer" });
      }, delay);
      stats.scheduled += 1;
    }

    function scheduleNext() {
      if (!isActive()) return;
      const scene = sceneFromBase();
      schedule(delayForScene(scene), "idle");
    }

    /**
     * 执行一次调度检查。正常路径由定时器调用；测试可以直接调用以验证
     * 注册表/冷却/场景逻辑，不需要等待 10 秒以上。
     */
    function runNext(runOptions = {}) {
      if (destroyed) return { played: false, reason: "destroyed" };
      if (!isActive()) {
        return { played: false, reason: "inactive" };
      }
      const scene = sceneFromBase();
      const eligible = ACTIONS.filter((item) => isEligible(item, scene));
      const action = pickAction(scene);
      lastRun = { scene, eligible: eligible.map((item) => item.actionId), action: action ? action.actionId : null };
      if (!action) {
        stats.skipped += 1;
        scheduleNext();
        return { played: false, reason: "cooldown" };
      }
      const pose = action.pose || getBasePose();
      stats.lastAction = action.actionId;
      let result;
      try {
        result = animation.play(
          {
            pose,
            animation: action.animation,
            duration_ms: action.duration,
            priority: action.priority,
            source: "idle",
            reason: action.actionId,
            interruptible: action.interruptible,
          },
          { source: "idle" }
        );
      } catch (error) {
        stats.failed += 1;
        scheduleNext();
        return { played: false, reason: "exception" };
      }
      if (!result || !result.accepted) {
        stats.blocked += 1;
        // 被高优先级动作/状态拦截时不要急躁重试，退避后再看。
        const retry = Math.max(4000, delayForScene(scene) * 0.7);
        schedule(retry, "blocked");
        return { played: false, reason: result ? result.blocked : "blocked" };
      }
      stats.played += 1;
      cooldowns[action.actionId] = now();
      countAction(action.actionId);
      scheduleNext();
      return { played: true, actionId: action.actionId };
    }

    function start() {
      if (destroyed) return false;
      stopped = false;
      if (!isActive()) return false;
      if (timer === null) scheduleNext();
      return true;
    }

    function stop() {
      stopped = true;
      clearScheduledTimer();
      return true;
    }

    function pause() {
      paused = true;
      clearScheduledTimer();
      return true;
    }

    function resume() {
      paused = false;
      if (!stopped) start();
      return true;
    }

    function setBusy(value) {
      busy = value === true;
      if (busy) clearScheduledTimer();
      else if (!paused) start();
      return busy;
    }

    function configure(next) {
      settings = normalizeSettings({ ...settings, ...(isObject(next) ? next : {}) });
      if (!settings.enabled || !settings.randomEnabled) {
        clearScheduledTimer();
      } else if (!paused && !busy) {
        start();
      }
      return { ...settings };
    }

    function noteInteraction() {
      lastInteractionAt = now();
      scheduleNext();
      return lastInteractionAt;
    }

    function reactToClick(clickOptions = {}) {
      if (destroyed || paused || settings.enabled === false) {
        return { accepted: false, reason: "disabled" };
      }
      if (reducedMotion() || documentHidden()) {
        return { accepted: false, reason: "reduced_or_hidden" };
      }
      const time = now();
      if (time - lastClickAt < 700) {
        return { accepted: false, reason: "throttled" };
      }
      lastClickAt = time;
      lastInteractionAt = time;
      const pose = clickOptions.pose || getBasePose();
      // 聊天/学习中点击只做很轻的反馈，不覆盖思考/专注/AI 回复。
      const priority = clickOptions.busy === true ? 30 : 40;
      let result;
      try {
        result = animation.play({
          pose,
          animation: "perk",
          duration_ms: 800,
          priority,
          source: "click",
          reason: "pet_clicked",
          interruptible: true,
        });
      } catch (error) {
        stats.failed += 1;
        return { accepted: false, reason: "exception" };
      }
      if (result && result.accepted) {
        stats.played += 1;
        stats.lastAction = "pet_clicked";
        countAction("pet_clicked");
      } else {
        stats.blocked += 1;
      }
      return result || { accepted: false, reason: "blocked" };
    }

    function getSnapshot() {
      return {
        settings: { ...settings },
        paused,
        busy,
        stopped,
        scene: sceneFromBase(),
        nextInMs: nextAt ? Math.max(0, nextAt - now()) : null,
        scheduledAt,
        actions: ACTIONS.map(cloneAction),
        cooldowns: { ...cooldowns },
        lastRun,
        stats: { ...stats, byAction: { ...stats.byAction } },
      };
    }

    function destroy() {
      destroyed = true;
      stopped = true;
      clearScheduledTimer();
    }

    return {
      SCENES,
      ACTIONS,
      start,
      stop,
      pause,
      resume,
      setBusy,
      setScene,
      configure,
      noteInteraction,
      reactToClick,
      runNext,
      getSnapshot,
      destroy,
      getSettings: () => ({ ...settings }),
      getScene: sceneFromBase,
      isActive,
    };
  }

  const API = {
    create,
    ACTIONS,
    SCENES,
    INTENSITIES,
    FREQUENCIES,
    DEFAULT_SETTINGS,
    FREQUENCY_RANGE,
    INTENSITY_FACTOR,
    normalizeSettings,
  };

  global.LiuKanshanIdle = API;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = API;
  }
})(typeof window !== "undefined" ? window : globalThis);

/**
 * 刘看山桌宠 - 番茄钟逻辑（阶段 3）
 *
 * 本模块不操作 DOM，只负责计时状态。
 * 倒计时使用“目标结束时间 - 当前时间”计算剩余秒数，
 * 页面被浏览器休眠或切到后台后恢复时会重新校准，避免简单累加造成的漂移。
 *
 * 对外入口：window.LiuKanshanPomodoro.createPomodoro(options)
 */
(() => {
  "use strict";

  const BREAK_SECONDS = 5 * 60;
  const TICK_MS = 500;
  const MIN_FOCUS_MINUTES = 1;
  const MAX_FOCUS_MINUTES = 120;

  function clampMinutes(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return 25;
    }
    return Math.min(
      MAX_FOCUS_MINUTES,
      Math.max(MIN_FOCUS_MINUTES, Math.round(number))
    );
  }

  function createPomodoro(options) {
    const settings = options || {};
    let focusMinutes = clampMinutes(settings.focusMinutes || 25);
    let phase = "focus";
    let status = "idle";
    let remaining = focusMinutes * 60;
    let endAt = 0;
    let timer = null;

    function phaseSeconds() {
      return phase === "focus" ? focusMinutes * 60 : BREAK_SECONDS;
    }

    function getRemaining() {
      if (status === "running") {
        return Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      }
      return Math.max(0, remaining);
    }

    function getSnapshot() {
      return {
        phase,
        status,
        remaining: getRemaining(),
        total: phaseSeconds(),
        focusMinutes,
      };
    }

    function emit() {
      if (typeof settings.onTick === "function") {
        settings.onTick(getSnapshot());
      }
    }

    function stopTimer() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    }

    function startTimer() {
      stopTimer();
      timer = setInterval(tick, TICK_MS);
    }

    function switchPhase(nextPhase) {
      phase = nextPhase;
      status = "idle";
      remaining = phaseSeconds();
      endAt = 0;
    }

    function finishPhase() {
      stopTimer();
      const finishedPhase = phase;

      status = "idle";
      remaining = 0;
      emit();

      if (typeof settings.onPhaseEnd === "function") {
        settings.onPhaseEnd(finishedPhase, getSnapshot());
      }

      switchPhase(finishedPhase === "focus" ? "break" : "focus");
      emit();
    }

    function tick() {
      if (status !== "running") {
        return;
      }

      if (getRemaining() <= 0) {
        finishPhase();
        return;
      }

      emit();
    }

    function start() {
      if (status === "running") {
        return getSnapshot();
      }

      if (status === "idle" || remaining <= 0) {
        remaining = phaseSeconds();
      }

      endAt = Date.now() + remaining * 1000;
      status = "running";
      startTimer();
      emit();
      return getSnapshot();
    }

    function pause() {
      if (status !== "running") {
        return getSnapshot();
      }

      remaining = getRemaining();
      status = "paused";
      stopTimer();
      emit();
      return getSnapshot();
    }

    function reset() {
      stopTimer();
      status = "idle";
      remaining = phaseSeconds();
      endAt = 0;
      emit();
      return getSnapshot();
    }

    /**
     * 页面重新可见时调用：按真实时间重新校准。
     * 如果计时在页面隐藏期间已经结束，会立刻补发结束回调。
     */
    function sync() {
      if (status !== "running") {
        emit();
        return getSnapshot();
      }

      if (getRemaining() <= 0) {
        finishPhase();
        return getSnapshot();
      }

      emit();
      return getSnapshot();
    }

    function setFocusMinutes(minutes) {
      focusMinutes = clampMinutes(minutes);
      if (status === "idle" && phase === "focus") {
        remaining = focusMinutes * 60;
      }
      emit();
      return getSnapshot();
    }

    function destroy() {
      stopTimer();
    }

    return {
      start,
      pause,
      reset,
      sync,
      setFocusMinutes,
      getSnapshot,
      destroy,
    };
  }

  window.LiuKanshanPomodoro = {
    BREAK_SECONDS,
    createPomodoro,
  };
})();

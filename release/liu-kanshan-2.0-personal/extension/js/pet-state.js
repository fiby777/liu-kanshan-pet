/**
 * 刘看山桌宠 - 状态管理模块（阶段 2）
 *
 * 所有姿态切换统一通过 LiuKanshanState.setPetState(state) 完成。
 * 本模块只负责状态配置与通知，不直接操作页面 DOM。
 */
(() => {
  "use strict";

  const SOURCE_SIZE = 418;

  const STATE_ORDER = [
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

  /**
   * blink 使用原图上的眼睛位置做短暂白色遮盖，不修改、不切割原图。
   * x / y / width / height 均为 418 × 418 原图像素坐标。
   * tired 和 rest 的眼睛本身就是闭眼姿态，因此不启用眨眼。
   */
  const STATES = {
    idle: {
      label: "待机",
      image: "assets/character/微信图片_20261111220522_43_42.png",
      breathDuration: 4.2,
      decoration: null,
      blink: { x: 188, y: 132, width: 16, height: 16, padding: 4 },
    },
    observing: {
      label: "观察",
      image: "assets/character/微信图片_20261111220523_44_42.png",
      breathDuration: 4.0,
      decoration: null,
      blink: { x: 187, y: 155, width: 15, height: 16, padding: 4 },
    },
    thinking: {
      label: "思考",
      image: "assets/character/微信图片_20261111220524_45_42.png",
      breathDuration: 4.6,
      decoration: null,
      blink: { x: 165, y: 151, width: 15, height: 16, padding: 4 },
    },
    focus: {
      label: "专注",
      image: "assets/character/微信图片_20261111220525_46_42.png",
      breathDuration: 5.2,
      decoration: null,
      blink: { x: 188, y: 148, width: 16, height: 17, padding: 4 },
    },
    happy_wave: {
      label: "挥手",
      image: "assets/character/微信图片_20261111220526_47_42.png",
      breathDuration: 3.4,
      decoration: null,
      blink: { x: 179, y: 128, width: 15, height: 16, padding: 4 },
    },
    worried_hold: {
      label: "担心",
      image: "assets/character/微信图片_20261111220527_48_42.png",
      breathDuration: 4.8,
      decoration: null,
      blink: { x: 180, y: 153, width: 15, height: 16, padding: 4 },
    },
    tired: {
      label: "疲惫",
      image: "assets/character/微信图片_20261111220527_49_42.png",
      breathDuration: 6.0,
      decoration: null,
      blink: null,
    },
    rest: {
      label: "休息",
      image: "assets/character/微信图片_20261111220528_50_42.png",
      breathDuration: 6.8,
      decoration: "rest",
      blink: null,
    },
    note_push: {
      label: "纸条",
      image: "assets/character/微信图片_20261111220529_51_42.png",
      breathDuration: 4.4,
      decoration: null,
      blink: { x: 168, y: 142, width: 16, height: 16, padding: 4 },
    },
  };

  const listeners = new Set();
  let currentState = "idle";

  function isValidState(stateName) {
    return Object.prototype.hasOwnProperty.call(STATES, stateName);
  }

  function getStateConfig(stateName) {
    return isValidState(stateName) ? STATES[stateName] : null;
  }

  function getCurrentState() {
    return currentState;
  }

  function subscribe(listener) {
    if (typeof listener !== "function") {
      return () => {};
    }
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function notify(stateName, config) {
    listeners.forEach((listener) => {
      try {
        listener(stateName, config);
      } catch (error) {
        console.error("[刘看山] 状态监听器执行失败：", error);
      }
    });
  }

  /**
   * 统一状态切换入口。
   * @param {string} stateName 九种状态之一
   * @returns {boolean} 是否切换成功
   */
  function setPetState(stateName) {
    const config = getStateConfig(stateName);
    if (!config) {
      console.warn("[刘看山] 未知状态：", stateName);
      return false;
    }

    if (stateName === currentState) {
      // 即使状态相同，也通知一次，方便测试按钮同步高亮。
      notify(stateName, config);
      return true;
    }

    currentState = stateName;
    notify(stateName, config);
    return true;
  }

  window.LiuKanshanState = {
    SOURCE_SIZE,
    STATE_ORDER,
    getCurrentState,
    getStateConfig,
    isValidState,
    setPetState,
    subscribe,
  };
})();

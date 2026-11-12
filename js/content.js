/**
 * 刘看山桌宠 - 知乎页面入口（阶段 2）
 *
 * 阶段 2 新增：
 * - 九种状态统一由 js/pet-state.js 管理
 * - 状态图片淡入淡出
 * - 呼吸浮动、随机眨眼
 * - rest Zzz 装饰
 * - 姿态测试按钮
 * - 页面隐藏时暂停非必要动画
 *
 * 不读取知乎页面内容，不发送网络请求，不调用 AI 接口。
 */
(() => {
  "use strict";

  const PET_ID = "liu-kanshan-pet";
  const WELCOME_TEXT = "你好，我是刘看山。今天有什么想做的？";
  const REPLY_DELAY_MS = 260;
  const FADE_MS = 140;
  const HAPPY_RETURN_MS = 1600;
  const INACTIVITY_MS = 90000;
  const BLINK_MIN_MS = 3200;
  const BLINK_RANGE_MS = 3600;
  const BLINK_DURATION_MS = 130;

  const STATE_API = window.LiuKanshanState;
  if (!STATE_API) {
    console.error("[刘看山] 状态模块未加载，请检查 manifest.json 中的脚本顺序。");
    return;
  }

  const STATE_ORDER = STATE_API.STATE_ORDER;

  // 本地预设回应：按顺序匹配，第一条命中即返回。
  const PRESET_REPLIES = [
    {
      pattern: /你好|您好|嗨|哈喽|hello|hi/i,
      reply: "你好呀！今天准备探索什么新知识？",
    },
    {
      pattern: /你是谁|你叫什么|介绍.*自己|刘看山/,
      reply: "我是刘看山，一只住在知乎的北极狐。很高兴在这里陪你。",
    },
    {
      pattern: /谢谢|感谢|辛苦了/,
      reply: "不客气，能帮上忙就好。",
    },
    {
      pattern: /再见|拜拜|晚安/,
      reply: "下次见，我会一直在这里。",
    },
    {
      pattern: /无聊|好累|累了|疲惫/,
      reply: "要不要先休息一下？喝口水，再慢慢来。",
    },
    {
      pattern: /加油|努力|学习|工作/,
      reply: "慢慢来，比较快。今天也一起加油吧。",
    },
  ];

  // 没有命中预设时使用的兜底回应。
  const FALLBACK_REPLIES = [
    "我听见啦。这个功能还在慢慢长大，先陪你聊聊天吧。",
    "嗯嗯，我在听。要不要从今天最想完成的一件小事开始？",
    "这个问题有点意思。等我学会更多本领，再和你认真讨论。",
    "先记下来啦。现在最重要的是保持好心情。",
  ];

  // 防止重复注入：如果页面里已经有桌宠，直接结束。
  if (document.getElementById(PET_ID)) {
    return;
  }

  function createElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) {
      element.className = className;
    }
    if (text !== undefined) {
      element.textContent = text;
    }
    return element;
  }

  function getLocalReply(text) {
    const normalized = text.trim();

    for (const item of PRESET_REPLIES) {
      if (item.pattern.test(normalized)) {
        return item.reply;
      }
    }

    // 用字符编码之和做简单索引，保证同样的输入得到同样的回应。
    const index =
      normalized
        .split("")
        .reduce((sum, character) => sum + character.charCodeAt(0), 0) %
      FALLBACK_REPLIES.length;

    return FALLBACK_REPLIES[index];
  }

  function prefersReducedMotion() {
    return Boolean(
      window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function mountPet() {
    // 再次检查，兼容内容脚本重复执行的情况。
    if (document.getElementById(PET_ID)) {
      return;
    }

    if (!document.body) {
      window.setTimeout(mountPet, 100);
      return;
    }

    const host = createElement("div");
    host.id = PET_ID;

    // 阻止事件冒泡到知乎页面，避免触发知乎自身的点击或快捷键逻辑。
    [
      "click",
      "dblclick",
      "mousedown",
      "mouseup",
      "pointerdown",
      "pointerup",
      "keydown",
      "keypress",
      "keyup",
      "submit",
      "input",
      "change",
      "wheel",
    ].forEach((eventName) => {
      host.addEventListener(eventName, (event) => {
        event.stopPropagation();
      });
    });

    // 桌宠按钮
    const petButton = createElement("button", "lks-pet");
    petButton.type = "button";
    petButton.setAttribute("aria-label", "打开刘看山对话面板");
    petButton.setAttribute("aria-expanded", "false");

    const petFloat = createElement("span", "lks-pet-float");
    const petImage = document.createElement("img");
    petImage.alt = "刘看山";
    petImage.draggable = false;

    // 眨眼遮盖层：只覆盖原图上的眼睛区域，不修改原图。
    const eyelid = createElement("span", "lks-eyelid");
    eyelid.hidden = true;
    eyelid.setAttribute("aria-hidden", "true");

    petFloat.appendChild(petImage);
    petFloat.appendChild(eyelid);
    petButton.appendChild(petFloat);

    // 状态装饰：rest Zzz
    const decoration = createElement("div", "lks-deco");
    decoration.setAttribute("aria-hidden", "true");

    // 对话面板
    const panel = createElement("section", "lks-panel");
    panel.setAttribute("aria-label", "刘看山对话面板");
    panel.setAttribute("aria-hidden", "true");

    const header = createElement("div", "lks-header");
    const titleWrap = createElement("div", "lks-title-wrap");
    titleWrap.appendChild(createElement("div", "lks-title", "刘看山"));
    const subtitle = createElement(
      "div",
      "lks-subtitle",
      "本地预设对话 · 待机"
    );
    titleWrap.appendChild(subtitle);

    const closeButton = createElement("button", "lks-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "关闭对话面板");
    header.appendChild(titleWrap);
    header.appendChild(closeButton);

    // 九种状态的测试按钮（开发验收用）
    const debug = createElement("details", "lks-debug");
    const debugSummary = createElement(
      "summary",
      "lks-debug-summary",
      "姿态测试（开发用）"
    );
    const stateGrid = createElement("div", "lks-state-grid");
    const stateButtons = [];

    STATE_ORDER.forEach((stateName) => {
      const config = STATE_API.getStateConfig(stateName);
      if (!config) {
        return;
      }

      const button = createElement("button", "lks-state-btn", config.label);
      button.type = "button";
      button.dataset.state = stateName;
      button.title = stateName + " · " + config.label;
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-label", "切换到" + config.label + "状态");
      button.addEventListener("click", () => {
        STATE_API.setPetState(stateName);
      });

      stateButtons.push(button);
      stateGrid.appendChild(button);
    });

    debug.appendChild(debugSummary);
    debug.appendChild(stateGrid);

    const messages = createElement("div", "lks-messages");
    messages.setAttribute("role", "log");
    messages.setAttribute("aria-live", "polite");

    const form = createElement("form", "lks-form");
    const input = document.createElement("input");
    input.className = "lks-input";
    input.type = "text";
    input.placeholder = "和刘看山说点什么…";
    input.maxLength = 200;
    input.autocomplete = "off";
    input.setAttribute("aria-label", "输入消息");

    const sendButton = createElement("button", "lks-send", "发送");
    sendButton.type = "submit";

    form.appendChild(input);
    form.appendChild(sendButton);

    panel.appendChild(header);
    panel.appendChild(debug);
    panel.appendChild(messages);
    panel.appendChild(form);

    host.appendChild(panel);
    host.appendChild(petButton);
    host.appendChild(decoration);
    document.body.appendChild(host);

    let isOpen = false;
    let hasGreeted = false;
    let imageToken = 0;
    let blinkTimer = null;
    let blinkOffTimer = null;
    let inactivityTimer = null;
    let happyTimer = null;

    function resolveImage(path) {
      try {
        return chrome.runtime.getURL(path);
      } catch (error) {
        console.warn("[刘看山] 无法解析图片路径：", error);
        return "";
      }
    }

    function updateStateButtons(stateName) {
      stateButtons.forEach((button) => {
        const isActive = button.dataset.state === stateName;
        button.classList.toggle("is-active", isActive);
        button.setAttribute("aria-pressed", isActive ? "true" : "false");
      });
    }

    function updateDecoration(config) {
      decoration.className = "lks-deco";
      decoration.textContent = "";

      if (config.decoration === "rest") {
        decoration.classList.add("lks-deco--rest");
        decoration.textContent = "Zzz";
        decoration.classList.add("is-visible");
      }
    }

    function updateEyelid(config) {
      if (!config.blink) {
        eyelid.hidden = true;
        eyelid.classList.remove("is-blinking");
        return;
      }

      const padding = config.blink.padding || 0;
      const left = ((config.blink.x - padding) / STATE_API.SOURCE_SIZE) * 100;
      const top = ((config.blink.y - padding) / STATE_API.SOURCE_SIZE) * 100;
      const width =
        ((config.blink.width + padding * 2) / STATE_API.SOURCE_SIZE) * 100;
      const height =
        ((config.blink.height + padding * 2) / STATE_API.SOURCE_SIZE) * 100;

      eyelid.hidden = false;
      eyelid.style.left = left + "%";
      eyelid.style.top = top + "%";
      eyelid.style.width = width + "%";
      eyelid.style.height = height + "%";
    }

    function clearBlinkTimers() {
      if (blinkTimer !== null) {
        window.clearTimeout(blinkTimer);
        blinkTimer = null;
      }
      if (blinkOffTimer !== null) {
        window.clearTimeout(blinkOffTimer);
        blinkOffTimer = null;
      }
      eyelid.classList.remove("is-blinking");
    }

    function scheduleBlink() {
      clearBlinkTimers();

      const config = STATE_API.getStateConfig(STATE_API.getCurrentState());
      if (
        document.hidden ||
        prefersReducedMotion() ||
        !config ||
        !config.blink
      ) {
        return;
      }

      const delay = BLINK_MIN_MS + Math.random() * BLINK_RANGE_MS;

      blinkTimer = window.setTimeout(() => {
        blinkTimer = null;

        if (document.hidden) {
          return;
        }

        eyelid.classList.add("is-blinking");
        blinkOffTimer = window.setTimeout(() => {
          blinkOffTimer = null;
          eyelid.classList.remove("is-blinking");
          scheduleBlink();
        }, BLINK_DURATION_MS);
      }, delay);
    }

    function clearInactivityTimer() {
      if (inactivityTimer !== null) {
        window.clearTimeout(inactivityTimer);
        inactivityTimer = null;
      }
    }

    function scheduleInactivityTimer() {
      clearInactivityTimer();

      if (document.hidden) {
        return;
      }

      const currentState = STATE_API.getCurrentState();
      if (currentState !== "idle" && currentState !== "observing") {
        return;
      }

      inactivityTimer = window.setTimeout(() => {
        inactivityTimer = null;

        if (document.hidden) {
          return;
        }

        const stateNow = STATE_API.getCurrentState();
        if (stateNow === "idle" || stateNow === "observing") {
          STATE_API.setPetState("tired");
        }
      }, INACTIVITY_MS);
    }

    function noteInteraction() {
      const currentState = STATE_API.getCurrentState();

      // 用户重新操作时，从疲惫或休息状态回到待机。
      if (currentState === "tired" || currentState === "rest") {
        STATE_API.setPetState("idle");
        return;
      }

      scheduleInactivityTimer();
    }

    function renderState(stateName, options) {
      const config = STATE_API.getStateConfig(stateName);
      if (!config) {
        return;
      }

      const shouldAnimate = !options || options.animate !== false;

      host.style.setProperty(
        "--lks-breath-duration",
        config.breathDuration + "s"
      );
      subtitle.textContent = "本地预设对话 · " + config.label;
      updateStateButtons(stateName);
      updateDecoration(config);
      updateEyelid(config);
      scheduleBlink();
      scheduleInactivityTimer();

      const nextSrc = resolveImage(config.image);
      if (!nextSrc) {
        return;
      }

      if (!shouldAnimate || petImage.getAttribute("src") === nextSrc) {
        imageToken += 1;
        petImage.classList.remove("is-fading");
        petImage.src = nextSrc;
        petImage.alt = "刘看山 - " + config.label;
        return;
      }

      const token = ++imageToken;
      petImage.classList.add("is-fading");

      window.setTimeout(() => {
        if (token !== imageToken) {
          return;
        }

        petImage.onload = () => {
          if (token !== imageToken) {
            return;
          }
          window.requestAnimationFrame(() => {
            petImage.classList.remove("is-fading");
          });
        };

        petImage.onerror = () => {
          if (token !== imageToken) {
            return;
          }
          petImage.classList.remove("is-fading");
          console.warn("[刘看山] 状态图片加载失败：", config.image);
        };

        petImage.src = nextSrc;
        petImage.alt = "刘看山 - " + config.label;

        if (petImage.complete) {
          petImage.classList.remove("is-fading");
        }
      }, FADE_MS);
    }

    function addMessage(text, sender) {
      const row = createElement("div", "lks-msg lks-msg--" + sender);
      const bubble = createElement("div", "lks-bubble", text);
      row.appendChild(bubble);
      messages.appendChild(row);
      messages.scrollTop = messages.scrollHeight;
    }

    function openPanel() {
      if (isOpen) {
        return;
      }
      isOpen = true;
      panel.classList.add("is-open");
      panel.setAttribute("aria-hidden", "false");
      petButton.setAttribute("aria-expanded", "true");
      STATE_API.setPetState("observing");

      if (!hasGreeted) {
        addMessage(WELCOME_TEXT, "pet");
        hasGreeted = true;
      }

      noteInteraction();
      window.setTimeout(() => {
        input.focus();
      }, 30);
    }

    function closePanel() {
      isOpen = false;
      panel.classList.remove("is-open");
      panel.setAttribute("aria-hidden", "true");
      petButton.setAttribute("aria-expanded", "false");

      const currentState = STATE_API.getCurrentState();
      if (
        currentState === "observing" ||
        currentState === "thinking" ||
        currentState === "happy_wave"
      ) {
        STATE_API.setPetState("idle");
      }
    }

    function sendMessage() {
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }

      if (happyTimer !== null) {
        window.clearTimeout(happyTimer);
        happyTimer = null;
      }

      addMessage(text, "user");
      input.value = "";
      input.focus();
      STATE_API.setPetState("thinking");

      const reply = getLocalReply(text);
      window.setTimeout(() => {
        addMessage(reply, "pet");

        if (!isOpen || STATE_API.getCurrentState() !== "thinking") {
          return;
        }

        STATE_API.setPetState("happy_wave");

        happyTimer = window.setTimeout(() => {
          happyTimer = null;
          if (STATE_API.getCurrentState() === "happy_wave") {
            STATE_API.setPetState("idle");
          }
        }, HAPPY_RETURN_MS);
      }, REPLY_DELAY_MS);
    }

    function handleVisibilityChange() {
      host.classList.toggle("lks-paused", document.hidden);

      if (document.hidden) {
        clearBlinkTimers();
        clearInactivityTimer();
      } else {
        scheduleBlink();
        scheduleInactivityTimer();
      }
    }

    petButton.addEventListener("click", () => {
      if (isOpen) {
        closePanel();
      } else {
        openPanel();
      }
    });

    closeButton.addEventListener("click", () => {
      closePanel();
      petButton.focus();
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      sendMessage();
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        sendMessage();
      }
    });

    host.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isOpen) {
        closePanel();
        petButton.focus();
      }
    });

    ["pointerdown", "keydown", "input"].forEach((eventName) => {
      host.addEventListener(eventName, noteInteraction);
    });

    document.addEventListener("visibilitychange", handleVisibilityChange);

    STATE_API.subscribe((stateName) => {
      renderState(stateName);
    });

    host.classList.toggle("lks-paused", document.hidden);
    renderState(STATE_API.getCurrentState(), { animate: false });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPet, { once: true });
  } else {
    mountPet();
  }
})();

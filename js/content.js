/**
 * 刘看山桌宠 - 知乎页面入口（阶段 3）
 *
 * 阶段 3 新增：
 * - 面板功能标签：对话、今日任务、番茄钟、知识纸条、情绪签到
 * - 今日任务使用 chrome.storage.local 保存
 * - 番茄钟使用目标结束时间校准，不依赖简单累加
 * - 知识纸条使用本地预设内容
 * - 情绪签到保存当天选择并联动姿态
 *
 * 复用阶段 2 的 LiuKanshanState.setPetState(state) 统一切换姿态。
 * 不读取知乎页面内容，不发送网络请求，不调用 AI 接口。
 */
(() => {
  "use strict";

  const PET_ID = "liu-kanshan-pet";
  const WELCOME_TEXT = "你好，我是刘看山。今天有什么想做的？";
  const REPLY_DELAY_MS = 260;
  const FADE_MS = 140;
  const HAPPY_RETURN_MS = 1600;
  const REMINDER_STATE_MS = 3200;
  const INACTIVITY_MS = 90000;
  const BLINK_MIN_MS = 3200;
  const BLINK_RANGE_MS = 3600;
  const BLINK_DURATION_MS = 130;

  const STATE_API = window.LiuKanshanState;
  const STORAGE_API = window.LiuKanshanStorage;
  const REPLIES_API = window.LiuKanshanReplies;
  const POMODORO_API = window.LiuKanshanPomodoro;

  if (!STATE_API || !STORAGE_API || !REPLIES_API || !POMODORO_API) {
    console.error(
      "[刘看山] 模块加载不完整，请检查 manifest.json 中的脚本顺序。",
      {
        state: Boolean(STATE_API),
        storage: Boolean(STORAGE_API),
        replies: Boolean(REPLIES_API),
        pomodoro: Boolean(POMODORO_API),
      }
    );
    return;
  }

  const STATE_ORDER = STATE_API.STATE_ORDER;

  const LOCAL_NOTES = [
    "今天学到的知识，记得用自己的话复述一遍。",
    "先完成最重要的一件事，再处理其他小事。",
    "看不懂的地方，先记下来，回头再查一次。",
    "每专注 25 分钟，就起来活动一下。",
    "把大问题拆成三个小步骤，会更容易开始。",
    "读到一个好观点，试着举一个自己的例子。",
    "记笔记不是抄原文，而是写下自己的理解。",
    "今天的进步，可能只是比昨天多懂一点点。",
  ];

  const MOOD_OPTIONS = [
    { key: "happy", label: "开心", state: "happy_wave" },
    { key: "calm", label: "平静", state: "idle" },
    { key: "tired", label: "有点累", state: "tired" },
    { key: "worried", label: "有点烦恼", state: "worried_hold" },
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

  function getLocalReply(text, context) {
    return REPLIES_API.getReply(text, context);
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
    const subtitle = createElement("div", "lks-subtitle", "本地功能 · 待机");
    titleWrap.appendChild(subtitle);

    const closeButton = createElement("button", "lks-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "关闭对话面板");
    header.appendChild(titleWrap);
    header.appendChild(closeButton);

    // 顶部功能标签
    const tabs = createElement("div", "lks-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "刘看山功能");

    const TAB_DEFINITIONS = [
      { id: "chat", label: "对话" },
      { id: "tasks", label: "今日任务" },
      { id: "pomodoro", label: "番茄钟" },
      { id: "note", label: "知识纸条" },
      { id: "mood", label: "情绪签到" },
    ];

    const tabButtons = {};
    const taskBadge = createElement("span", "lks-tab-badge");
    taskBadge.hidden = true;

    TAB_DEFINITIONS.forEach((tab) => {
      const button = createElement("button", "lks-tab", tab.label);
      button.type = "button";
      button.id = "lks-tab-" + tab.id;
      button.dataset.tab = tab.id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", "lks-view-" + tab.id);
      button.setAttribute("aria-selected", "false");
      button.tabIndex = -1;

      if (tab.id === "tasks") {
        button.appendChild(taskBadge);
      }

      button.addEventListener("click", () => switchTab(tab.id));
      tabButtons[tab.id] = button;
      tabs.appendChild(button);
    });

    const views = createElement("div", "lks-views");

    // 对话视图
    const chatView = createElement("div", "lks-view lks-view--chat");
    chatView.id = "lks-view-chat";
    chatView.setAttribute("role", "tabpanel");
    chatView.setAttribute("aria-labelledby", "lks-tab-chat");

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
    chatView.appendChild(debug);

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
    chatView.appendChild(messages);
    chatView.appendChild(form);

    // 今日任务视图
    const tasksView = createElement("div", "lks-view lks-view--tasks");
    tasksView.id = "lks-view-tasks";
    tasksView.hidden = true;
    tasksView.setAttribute("role", "tabpanel");
    tasksView.setAttribute("aria-labelledby", "lks-tab-tasks");

    const taskForm = createElement("form", "lks-task-form");
    const taskInput = document.createElement("input");
    taskInput.className = "lks-input lks-task-input";
    taskInput.type = "text";
    taskInput.placeholder = "添加今天要做的事…";
    taskInput.maxLength = STORAGE_API.TASK_TEXT_LIMIT;
    taskInput.autocomplete = "off";
    taskInput.setAttribute("aria-label", "新任务内容");
    taskInput.disabled = true;

    const taskAddButton = createElement(
      "button",
      "lks-btn lks-btn--primary",
      "添加"
    );
    taskAddButton.type = "submit";
    taskAddButton.disabled = true;

    taskForm.appendChild(taskInput);
    taskForm.appendChild(taskAddButton);

    const taskMeta = createElement(
      "div",
      "lks-task-meta",
      "正在读取本地任务…"
    );
    const taskStatus = createElement("div", "lks-status");
    taskStatus.hidden = true;

    const taskList = document.createElement("ul");
    taskList.className = "lks-task-list";
    taskList.setAttribute("aria-label", "今日任务列表");

    tasksView.appendChild(taskForm);
    tasksView.appendChild(taskMeta);
    tasksView.appendChild(taskStatus);
    tasksView.appendChild(taskList);

    // 番茄钟视图
    const pomoView = createElement("div", "lks-view lks-view--pomodoro");
    pomoView.id = "lks-view-pomodoro";
    pomoView.hidden = true;
    pomoView.setAttribute("role", "tabpanel");
    pomoView.setAttribute("aria-labelledby", "lks-tab-pomodoro");

    const pomoPhase = createElement("div", "lks-pomo-phase", "专注时间");
    const pomoTime = createElement("div", "lks-pomo-time", "25:00");
    pomoTime.setAttribute("role", "timer");
    const pomoStatus = createElement(
      "div",
      "lks-pomo-status",
      "准备开始专注。"
    );

    const pomoControls = createElement("div", "lks-pomo-controls");
    const pomoStart = createElement(
      "button",
      "lks-btn lks-btn--primary",
      "开始"
    );
    pomoStart.type = "button";
    pomoStart.disabled = true;
    const pomoPause = createElement("button", "lks-btn", "暂停");
    pomoPause.type = "button";
    pomoPause.disabled = true;
    const pomoReset = createElement("button", "lks-btn", "重置");
    pomoReset.type = "button";
    pomoReset.disabled = true;

    pomoControls.appendChild(pomoStart);
    pomoControls.appendChild(pomoPause);
    pomoControls.appendChild(pomoReset);

    const pomoSetting = createElement("label", "lks-pomo-setting");
    pomoSetting.appendChild(createElement("span", null, "专注时长"));
    const focusSelect = document.createElement("select");
    focusSelect.className = "lks-select";
    focusSelect.setAttribute("aria-label", "选择专注时长");
    focusSelect.disabled = true;

    STORAGE_API.FOCUS_MINUTES.forEach((minutes) => {
      const option = document.createElement("option");
      option.value = String(minutes);
      option.textContent = minutes + " 分钟";
      focusSelect.appendChild(option);
    });

    const customOption = document.createElement("option");
    customOption.value = "custom";
    customOption.textContent = "自定义…";
    focusSelect.appendChild(customOption);

    focusSelect.value = "25";
    pomoSetting.appendChild(focusSelect);

    const pomoCustom = createElement("div", "lks-pomo-custom");
    pomoCustom.hidden = true;

    const customInput = document.createElement("input");
    customInput.className = "lks-input lks-pomo-custom-input";
    customInput.type = "number";
    customInput.min = String(STORAGE_API.FOCUS_MINUTES_MIN);
    customInput.max = String(STORAGE_API.FOCUS_MINUTES_MAX);
    customInput.step = "1";
    customInput.value = "25";
    customInput.inputMode = "numeric";
    customInput.setAttribute("aria-label", "自定义专注分钟数");
    customInput.disabled = true;

    const customUnit = createElement("span", "lks-pomo-custom-unit", "分钟");
    const customApply = createElement(
      "button",
      "lks-btn lks-btn--ghost",
      "应用"
    );
    customApply.type = "button";
    customApply.disabled = true;

    pomoCustom.appendChild(customInput);
    pomoCustom.appendChild(customUnit);
    pomoCustom.appendChild(customApply);

    const pomoHint = createElement(
      "p",
      "lks-hint",
      "休息固定 5 分钟。自定义范围 1–120 分钟，所有计时只在本地运行。"
    );

    pomoView.appendChild(pomoPhase);
    pomoView.appendChild(pomoTime);
    pomoView.appendChild(pomoStatus);
    pomoView.appendChild(pomoControls);
    pomoView.appendChild(pomoSetting);
    pomoView.appendChild(pomoCustom);
    pomoView.appendChild(pomoHint);

    // 知识纸条视图
    const noteView = createElement("div", "lks-view lks-view--note");
    noteView.id = "lks-view-note";
    noteView.hidden = true;
    noteView.setAttribute("role", "tabpanel");
    noteView.setAttribute("aria-labelledby", "lks-tab-note");

    const noteCard = createElement("div", "lks-note-card");
    noteCard.hidden = true;
    const noteText = createElement("p", "lks-note-text", "");
    const noteActions = createElement("div", "lks-note-actions");
    const noteChange = createElement(
      "button",
      "lks-btn lks-btn--ghost",
      "换一条"
    );
    noteChange.type = "button";
    const noteClose = createElement("button", "lks-btn lks-btn--ghost", "关闭");
    noteClose.type = "button";
    noteActions.appendChild(noteChange);
    noteActions.appendChild(noteClose);
    noteCard.appendChild(noteText);
    noteCard.appendChild(noteActions);

    const noteEmpty = createElement("div", "lks-note-empty");
    noteEmpty.appendChild(
      createElement("p", "lks-note-empty-text", "纸条收起来了。")
    );
    const noteOpen = createElement(
      "button",
      "lks-btn lks-btn--primary",
      "打开纸条"
    );
    noteOpen.type = "button";
    noteEmpty.appendChild(noteOpen);

    noteView.appendChild(noteCard);
    noteView.appendChild(noteEmpty);

    // 情绪签到视图
    const moodView = createElement("div", "lks-view lks-view--mood");
    moodView.id = "lks-view-mood";
    moodView.hidden = true;
    moodView.setAttribute("role", "tabpanel");
    moodView.setAttribute("aria-labelledby", "lks-tab-mood");

    const moodStatus = createElement(
      "div",
      "lks-mood-status",
      "正在读取签到记录…"
    );
    const moodGrid = createElement("div", "lks-mood-grid");
    const moodButtonList = [];

    MOOD_OPTIONS.forEach((option) => {
      const button = createElement("button", "lks-mood-btn", option.label);
      button.type = "button";
      button.dataset.mood = option.key;
      button.setAttribute("aria-pressed", "false");
      button.disabled = true;
      button.addEventListener("click", () => selectMood(option));
      moodButtonList.push(button);
      moodGrid.appendChild(button);
    });

    const moodHint = createElement(
      "p",
      "lks-hint",
      "只是记录今天的心情，不做心理判断。"
    );

    moodView.appendChild(moodStatus);
    moodView.appendChild(moodGrid);
    moodView.appendChild(moodHint);

    views.appendChild(chatView);
    views.appendChild(tasksView);
    views.appendChild(pomoView);
    views.appendChild(noteView);
    views.appendChild(moodView);

    panel.appendChild(header);
    panel.appendChild(tabs);
    panel.appendChild(views);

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
    let reminderTimer = null;
    let taskStatusTimer = null;
    let dataReady = false;
    let currentTab = "chat";
    let taskState = { date: STORAGE_API.getDateKey(), items: [] };
    let pomodoroSettings = { focusMinutes: 25 };
    let currentMood = { date: "", mood: "" };
    let noteIndex = 0;
    let noteDismissed = false;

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

      // 用户重新操作时，从疲惫或休息状态回到待机；
      // 如果番茄钟正在运行，则回到对应的专注/休息姿态。
      if (currentState === "tired" || currentState === "rest") {
        STATE_API.setPetState(getPomodoroVisualState());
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
      subtitle.textContent = "本地功能 · " + config.label;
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

    function getPomodoroVisualState() {
      const snapshot = pomodoro.getSnapshot();
      if (snapshot.status !== "running") {
        return "idle";
      }
      return snapshot.phase === "focus" ? "focus" : "rest";
    }

    function clearReminderTimer() {
      if (reminderTimer !== null) {
        window.clearTimeout(reminderTimer);
        reminderTimer = null;
      }
    }

    function flashPetState(stateName, duration) {
      clearReminderTimer();
      STATE_API.setPetState(stateName);
      reminderTimer = window.setTimeout(() => {
        reminderTimer = null;
        if (STATE_API.getCurrentState() === stateName) {
          STATE_API.setPetState(getPomodoroVisualState());
        }
      }, duration);
    }

    function switchTab(tabId) {
      currentTab = tabId;

      Object.keys(tabButtons).forEach((id) => {
        const isActive = id === tabId;
        const button = tabButtons[id];
        button.classList.toggle("is-active", isActive);
        button.setAttribute("aria-selected", isActive ? "true" : "false");
        button.tabIndex = isActive ? 0 : -1;

        const view = document.getElementById("lks-view-" + id);
        if (view) {
          view.hidden = !isActive;
        }
      });

      if (tabId === "tasks") {
        renderTasks();
      }
      if (tabId === "pomodoro") {
        renderPomodoro(pomodoro.getSnapshot());
      }
      if (tabId === "mood") {
        renderMood();
      }
      if (tabId === "note" && !noteDismissed && noteCard.hidden) {
        showNote(false);
      }
    }

    function setTaskStatus(message) {
      taskStatus.textContent = message || "";
      taskStatus.hidden = !message;

      if (taskStatusTimer !== null) {
        window.clearTimeout(taskStatusTimer);
        taskStatusTimer = null;
      }

      if (message) {
        taskStatusTimer = window.setTimeout(() => {
          taskStatusTimer = null;
          taskStatus.textContent = "";
          taskStatus.hidden = true;
        }, 3200);
      }
    }

    function renderTasks() {
      taskList.textContent = "";

      const items = taskState.items;
      const doneCount = items.filter((item) => item.done).length;

      taskMeta.textContent = items.length
        ? "完成 " + doneCount + " / " + items.length
        : "今天还没有任务，先加一件小事吧。";

      taskBadge.textContent = items.length ? doneCount + "/" + items.length : "";
      taskBadge.hidden = items.length === 0;

      items.forEach((item) => {
        const row = createElement("li", "lks-task");
        const label = createElement("label", "lks-task-label");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.className = "lks-task-check";
        check.checked = item.done;
        check.setAttribute(
          "aria-label",
          (item.done ? "取消完成：" : "标记完成：") + item.text
        );
        check.addEventListener("change", () => {
          toggleTask(item.id, check.checked);
        });

        const text = createElement("span", "lks-task-text", item.text);
        if (item.done) {
          text.classList.add("is-done");
        }

        const remove = createElement("button", "lks-task-del", "×");
        remove.type = "button";
        remove.setAttribute("aria-label", "删除任务：" + item.text);
        remove.addEventListener("click", () => {
          removeTask(item.id);
        });

        label.appendChild(check);
        label.appendChild(text);
        row.appendChild(label);
        row.appendChild(remove);
        taskList.appendChild(row);
      });
    }

    function persistTasks() {
      STORAGE_API.saveTasks(taskState).catch((error) => {
        console.warn("[刘看山] 保存任务失败：", error);
        setTaskStatus("保存失败，请稍后重试。");
      });
    }

    function addTask(text) {
      const value = String(text || "").trim();
      if (!value) {
        taskInput.focus();
        return;
      }
      if (!dataReady) {
        setTaskStatus("正在读取本地数据，请稍等一下。");
        return;
      }
      if (taskState.items.length >= STORAGE_API.TASK_LIMIT) {
        setTaskStatus("最多保存 " + STORAGE_API.TASK_LIMIT + " 条任务。");
        return;
      }

      taskState.items.push({
        id: STORAGE_API.createId(),
        text: value.slice(0, STORAGE_API.TASK_TEXT_LIMIT),
        done: false,
      });

      taskInput.value = "";
      persistTasks();
      renderTasks();
      taskInput.focus();
    }

    function toggleTask(id, done) {
      const item = taskState.items.find((entry) => entry.id === id);
      if (!item) {
        return;
      }
      item.done = Boolean(done);
      persistTasks();
      renderTasks();
    }

    function removeTask(id) {
      taskState.items = taskState.items.filter((item) => item.id !== id);
      persistTasks();
      renderTasks();
    }

    function formatTime(totalSeconds) {
      const total = Math.max(0, Math.round(totalSeconds));
      const minutes = Math.floor(total / 60);
      const seconds = total % 60;
      return (
        String(minutes).padStart(2, "0") +
        ":" +
        String(seconds).padStart(2, "0")
      );
    }

    function syncFocusControl(minutes) {
      const value = Number(minutes);
      customInput.value = String(value);

      if (STORAGE_API.FOCUS_MINUTES.includes(value)) {
        focusSelect.value = String(value);
        pomoCustom.hidden = true;
      } else {
        focusSelect.value = "custom";
        pomoCustom.hidden = false;
      }
    }

    function readCustomFocusMinutes() {
      const value = Number(customInput.value);
      if (!Number.isFinite(value)) {
        return null;
      }

      const rounded = Math.round(value);
      if (
        rounded < STORAGE_API.FOCUS_MINUTES_MIN ||
        rounded > STORAGE_API.FOCUS_MINUTES_MAX
      ) {
        return null;
      }
      return rounded;
    }

    function applyFocusMinutes(minutes) {
      if (!dataReady || pomodoro.getSnapshot().status !== "idle") {
        return false;
      }

      const value = Number(minutes);
      if (!Number.isFinite(value)) {
        return false;
      }

      const rounded = Math.round(value);
      if (
        rounded < STORAGE_API.FOCUS_MINUTES_MIN ||
        rounded > STORAGE_API.FOCUS_MINUTES_MAX
      ) {
        pomoStatus.textContent = "请输入 1–120 之间的整数分钟。";
        return false;
      }

      customInput.value = String(rounded);
      pomodoroSettings = { focusMinutes: rounded };
      pomodoro.setFocusMinutes(rounded);
      STORAGE_API.savePomodoroSettings(pomodoroSettings).catch((error) => {
        console.warn("[刘看山] 保存番茄钟设置失败：", error);
        pomoStatus.textContent = "设置保存失败，请稍后重试。";
      });
      return true;
    }

    function applyCustomFocusMinutes() {
      if (!dataReady) {
        pomoStatus.textContent = "正在读取本地数据，请稍等一下。";
        return;
      }
      if (pomodoro.getSnapshot().status !== "idle") {
        return;
      }

      const minutes = readCustomFocusMinutes();
      if (minutes === null) {
        pomoStatus.textContent = "请输入 1–120 之间的整数分钟。";
        customInput.focus();
        return;
      }

      focusSelect.value = "custom";
      pomoCustom.hidden = false;
      applyFocusMinutes(minutes);
    }

    function renderPomodoro(snapshot) {
      if (!snapshot) {
        return;
      }

      const isFocus = snapshot.phase === "focus";
      pomoPhase.textContent = isFocus ? "专注时间" : "休息时间";
      pomoTime.textContent = formatTime(snapshot.remaining);

      if (snapshot.status === "running") {
        pomoStatus.textContent = isFocus
          ? "专注中，保持节奏…"
          : "休息中，放松一下…";
      } else if (snapshot.status === "paused") {
        pomoStatus.textContent = "已暂停，随时可以继续。";
      } else {
        pomoStatus.textContent = isFocus
          ? "准备开始专注。"
          : "准备开始休息。";
      }

      const isIdle = snapshot.status === "idle";
      pomoStart.disabled = !dataReady || snapshot.status === "running";
      pomoPause.disabled = !dataReady || snapshot.status !== "running";
      pomoReset.disabled = !dataReady;
      focusSelect.disabled = !dataReady || !isIdle;
      customInput.disabled = !dataReady || !isIdle;
      customApply.disabled = !dataReady || !isIdle;
      pomoStart.textContent = snapshot.status === "paused" ? "继续" : "开始";
    }

    function handlePomodoroPhaseEnd(finishedPhase) {
      if (finishedPhase === "focus") {
        addMessage("专注结束啦，起来活动一下，休息 5 分钟吧。", "pet");
        flashPetState("note_push", REMINDER_STATE_MS);
      } else {
        addMessage("休息结束，准备好再开始下一轮专注吧。", "pet");
        flashPetState("happy_wave", REMINDER_STATE_MS);
      }
    }

    function showNote(advance) {
      if (advance) {
        noteIndex = (noteIndex + 1) % LOCAL_NOTES.length;
      }

      noteText.textContent = LOCAL_NOTES[noteIndex];
      noteCard.hidden = false;
      noteEmpty.hidden = true;
      noteDismissed = false;
      STATE_API.setPetState("note_push");
    }

    function closeNote() {
      noteCard.hidden = true;
      noteEmpty.hidden = false;
      noteDismissed = true;

      if (STATE_API.getCurrentState() === "note_push") {
        STATE_API.setPetState(getPomodoroVisualState());
      }
    }

    function formatDateLabel(dateKey) {
      const parts = String(dateKey || "").split("-");
      if (parts.length !== 3) {
        return dateKey || "";
      }
      return Number(parts[1]) + "月" + Number(parts[2]) + "日";
    }

    function renderMood() {
      const today = STORAGE_API.getDateKey();
      const isToday = Boolean(
        currentMood && currentMood.date === today && currentMood.mood
      );
      const activeMood = isToday ? currentMood.mood : "";

      moodButtonList.forEach((button) => {
        const isActive = button.dataset.mood === activeMood;
        button.classList.toggle("is-active", isActive);
        button.setAttribute("aria-pressed", isActive ? "true" : "false");
      });

      if (isToday) {
        const option = MOOD_OPTIONS.find((item) => item.key === currentMood.mood);
        moodStatus.textContent = "今天已签到：" + option.label + "。";
      } else if (currentMood && currentMood.date && currentMood.mood) {
        const option = MOOD_OPTIONS.find((item) => item.key === currentMood.mood);
        moodStatus.textContent =
          "上次签到：" +
          formatDateLabel(currentMood.date) +
          " · " +
          option.label +
          "。";
      } else {
        moodStatus.textContent = "今天感觉怎么样？";
      }
    }

    function selectMood(option) {
      if (!dataReady) {
        return;
      }

      currentMood = {
        date: STORAGE_API.getDateKey(),
        mood: option.key,
      };

      STORAGE_API.saveMood(currentMood).catch((error) => {
        console.warn("[刘看山] 保存情绪签到失败：", error);
        moodStatus.textContent = "保存失败，请稍后重试。";
      });

      renderMood();
      STATE_API.setPetState(option.state);
    }

    async function loadStoredData() {
      try {
        const data = await STORAGE_API.loadAll();

        taskState = data.tasks;
        pomodoroSettings = data.pomodoro;
        currentMood = data.mood;

        syncFocusControl(pomodoroSettings.focusMinutes);
        pomodoro.setFocusMinutes(pomodoroSettings.focusMinutes);
        dataReady = true;
        taskInput.disabled = false;
        taskAddButton.disabled = false;
        moodButtonList.forEach((button) => {
          button.disabled = false;
        });

        renderTasks();
        renderMood();
        renderPomodoro(pomodoro.getSnapshot());

        STORAGE_API.recordUsage().catch((error) => {
          console.warn("[刘看山] 记录使用日期失败：", error);
        });
      } catch (error) {
        console.warn("[刘看山] 读取本地数据失败，将使用默认值：", error);
        dataReady = true;
        taskInput.disabled = false;
        taskAddButton.disabled = false;
        moodButtonList.forEach((button) => {
          button.disabled = false;
        });

        renderTasks();
        renderMood();
        renderPomodoro(pomodoro.getSnapshot());
        setTaskStatus("本地数据读取失败，本次修改可能无法保存。");
      }
    }

    const pomodoro = POMODORO_API.createPomodoro({
      focusMinutes: 25,
      onTick: renderPomodoro,
      onPhaseEnd: handlePomodoroPhaseEnd,
    });

    function openPanel() {
      if (isOpen) {
        return;
      }
      isOpen = true;
      panel.classList.add("is-open");
      panel.setAttribute("aria-hidden", "false");
      petButton.setAttribute("aria-expanded", "true");

      const pomoSnapshot = pomodoro.getSnapshot();
      STATE_API.setPetState(
        pomoSnapshot.status === "running"
          ? getPomodoroVisualState()
          : "observing"
      );

      if (!hasGreeted) {
        addMessage(WELCOME_TEXT, "pet");
        hasGreeted = true;
      }

      noteInteraction();
      window.setTimeout(() => {
        if (currentTab === "chat") {
          input.focus();
        } else if (currentTab === "tasks" && !taskInput.disabled) {
          taskInput.focus();
        } else {
          tabButtons[currentTab].focus();
        }
      }, 30);
    }

    function closePanel() {
      isOpen = false;
      panel.classList.remove("is-open");
      panel.setAttribute("aria-hidden", "true");
      petButton.setAttribute("aria-expanded", "false");

      if (pomodoro.getSnapshot().status === "running") {
        STATE_API.setPetState(getPomodoroVisualState());
        return;
      }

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

      const pomodoroSnapshot = pomodoro.getSnapshot();
      const replyContext = {
        pendingTasks: taskState.items.filter((item) => !item.done).length,
        doneTasks: taskState.items.filter((item) => item.done).length,
        totalTasks: taskState.items.length,
        mood:
          currentMood && currentMood.date === STORAGE_API.getDateKey()
            ? currentMood.mood
            : "",
        focusMinutes: pomodoroSnapshot.focusMinutes,
        pomodoroRunning: pomodoroSnapshot.status === "running",
      };
      const reply = getLocalReply(text, replyContext);

      window.setTimeout(() => {
        addMessage(reply, "pet");

        if (!isOpen || STATE_API.getCurrentState() !== "thinking") {
          return;
        }

        STATE_API.setPetState("happy_wave");

        happyTimer = window.setTimeout(() => {
          happyTimer = null;
          if (STATE_API.getCurrentState() === "happy_wave") {
            STATE_API.setPetState(getPomodoroVisualState());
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
        pomodoro.sync();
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

    tabs.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }

      const ids = TAB_DEFINITIONS.map((tab) => tab.id);
      let index = ids.indexOf(currentTab);
      if (index === -1) {
        index = 0;
      }
      index =
        (index + (event.key === "ArrowRight" ? 1 : -1) + ids.length) %
        ids.length;

      switchTab(ids[index]);
      tabButtons[ids[index]].focus();
      event.preventDefault();
    });

    taskForm.addEventListener("submit", (event) => {
      event.preventDefault();
      addTask(taskInput.value);
    });

    focusSelect.addEventListener("change", () => {
      if (focusSelect.value === "custom") {
        pomoCustom.hidden = false;
        customInput.value = String(pomodoro.getSnapshot().focusMinutes);
        pomoStatus.textContent = "输入自定义分钟数，然后点击「应用」。";
        window.setTimeout(() => {
          customInput.focus();
          if (typeof customInput.select === "function") {
            customInput.select();
          }
        }, 0);
        return;
      }

      pomoCustom.hidden = true;
      applyFocusMinutes(Number(focusSelect.value));
    });

    customApply.addEventListener("click", applyCustomFocusMinutes);

    customInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        applyCustomFocusMinutes();
      }
    });

    pomoStart.addEventListener("click", () => {
      if (!dataReady) {
        pomoStatus.textContent = "正在读取本地数据，请稍等一下。";
        return;
      }

      const beforeStart = pomodoro.getSnapshot();
      if (beforeStart.status === "idle" && focusSelect.value === "custom") {
        const minutes = readCustomFocusMinutes();
        if (minutes === null) {
          pomoStatus.textContent = "请输入 1–120 之间的整数分钟。";
          customInput.focus();
          return;
        }

        customInput.value = String(minutes);
        if (minutes !== beforeStart.focusMinutes && !applyFocusMinutes(minutes)) {
          return;
        }
      }

      clearReminderTimer();
      const snapshot = pomodoro.getSnapshot();
      pomodoro.start();
      STATE_API.setPetState(snapshot.phase === "focus" ? "focus" : "rest");
    });

    pomoPause.addEventListener("click", () => {
      pomodoro.pause();
      STATE_API.setPetState("idle");
    });

    pomoReset.addEventListener("click", () => {
      pomodoro.reset();
      STATE_API.setPetState("idle");
      pomoStatus.textContent = "已重置。";
    });

    noteChange.addEventListener("click", () => {
      showNote(true);
    });

    noteClose.addEventListener("click", closeNote);
    noteOpen.addEventListener("click", () => {
      showNote(false);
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
    switchTab("chat");
    loadStoredData();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPet, { once: true });
  } else {
    mountPet();
  }
})();

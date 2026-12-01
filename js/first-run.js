/**
 * 阶段四十四：首次启动模型配置引导。
 *
 * 目标：用户第一次点击桌宠时，如果没有可用的主模型，直接从桌宠面板进入 GLM-4-Flash 配置引导，
 * 不再要求用户先进入知识工作台寻找模型中心。
 *
 * 边界：
 * - 只做“状态判定 + 引导界面 + 调用既有模型 API”，不新写模型管理层。
 * - API Key 只经 `LiuKanshanAgent.saveGlmKey()` 交给本机 Agent Core，不写 chrome.storage、不进 URL、不进日志。
 * - 模型状态以后端真实返回为准，本地只记住“是否已经展示过引导”，避免打扰老用户。
 */
(function () {
  "use strict";

  const SETUP_KEY = "lks_model_setup_v1";
  const DEFAULT_MODEL_ID = "glm";
  const KEY_MIN_LENGTH = 8;
  const STATUS = {
    READY: "ready",
    UNTESTED: "untested",
    FAILED: "failed",
    UNCONFIGURED: "unconfigured",
    OFFLINE: "offline",
    ERROR: "error",
  };

  const memoryStore = {};
  let writeChain = Promise.resolve();

  const state = {
    mounted: false,
    overlay: null,
    hintBar: null,
    panel: null,
    setup: {
      completed: false,
      skippedAt: 0,
      lastCheckedAt: 0,
      lastResult: "unknown",
      lastError: "",
    },
    checking: null,
    lastStatus: null,
    busy: false,
  };

  function hasChromeStorage() {
    return Boolean(
      typeof chrome !== "undefined" &&
        chrome.storage &&
        chrome.storage.local &&
        typeof chrome.storage.local.get === "function" &&
        typeof chrome.storage.local.set === "function"
    );
  }

  function storageGet(keys) {
    if (!hasChromeStorage()) {
      const result = {};
      const list = Array.isArray(keys) ? keys : [keys];
      list.forEach((key) => {
        if (Object.prototype.hasOwnProperty.call(memoryStore, key)) {
          result[key] = memoryStore[key];
        }
      });
      return Promise.resolve(result);
    }
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (result) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve({});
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
      return new Promise((resolve) => {
        chrome.storage.local.set(payload, () => {
          void (chrome.runtime && chrome.runtime.lastError);
          resolve();
        });
      });
    };
    const next = writeChain.then(run, run);
    writeChain = next.catch(() => {});
    return next;
  }

  function api() {
    return typeof window !== "undefined" ? window.LiuKanshanAgent || null : null;
  }

  function createElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object || {}, key);
  }

  function normalizeSetup(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      completed: source.completed === true,
      skippedAt: Number(source.skippedAt) > 0 ? Number(source.skippedAt) : 0,
      lastCheckedAt: Number(source.lastCheckedAt) > 0 ? Number(source.lastCheckedAt) : 0,
      lastResult: typeof source.lastResult === "string" ? source.lastResult.slice(0, 24) : "unknown",
      lastError: typeof source.lastError === "string" ? source.lastError.slice(0, 200) : "",
    };
  }

  async function loadSetup() {
    const data = await storageGet(SETUP_KEY);
    state.setup = normalizeSetup(data && data[SETUP_KEY]);
    return state.setup;
  }

  async function patchSetup(patch) {
    state.setup = Object.assign({}, state.setup, patch, { lastCheckedAt: Date.now() });
    const next = {};
    next[SETUP_KEY] = Object.assign({}, state.setup);
    await storageSet(next);
    return state.setup;
  }

  function pickDefaultModel(models) {
    const list = Array.isArray(models) ? models.filter((item) => item && typeof item.id === "string") : [];
    if (!list.length) return null;
    return (
      list.find((item) => item.isDefault === true) ||
      list.find((item) => item.id === DEFAULT_MODEL_ID) ||
      list.find((item) => item.enabled !== false) ||
      null
    );
  }

  function classifyModels(models) {
    const model = pickDefaultModel(models);
    if (!model) {
      return {
        result: STATUS.UNCONFIGURED,
        model: null,
        message: "还没有可用的主模型。",
      };
    }
    if (model.enabled === false || model.status === "DISABLED") {
      return { result: STATUS.UNCONFIGURED, model, message: "默认模型已被停用。" };
    }
    if (model.apiKeyConfigured !== true) {
      return {
        result: STATUS.UNCONFIGURED,
        model,
        message: "默认模型还没有配置 API Key。",
      };
    }
    if (model.status === "CONNECTED") {
      return { result: STATUS.READY, model, message: "模型已连接。" };
    }
    if (model.status === "FAILED") {
      return {
        result: STATUS.FAILED,
        model,
        message: normalizeErrorMessage(model.lastError || "上次连接测试失败，请检查模型配置后重新测试。"),
      };
    }
    return {
      result: STATUS.UNTESTED,
      model,
      message: "已保存模型配置，但还没有测试连接。",
    };
  }

  function normalizeErrorMessage(message) {
    const text = String(message == null ? "" : message).trim();
    if (!text) return "连接失败，请稍后重试。";
    return text.replace(/(sk-[A-Za-z0-9_-]{6,})/g, "sk-***").slice(0, 200);
  }

  function isCoreOffline(error) {
    const code = String(error && error.code ? error.code : "");
    return (
      code === "AGENT_CORE_OFFLINE" ||
      code === "MODEL_UNAVAILABLE" ||
      code === "NETWORK_ERROR" ||
      code === "TIMEOUT" ||
      code === "AGENT_TIMEOUT" ||
      code === "REQUEST_TIMEOUT"
    );
  }

  /**
   * 读取后端真实模型状态。不做缓存，保证用户配置后立刻生效。
   */
  async function checkStatus() {
    const client = api();
    if (!client || typeof client.listModels !== "function") {
      return {
        result: STATUS.OFFLINE,
        model: null,
        models: [],
        message: "本地 Agent Core 未连接，暂时无法读取模型配置。",
      };
    }
    const response = await client.listModels();
    if (!response || response.ok === false) {
      const error = response && response.error ? response.error : {};
      const result = isCoreOffline(error) ? STATUS.OFFLINE : STATUS.ERROR;
      return {
        result,
        model: null,
        models: [],
        message: isCoreOffline(error)
          ? "本地 Agent Core 未连接，暂时无法读取模型配置。"
          : normalizeErrorMessage(error.message),
        errorCode: error.code || "",
      };
    }
    const data = response.data && typeof response.data === "object" ? response.data : {};
    const models = Array.isArray(data.models) ? data.models : [];
    return Object.assign({ models }, classifyModels(models));
  }

  async function refreshStatus(options = {}) {
    const status = await checkStatus();
    state.lastStatus = status;
    const patch = {
      lastResult: status.result,
      lastError: status.result === STATUS.READY ? "" : status.message || "",
    };
    // 老用户/已连接：静默标记为已完成，不弹引导。
    if (status.result === STATUS.READY) {
      patch.completed = true;
    } else if (options.markCompleted === false) {
      delete patch.completed;
    }
    await patchSetup(patch);
    syncHintBar();
    return status;
  }

  function statusTone(result) {
    if (result === STATUS.READY) return "is-ok";
    if (result === STATUS.UNTESTED) return "is-warn";
    if (result === STATUS.OFFLINE || result === STATUS.ERROR) return "is-error";
    return "is-warn";
  }

  function setOverlayStatus(text, tone) {
    if (!state.overlay) return;
    const box = state.overlay.querySelector("[data-role='status']");
    if (!box) return;
    if (!text) {
      box.hidden = true;
      box.textContent = "";
      box.className = "lks-firstrun-status";
      return;
    }
    box.hidden = false;
    box.textContent = text;
    box.className = "lks-firstrun-status " + (tone || "");
  }

  function setBusy(next) {
    state.busy = Boolean(next);
    if (!state.overlay) return;
    state.overlay.dataset.busy = state.busy ? "true" : "false";
    const save = state.overlay.querySelector("[data-role='save']");
    const skip = state.overlay.querySelector("[data-role='skip']");
    const input = state.overlay.querySelector("[data-role='key']");
    if (save) {
      save.disabled = state.busy;
      save.textContent = state.busy ? "正在测试连接…" : save.dataset.label || "保存并测试";
    }
    if (skip) skip.disabled = state.busy;
    if (input) input.disabled = state.busy;
  }

  function renderForStatus(status) {
    if (!state.overlay) return;
    const overlay = state.overlay;
    const keyRow = overlay.querySelector("[data-role='key-row']");
    const save = overlay.querySelector("[data-role='save']");
    const desc = overlay.querySelector("[data-role='desc']");
    const title = overlay.querySelector("[data-role='title']");
    const result = status ? status.result : STATUS.UNCONFIGURED;
    const model = status && status.model ? status.model : null;

    if (result === STATUS.UNTESTED || result === STATUS.FAILED) {
      if (title) title.textContent = result === STATUS.FAILED ? "模型连接需要处理" : "再测试一次模型连接";
      if (desc) {
        desc.textContent = model
          ? `检测到已保存的 ${model.label || model.id || "GLM"} 配置，${result === STATUS.FAILED ? "上次测试没有成功。" : "但还没有完成连接测试。"}`
          : "";
      }
      if (keyRow) keyRow.hidden = true;
      if (save) {
        save.dataset.label = result === STATUS.FAILED ? "重新测试连接" : "测试连接";
        save.textContent = save.dataset.label;
      }
      setOverlayStatus(status.message || "", statusTone(result));
      return;
    }

    if (title) title.textContent = "先帮刘看山连接 AI 大脑";
    if (desc) {
      desc.textContent = "配置 GLM-4-Flash 后，刘看山就可以与你进行 AI 对话、学习辅导和知识探索。";
    }
    if (keyRow) keyRow.hidden = false;
    if (save) {
      save.dataset.label = "保存并测试";
      save.textContent = "保存并测试";
    }
    setOverlayStatus(
      result === STATUS.OFFLINE
        ? status.message
        : result === STATUS.UNCONFIGURED
        ? "请填写你自己的智谱 GLM API Key，Key 只会保存到本机 Agent Core。"
        : "",
      result === STATUS.OFFLINE ? "is-error" : ""
    );
  }

  function buildOverlay(panel) {
    const overlay = createElement("div", "lks-firstrun");
    overlay.id = "lks-firstrun";
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="lks-firstrun-card" role="dialog" aria-modal="false" aria-labelledby="lks-firstrun-title">
        <div class="lks-firstrun-badge">首次设置</div>
        <h2 class="lks-firstrun-title" id="lks-firstrun-title" data-role="title">先帮刘看山连接 AI 大脑</h2>
        <p class="lks-firstrun-desc" data-role="desc">配置 GLM-4-Flash 后，刘看山就可以与你进行 AI 对话、学习辅导和知识探索。</p>
        <div class="lks-firstrun-keyrow" data-role="key-row">
          <label class="lks-firstrun-field">
            <span>GLM API Key</span>
            <input data-role="key" type="password" maxlength="4096" autocomplete="off" spellcheck="false" placeholder="sk-..." />
          </label>
          <p class="lks-firstrun-note">Key 只发送给本机 Agent Core（127.0.0.1:3210），保存在本地凭证库，不会写入浏览器存储，也不会出现在日志里。</p>
        </div>
        <div class="lks-firstrun-status" data-role="status" hidden></div>
        <div class="lks-firstrun-actions">
          <button class="lks-firstrun-btn is-primary" type="button" data-role="save">保存并测试</button>
          <button class="lks-firstrun-btn" type="button" data-role="skip">稍后配置</button>
        </div>
        <button class="lks-firstrun-link" type="button" data-role="advanced">高级：打开完整模型中心</button>
        <p class="lks-firstrun-foot" data-role="foot">普通聊天使用默认主模型；知乎直答与本地预设仍由 Agent Core 统一调度。</p>
      </div>`;
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) {
        // 点击遮罩不强制关闭，避免误触丢失输入；仅提示可稍后配置。
        setOverlayStatus("可以点“稍后配置”先进入桌面，之后在对话区再次打开配置。", "is-warn");
      }
    });
    overlay.querySelector("[data-role='save']").addEventListener("click", () => {
      submitSetup().catch(() => {});
    });
    overlay.querySelector("[data-role='skip']").addEventListener("click", () => {
      skipSetup().catch(() => {});
    });
    overlay.querySelector("[data-role='advanced']").addEventListener("click", () => {
      closeGuide();
      window.LiuKanshanModelCenter?.open?.();
    });
    overlay.querySelector("[data-role='key']").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submitSetup().catch(() => {});
      }
    });
    panel.appendChild(overlay);
    return overlay;
  }

  function buildHintBar(panel) {
    const bar = createElement("div", "lks-firstrun-hintbar");
    bar.id = "lks-firstrun-hintbar";
    bar.hidden = true;
    bar.innerHTML = `
      <span class="lks-firstrun-hintbar-text">AI 功能暂不可用：还没有可用的主模型。</span>
      <button class="lks-firstrun-hintbar-btn" type="button" data-role="configure">配置模型</button>`;
    bar.querySelector("[data-role='configure']").addEventListener("click", () => {
      openGuide().catch(() => {});
    });
    const anchor = panel.querySelector(".lks-views");
    if (anchor) panel.insertBefore(bar, anchor);
    else panel.appendChild(bar);
    return bar;
  }

  function mount(panel) {
    if (state.mounted || !panel) return;
    state.panel = panel;
    state.overlay = buildOverlay(panel);
    state.hintBar = buildHintBar(panel);
    state.mounted = true;
    // 异步读取本地记忆，不阻塞面板渲染。
    loadSetup()
      .then(() => syncHintBar())
      .catch(() => {});
  }

  function hintCopy(result) {
    if (result === STATUS.UNTESTED) {
      return { text: "模型已配置但还没有测试连接。", label: "测试连接" };
    }
    if (result === STATUS.FAILED) {
      return { text: "上次模型连接测试没有成功。", label: "重新测试" };
    }
    if (result === STATUS.OFFLINE) {
      return { text: "本地 Agent Core 未连接，AI 功能暂不可用。", label: "重试" };
    }
    if (result === STATUS.ERROR) {
      return { text: "模型状态读取失败，AI 功能可能不可用。", label: "重试" };
    }
    return { text: "AI 功能暂不可用：还没有可用的主模型。", label: "配置模型" };
  }

  function syncHintBar() {
    if (!state.hintBar) return;
    const setup = state.setup;
    const result = state.lastStatus ? state.lastStatus.result : setup.lastResult;
    const knownResult = result && result !== "unknown";
    const show = !setup.completed && knownResult && result !== STATUS.READY && !isGuideOpen();
    state.hintBar.hidden = !show;
    if (!show) return;
    const copy = hintCopy(result);
    const textNode = state.hintBar.querySelector(".lks-firstrun-hintbar-text");
    const button = state.hintBar.querySelector("[data-role='configure']");
    if (textNode) textNode.textContent = copy.text;
    if (button) button.textContent = copy.label;
  }

  function focusKeyInput() {
    if (!state.overlay) return;
    const input = state.overlay.querySelector("[data-role='key']");
    if (input && !input.hidden) {
      window.setTimeout(() => {
        try {
          input.focus();
        } catch (error) {
          void error;
        }
      }, 40);
    }
  }

  async function openGuide(preStatus) {
    if (!state.overlay) return;
    const status = preStatus || (await checkStatus());
    state.lastStatus = status;
    renderForStatus(status);
    state.overlay.hidden = false;
    state.overlay.removeAttribute("hidden");
    focusKeyInput();
    return status;
  }

  function closeGuide() {
    if (!state.overlay) return;
    state.overlay.hidden = true;
    setOverlayStatus("", "");
    setBusy(false);
    syncHintBar();
  }

  function isGuideOpen() {
    return Boolean(state.overlay && state.overlay.hidden === false);
  }

  /**
   * 桌宠点击后调用：面板已经打开，这里异步判断是否需要展示首次配置。
   */
  async function ensureBeforeOpen() {
    if (state.checking) return state.checking;
    state.checking = (async () => {
      try {
        const setup = await loadSetup();
        if (setup.completed) {
          // 已完成：轻量复核一次，模型被删除/停用时给出提示条，但不弹引导。
          const status = await refreshStatus({ markCompleted: false });
          if (status.result !== STATUS.READY) {
            state.setup.completed = false;
            await patchSetup({ completed: false });
            if (isGuideOpen() === false) {
              syncHintBar();
            }
          }
          return status;
        }
        const status = await refreshStatus();
        if (status.result === STATUS.READY) {
          closeGuide();
          syncHintBar();
          return status;
        }
        // 已有配置、只差测试：不打断用户，用顶部提示条提供一键测试。
        if (status.result === STATUS.UNTESTED) {
          syncHintBar();
          return status;
        }
        // 用户选择过“稍后配置”：本次进入面板只显示提示条，不自动弹窗。
        if (setup.skippedAt && !isGuideOpen()) {
          syncHintBar();
          return status;
        }
        await openGuide(status);
        return status;
      } finally {
        state.checking = null;
      }
    })();
    return state.checking;
  }

  function mapSaveError(response) {
    const error = response && response.error ? response.error : {};
    const code = String(error.code || "");
    const message = normalizeErrorMessage(error.message);
    if (code === "INVALID_API_KEY" || code === "AUTH_ERROR" || code === "AUTH_FAILED") {
      return message || "API Key 校验失败，请检查 Key 是否正确、是否已过期。";
    }
    if (code === "QUOTA_EXCEEDED" || code === "RATE_LIMITED") {
      return message || "请求被限流或额度不足，请稍后再试。";
    }
    if (isCoreOffline(error)) {
      return "本地 Agent Core 未连接，请先启动本地服务（默认 127.0.0.1:3210）后重试。";
    }
    return message || "保存失败，请稍后重试。";
  }

  async function submitSetup() {
    if (!state.overlay || state.busy) return;
    const client = api();
    if (!client) {
      setOverlayStatus("本地 Agent Core 未连接，请先启动本地服务后重试。", "is-error");
      return;
    }
    const current = state.lastStatus || { result: STATUS.UNCONFIGURED, model: null };
    const input = state.overlay.querySelector("[data-role='key']");
    const key = input ? String(input.value || "").trim() : "";

    // 已保存但未测试 / 测试失败：只重测，不要求重新输入 Key。
    if (current.result === STATUS.UNTESTED || current.result === STATUS.FAILED) {
      setBusy(true);
      setOverlayStatus("正在测试模型连接…", "is-warn");
      try {
        const tested = typeof client.testModel === "function" ? await client.testModel(DEFAULT_MODEL_ID) : null;
        if (tested && tested.ok === false) {
          const status = { result: STATUS.FAILED, model: current.model, message: mapSaveError(tested) };
          state.lastStatus = status;
          await patchSetup({ completed: false, lastResult: status.result, lastError: status.message });
          renderForStatus(status);
          return;
        }
        await finishSuccess();
      } finally {
        setBusy(false);
      }
      return;
    }

    if (key.length < KEY_MIN_LENGTH) {
      setOverlayStatus("请填写有效的 GLM API Key（至少 8 个字符）。", "is-error");
      if (input) input.focus();
      return;
    }
    if (typeof client.saveGlmKey !== "function") {
      setOverlayStatus("当前版本不支持保存模型 Key，请打开完整模型中心配置。", "is-error");
      return;
    }

    setBusy(true);
    setOverlayStatus("正在保存并测试连接…", "is-warn");
    try {
      const saved = await client.saveGlmKey(key);
      if (!saved || saved.ok === false) {
        const status = { result: STATUS.FAILED, model: current.model, message: mapSaveError(saved) };
        state.lastStatus = status;
        await patchSetup({ completed: false, lastResult: status.result, lastError: status.message });
        renderForStatus(status);
        if (input) {
          input.hidden = false;
          input.value = "";
          input.focus();
        }
        setOverlayStatus(status.message, "is-error");
        return;
      }
      if (input) input.value = "";
      if (typeof client.setDefaultModel === "function") {
        try {
          await client.setDefaultModel(DEFAULT_MODEL_ID);
        } catch (error) {
          void error;
        }
      }
      const tested = typeof client.testModel === "function" ? await client.testModel(DEFAULT_MODEL_ID) : null;
      if (tested && tested.ok === false) {
        const status = { result: STATUS.FAILED, model: current.model, message: mapSaveError(tested) };
        state.lastStatus = status;
        renderForStatus(status);
        return;
      }
      await finishSuccess();
    } finally {
      setBusy(false);
    }
  }

  async function finishSuccess() {
    await patchSetup({ completed: true, lastResult: STATUS.READY, lastError: "", skippedAt: 0 });
    state.lastStatus = { result: STATUS.READY, model: null, message: "连接成功。" };
    syncHintBar();
    setOverlayStatus("连接成功！现在可以开始和刘看山聊天了。", "is-ok");
    window.setTimeout(() => {
      closeGuide();
      window.dispatchEvent(new CustomEvent("lks-first-run-completed"));
    }, 700);
  }

  async function skipSetup() {
    await patchSetup({
      completed: false,
      skippedAt: Date.now(),
      lastResult: state.lastStatus ? state.lastStatus.result : STATUS.UNCONFIGURED,
    });
    closeGuide();
    syncHintBar();
    window.dispatchEvent(new CustomEvent("lks-first-run-skipped"));
  }

  function getSetup() {
    return Object.assign({}, state.setup);
  }

  function getLastStatus() {
    return state.lastStatus ? Object.assign({}, state.lastStatus) : null;
  }

  function isCompleted() {
    return state.setup.completed === true;
  }

  async function resetForTesting() {
    state.setup = normalizeSetup(null);
    state.lastStatus = null;
    const next = {};
    next[SETUP_KEY] = state.setup;
    await storageSet(next);
    syncHintBar();
  }

  window.LiuKanshanFirstRun = {
    SETUP_KEY,
    STATUS,
    mount,
    ensureBeforeOpen,
    openGuide,
    closeGuide,
    isGuideOpen,
    checkStatus,
    refreshStatus,
    getSetup,
    getLastStatus,
    isCompleted,
    resetForTesting,
  };
})();
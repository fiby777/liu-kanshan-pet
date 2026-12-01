/**
 * 阶段二十三：桌宠模型管理中心。
 *
 * 只负责界面和本地交互；所有模型配置、凭证和连接测试都由 Agent Core 处理。
 * API Key 只存在于当前表单内存中，提交后立即清空，绝不写入 chrome.storage。
 */
(() => {
  "use strict";

  const STATUS_LABELS = {
    NOT_TESTED: "未测试",
    CONNECTED: "已连接",
    FAILED: "测试失败",
    DISABLED: "已禁用",
    CONFIG_INCOMPLETE: "配置不完整",
  };
  const STATUS_CLASSES = {
    NOT_TESTED: "is-untested",
    CONNECTED: "is-connected",
    FAILED: "is-failed",
    DISABLED: "is-disabled",
    CONFIG_INCOMPLETE: "is-incomplete",
  };
  const CAPABILITIES = [
    ["textChat", "文本"],
    ["streaming", "流式"],
    ["toolCalling", "工具"],
    ["structuredOutput", "JSON"],
  ];
  const PRESET_ORDER = ["deepseek", "qwen", "openai", "custom"];

  let root = null;
  let panel = null;
  let listView = null;
  let editorView = null;
  let listEl = null;
  let defaultEl = null;
  let routingEl = null;
  let listStatusEl = null;
  let credentialBanner = null;
  let addButton = null;
  let editorTitle = null;
  let presetRow = null;
  let presetSelect = null;
  let labelInput = null;
  let providerInput = null;
  let baseUrlInput = null;
  let modelInput = null;
  let keyInput = null;
  let allowLocalInput = null;
  let priorityInput = null;
  let tagInputs = [];
  let editorStatusEl = null;
  let testResultEl = null;
  let testButton = null;
  let saveButton = null;
  let deleteArmedId = "";
  let deleteArmTimer = null;

  let models = [];
  let presets = {};
  let defaultId = "glm";
  let routing = { mode: "default", manualModelId: "", allowFallback: true };
  let routingAvailable = false;
  let credentialStoreAvailable = true;
  let zhihuEl = null;
  let zhihuState = null;
  let zhihuBusy = false;
  let editingId = "";
  let busy = false;
  let initialized = false;

  function createElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function api() {
    return window.LiuKanshanAgent || null;
  }

  function errorMessage(result, fallback) {
    const message = result?.error?.message;
    return typeof message === "string" && message.trim() ? message.trim() : fallback;
  }

  function setListStatus(message, kind = "") {
    if (!listStatusEl) return;
    listStatusEl.textContent = message || "";
    listStatusEl.dataset.kind = kind;
    listStatusEl.hidden = !message;
  }

  function setEditorStatus(message, kind = "") {
    if (!editorStatusEl) return;
    editorStatusEl.textContent = message || "";
    editorStatusEl.dataset.kind = kind;
    editorStatusEl.hidden = !message;
  }

  function setBusy(next) {
    busy = Boolean(next);
    if (root) root.dataset.busy = busy ? "true" : "false";
    if (testButton) testButton.disabled = busy;
    if (saveButton) saveButton.disabled = busy || !credentialStoreAvailable;
  }

  function buildSkeleton() {
    root = createElement("div", "lks-model-center");
    root.id = "lks-model-center";
    root.hidden = true;
    root.innerHTML = `
      <div class="lks-model-head">
        <div class="lks-model-title">模型中心</div>
        <button class="lks-model-close" type="button" data-role="close" aria-label="关闭模型中心">×</button>
      </div>
      <div class="lks-model-banner" id="lks-model-banner" hidden></div>
      <div class="lks-model-listview">
        <div class="lks-model-scroll">
          <div class="lks-model-default" id="lks-model-default"></div>
          <div class="lks-model-routing" id="lks-model-routing" hidden></div>
          <div class="lks-model-status" id="lks-model-list-status" hidden></div>
          <div class="lks-model-list" id="lks-model-list"></div>
          <button class="lks-model-add" id="lks-model-add" type="button">+ 添加模型</button>
          <div class="lks-model-zhihu" id="lks-model-zhihu" hidden></div>
          <p class="lks-model-note">API Key 只交给本机 Agent Core，保存在独立凭证库中；界面和浏览器存储都不会保留明文。</p>
        </div>
      </div>
      <div class="lks-model-editor" id="lks-model-editor" hidden>
        <div class="lks-model-editor-head">
          <button class="lks-model-back" type="button" id="lks-model-back">← 返回</button>
          <span class="lks-model-editor-title" id="lks-model-editor-title">添加模型</span>
        </div>
        <div class="lks-model-scroll">
          <label class="lks-model-field"><span>模型名称</span><input id="lks-model-label" type="text" maxlength="80" placeholder="例如：我的 DeepSeek"></label>
          <label class="lks-model-field" id="lks-model-preset-row"><span>供应商预设</span><select id="lks-model-preset"></select></label>
          <label class="lks-model-field"><span>Provider 标识</span><input id="lks-model-provider" type="text" maxlength="40" placeholder="例如：deepseek"></label>
          <label class="lks-model-field"><span>Base URL</span><input id="lks-model-baseurl" type="url" maxlength="500" placeholder="https://api.example.com/v1"></label>
          <label class="lks-model-field"><span>Model ID</span><input id="lks-model-model" type="text" maxlength="120" placeholder="例如：deepseek-chat"></label>
          <label class="lks-model-field"><span>API Key</span>
            <span class="lks-model-keyrow"><input id="lks-model-key" type="password" maxlength="4096" autocomplete="off" spellcheck="false" placeholder="sk-..."></span>
          </label>
          <details class="lks-model-advanced">
            <summary>高级选项</summary>
            <label class="lks-model-field"><span>API 协议</span><input id="lks-model-protocol" type="text" value="OpenAI-Compatible" readonly></label>
            <label class="lks-model-check"><input id="lks-model-allow-local" type="checkbox"> <span>允许访问本机地址（仅在你明确知道该服务用途时勾选）</span></label>
            <label class="lks-model-field"><span>调度优先级（0–100）</span><input id="lks-model-priority" type="number" min="0" max="100" step="5" placeholder="50"></label>
            <div class="lks-model-field"><span>适用任务（自动模式参考）</span>
              <div class="lks-model-tags">
                <label><input type="checkbox" data-model-tag="chat"> 普通聊天</label>
                <label><input type="checkbox" data-model-tag="knowledge"> 知识问答</label>
                <label><input type="checkbox" data-model-tag="math"> 数学推导</label>
                <label><input type="checkbox" data-model-tag="coding"> 编程开发</label>
                <label><input type="checkbox" data-model-tag="long_text"> 长文本</label>
                <label><input type="checkbox" data-model-tag="reasoning"> 复杂推理</label>
                <label><input type="checkbox" data-model-tag="creative"> 内容创作</label>
                <label><input type="checkbox" data-model-tag="tool"> 工具任务</label>
              </div>
            </div>
          </details>
          <div class="lks-model-hint">当前版本优先支持 OpenAI-Compatible 接口；其他协议不会被假装支持。</div>
          <div class="lks-model-status" id="lks-model-editor-status" hidden></div>
          <div class="lks-model-test-result" id="lks-model-test-result" hidden></div>
          <div class="lks-model-editor-actions">
            <button class="lks-model-btn is-primary" type="button" id="lks-model-test">测试连接</button>
            <button class="lks-model-btn" type="button" id="lks-model-save">保存</button>
            <button class="lks-model-btn is-quiet" type="button" id="lks-model-cancel">取消</button>
          </div>
        </div>
      </div>`;
    listView = root.querySelector(".lks-model-listview");
    editorView = root.querySelector(".lks-model-editor");
    listEl = root.querySelector("#lks-model-list");
    defaultEl = root.querySelector("#lks-model-default");
    routingEl = root.querySelector("#lks-model-routing");
    listStatusEl = root.querySelector("#lks-model-list-status");
    zhihuEl = root.querySelector("#lks-model-zhihu");
    credentialBanner = root.querySelector("#lks-model-banner");
    addButton = root.querySelector("#lks-model-add");
    editorTitle = root.querySelector("#lks-model-editor-title");
    presetRow = root.querySelector("#lks-model-preset-row");
    presetSelect = root.querySelector("#lks-model-preset");
    labelInput = root.querySelector("#lks-model-label");
    providerInput = root.querySelector("#lks-model-provider");
    baseUrlInput = root.querySelector("#lks-model-baseurl");
    modelInput = root.querySelector("#lks-model-model");
    keyInput = root.querySelector("#lks-model-key");
    allowLocalInput = root.querySelector("#lks-model-allow-local");
    priorityInput = root.querySelector("#lks-model-priority");
    tagInputs = Array.from(root.querySelectorAll("[data-model-tag]"));
    editorStatusEl = root.querySelector("#lks-model-editor-status");
    testResultEl = root.querySelector("#lks-model-test-result");
    testButton = root.querySelector("#lks-model-test");
    saveButton = root.querySelector("#lks-model-save");

    root.querySelector('[data-role="close"]').addEventListener("click", close);
    root.querySelector("#lks-model-back").addEventListener("click", closeEditor);
    root.querySelector("#lks-model-cancel").addEventListener("click", closeEditor);
    addButton.addEventListener("click", () => openEditor(null));
    testButton.addEventListener("click", testDraft);
    saveButton.addEventListener("click", saveModel);
    presetSelect.addEventListener("change", applyPreset);
    listEl.addEventListener("click", onListClick);
    routingEl.addEventListener("change", onRoutingChange);
    routingEl.addEventListener("click", onRoutingClick);
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (!editorView.hidden) closeEditor();
        else close();
      }
    });
  }

  function mount(targetPanel) {
    if (initialized || !targetPanel) return;
    panel = targetPanel;
    buildSkeleton();
    panel.appendChild(root);
    initialized = true
    ;
  }

  function open() {
    if (!initialized) return;
    root.hidden = false;
    root.classList.add("is-open");
    setEditorStatus("");
    loadModels()
      .then(() => loadRouting())
      .catch(() => {});
    loadZhihu().catch(() => {});
  }

  function close() {
    if (!initialized) return;
    root.hidden = true;
    root.classList.remove("is-open");
    clearKey();
    setEditorStatus("");
  }

  function clearKey() {
    if (!keyInput) return;
    keyInput.value = "";
    keyInput.type = "password";
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || "未测试";
  }

  function formatTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  function presetsForForm() {
    const result = [];
    for (const key of PRESET_ORDER) {
      const item = presets?.[key];
      if (item) result.push([key, item]);
    }
    return result;
  }

  function fillPresetOptions() {
    if (!presetSelect) return;
    presetSelect.innerHTML = "";
    const placeholder = createElement("option", "", "选择预设（可选）");
    placeholder.value = "";
    presetSelect.appendChild(placeholder);
    for (const [key, item] of presetsForForm()) {
      const option = createElement("option", "", item.label || key);
      option.value = key;
      presetSelect.appendChild(option);
    }
    const glm = createElement("option", "", "智谱 GLM（已内置，无需重复添加）");
    glm.value = "glm";
    glm.disabled = true;
    presetSelect.appendChild(glm);
  }

  function applyPreset() {
    const key = presetSelect.value;
    const item = presets?.[key];
    if (!item) return;
    if (item.provider) providerInput.value = item.provider;
    if (item.baseUrl) baseUrlInput.value = item.baseUrl;
    if (item.model) modelInput.value = item.model;
    if (!labelInput.value.trim()) labelInput.value = item.label || key;
    allowLocalInput.checked = false;
    setEditorStatus("");
  }

  async function loadModels(options = {}) {
    const client = api();
    if (!client || typeof client.listModels !== "function") {
      setListStatus("当前版本没有加载模型管理接口，请重新加载扩展。", "error");
      return;
    }
    if (!options.keepStatus) setListStatus("正在读取模型配置…");
    const result = await client.listModels();
    if (!result.ok) {
      setListStatus(errorMessage(result, "读取模型配置失败，请检查 Agent Core 是否启动。"), "error");
      return;
    }
    const data = result.data || {};
    models = Array.isArray(data.models) ? data.models : [];
    presets = data.presets && typeof data.presets === "object" ? data.presets : {};
    defaultId = typeof data.defaultId === "string" ? data.defaultId : "glm";
    credentialStoreAvailable = data.credentialStoreAvailable !== false;
    fillPresetOptions();
    credentialBanner.hidden = credentialStoreAvailable;
    if (!credentialStoreAvailable) {
      credentialBanner.textContent = "本机安全凭证存储不可用。API Key 不会被保存，也不会降级为明文；请先确认 Windows 凭证存储可用。";
    }
    addButton.disabled = !credentialStoreAvailable;
    if (!options.keepStatus) setListStatus("");
    renderList();
  }

  const MODE_LABELS = { manual: "手动", default: "默认", auto: "自动" };
  const TAG_LABELS = { chat: "聊天", knowledge: "知识", math: "数学", coding: "编程", long_text: "长文", reasoning: "推理", creative: "创作", tool: "工具" };

  async function loadRouting() {
    if (!routingEl) return;
    const client = api();
    if (!client || typeof client.getModelRouting !== "function") {
      routingAvailable = false;
      renderRouting();
      return;
    }
    const result = await client.getModelRouting();
    if (!result.ok) {
      routingAvailable = false;
      renderRouting();
      return;
    }
    const data = result.data || {};
    routing = {
      mode: ["manual", "default", "auto"].includes(data.mode) ? data.mode : "default",
      manualModelId: typeof data.manualModelId === "string" ? data.manualModelId : "",
      allowFallback: data.allowFallback !== false,
    };
    routingAvailable = true;
    renderRouting();
  }

  function routingStatus(message, kind = "") {
    const node = routingEl?.querySelector("#lks-routing-status");
    if (!node) return;
    node.textContent = message || "";
    node.dataset.kind = kind;
    node.hidden = !message;
  }

  function renderRouting() {
    if (!routingEl) return;
    routingEl.hidden = !routingAvailable;
    if (!routingAvailable) {
      routingEl.innerHTML = "";
      return;
    }
    routingEl.innerHTML = "";
    const head = createElement("div", "lks-model-routing-head", "智能调度");
    routingEl.appendChild(head);
    routingEl.appendChild(
      createElement(
        "div",
        "lks-model-routing-hint",
        "默认使用默认模型；手动固定一个模型；自动按任务和已确认能力选择。能力未知不会被当作强项。"
      )
    );

    const grid = createElement("div", "lks-model-routing-grid");
    const modeLabel = createElement("label", "lks-model-routing-field", "调度模式");
    const modeSelect = createElement("select");
    modeSelect.id = "lks-routing-mode";
    for (const mode of ["default", "auto", "manual"]) {
      const option = createElement("option", "", MODE_LABELS[mode]);
      option.value = mode;
      option.selected = routing.mode === mode;
      modeSelect.appendChild(option);
    }
    modeLabel.appendChild(modeSelect);
    grid.appendChild(modeLabel);

    const manualLabel = createElement("label", "lks-model-routing-field", "手动模型");
    const manualSelect = createElement("select");
    manualSelect.id = "lks-routing-manual";
    manualSelect.disabled = routing.mode !== "manual";
    const placeholder = createElement("option", "", "请选择模型");
    placeholder.value = "";
    manualSelect.appendChild(placeholder);
    for (const model of models.filter((item) => item.enabled !== false)) {
      const option = createElement(
        "option",
        "",
        model.label + (model.status === "CONNECTED" ? "" : "（未连接）")
      );
      option.value = model.id;
      option.selected = routing.manualModelId === model.id;
      manualSelect.appendChild(option);
    }
    manualLabel.appendChild(manualSelect);
    grid.appendChild(manualLabel);
    routingEl.appendChild(grid);

    const fallbackLabel = createElement("label", "lks-model-check", "");
    const fallback = createElement("input");
    fallback.type = "checkbox";
    fallback.id = "lks-routing-fallback";
    fallback.checked = routing.allowFallback !== false;
    fallbackLabel.appendChild(fallback);
    fallbackLabel.appendChild(createElement("span", "", "允许多模型降级；关闭后手动模型失败会直接提示，不静默替换"));
    routingEl.appendChild(fallbackLabel);

    const actions = createElement("div", "lks-model-routing-actions");
    const save = createElement("button", "lks-model-btn is-primary", "保存调度设置");
    save.type = "button";
    save.dataset.role = "save-routing";
    actions.appendChild(save);
    routingEl.appendChild(actions);
    const status = createElement("div", "lks-model-status", "");
    status.id = "lks-routing-status";
    status.hidden = true;
    routingEl.appendChild(status);
  }

  function onRoutingChange(event) {
    if (event.target.id === "lks-routing-mode") {
      routing.mode = event.target.value;
      renderRouting();
    } else if (event.target.id === "lks-routing-manual") {
      routing.manualModelId = event.target.value;
    } else if (event.target.id === "lks-routing-fallback") {
      routing.allowFallback = event.target.checked;
    }
  }

  async function onRoutingClick(event) {
    const button = event.target.closest('[data-role="save-routing"]');
    if (!button || busy) return;
    const client = api();
    if (!client || typeof client.saveModelRouting !== "function") {
      routingStatus("当前版本没有加载调度接口，请重新加载扩展。", "error");
      return;
    }
    if (routing.mode === "manual" && !routing.manualModelId) {
      routingStatus("手动模式需要选择一个模型。", "error");
      return;
    }
    button.disabled = true;
    routingStatus("正在保存…");
    const result = await client.saveModelRouting({
      mode: routing.mode,
      manualModelId: routing.manualModelId,
      allowFallback: routing.allowFallback !== false,
    });
    button.disabled = false;
    if (!result.ok) {
      routingStatus("保存失败：" + errorMessage(result, "请检查模型配置。"), "error");
      return;
    }
    await loadRouting();
    routingStatus("调度设置已保存。", "success");
    window.dispatchEvent(new CustomEvent("lks-model-routing-changed"));
  }

  function makeBadge(label, cls) {
    return createElement("span", "lks-model-badge " + (cls || ""), label);
  }

  function makeAction(label, action, id, options = {}) {
    const button = createElement("button", "lks-model-action " + (options.className || ""), label);
    button.type = "button";
    button.dataset.action = action;
    button.dataset.id = id;
    if (options.title) button.title = options.title;
    if (options.disabled) button.disabled = true;
    return button;
  }

  function capabilityText(model) {
    const caps = model.capabilities && typeof model.capabilities === "object" ? model.capabilities : {};
    const parts = CAPABILITIES.map(([key, label]) => {
      const value = caps[key];
      if (value === true || value === "supported") return label + " ✓";
      if (value === false || value === "unsupported") return label + " ✕";
      return label + " ?（未验证）";
    });
    return "能力：" + parts.join(" · ");
  }

  function renderDefaultCard() {
    defaultEl.innerHTML = "";
    const current = models.find((item) => item.id === defaultId) || models[0];
    if (!current) return;
    defaultEl.appendChild(createElement("div", "lks-model-default-label", "当前默认模型"));
    defaultEl.appendChild(createElement("div", "lks-model-default-name", current.label));
    defaultEl.appendChild(createElement("div", "lks-model-default-meta", (current.provider || "custom") + " · " + current.model));
    const row = createElement("div", "lks-model-default-row");
    row.appendChild(makeBadge(statusLabel(current.status), STATUS_CLASSES[current.status]));
    defaultEl.appendChild(row);
  }

  function renderModelCard(model) {
    const card = createElement("div", "lks-model-item");
    if (model.isDefault) card.classList.add("is-default");
    if (model.enabled === false) card.classList.add("is-disabled");
    const head = createElement("div", "lks-model-item-head");
    head.appendChild(createElement("div", "lks-model-item-title", model.label));
    if (model.isDefault) head.appendChild(makeBadge("默认", "is-default"));
    head.appendChild(makeBadge(statusLabel(model.status), STATUS_CLASSES[model.status]));
    card.appendChild(head);
    card.appendChild(createElement("div", "lks-model-meta", (model.provider || "custom") + " · " + model.model));
    const url = createElement("div", "lks-model-url", model.baseUrl || "使用本机 GLM 环境配置");
    url.title = model.baseUrl || "GLM 使用 Agent Core 的环境变量配置";
    card.appendChild(url);
    const key = createElement("div", "lks-model-key-state", model.apiKeyConfigured ? "API Key 已配置" : "API Key 未配置");
    if (!model.apiKeyConfigured) key.classList.add("is-missing");
    card.appendChild(key);
    card.appendChild(createElement("div", "lks-model-caps", capabilityText(model)));
    const tags = Array.isArray(model.tags) ? model.tags : [];
    const routeBits = ["优先级 " + (Number.isFinite(Number(model.priority)) ? model.priority : 50)];
    if (tags.length) routeBits.push("适用 " + tags.map((tag) => TAG_LABELS[tag] || tag).join("、"));
    card.appendChild(createElement("div", "lks-model-route-meta", routeBits.join(" · ")));
    if (model.lastError) card.appendChild(createElement("div", "lks-model-error", String(model.lastError).slice(0, 120)));
    if (model.lastTestedAt) card.appendChild(createElement("div", "lks-model-time", "最近测试 " + formatTime(model.lastTestedAt)));
    const actions = createElement("div", "lks-model-actions");
    actions.appendChild(makeAction("测试", "test", model.id));
    if (!model.builtin) {
      actions.appendChild(makeAction("编辑", "edit", model.id));
      if (!model.isDefault) actions.appendChild(makeAction("设为默认", "default", model.id, { disabled: model.status !== "CONNECTED" }));
      actions.appendChild(makeAction(model.enabled === false ? "启用" : "禁用", "toggle", model.id));
      actions.appendChild(makeAction(deleteArmedId === model.id ? "确认删除" : "删除", "delete", model.id, { className: "is-danger" }));
    } else if (!model.isDefault) {
      actions.appendChild(makeAction("设为默认", "default", model.id));
    }
    card.appendChild(actions);
    return card;
  }

  /**
   * 阶段四十六：知乎直答是可选辅助服务。
   * 它不属于通用模型列表，只在这里单独配置/测试/停用；未配置时不影响 GLM 普通聊天。
   */
  async function loadZhihu() {
    const client = api();
    if (!zhihuEl || !client || typeof client.getZhihuAssistant !== "function") return;
    const result = await client.getZhihuAssistant();
    if (!result?.ok) {
      zhihuEl.hidden = false;
      zhihuEl.innerHTML = `<div class="lks-model-zhihu-head"><span>知乎直答（可选辅助服务）</span></div>
        <div class="lks-model-zhihu-status" data-kind="warn">读取失败：${escapeText(errorMessage(result, "无法连接 Agent Core"))}</div>`;
      return;
    }
    zhihuState = result.data || null;
    renderZhihuCard();
  }

  function escapeText(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function renderZhihuCard() {
    if (!zhihuEl || !zhihuState) return;
    const state = zhihuState;
    const sourceText = state.source === "ui" ? "已保存到本机凭证库" : state.source === "env" ? "来自 .env 配置（兼容）" : "未配置";
    const availability = !state.configured ? "未配置" : state.enabled ? "可用" : "已停用";
    const kind = !state.configured ? "warn" : state.enabled ? "ok" : "muted";
    const last = state.lastTest
      ? ` · 最近测试 ${state.lastTest.ok ? "成功" : "失败"}${state.lastTest.latencyMs != null ? `（${state.lastTest.latencyMs}ms）` : ""}`
      : "";
    zhihuEl.hidden = false;
    zhihuEl.innerHTML = `
      <div class="lks-model-zhihu-head">
        <span class="lks-model-item-title">知乎直答（可选辅助服务）</span>
        <span class="lks-model-zhihu-badge" data-kind="${kind}">${escapeText(availability)}</span>
      </div>
      <p class="lks-model-zhihu-note">可选：未配置时普通聊天仍使用 GLM 主模型；只有需要知乎直答的功能会提示辅助服务不可用。${escapeText(sourceText)}${escapeText(last)}</p>
      <div class="lks-model-field lks-model-zhihu-row">
        <input id="lks-model-zhihu-key" type="password" maxlength="4096" autocomplete="off" spellcheck="false" placeholder="知乎直答 Access Secret（可留空）">
      </div>
      <div class="lks-model-zhihu-actions">
        <button class="lks-model-btn is-primary" type="button" data-zhihu="save"${zhihuBusy ? " disabled" : ""}>保存并测试</button>
        <button class="lks-model-btn" type="button" data-zhihu="test"${zhihuBusy ? " disabled" : ""}>测试连接</button>
        <button class="lks-model-btn is-quiet" type="button" data-zhihu="${state.enabled ? "disable" : "enable"}"${zhihuBusy ? " disabled" : ""}>${state.enabled ? "停用知乎直答" : "启用知乎直答"}</button>
      </div>
      <div class="lks-model-status lks-model-zhihu-result" data-role="zhihu-result" hidden></div>`;
    zhihuEl.querySelectorAll("[data-zhihu]").forEach((button) => {
      button.addEventListener("click", () => onZhihuAction(button.dataset.zhihu));
    });
  }

  function setZhihuResult(message, kind = "") {
    const node = zhihuEl?.querySelector('[data-role="zhihu-result"]');
    if (!node) return;
    node.hidden = !message;
    node.textContent = message || "";
    node.dataset.kind = kind;
  }

  async function onZhihuAction(action) {
    const client = api();
    if (!client || zhihuBusy) return;
    const keyInputEl = zhihuEl?.querySelector("#lks-model-zhihu-key");
    const secret = keyInputEl ? keyInputEl.value.trim() : "";
    if (action === "save" && !secret) {
      setZhihuResult("请先填写知乎直答 Access Secret。", "error");
      return;
    }
    zhihuBusy = true;
    renderZhihuCard();
    setZhihuResult("正在处理…", "");
    let saved = null;
    if (action === "save") {
      saved = await client.saveZhihuAssistant({ accessSecret: secret });
    } else if (action === "disable" || action === "enable") {
      saved = await client.saveZhihuAssistant({ enabled: action === "enable" });
    }
    if (saved && saved.ok === false) {
      zhihuBusy = false;
      renderZhihuCard();
      setZhihuResult(errorMessage(saved, "保存失败"), "error");
      return;
    }
    if (saved?.data) zhihuState = saved.data;
    if (action === "save" || action === "test") {
      const tested = await client.testZhihuAssistant();
      zhihuBusy = false;
      if (tested?.ok && tested.data) {
        const data = tested.data;
        zhihuState = { ...zhihuState, ...(saved?.data || {}), lastTest: data };
        renderZhihuCard();
        setZhihuResult(
          data.ok
            ? `连接成功${data.remaining != null ? ` · 剩余额度 ${data.remaining}` : ""}${data.latencyMs != null ? `（${data.latencyMs}ms）` : ""}`
            : `${data.message || "连接失败"}${data.errorCode ? `（${data.errorCode}）` : ""}`,
          data.ok ? "ok" : "error",
        );
      } else {
        renderZhihuCard();
        setZhihuResult(errorMessage(tested, "连接测试失败"), "error");
      }
      return;
    }
    zhihuBusy = false;
    renderZhihuCard();
    setZhihuResult(action === "disable" ? "已停用：普通聊天继续使用 GLM。" : "已启用。", "ok");
  }

  function renderList() {
    if (!listEl) return;
    defaultEl.innerHTML = "";
    listEl.innerHTML = "";
    renderDefaultCard();
    for (const model of models) listEl.appendChild(renderModelCard(model));
    if (!models.length) listEl.appendChild(createElement("div", "lks-model-empty", "还没有添加模型。点击下方按钮添加一个兼容 OpenAI 的 API。"));
    setBusy(busy);
  }

  function openEditor(model) {
    if (busy) return;
    editingId = model?.id || "";
    editorTitle.textContent = editingId ? "编辑模型" : "添加模型";
    presetRow.hidden = Boolean(editingId);
    presetSelect.value = "";
    labelInput.value = model?.label || "";
    providerInput.value = model?.provider || "custom";
    baseUrlInput.value = model?.baseUrl || "";
    modelInput.value = model?.model || "";
    allowLocalInput.checked = Boolean(model?.allowLocalhost);
    priorityInput.value = Number.isFinite(Number(model?.priority)) ? String(model.priority) : "50";
    const tags = Array.isArray(model?.tags) ? model.tags : [];
    tagInputs.forEach((input) => { input.checked = tags.includes(input.dataset.modelTag); });
    const advanced = editorView.querySelector(".lks-model-advanced");
    if (advanced) advanced.open = Boolean(model?.allowLocalhost);
    clearKey();
    keyInput.placeholder = editingId ? "留空则保留原有密钥" : "sk-...";
    testResultEl.hidden = true;
    testResultEl.textContent = "";
    setEditorStatus("");
    listView.hidden = true;
    editorView.hidden = false;
    if (!editingId) fillPresetOptions();
    window.setTimeout(() => labelInput.focus(), 20);
  }

  function closeEditor() {
    if (busy) return;
    clearKey();
    editingId = "";
    editorView.hidden = true;
    listView.hidden = false;
    setEditorStatus("");
  }

  function readForm() {
    return {
      label: labelInput.value.trim(),
      provider: providerInput.value.trim() || "custom",
      baseUrl: baseUrlInput.value.trim(),
      model: modelInput.value.trim(),
      allowLocalhost: allowLocalInput.checked,
      priority: Number.isFinite(Number(priorityInput.value)) ? Number(priorityInput.value) : 50,
      tags: tagInputs.filter((input) => input.checked).map((input) => input.dataset.modelTag),
      protocol: "openai-chat",
    };
  }

  function validateForm(requireKey) {
    const form = readForm();
    if (!form.label) return "请填写模型名称。";
    if (!form.baseUrl) return "请填写 Base URL。";
    if (!/^https?:\/\//i.test(form.baseUrl)) return "Base URL 必须以 http:// 或 https:// 开头。";
    try {
      const parsed = new URL(form.baseUrl);
      if (parsed.username || parsed.password) return "Base URL 不能包含用户名或密码。";
    } catch {
      return "Base URL 格式不正确。";
    }
    if (!form.model) return "请填写 Model ID。";
    if (requireKey && !keyInput.value.trim()) return "请填写 API Key。";
    if (keyInput.value.trim().length > 4096) return "API Key 过长。";
    return "";
  }

  async function testDraft() {
    if (busy) return;
    if (editingId && !keyInput.value.trim()) {
      setEditorStatus("编辑已有模型时，测试未保存配置需要重新填写 API Key；也可以在列表中直接测试已保存配置。", "error");
      return;
    }
    const problem = validateForm(true);
    if (problem) {
      setEditorStatus(problem, "error");
      return;
    }
    const client = api();
    if (!client || typeof client.testDraft !== "function") {
      setEditorStatus("模型测试接口未加载。", "error");
      return;
    }
    const form = readForm();
    setBusy(true);
    setEditorStatus("正在测试连接…");
    testButton.textContent = "测试中…";
    const result = await client.testDraft({ ...form, apiKey: keyInput.value.trim() });
    testButton.textContent = "测试连接";
    setBusy(false);
    if (!result.ok) {
      setEditorStatus("");
      testResultEl.hidden = false;
      testResultEl.className = "lks-model-test-result is-error";
      testResultEl.textContent = "测试失败：" + errorMessage(result, "无法连接模型服务。");
      return;
    }
    testResultEl.hidden = false;
    testResultEl.className = "lks-model-test-result is-ok";
    const data = result.data || {};
    testResultEl.textContent = "连接成功" + (data.latencyMs ? " · " + data.latencyMs + "ms" : "") + "。保存后请再确认一次连接状态。";
    setEditorStatus("");
  }

  async function saveModel() {
    if (busy) return;
    const client = api();
    if (!client) return;
    const editing = Boolean(editingId);
    const problem = validateForm(!editing ? true : !models.find((item) => item.id === editingId)?.apiKeyConfigured);
    if (problem) {
      setEditorStatus(problem, "error");
      return;
    }
    const form = readForm();
    const key = keyInput.value.trim();
    const generatedId = (form.provider + "-" + Date.now().toString(36).slice(-4))
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 40);
    setBusy(true);
    setEditorStatus("正在保存…");
    const result = editing
      ? await client.updateModel({ id: editingId, ...form, apiKey: key || undefined })
      : await client.createModel({ ...form, id: generatedId, apiKey: key });
    setBusy(false);
    if (!result.ok) {
      setEditorStatus("保存失败：" + errorMessage(result, "请检查配置后重试。"), "error");
      return;
    }
    clearKey();
    editingId = "";
    editorView.hidden = true;
    listView.hidden = false;
    setListStatus("模型配置已保存。请在列表中测试连接后再设为默认。", "success");
    await loadModels({ keepStatus: true });
  }

  function armDelete(id) {
    if (deleteArmedId === id) {
      deleteArmedId = "";
      if (deleteArmTimer) window.clearTimeout(deleteArmTimer);
      return true;
    }
    deleteArmedId = id;
    if (deleteArmTimer) window.clearTimeout(deleteArmTimer);
    deleteArmTimer = window.setTimeout(() => {
      deleteArmedId = "";
      renderList();
    }, 5000);
    renderList();
    return false;
  }

  async function onListClick(event) {
    const button = event.target.closest("button[data-action]");
    if (!button || busy) return;
    const action = button.dataset.action;
    const id = button.dataset.id;
    const model = models.find((item) => item.id === id);
    if (!model) return;
    if (action === "edit") {
      openEditor(model);
      return;
    }
    if (action === "delete" && !armDelete(id)) return;
    const client = api();
    if (!client) return;
    if (action === "test") {
      setListStatus("正在测试 " + model.label + " 的连接…");
      setBusy(true);
      const result = await client.testModel(id);
      setBusy(false);
      if (!result.ok) setListStatus("测试失败：" + errorMessage(result, "连接失败。"), "error");
      else {
        const data = result.data || {};
        setListStatus("连接成功：" + (data.provider || model.provider) + " · " + (data.model || model.model) + (data.latencyMs ? " · " + data.latencyMs + "ms" : ""), "success");
      }
      await loadModels({ keepStatus: true });
      return;
    }
    if (action === "default") {
      const result = await client.setDefaultModel(id);
      if (!result.ok) setListStatus("切换失败：" + errorMessage(result, "无法设为默认模型。"), "error");
      else setListStatus("已切换默认模型为 " + model.label + "。", "success");
      await loadModels({ keepStatus: true });
      return;
    }
    if (action === "toggle") {
      const result = await client.setModelEnabled(id, model.enabled === false);
      if (!result.ok) setListStatus("操作失败：" + errorMessage(result, "无法修改模型状态。"), "error");
      else setListStatus(model.enabled === false ? "模型已启用。" : "模型已禁用。", "success");
      await loadModels({ keepStatus: true });
      return;
    }
    if (action === "delete") {
      const result = await client.deleteModel(id);
      if (!result.ok) setListStatus("删除失败：" + errorMessage(result, "无法删除该模型。"), "error");
      else {
        setListStatus("模型已删除。", "success");
        deleteArmedId = "";
        if (deleteArmTimer) window.clearTimeout(deleteArmTimer);
      }
      await loadModels({ keepStatus: true });
    }
  }

  window.LiuKanshanModelCenter = { mount, open, close };
})();

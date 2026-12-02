/* 阶段三十七：知识探索工作台。只调用本地 Agent Core，不伪造任务或数据。 */
(function () {
  "use strict";
  if (window.LiuKanshanKnowledgeWorkspace) return;

  const ONBOARD_KEY = "lks_workspace_onboarded_v1";
  const ACTIVE_STATUSES = new Set([
    "created", "understanding", "waiting_confirmation", "searching", "analyzing",
    "evaluating", "continuing", "generating_report", "pausing", "resuming",
  ]);
  const state = {
    open: false,
    tab: "home",
    status: null,
    tasks: [],
    agentTasks: [],
    agentLoading: false,
    agentError: "",
    agentTimer: null,
    agentInterval: 0,
    focusTask: null,
    loading: false,
    busy: false,
    error: "",
    pollTimer: null,
    discover: { mode: "search", query: "", items: [], filter: "all", loading: false, error: "" },
    detail: null,
    reportTask: null,
    reportRequestSeq: 0,
    reportViewpointFilter: "all",
    topics: [],
    onboarding: { visible: false, step: 0, key: "", busy: false, error: "" },
    // 阶段四十七：研究事件增量同步状态。
    eventSeq: 0,
    syncBusy: false,
    terminalHandled: "",
  };
  let root = null;
  let shell = null;
  let nav = null;
  let main = null;
  let toast = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function api() { return window.LiuKanshanAgent || null; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function toastMessage(message, tone = "") {
    if (!toast) return;
    toast.textContent = message || "";
    toast.dataset.tone = tone;
    toast.hidden = !message;
    if (message) window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(() => { toast.hidden = true; }, 5000);
  }
  function dateTime(value) {
    const date = new Date(value || 0);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }
  function statusLabel(status, completion) {
    if (status === "completed" && completion === "partial") return "部分完成";
    return ({
      created: "已创建", understanding: "理解问题", waiting_confirmation: "待确认",
      searching: "检索内容", analyzing: "逐篇分析", evaluating: "质量检查", continuing: "继续探索",
      generating_report: "生成报告", completed: "已完成", paused: "已暂停", interrupted: "已中断",
      pausing: "暂停中", resuming: "恢复中",
      cancelled: "已取消", failed: "失败",
    })[status] || status || "等待开始";
  }
  function badge(text, tone) {
    const node = el("span", "lks-ws-badge", text);
    if (tone) node.dataset.tone = tone;
    return node;
  }
  function button(label, action, className = "") {
    const node = el("button", "lks-ws-action " + className, label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }
  function empty(text) { return el("p", "lks-ws-empty", text); }
  function loadStorage(key) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([key], (result) => resolve(result?.[key]));
      } catch (_) {
        resolve(undefined);
      }
    });
  }
  function saveStorage(key, value) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [key]: value }, () => resolve());
      } catch (_) {
        resolve();
      }
    });
  }

  function mount() {
    if (root) return;
    root = el("div", "lks-workspace");
    root.id = "lks-knowledge-workspace";
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "知识探索工作台");

    const backdrop = el("div", "lks-workspace-backdrop");
    backdrop.addEventListener("click", () => module.close());
    root.appendChild(backdrop);

    shell = el("div", "lks-workspace-shell");
    const header = el("header", "lks-ws-header");
    const brand = el("div", "lks-ws-brand");
    brand.appendChild(el("span", "lks-ws-mark", "看"));
    const titles = el("div");
    titles.appendChild(el("strong", "", "刘看山 · 知识探索"));
    titles.appendChild(el("span", "lks-ws-subtitle", "发现 · 理解 · 研究 · 沉淀"));
    brand.appendChild(titles);
    header.appendChild(brand);
    const headerRight = el("div", "lks-ws-header-right");
    const headerStatus = el("span", "lks-ws-header-status", "正在连接");
    headerStatus.id = "lks-ws-header-status";
    headerRight.appendChild(headerStatus);
    const close = el("button", "lks-ws-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "关闭知识探索工作台");
    close.addEventListener("click", () => module.close());
    headerRight.appendChild(close);
    header.appendChild(headerRight);
    shell.appendChild(header);

    nav = el("nav", "lks-ws-nav");
    nav.setAttribute("aria-label", "工作台导航");
    for (const [id, label] of [["home", "工作台"], ["discover", "发现"], ["reports", "报告"], ["agent", "Agent"], ["kb", "知识库"], ["settings", "设置"]]) {
      const btn = el("button", "lks-ws-nav-btn", label);
      btn.type = "button";
      btn.dataset.tab = id;
      btn.addEventListener("click", () => switchTab(id));
      nav.appendChild(btn);
    }
    shell.appendChild(nav);

    main = el("main", "lks-ws-main");
    for (const id of ["home", "discover", "reports", "agent", "kb", "settings"]) {
      const section = el("section", "lks-ws-panel");
      section.dataset.panel = id;
      section.hidden = id !== "home";
      main.appendChild(section);
    }
    shell.appendChild(main);
    toast = el("div", "lks-ws-toast");
    toast.hidden = true;
    shell.appendChild(toast);
    root.appendChild(shell);
    document.body.appendChild(root);

    buildHome();
    buildDiscover();
    buildReports();
    buildAgent();
    buildKB();
    buildSettings();
    buildOnboarding();
    switchTab("home", { skipLoad: true });
    document.addEventListener("keydown", (event) => {
      if (!state.open || event.key !== "Escape") return;
      if (state.onboarding.visible) {
        finishOnboarding(true);
        event.preventDefault();
        return;
      }
      close();
      event.preventDefault();
    });
  }

  function switchTab(tab, options = {}) {
    if (!["home", "discover", "reports", "agent", "kb", "settings"].includes(tab)) return;
    state.tab = tab;
    if (state.agentTimer) { window.clearInterval(state.agentTimer); state.agentTimer = null; }
    for (const btn of nav.querySelectorAll(".lks-ws-nav-btn")) {
      btn.classList.toggle("is-active", btn.dataset.tab === tab);
      btn.setAttribute("aria-current", btn.dataset.tab === tab ? "page" : "false");
    }
    for (const panel of main.querySelectorAll(".lks-ws-panel")) panel.hidden = panel.dataset.panel !== tab;
    if (!options.skipLoad) {
      if (tab === "home") { loadStatus(); loadTasks(); }
      if (tab === "reports") loadTasks();
      if (tab === "agent") loadAgentTasks();
      if (tab === "kb") loadKB();
      if (tab === "settings") loadStatus();
    }
  }

  function buildHome() {
    const panel = main.querySelector('[data-panel="home"]');
    const hero = el("section", "lks-ws-hero");
    hero.appendChild(el("p", "lks-ws-eyebrow", "KNOWLEDGE WORKSPACE"));
    hero.appendChild(el("h2", "", "从一个问题开始，把知乎讨论变成可追溯的研究。"));
    hero.appendChild(el("p", "lks-ws-hero-copy", "刘看山会拆解问题、制定计划、检索来源、逐篇分析并生成报告。所有进度来自真实任务。"));
    panel.appendChild(hero);

    const form = el("section", "lks-ws-start");
    const input = el("textarea", "lks-ws-research-input");
    input.id = "lks-ws-research-input";
    input.rows = 3;
    input.placeholder = "例如：AI Agent 在 2025 年的技术路线和主要争议是什么？";
    form.appendChild(input);
    const row = el("div", "lks-ws-start-row");
    const examples = el("div", "lks-ws-examples");
    for (const example of ["AI Agent 的技术路线与争议", "如何建立可持续的阅读系统", "大模型推理成本为什么下降"]) {
      const chip = button(example, () => { input.value = example; input.focus(); }, "lks-ws-chip");
      examples.appendChild(chip);
    }
    row.appendChild(examples);
    const start = button("开始探索", () => startResearch(input.value), "lks-ws-primary");
    start.id = "lks-ws-start-research";
    row.appendChild(start);
    form.appendChild(row);
    const formStatus = el("p", "lks-ws-form-status", "研究任务会真实写入本地 Agent Core；失败时会保留错误信息。");
    formStatus.id = "lks-ws-form-status";
    form.appendChild(formStatus);
    panel.appendChild(form);

    const active = el("section", "lks-ws-section");
    active.id = "lks-ws-active-section";
    active.hidden = true;
    const activeHead = el("div", "lks-ws-section-head");
    activeHead.appendChild(el("h3", "", "当前研究"));
    activeHead.appendChild(badge("真实执行", "ok"));
    active.appendChild(activeHead);
    active.appendChild(el("div", "lks-ws-active-card")).id = "lks-ws-active-card";
    panel.appendChild(active);

    const recent = el("section", "lks-ws-section");
    const recentHead = el("div", "lks-ws-section-head");
    recentHead.appendChild(el("h3", "", "最近研究"));
    recentHead.appendChild(button("查看全部报告", () => switchTab("reports"), "lks-ws-link"));
    recent.appendChild(recentHead);
    const recentList = el("div", "lks-ws-task-list");
    recentList.id = "lks-ws-recent-list";
    recent.appendChild(recentList);
    panel.appendChild(recent);
  }

  function buildDiscover() {
    const panel = main.querySelector('[data-panel="discover"]');
    const head = el("section", "lks-ws-section");
    const h = el("div", "lks-ws-section-head");
    h.appendChild(el("h3", "", "知识发现"));
    h.appendChild(badge("真实知乎来源", "ok"));
    head.appendChild(h);
    head.appendChild(el("p", "lks-ws-muted", "搜索知乎问题、回答和专栏；摘要与来源会原样标注，不把摘要冒充全文。"));
    const form = el("div", "lks-ws-search");
    const input = el("input", "lks-ws-input");
    input.id = "lks-ws-discover-query";
    input.type = "search";
    input.placeholder = "输入关键词或完整问题";
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); discoverSearch(); }
    });
    form.appendChild(input);
    const search = button("搜索", () => discoverSearch(), "lks-ws-primary");
    search.id = "lks-ws-discover-search";
    form.appendChild(search);
    const hot = button("知乎热榜", () => discoverHot(), "lks-ws-outline");
    hot.id = "lks-ws-discover-hot";
    form.appendChild(hot);
    head.appendChild(form);
    const status = el("p", "lks-ws-muted");
    status.id = "lks-ws-discover-status";
    head.appendChild(status);
    const filters = el("div", "lks-ws-filters");
    for (const [id, label] of [["all", "全部"], ["question", "问题"], ["answer", "回答"], ["article", "文章"]]) {
      const chip = button(label, () => { state.discover.filter = id; renderDiscoverResults(); }, "lks-ws-filter");
      chip.dataset.filter = id;
      filters.appendChild(chip);
    }
    head.appendChild(filters);
    panel.appendChild(head);

    const results = el("section", "lks-ws-section");
    const resultHead = el("div", "lks-ws-section-head");
    resultHead.appendChild(el("h3", "", "结果"));
    resultHead.appendChild(el("span", "lks-ws-muted", "点击卡片查看可核对的详情"));
    results.appendChild(resultHead);
    const list = el("div", "lks-ws-result-list");
    list.id = "lks-ws-discover-results";
    results.appendChild(list);
    panel.appendChild(results);
    const detail = el("section", "lks-ws-detail");
    detail.id = "lks-ws-discover-detail";
    detail.hidden = true;
    panel.appendChild(detail);
  }

  function buildReports() {
    const panel = main.querySelector('[data-panel="reports"]');
    const head = el("section", "lks-ws-section-head");
    head.appendChild(el("h3", "", "研究报告"));
    head.appendChild(badge("来自真实研究任务", "ok"));
    panel.appendChild(head);
    const list = el("div", "lks-ws-report-list");
    list.id = "lks-ws-report-list";
    panel.appendChild(list);
    const detail = el("section", "lks-ws-report-detail");
    detail.id = "lks-ws-report-detail";
    detail.hidden = true;
    panel.appendChild(detail);
  }

  function agentStatusLabel(status) {
    return ({
      queued: "排队中", understanding: "理解目标", planning: "制定计划",
      awaiting_confirmation: "等待确认", running: "执行中", waiting_tool: "执行工具", observing: "观察结果",
      verifying: "验证结果", retrying: "重试中", paused: "已暂停",
      completed: "已完成", partial: "部分完成", failed: "失败",
      cancelled: "已取消", interrupted: "已中断",
    })[status] || status || "未知";
  }
  function agentStatusTone(status) {
    if (status === "completed") return "ok";
    if (status === "partial" || status === "interrupted") return "warn";
    if (status === "failed") return "danger";
    return "";
  }

  function buildAgent() {
    const panel = main.querySelector('[data-panel="agent"]');
    const head = el("div", "lks-ws-section-head");
    head.appendChild(el("h3", "", "Agent 任务"));
    head.appendChild(button("刷新", () => loadAgentTasks(), "lks-ws-link"));
    panel.appendChild(head);
    panel.appendChild(el("p", "lks-ws-muted", "这里显示 Agent Core 的真实执行任务；进度、工具和验证状态均来自后端，不使用前端伪造百分比。"));
    const status = el("p", "lks-ws-status");
    status.id = "lks-ws-agent-status";
    panel.appendChild(status);
    const list = el("div", "lks-ws-agent-list");
    list.id = "lks-ws-agent-list";
    panel.appendChild(list);
  }

  async function loadAgentTasks() {
    const agent = api();
    const list = document.getElementById("lks-ws-agent-list");
    const status = document.getElementById("lks-ws-agent-status");
    if (!agent || typeof agent.listAgentTasks !== "function") {
      if (status) status.textContent = "当前扩展版本不支持 Agent 任务列表。";
      return;
    }
    state.agentLoading = true;
    if (status) status.textContent = "正在读取真实任务…";
    const result = await agent.listAgentTasks();
    state.agentLoading = false;
    if (!result?.ok) {
      state.agentError = result?.error?.message || "读取 Agent 任务失败。";
      if (status) status.textContent = state.agentError;
      if (list) { clear(list); list.appendChild(empty("暂时无法读取 Agent 任务。")); }
      return;
    }
    state.agentError = "";
    state.agentTasks = result.tasks || [];
    if (status) status.textContent = state.agentTasks.length ? `共 ${state.agentTasks.length} 个任务` : "还没有 Agent 任务。";
    renderAgentTasks();
    const active = state.agentTasks.some((task) => !["completed", "partial", "failed", "cancelled", "interrupted"].includes(task.status));
    const interval = active ? 2500 : 8000;
    if (state.tab === "agent" && state.agentTimer && state.agentInterval !== interval) {
      window.clearInterval(state.agentTimer);
      state.agentTimer = null;
    }
    if (state.tab === "agent" && !state.agentTimer) {
      state.agentInterval = interval;
      state.agentTimer = window.setInterval(() => {
        if (state.tab !== "agent" || document.hidden) return;
        loadAgentTasks();
      }, interval);
    }
  }

  function renderAgentTasks() {
    const list = document.getElementById("lks-ws-agent-list");
    if (!list) return;
    clear(list);
    if (!state.agentTasks.length) {
      list.appendChild(empty("还没有 Agent 任务。可以在聊天或工作台发起任务。"));
      return;
    }
    for (const task of state.agentTasks) {
      const card = el("article", "lks-ws-agent-task");
      card.dataset.status = task.status;
      const top = el("div", "lks-ws-agent-top");
      const title = el("strong", "", task.goal || "未命名任务");
      top.appendChild(title);
      top.appendChild(badge(agentStatusLabel(task.status), agentStatusTone(task.status)));
      card.appendChild(top);
      const meta = el("p", "lks-ws-agent-meta");
      const steps = Array.isArray(task.steps) ? task.steps : [];
      const done = steps.filter((step) => step.status === "completed").length;
      meta.textContent = `${dateTime(task.updated_at || task.created_at)} · 步骤 ${done}/${steps.length} · 工具调用 ${task.tool_calls ?? 0}`;
      card.appendChild(meta);
      if (task.error?.message) card.appendChild(el("p", "lks-ws-agent-error", task.error.message));
      if (task.status === "awaiting_confirmation" && task.reply) card.appendChild(el("p", "lks-ws-agent-note", task.reply));
      if (steps.length) {
        const detail = el("details", "lks-ws-agent-steps");
        detail.appendChild(el("summary", "", "执行步骤"));
        for (const step of steps) {
          const row = el("div", "lks-ws-agent-step");
          row.dataset.status = step.status;
          const mark = step.status === "completed" ? "✓" : step.status === "failed" ? "×" : step.status === "ready" ? "○" : step.status === "blocked" ? "⊘" : "·";
          row.appendChild(el("span", "", `${mark} ${step.title || step.description || step.tool || "步骤"} · ${statusLabel(step.status)}`));
          if (step.tool) row.appendChild(el("code", "", step.tool));
          if (Array.isArray(step.depends_on) && step.depends_on.length) row.appendChild(el("small", "", `依赖 ${step.depends_on.join("、")}`));
          if (step.blocked_reason) row.appendChild(el("small", "", step.blocked_reason));
          if (step.error?.message) row.appendChild(el("small", "", step.error.message));
          detail.appendChild(row);
        }
        card.appendChild(detail);
      }
      const actions = el("div", "lks-ws-agent-actions");
      const addAction = (label, action, className = "") => {
        const btn = button(label, async () => {
          btn.disabled = true;
          const result = await api().controlAgentTask(task.id, action);
          btn.disabled = false;
          if (!result?.ok) return toastMessage(result?.error?.message || "操作失败。", "warn");
          toastMessage("任务状态已更新。", "ok");
          loadAgentTasks();
        }, className);
        actions.appendChild(btn);
      };
      if (["queued", "understanding", "planning", "running", "waiting_tool", "observing", "verifying", "retrying"].includes(task.status)) addAction("暂停", "pause");
      if (task.status === "paused") addAction("继续", "resume");
      if (["failed", "partial", "cancelled", "interrupted"].includes(task.status)) addAction("重试", "retry");
      if (!["completed", "failed", "cancelled", "interrupted"].includes(task.status)) addAction("取消", "cancel", "lks-ws-danger");
      if (actions.childNodes.length) card.appendChild(actions);
      list.appendChild(card);
    }
  }

  function buildKB() {
    const panel = main.querySelector('[data-panel="kb"]');
    const head = el("section", "lks-ws-section-head");
    head.appendChild(el("h3", "", "个人知识空间"));
    head.appendChild(badge("阶段三十五知识库", "ok"));
    panel.appendChild(head);
    panel.appendChild(el("p", "lks-ws-muted", "知识资产保存在本地 Agent Core；长期记忆与知识库分开存放。"));
    const stats = el("div", "lks-ws-stats");
    stats.id = "lks-ws-kb-stats";
    panel.appendChild(stats);
    const actions = el("div", "lks-ws-actions");
    actions.appendChild(button("打开完整知识空间", () => window.LiuKanshanKnowledgeSpace?.open?.(), "lks-ws-primary"));
    actions.appendChild(button("打开知识理解", () => window.LiuKanshanKnowledge?.open?.(), "lks-ws-outline"));
    panel.appendChild(actions);
    const recent = el("div", "lks-ws-kb-recent");
    recent.id = "lks-ws-kb-recent";
    panel.appendChild(recent);
  }

  function buildSettings() {
    const panel = main.querySelector('[data-panel="settings"]');
    const head = el("section", "lks-ws-section-head");
    head.appendChild(el("h3", "", "设置与安全"));
    head.appendChild(badge("本地服务", "ok"));
    panel.appendChild(head);

    const statusCard = el("div", "lks-ws-settings-card");
    statusCard.id = "lks-ws-settings-status";
    panel.appendChild(statusCard);

    const keyCard = el("section", "lks-ws-settings-card");
    keyCard.appendChild(el("h4", "", "GLM API Key"));
    keyCard.appendChild(el("p", "lks-ws-muted", "Key 只提交给本机 Agent Core，用 Windows DPAPI 加密保存；验证失败不会覆盖旧 Key。"));
    const keyRow = el("div", "lks-ws-inline");
    const keyInput = el("input", "lks-ws-input");
    keyInput.id = "lks-ws-glm-key";
    keyInput.type = "password";
    keyInput.autocomplete = "new-password";
    keyInput.placeholder = "输入新的 GLM API Key";
    keyRow.appendChild(keyInput);
    const saveKey = button("验证并保存", () => saveGlmKey(keyInput), "lks-ws-primary");
    saveKey.id = "lks-ws-glm-save";
    keyRow.appendChild(saveKey);
    keyCard.appendChild(keyRow);
    const keyActions = el("div", "lks-ws-actions");
    keyActions.appendChild(button("打开模型中心", () => window.LiuKanshanModelCenter?.open?.(), "lks-ws-outline"));
    keyActions.appendChild(button("删除本机 GLM Key", async () => {
      if (!window.confirm("删除后如果没有 .env 中的 GLM_API_KEY，聊天和研究将不可用。确认删除？")) return;
      const result = await api()?.deleteGlmKey?.();
      if (result?.ok === false) return toastMessage(result.error?.message || "删除失败。", "warn");
      keyInput.value = "";
      toastMessage("已删除本机 GLM Key。");
      loadStatus();
    }, "lks-ws-danger"));
    keyCard.appendChild(keyActions);
    panel.appendChild(keyCard);

    const more = el("section", "lks-ws-settings-card");
    more.appendChild(el("h4", "", "配置与数据"));
    more.appendChild(el("p", "lks-ws-muted", "模型、路由、密钥状态与加密备份由既有安全模块管理。"));
    const moreActions = el("div", "lks-ws-actions");
    moreActions.appendChild(button("重新运行配置向导", () => openOnboarding(0, true), "lks-ws-outline"));
    moreActions.appendChild(button("数据与安全", () => window.LiuKanshanSecurityCenter?.open?.(), "lks-ws-outline"));
    more.appendChild(moreActions);
    panel.appendChild(more);
  }

  function buildOnboarding() {
    const layer = el("div", "lks-ws-onboarding");
    layer.id = "lks-ws-onboarding";
    layer.hidden = true;
    const card = el("div", "lks-ws-onboarding-card");
    card.id = "lks-ws-onboarding-card";
    layer.appendChild(card);
    shell.appendChild(layer);
  }

  function renderOnboarding() {
    const layer = root.querySelector("#lks-ws-onboarding");
    const card = root.querySelector("#lks-ws-onboarding-card");
    if (!layer || !card) return;
    layer.hidden = !state.onboarding.visible;
    if (!state.onboarding.visible) return;
    clear(card);
    const step = state.onboarding.step;
    card.appendChild(el("p", "lks-ws-eyebrow", "首次使用"));
    card.appendChild(el("h2", "", step === 0 ? "认识刘看山" : step === 1 ? "配置模型" : step === 2 ? "知乎能力" : "准备就绪"));
    if (step === 0) {
      card.appendChild(el("p", "lks-ws-onboarding-copy", "刘看山是一个本地 AI 知识探索伙伴：可以陪你聊天、管理学习，也能在知乎上做可追溯的研究。"));
      card.appendChild(el("p", "lks-ws-muted", "你的模型 Key、知识库和研究数据都保存在本机；不会上传到第三方服务器。"));
      const startConfig = button("开始配置", () => { state.onboarding.step = 1; renderOnboarding(); }, "lks-ws-primary");
      startConfig.id = "lks-ws-onboard-start";
      card.appendChild(startConfig);
      const skip = button("跳过，稍后配置", () => finishOnboarding(true), "lks-ws-link");
      skip.id = "lks-ws-onboard-skip";
      card.appendChild(skip);
      return;
    }
    if (step === 1) {
      const status = state.status?.model;
      card.appendChild(el("p", "lks-ws-onboarding-copy", status?.configured ? `当前模型：${status.label || "智谱 GLM"}（${status.model || "glm"}）已配置。` : "当前还没有可用的模型 Key。请填写智谱 GLM 的 API Key，验证成功后才会保存。"));
      const input = el("input", "lks-ws-input");
      input.id = "lks-ws-onboard-key";
      input.type = "password";
      input.autocomplete = "new-password";
      input.placeholder = "GLM API Key";
      input.value = state.onboarding.key || "";
      input.addEventListener("input", () => { state.onboarding.key = input.value; });
      card.appendChild(input);
      if (state.onboarding.error) card.appendChild(el("p", "lks-ws-error", state.onboarding.error));
      const actions = el("div", "lks-ws-actions");
      actions.appendChild(button(state.onboarding.busy ? "正在验证…" : "验证并保存", async () => {
        const key = state.onboarding.key.trim();
        if (key.length < 8) { state.onboarding.error = "请填写有效的 API Key。"; renderOnboarding(); return; }
        state.onboarding.busy = true;
        state.onboarding.error = "";
        renderOnboarding();
        const result = await api()?.saveGlmKey?.(key);
        state.onboarding.busy = false;
        if (result?.ok === false) {
          state.onboarding.error = result.error?.message || "验证失败，原配置未被修改。";
          renderOnboarding();
          return;
        }
        state.onboarding.key = "";
        state.onboarding.step = 2;
        await loadStatus();
        renderOnboarding();
      }, "lks-ws-primary"));
      const skipModel = button("跳过模型配置", () => { state.onboarding.step = 2; state.onboarding.error = ""; renderOnboarding(); }, "lks-ws-link");
      skipModel.id = "lks-ws-onboard-skip-model";
      actions.appendChild(skipModel);
      card.appendChild(actions);
      return;
    }
    if (step === 2) {
      card.appendChild(el("p", "lks-ws-onboarding-copy", "知乎搜索和热榜由本机知乎 CLI 提供，不需要额外的 API Key。"));
      card.appendChild(el("p", "lks-ws-muted", "如果当前环境没有登录或网络受限，知乎能力会显示失败，不影响聊天与知识库。"));
      const continueBtn = button("继续", () => { state.onboarding.step = 3; renderOnboarding(); }, "lks-ws-primary");
      continueBtn.id = "lks-ws-onboard-continue";
      card.appendChild(continueBtn);
      return;
    }
    card.appendChild(el("p", "lks-ws-onboarding-copy", "配置完成。你可以从工作台发起研究、发现知乎内容，并把成果保存到知识库。"));
    const finishBtn = button("进入工作台", () => finishOnboarding(false), "lks-ws-primary");
    finishBtn.id = "lks-ws-onboard-finish";
    card.appendChild(finishBtn);
  }

  async function finishOnboarding(skipped) {
    await saveStorage(ONBOARD_KEY, true);
    state.onboarding.visible = false;
    renderOnboarding();
    switchTab("home");
    if (skipped) toastMessage("已跳过配置；可以随时在设置中重新运行向导。");
  }

  function openOnboarding(step = 0, force = false) {
    state.onboarding.visible = true;
    state.onboarding.step = step;
    state.onboarding.error = "";
    if (force) state.onboarding.key = "";
    renderOnboarding();
  }

  async function maybeOnboarding() {
    const done = await loadStorage(ONBOARD_KEY);
    if (!done) openOnboarding(0);
  }

  async function loadStatus() {
    const result = await api()?.getWorkspaceStatus?.();
    if (result?.ok === false) {
      state.error = result.error?.message || "无法连接 Agent Core。";
      toastMessage(state.error, "warn");
      renderHeaderStatus();
      return;
    }
    state.status = result?.data || null;
    void loadHealth();
    renderHeaderStatus();
    renderSettingsStatus();
    renderKBStats();
    if (state.onboarding.visible) renderOnboarding();
  }

  function renderHeaderStatus() {
    const node = root.querySelector("#lks-ws-header-status");
    if (!node) return;
    const configured = state.status?.model?.configured;
    const health = state.health || null;
    // 阶段四十二：已连接 ≠ 模型可用，按分层状态给出可操作提示。
    let text = configured ? "Agent Core 已连接" : "模型未配置";
    let tone = configured ? "ok" : "warn";
    if (health) {
      if (health.provider?.cooling) {
        const seconds = Math.round((health.provider.cooldownRemainingMs || 0) / 1000);
        text = `模型冷却中（约 ${seconds}s）`;
        tone = "warn";
      } else if (health.modelConfig && health.modelConfig.configured === false) {
        text = "已连接 · 模型未配置";
        tone = "warn";
      } else if (health.modelConfig?.configured && health.connectionTest?.status === "NOT_TESTED") {
        text = "已连接 · 模型未测试";
        tone = "warn";
      } else if (health.modelConfig?.configured) {
        text = "Agent Core 已连接 · 模型就绪";
        tone = "ok";
      }
    }
    node.textContent = text;
    node.dataset.tone = tone;
    node.title = health
      ? "模型调用失败时请检查模型配置或网络；可在设置页重新测试连接。"
      : "";
  }

  async function loadHealth() {
    try {
      const result = await api()?.checkHealth?.();
      state.health = result?.ok === true ? result.data : null;
    } catch {
      state.health = null;
    }
    renderHeaderStatus();
  }

  function renderSettingsStatus() {
    const box = root.querySelector("#lks-ws-settings-status");
    if (!box) return;
    clear(box);
    const model = state.status?.model;
    if (!model) { box.appendChild(el("p", "lks-ws-muted", "Agent Core 未连接。")); return; }
    const grid = el("div", "lks-ws-status-grid");
    for (const [label, value, tone] of [
      ["默认模型", `${model.label || "智谱 GLM"} · ${model.model || "glm"}`, model.configured ? "ok" : "warn"],
      ["模型 Key", model.configured ? "已配置（脱敏）" : "未配置", model.configured ? "ok" : "warn"],
      ["安全凭证", model.credentialStoreAvailable ? "DPAPI 可用" : "不可用", model.credentialStoreAvailable ? "ok" : "warn"],
      ["知乎能力", state.status?.zhihu?.available ? "本机 CLI 可用" : "不可用", state.status?.zhihu?.available ? "ok" : "warn"],
    ]) {
      const item = el("div", "lks-ws-status-item");
      item.appendChild(el("span", "lks-ws-muted", label));
      item.appendChild(badge(value, tone));
      grid.appendChild(item);
    }
    box.appendChild(grid);
  }

  async function saveGlmKey(input) {
    const key = String(input.value || "").trim();
    if (key.length < 8) return toastMessage("请填写有效的 GLM API Key。", "warn");
    toastMessage("正在验证 GLM Key…");
    const result = await api()?.saveGlmKey?.(key);
    if (result?.ok === false) return toastMessage(result.error?.message || "验证失败，原配置未修改。", "warn");
    input.value = "";
    toastMessage("GLM Key 已验证并安全保存。");
    await loadStatus();
  }

  async function loadTasks() {
    const result = await api()?.listResearch?.();
    if (result?.ok === false) return;
    const payload = result?.data || {};
    const previousFocusId = state.focusTask?.taskId || "";
    state.tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
    const knownFocus = state.tasks.find((task) => task.taskId === previousFocusId);
    if (knownFocus) state.focusTask = knownFocus;
    else if ((!state.focusTask || !previousFocusId) && state.tasks.length) state.focusTask = state.tasks[0];
    renderRecentTasks();
    renderReports();
    if (state.tab === "home") renderActiveTask();
    if (state.focusTask?.taskId) {
      const fresh = await api()?.getResearch?.({ taskId: state.focusTask.taskId });
      if (fresh?.ok !== false) {
        state.focusTask = fresh?.data?.task || fresh?.data || state.focusTask;
        renderRecentTasks();
        renderReports();
        if (state.tab === "home") renderActiveTask();
      }
    }
  }

  async function loadKB() {
    const result = await api()?.kbRequest?.("/kb/stats");
    if (result) {
      state.kbStats = result;
      renderKBStats(result);
    }
    const assets = await api()?.kbRequest?.("/kb/assets?limit=6");
    if (assets) {
      const box = root.querySelector("#lks-ws-kb-recent");
      clear(box);
      const list = assets.assets || assets.items || [];
      if (!list.length) box.appendChild(empty("还没有知识资产。先保存一条搜索结果或研究报告。"));
      for (const asset of list.slice(0, 6)) {
        const item = el("button", "lks-ws-kb-item");
        item.type = "button";
        item.appendChild(el("strong", "", asset.title || "未命名知识"));
        item.appendChild(el("span", "lks-ws-muted", asset.type || "note"));
        item.addEventListener("click", () => window.LiuKanshanKnowledgeSpace?.open?.());
        box.appendChild(item);
      }
    }
  }

  function renderKBStats(stats = state.kbStats) {
    const box = root.querySelector("#lks-ws-kb-stats");
    if (!box || !stats) return;
    clear(box);
    for (const [label, value] of [
      ["知识资产", stats.assets || 0], ["专题", stats.topics || 0], ["标签", stats.tags || 0], ["关系", stats.relations || 0],
    ]) {
      const item = el("div", "lks-ws-stat");
      item.appendChild(el("strong", "", value));
      item.appendChild(el("span", "", label));
      box.appendChild(item);
    }
  }

  function renderRecentTasks() {
    const list = root.querySelector("#lks-ws-recent-list");
    if (!list) return;
    clear(list);
    const recent = state.tasks.slice(0, 4);
    if (!recent.length) {
      list.appendChild(empty("还没有研究任务。输入一个问题开始第一次探索。"));
      return;
    }
    for (const task of recent) {
      const row = el("button", "lks-ws-task-row");
      row.type = "button";
      row.appendChild(el("strong", "", task.query || task.title || task.originalQuery || "未命名研究"));
      const meta = el("span", "lks-ws-muted");
      meta.textContent = `${statusLabel(task.status, task.completion)} · ${dateTime(task.updatedAt || task.createdAt)}`;
      row.appendChild(meta);
      row.addEventListener("click", () => openTask(task));
      list.appendChild(row);
    }
  }

  function stepTone(status) {
    if (status === "completed") return "ok";
    if (status === "failed") return "warn";
    if (status === "running" || status === "in_progress") return "active";
    return "";
  }

  function renderActiveTask() {
    const section = root.querySelector("#lks-ws-active-section");
    const card = root.querySelector("#lks-ws-active-card");
    if (!section || !card) return;
    clear(card);
    const task = state.focusTask;
    if (!task) { section.hidden = true; return; }
    section.hidden = false;
    const head = el("div", "lks-ws-active-head");
    head.appendChild(el("h4", "", task.query || task.title || task.originalQuery || "当前研究"));
    head.appendChild(badge(statusLabel(task.status, task.completion), task.status === "failed" ? "warn" : task.status === "completed" ? "ok" : ""));
    card.appendChild(head);
    const meta = el("p", "lks-ws-muted", `任务 ${task.taskId || ""} · 工具 ${task.toolCalls || 0} 次`);
    card.appendChild(meta);
    const steps = Array.isArray(task.steps) ? task.steps : (Array.isArray(task.explorationPlan) ? task.explorationPlan : []);
    if (!steps.length) card.appendChild(el("p", "lks-ws-muted", "等待 Agent 生成执行计划…"));
    const timeline = el("ol", "lks-ws-timeline");
    for (const step of steps.slice(0, 12)) {
      const item = el("li", "lks-ws-timeline-item");
      item.dataset.tone = stepTone(step.status);
      item.appendChild(el("span", "lks-ws-dot"));
      const body = el("div");
      body.appendChild(el("strong", "", step.title || step.tool || "步骤"));
      body.appendChild(el("span", "lks-ws-muted", `${step.tool || "整理"} · ${statusLabel(step.status)}`));
      item.appendChild(body);
      timeline.appendChild(item);
    }
    card.appendChild(timeline);
    if (task.report) {
      const openReportButton = button("查看研究报告", () => openTask(task), "lks-ws-primary");
      openReportButton.id = "lks-ws-open-report";
      card.appendChild(openReportButton);
    }
    if (ACTIVE_STATUSES.has(task.status)) {
      const actions = el("div", "lks-ws-actions");
      actions.appendChild(button(task.status === "pausing" ? "暂停中…" : "暂停", async (event) => {
        const node = event.currentTarget;
        if (node.disabled) return;
        node.disabled = true;
        node.textContent = "暂停中…";
        const result = await api()?.pauseResearch?.({ taskId: task.taskId });
        if (result?.ok === false) {
          node.disabled = false;
          node.textContent = "暂停";
          return toastMessage(result.error?.message || "暂停失败。", "warn");
        }
        const paused = result?.data?.task || result?.data;
        if (paused?.status) { task.status = paused.status; task.pausedAt = paused.pausedAt || task.pausedAt; }
        toastMessage("研究任务已暂停。正在等待当前步骤安全结束。");
        refreshTask(task.taskId);
      }, "lks-ws-outline"));
      actions.appendChild(button("取消研究", async () => {
        if (!window.confirm("取消后当前任务会停止，但不会删除知识库资产。确认取消？")) return;
        const result = await api()?.cancelResearch?.({ taskId: task.taskId });
        if (result?.ok === false) return toastMessage(result.error?.message || "取消失败。", "warn");
        toastMessage("研究任务已取消。");
        refreshTask(task.taskId);
      }, "lks-ws-danger"));
      card.appendChild(actions);
    } else if (task.status === "interrupted" || task.status === "paused") {
      const actions = el("div", "lks-ws-actions");
      actions.appendChild(button(task.status === "paused" ? "继续研究" : "从中断处继续", async () => {
        actions.querySelectorAll("button").forEach((node) => { node.disabled = true; });
        const result = await api()?.resumeResearch?.({ taskId: task.taskId });
        if (result?.ok === false) {
          actions.querySelectorAll("button").forEach((node) => { node.disabled = false; });
          return toastMessage(result.error?.message || "恢复失败。", "warn");
        }
        const resumed = result?.data?.task || result?.data;
        toastMessage(resumed?.resumeQueued ? "已排队恢复：正在等待当前步骤安全结束。" : "研究任务已恢复。");
        refreshTask(task.taskId);
      }, "lks-ws-primary"));
      card.appendChild(actions);
    }
  }

  async function startResearch(value) {
    const query = String(value || "").trim();
    if (state.busy || query.length < 4) {
      toastMessage(query.length < 4 ? "请把研究问题写得更具体一些。" : "正在创建任务…", "warn");
      return;
    }
    state.busy = true;
    const status = root.querySelector("#lks-ws-form-status");
    if (status) status.textContent = "正在创建研究任务…";
    try {
      let result = await api()?.createResearch?.({ query, maxSources: 6 });
      if (result?.ok === false) {
        const message = result.error?.details?.clarificationQuestion || result.error?.message || "创建研究任务失败。";
        toastMessage(message, "warn");
        if (status) status.textContent = message;
        return;
      }
      const task = result?.data?.task || result?.data;
      if (!task?.taskId) throw new Error("研究任务返回缺少 taskId。");
      state.focusTask = task;
      if (status) status.textContent = "任务已创建，正在生成计划…";
      await api()?.decomposeResearch?.({ taskId: task.taskId });
      await api()?.planResearch?.({ taskId: task.taskId, confirmationMode: "auto" });
      result = await api()?.startResearch?.({ taskId: task.taskId });
      if (result?.ok === false) throw new Error(result.error?.message || "研究任务启动失败。");
      const started = result?.data?.task || result?.data || task;
      state.focusTask = started;
      if (status) status.textContent = "研究已开始。进度会从 Agent Core 实时刷新。";
      switchTab("home");
      loadTasks();
      pollFocus();
    } catch (error) {
      toastMessage(error.message || "创建研究任务失败。", "warn");
      if (status) status.textContent = error.message || "创建研究任务失败。";
    } finally {
      state.busy = false;
    }
  }

  function hasActiveTask() {
    return Boolean(state.focusTask && ACTIVE_STATUSES.has(state.focusTask.status));
  }

  /**
   * 阶段四十七：研究状态同步。
   * 有事件通道就只拉增量（通常 <1KB/次）；旧核心没有该接口时退回详情轮询。
   */
  function pollFocus() {
    window.clearTimeout(state.pollTimer);
    if (!state.open) return;
    const delay = document.hidden ? 15000 : hasActiveTask() ? 1000 : 4000;
    state.pollTimer = window.setTimeout(async () => {
      if (!document.hidden) await syncResearchEvents();
      pollFocus();
    }, delay);
  }

  function applyEvent(event) {
    const patch = (task) => {
      if (!task || task.taskId !== event.taskId) return false;
      if (event.taskStatus) { task.status = event.taskStatus; task.currentStage = event.taskStatus; }
      if (event.progress) {
        const total = Number(event.progress.total) || 0;
        const completed = Number(event.progress.completed) || 0;
        task.progress = {
          ...(task.progress || {}),
          completed,
          total,
          percent: total ? Math.round((completed / total) * 100) : (task.progress?.percent || 0),
        };
      }
      if (event.stepId && event.stepStatus) {
        // 执行计划和工作台时间线是两份数据，都要更新，否则界面会停在旧状态。
        const lists = [task.explorationPlan, task.steps].filter(Array.isArray);
        for (const list of lists) {
          const step = list.find((item) => (item.stepId || item.id) === event.stepId);
          if (step) step.status = event.stepStatus;
        }
      }
      if (event.timestamp) task.updatedAt = new Date(event.timestamp).toISOString();
      return true;
    };
    let affected = patch(state.focusTask);
    for (const task of state.tasks) affected = patch(task) || affected;
    if (state.reportTask) patch(state.reportTask);
    return affected;
  }

  async function syncResearchEvents() {
    if (state.syncBusy) return;
    const apiRef = api();
    if (!apiRef?.researchChanges) {
      if (hasActiveTask()) await refreshTask(state.focusTask.taskId);
      return;
    }
    state.syncBusy = true;
    try {
      const result = await apiRef.researchChanges({ since: state.eventSeq });
      if (result?.ok === false) return;
      const data = result?.data || {};
      const events = (Array.isArray(data.events) ? data.events : []).slice()
        .sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0));
      let touched = false;
      for (const event of events) {
        const seq = Number(event.sequence) || 0;
        if (seq <= state.eventSeq) continue;
        state.eventSeq = seq;
        touched = applyEvent(event) || touched;
      }
      const latest = Number(data.sequence);
      if (Number.isFinite(latest) && latest > state.eventSeq) state.eventSeq = latest;
      if (!touched) return;
      if (state.tab === "home") renderActiveTask();
      renderRecentTasks();
      if (hasActiveTask()) return;
      await finishTerminal(state.focusTask?.taskId || "");
    } finally {
      state.syncBusy = false;
    }
  }

  /** 终态：拉一次真实详情，并把报告自动展示出来（不需要刷新页面）。 */
  async function finishTerminal(taskId) {
    if (!taskId || state.terminalHandled === taskId) return;
    state.terminalHandled = taskId;
    const result = await api()?.getResearch?.({ taskId });
    const task = result?.data?.task || result?.data;
    if (result?.ok === false || !task) return;
    state.focusTask = task;
    state.tasks = state.tasks.map((item) => (item.taskId === task.taskId ? task : item));
    if (state.reportTask?.taskId === task.taskId) state.reportTask = task;
    renderActiveTask();
    renderRecentTasks();
    loadTasks();
    showAgentStatus(task);
    if (["completed", "partial"].includes(task.status) && task.report) {
      state.activeReportId = task.taskId;
      state.reportTask = task;
      renderReports();
      renderReportDetail(task);
      toastMessage("研究报告已生成，已为你打开。", "ok");
    }
  }

  async function refreshTask(taskId) {
    const result = await api()?.getResearch?.({ taskId });
    if (result?.ok === false) return;
    const task = result?.data?.task || result?.data;
    if (!task) return;
    state.focusTask = task;
    if (state.reportTask?.taskId === taskId) state.reportTask = task;
    renderActiveTask();
    if (!ACTIVE_STATUSES.has(task.status)) {
      loadTasks();
      showAgentStatus(task);
    }
  }

  function showAgentStatus(task) {
    try {
      window.dispatchEvent(new CustomEvent("lks-workspace-task-status", { detail: { taskId: task.taskId, status: task.status, title: task.query || task.title || "研究任务" } }));
    } catch (_) {}
    if (task.status === "completed") toastMessage("研究任务已完成，可以查看报告。", "ok");
    if (task.status === "failed") toastMessage(task.stopReason || "研究任务失败，请查看执行记录。", "warn");
  }

  /**
   * 打开一个研究任务：有报告的去报告页并直接定位正文，没有报告的回到工作台看执行记录。
   * 报告列表和“最近研究”列表都走这里，保证两个入口行为一致。
   */
  async function openTask(task) {
    if (!task) return;
    const hasReport = Boolean(task.report || task.hasReport);
    if (!hasReport) {
      // 暂停/中断/失败的任务没有报告；直接打开报告页只会看到“还没有报告”，
      // 反而把用户挡在门外，所以定位到工作台的执行记录（含继续/取消操作）。
      state.focusTask = task;
      switchTab("home");
      renderActiveTask();
      const main = root.querySelector(".lks-ws-main");
      if (main && typeof main.scrollTo === "function") main.scrollTo({ top: 0, behavior: "smooth" });
      else if (main) main.scrollTop = 0;
      return;
    }
    state.reportTask = task;
    // 让列表在重新渲染时高亮当前报告，避免用户跳转后不知道看的是哪一条。
    state.activeReportId = task.taskId || "";
    // 报告页的列表刷新是异步的，刷新时会把列表清空重建；如果先滚动再等它刷新，
    // 滚动位置会被重建过程中的“内容变短”夹回顶部（真机 55 条报告时必现）。
    // 所以先等列表加载完，再渲染详情并定位。
    switchTab("reports", { skipLoad: true });
    await loadTasks();
    // 列表接口只带摘要，先拉完整任务再渲染，避免先闪一下“该任务还没有报告”。
    const fresh = await api()?.getResearch?.({ taskId: task.taskId });
    const next = fresh?.ok === false ? null : (fresh?.data?.task || fresh?.data);
    const full = next || task;
    state.reportTask = full;
    renderReportDetail(full);
    const detail = root.querySelector("#lks-ws-report-detail");
    if (detail) {
      detail.hidden = false;
      detail.dataset.reportId = full.taskId || task.taskId || "";
    }
    // 报告详情挂在长长的报告列表下方；跳转时必须直接定位到正文，
    // 否则用户要继续往下滚很久才能看到报告。
    await focusReportDetail(state.activeReportId, state.reportRequestSeq || 0);
  }

  function isPlaceholderAnalysisText(value) {
    const text = String(value || "");
    return !text.trim() || /非完整\s*JSON|未能提取结构化结论|没有可用模型|工具没有返回任务\s*ID/i.test(text);
  }

  function reportMeta(task) {
    return task?.reportMeta && typeof task.reportMeta === "object" ? task.reportMeta : {};
  }

  function reportTitle(task) {
    return reportMeta(task).title || task?.report?.title || task?.query || task?.title || "研究报告";
  }

  async function patchReportMeta(task, patch) {
    if (Object.prototype.hasOwnProperty.call(patch, "topicId")) {
      try {
        await api()?.kbDeposit?.(task.taskId, { topicId: patch.topicId || "" });
      } catch (error) {
        toastMessage(error?.message || "归入知识库专题失败，报告信息未修改。", "warn");
        return false;
      }
    }
    const result = await api()?.updateResearchReport?.({ taskId: task.taskId, report: patch });
    if (result?.ok === false) {
      toastMessage(result.error?.message || "报告信息保存失败。", "warn");
      return false;
    }
    const updated = result?.data?.task || { ...task, reportMeta: { ...reportMeta(task), ...patch } };
    state.reportTask = updated;
    const index = state.tasks.findIndex((item) => item.taskId === updated.taskId);
    if (index >= 0) state.tasks[index] = { ...state.tasks[index], ...updated };
    toastMessage("报告信息已保存。", "ok");
    renderReports();
    renderReportDetail(updated);
    return true;
  }

  async function ensureTopics() {
    if (state.topics.length) return state.topics;
    try {
      const result = await api()?.kbRequest?.("/kb/topics?limit=100");
      const items = Array.isArray(result?.items) ? result.items
        : Array.isArray(result?.topics) ? result.topics
          : Array.isArray(result?.data?.items) ? result.data.items
            : Array.isArray(result?.data?.topics) ? result.data.topics : [];
      state.topics = items;
    } catch (error) {
      toastMessage("专题列表加载失败，可直接新建专题。", "warn");
    }
    return state.topics;
  }

  function mountReportMetaEditor(detail, bar) {
    const actions = detail.querySelector(".lks-ws-actions");
    if (actions) actions.after(bar); else detail.prepend(bar);
    bar.scrollIntoView({ block: "nearest" });
  }

  function openReportMetaEditor(task, mode) {
    const detail = root.querySelector("#lks-ws-report-detail");
    if (!detail) return;
    detail.querySelector(".lks-ws-inline-edit")?.remove();
    const bar = el("div", "lks-ws-inline-edit");
    if (mode === "title") {
      const input = el("input", "lks-ws-input");
      input.value = reportMeta(task).title || task.report?.title || "";
      input.maxLength = 160;
      input.placeholder = "报告显示名称";
      input.setAttribute("aria-label", "报告名称");
      bar.appendChild(input);
      bar.appendChild(button("保存", async () => {
        const title = input.value.trim();
        if (!title) return toastMessage("报告名称不能为空。", "warn");
        if (await patchReportMeta(task, { title })) bar.remove();
      }, "lks-ws-primary"));
      bar.appendChild(button("取消", () => bar.remove(), "lks-ws-outline"));
      mountReportMetaEditor(detail, bar);
      input.focus();
      return;
    }
    const select = el("select", "lks-ws-select");
    select.setAttribute("aria-label", "报告专题");
    const none = el("option", "", "不归入专题");
    none.value = "";
    select.appendChild(none);
    const input = el("input", "lks-ws-input");
    input.id = "lks-ws-topic-name";
    input.maxLength = 60;
    input.placeholder = "或新建专题名称";
    input.setAttribute("aria-label", "新建专题名称");
    const save = button("保存", async () => {
      if (await patchReportMeta(task, { topicId: select.value })) bar.remove();
    }, "lks-ws-primary");
    const create = button("新建并归入", async () => {
      const name = input.value.trim();
      if (!name) return toastMessage("请输入专题名称。", "warn");
      try {
        const created = await api()?.kbRequest?.("/kb/topics", { method: "POST", body: { name } });
        const topic = created?.topic || created?.data?.topic || created;
        const id = topic?.topicId || topic?.id || "";
        if (!id) throw new Error("专题创建失败");
        state.topics.push({ id, topicId: id, name });
        select.appendChild(el("option", "", name)).value = id;
        select.value = id;
        input.value = "";
        toastMessage("专题已创建，正在归入报告。", "ok");
        if (await patchReportMeta(task, { topicId: id })) bar.remove();
      } catch (error) {
        toastMessage(error?.message || "专题创建失败。", "warn");
      }
    }, "lks-ws-primary");
    const cancel = button("取消", () => bar.remove(), "lks-ws-outline");
    bar.appendChild(select);
    bar.appendChild(input);
    bar.appendChild(create);
    bar.appendChild(save);
    bar.appendChild(cancel);
    bar.appendChild(el("span", "lks-ws-muted", "正在加载专题…"));
    mountReportMetaEditor(detail, bar);
    ensureTopics().then((topics) => {
      bar.querySelector(".lks-ws-muted")?.remove();
      for (const topic of topics) {
        const option = el("option", "", topic.name || "未命名专题");
        option.value = topic.topicId || topic.id || "";
        select.appendChild(option);
      }
      select.value = reportMeta(task).topicId || "";
      if (!topics.length) bar.appendChild(el("span", "lks-ws-muted", "还没有专题，可输入名称创建。"));
    });
  }

  function relationLabel(type) {
    return ({ supports: "支持", opposes: "反对", supplements: "补充", conflicts: "冲突", different_premises: "前提不同", different_scope: "范围不同", different_definitions: "定义不同", insufficient_evidence: "证据不足", unrelated: "不相关", unknown: "关系未知" })[type] || type || "关系";
  }

  function relationMethodLabel(method) {
    return ({ rule: "规则推断", model: "模型推断", manual: "人工确认" })[method] || "推断";
  }

  function relationStatusLabel(status) {
    return ({ verified: "已验证", inferred: "推断", candidate: "候选", unsupported: "证据不足", rejected: "已否定" })[status] || "推断";
  }

  function sourceTypeLabelZh(type) {
    return ({ official: "官方", academic: "学术", community: "社区", user_experience: "用户经验", news: "新闻", commercial: "商业", unknown: "未知" })[type] || type || "未知";
  }

  function preferredSourceLabel(value) {
    return ({ zhihu: "知乎", web: "Web", mixed: "混合", any: "不限", blocked: "受限" })[value] || value || "不限";
  }

  function gapStatusLabel(value) {
    return ({ open: "待补充", searching: "检索中", resolved: "已解决", blocked: "受限" })[value] || value || "待补充";
  }

  // P1.6-B3：内容形态与“能否用于证据分析”的中文标签（历史任务缺字段时不显示）。
  const CONTENT_KIND_LABELS = {
    dictionary: "词典",
    encyclopedia: "百科",
    navigation: "导航页",
    homepage: "站点首页",
    official_doc: "官方文档",
    paper: "论文",
    product: "商品页",
    video: "视频",
    forum_answer: "问答",
    article: "文章",
    unknown: "未知形态",
  };
  const INELIGIBILITY_LABELS = {
    irrelevant: "主题不相关",
    relevance_uncertain: "相关性不确定",
    low_relevance: "主题相关性偏低",
    content_kind_dictionary: "词典页",
    content_kind_encyclopedia: "百科页",
    content_kind_navigation: "导航页",
    content_kind_homepage: "站点首页",
    summary_only: "只有官方摘要",
    content_failed: "正文抓取失败",
    too_short: "正文过短",
    content_unavailable: "正文不可用",
  };

  function contentStatusLabel(value) {
    return ({ FULL_TEXT: "全文", PARTIAL_TEXT: "部分正文", SUMMARY_ONLY: "仅摘要", FAILED: "获取失败", PENDING: "待处理" })[value] || value || "未知";
  }

  const EFFECT_UNMET_LABEL = {
    no_search: "未执行新搜索",
    no_new_source_or_evidence: "没有新来源或新证据",
    no_clear_increment: "增量不明确",
    no_gap_resolved: "没有缺口被消解",
    source_quality_dropped: "来源质量下降",
    duplicate_only: "只有重复来源",
  };

  function stopReasonLabel(value) {
    return ({
      question_covered: "问题已覆盖",
      key_evidence_sufficient: "关键证据已充分",
      no_new_value: "新搜索无价值",
    source_quota_exhausted: "来源配额耗尽",
      marginal_benefit_low: "边际收益过低",
      budget_exhausted: "搜索预算耗尽",
      max_rounds: "达到探索轮次上限",
      timeout: "研究超时",
      cancelled: "用户取消",
      tool_unavailable: "检索工具不可用",
      no_new_sources: "无新增来源",
      low_return: "新增信息过少",
      search_budget: "达到搜索预算",
      no_new_queries: "没有新的检索问题",
      only_blocked_gaps: "剩余缺口均受限",
      query_unavailable: "缺口缺少可检索的具体问题（查询不可用）",
    })[value] || value || "未知";
  }

  function gapTypeLabel(value) {
    return ({
      missing_evidence: "缺少证据",
      single_source: "仅单一来源",
      missing_price: "缺少价格信息",
      unresolved_conflict: "未解决的观点冲突",
      missing_counterargument: "缺少反方观点",
      missing_primary_source: "缺少一手来源",
      missing_source: "缺少必需来源类型",
      incomplete_coverage: "子问题覆盖不足",
      insufficient_context: "缺少全文上下文",
      outdated_information: "信息可能过时",
    })[value] || value || "知识缺口";
  }

  function viewpointsOf(task) {
    if (Array.isArray(task?.viewpoints) && task.viewpoints.length) {
      const sourceMap = new Map((task.sources || []).map((source) => [String(source.id || source.url), source]));
      return task.viewpoints
        .filter((viewpoint) => viewpoint?.claim && !isPlaceholderAnalysisText(viewpoint.claim))
        .map((viewpoint) => {
          const source = sourceMap.get(String((viewpoint.sourceIds || [])[0] || ""));
          return {
            ...viewpoint,
            content: viewpoint.claim,
            explanation: (viewpoint.arguments || []).join("；"),
            premises: viewpoint.premises || [],
            scope: viewpoint.scope || [],
            sourceTitle: viewpoint.sourceTitle || source?.title || "来源",
            sourceUrl: viewpoint.sourceUrl || source?.url || "",
          };
        });
    }
    const analyses = task?.sourceAnalyses && typeof task.sourceAnalyses === "object" ? Object.values(task.sourceAnalyses) : [];
    const items = [];
    for (const analysis of analyses) {
      const viewpoints = analysis?.analysis?.viewpoints;
      if (!Array.isArray(viewpoints)) continue;
      for (const viewpoint of viewpoints) {
        if (!viewpoint?.content || isPlaceholderAnalysisText(viewpoint.content)) continue;
        items.push({
          ...viewpoint,
          sourceTitle: viewpoint.source?.title || viewpoint.author || analysis.title || "来源",
          sourceUrl: viewpoint.source?.url || viewpoint.sourceUrl || analysis.sourceUrl || "",
          contentStatus: analysis.contentStatus || "",
        });
      }
    }
    return items;
  }

  function citationCheckOf(ref) {
    const status = String(ref?.verificationStatus || "");
    const excerpt = String(ref?.excerpt || "").trim();
    const reason = String(ref?.verificationReason || "");
    const hidden = Boolean(ref?.excerptRaw) && !excerpt;
    if (status === "missing_source" || !ref?.sourceId) {
      return { key: "missing_source", label: "来源缺失", reason: reason || "source_id_missing", tone: "warn", hidden: false };
    }
    if (!excerpt) {
      const labels = {
        excerpt_mismatch: "非原文摘录",
        summary_only_source: "仅摘要来源",
        unsupported_content_type: "来源形态不支持",
        invalid_source_id: "来源 ID 无效",
        content_unavailable: "无法核验原文",
      };
      const key = reason && labels[reason] ? reason : "missing_excerpt";
      return { key, label: labels[reason] || "无摘录", reason: reason || "missing_excerpt", tone: "warn", hidden };
    }
    if (status === "verified") return { key: "verified", label: "已验证", reason: reason || "exact_excerpt", tone: "ok", hidden: false };
    const labels = {
      content_unavailable: "无法核验原文",
      excerpt_mismatch: "摘录不匹配",
      url_mismatch: "URL 不匹配",
      missing_excerpt: "无摘录",
      not_checked: "未核验",
    };
    return { key: status || "unverified", label: labels[status] || "未验证", reason: reason || status || "unverified", tone: "warn", hidden };
  }

  function evidenceIdLabel(value) {
    const id = String(value || "").trim();
    return /^ev_[0-9a-f]{16}$/.test(id) ? `证据 ${id.slice(3, 11)}` : "";
  }

  // 统一验证状态：优先读统一证据记录；只有完全没有统一记录的历史行才显示旧状态词。
  function evidenceCheckOf(row) {
    const status = String(row?.verificationStatus || "");
    if (status === "verified") return { label: "已验证", tone: "ok", reason: row?.verificationReason || "exact_excerpt" };
    if (status === "missing_source") return { label: "来源缺失", tone: "warn", reason: row?.verificationReason || "source_missing" };
    if (status === "unverified") {
      const labels = { missing_excerpt: "无摘录", excerpt_mismatch: "非原文摘录", content_unavailable: "原文不可用", url_mismatch: "URL 不匹配", unverified_unified: "未核验", summary_only_source: "仅摘要来源", unsupported_content_type: "来源形态不支持", invalid_source_id: "来源 ID 无效" };
      return { label: labels[row?.verificationReason] || "未验证", tone: "warn", reason: row?.verificationReason || "unverified" };
    }
    const legacy = { multiple_sources: "多来源（历史）", single_source: "单来源（历史）", contested: "有争议（历史）", unverified: "未验证（历史）", insufficient: "证据不足（历史）", source_unavailable: "来源不可用（历史）", source_missing: "来源缺失（历史）" };
    return { label: legacy[row?.status] || "历史未验证", tone: "warn", reason: "legacy_status" };
  }

  /**
   * P1-1：来源评估（只展示已保存的评估结果；历史任务不补造分数）。
   */
  const TRACE_STATUS_LABEL = {
    supported: "有证据",
    partial: "部分证据",
    insufficient: "证据不足",
    countered: "有反向证据",
    unverifiable: "无法验证",
  };
  const SECTION_STATUS_LABEL = { present: "已包含", insufficient: "资料不足", unavailable: "不可用" };
  const QUALITY_GRADE_LABEL = { high: "高质量", moderate: "基本可用", low: "质量偏低", insufficient: "证据不足" };

  function renderTraceability(task, detail) {
    const report = task.report || {};
    const traces = report.traceability || task.traceability || null;
    if (!traces || !Array.isArray(traces.claims) || !traces.claims.length) {
      if (task.id || task.taskId) {
        detail.appendChild(el("h4", "", "结论与证据"));
        detail.appendChild(el("p", "lks-ws-muted", "历史报告未生成结论-证据追溯记录。"));
      }
      return;
    }
    const counts = traces.counts || {};
    detail.appendChild(el("h4", "", "结论与证据"));
    detail.appendChild(el("p", "lks-ws-muted", `共 ${counts.total || 0} 条结论：有证据 ${counts.supported || 0} · 部分 ${counts.partial || 0} · 证据不足 ${counts.insufficient || 0} · 反向 ${counts.countered || 0} · 无法验证 ${counts.unverifiable || 0}`));
    const box = el("div", "lks-ws-evidence");
    for (const claim of traces.claims.slice(0, 12)) {
      const row = el("div", "lks-ws-evidence-row lks-ws-trace");
      const head = el("div", "lks-ws-trace-head");
      head.appendChild(el("span", `lks-ws-trace-badge lks-ws-trace-${claim.status}`, TRACE_STATUS_LABEL[claim.status] || claim.status));
      head.appendChild(el("strong", "", claim.text));
      row.appendChild(head);
      const evidenceIds = (claim.evidenceIds || []).slice(0, 3).map((id) => `证据 ${String(id).slice(3, 11)}`);
      const meta = [
        evidenceIds.join(" · "),
        (claim.sourceIds || []).length ? `来源 ${claim.sourceIds.slice(0, 3).join("、")}` : "",
        claim.reason || "",
      ].filter(Boolean).join(" · ");
      if (meta) row.appendChild(el("span", "lks-ws-muted", meta));
      if (claim.excerpt) row.appendChild(el("p", "lks-ws-trace-excerpt", claim.excerpt));
      const inferenceOnly = !(claim.evidenceIds || []).length && (claim.links || []).some((link) => link.kind === "model_inference");
      if (inferenceOnly) row.appendChild(el("span", "lks-ws-muted", "仅存在模型推断的相近证据，不计为证据。"));
      box.appendChild(row);
    }
    detail.appendChild(box);
    if (Array.isArray(traces.warnings) && traces.warnings.length) {
      for (const warning of traces.warnings.slice(0, 4)) detail.appendChild(el("p", "lks-ws-muted", warning));
    }
  }

  function renderReportSections(task, detail) {
    const report = task.report || {};
    const sections = report.sections || task.reportSections || null;
    if (!sections || !Array.isArray(sections.sections)) return;
    detail.appendChild(el("h4", "", `章节完整性 ${sections.presentCount}/${sections.sections.length}`));
    const box = el("div", "lks-ws-evidence");
    for (const section of sections.sections) {
      const row = el("div", "lks-ws-evidence-row lks-ws-section");
      row.appendChild(el("strong", "", section.title));
      row.appendChild(el("span", `lks-ws-muted lks-ws-section-${section.status}`, SECTION_STATUS_LABEL[section.status] || section.status));
      if (section.status !== "present" && section.reason) row.appendChild(el("span", "lks-ws-muted", section.reason));
      box.appendChild(row);
    }
    detail.appendChild(box);
  }

  function renderQualityV3(task, detail) {
    const report = task.report || {};
    const v3 = report.quality?.v3 || task.quality?.v3 || null;
    if (!v3) return;
    detail.appendChild(el("h4", "", "质量评价 V3"));
    const head = el("p", "", "");
    head.appendChild(el("span", `lks-ws-grade lks-ws-grade-${v3.grade}`, `${QUALITY_GRADE_LABEL[v3.grade] || v3.grade} · ${v3.score == null ? "无法评分" : v3.score}`));
    head.appendChild(el("span", "lks-ws-muted", ` 完整度 ${v3.completeness?.score ?? "—"} · 证据可信度 ${v3.evidenceReliability?.score ?? "—"} · 分析深度 ${v3.analysisDepth?.score ?? "—"} · 来源覆盖 ${v3.sourceCoverage?.score ?? "—"}`));
    detail.appendChild(head);
    const box = el("div", "lks-ws-evidence");
    for (const key of ["completeness", "evidenceReliability", "analysisDepth", "sourceCoverage"]) {
      const dimension = v3[key];
      if (!dimension) continue;
      const row = el("div", "lks-ws-evidence-row");
      row.appendChild(el("strong", "", `${dimension.label} · ${dimension.score == null ? "无法评估" : dimension.score}`));
      const available = Object.entries(dimension.metrics || {}).filter(([, item]) => item.status === "available");
      const unavailable = Object.entries(dimension.metrics || {}).filter(([, item]) => item.status !== "available");
      if (available.length) row.appendChild(el("span", "lks-ws-muted", `依据 ${available.length} 项：${available.slice(0, 3).map(([, item]) => item.basis).filter(Boolean).join("；")}`));
      if (unavailable.length) row.appendChild(el("span", "lks-ws-muted", `不可计算 ${unavailable.length} 项`));
      box.appendChild(row);
    }
    detail.appendChild(box);
    const partial = report.partialReasons || task.partialReasons || null;
    if (partial && Array.isArray(partial.reasons) && partial.reasons.length) {
      detail.appendChild(el("h4", "", "部分完成原因"));
      const list = el("ul", "lks-ws-list");
      for (const reason of partial.reasons.slice(0, 8)) list.appendChild(el("li", "", `${reason.reason}（${reason.severity === "high" ? "高" : reason.severity === "medium" ? "中" : "低"}）`));
      detail.appendChild(list);
    }
  }

  // P1.6-B4：统一检索统计（历史任务缺字段显示“未记录”，不补 0）。
  const SEARCH_STAT_ROWS = [
    ["initialSearchCount", "初始搜索"],
    ["adaptiveSearchCount", "自适应搜索"],
    ["totalSearchCount", "搜索总数"],
    ["zhihuSearchCount", "知乎"],
    ["webSearchCount", "Web"],
    ["successfulSearchCount", "成功"],
    ["failedSearchCount", "失败"],
    ["rejectedByRelevance", "相关性拒绝"],
    ["rejectedByQuota", "配额拦截"],
    ["queryUnavailableCount", "查询不可用"],
    ["acceptedSourceCount", "来源接受"],
    ["degradedSourceCount", "来源降级"],
    ["rejectedSourceCount", "来源拒绝"],
  ];

  function statValue(stats, key) {
    const value = stats?.[key];
    return Number.isFinite(value) ? String(value) : "未记录";
  }

  function renderSearchStats(task, detail) {
    const stats = task?.sourceStats;
    detail.appendChild(el("h4", "", "检索统计"));
    if (!stats || typeof stats !== "object") {
      detail.appendChild(el("p", "lks-ws-muted", "该任务没有检索统计记录（历史任务不做补算）。"));
      return;
    }
    const known = SEARCH_STAT_ROWS.filter(([key]) => Number.isFinite(stats[key]));
    if (!known.length) {
      detail.appendChild(el("p", "lks-ws-muted", "该任务没有检索统计记录（历史任务不做补算）。"));
      return;
    }
    const grid = el("div", "lks-ws-stats");
    for (const [key, label] of SEARCH_STAT_ROWS) {
      const chip = el("span", "lks-ws-stat");
      chip.appendChild(el("span", "lks-ws-stat-label", label));
      chip.appendChild(el("strong", "lks-ws-stat-value", statValue(stats, key)));
      grid.appendChild(chip);
    }
    detail.appendChild(grid);
  }

  function renderSourceAssessment(task, detail) {
    const assessment = task?.sourceAssessment;
    detail.appendChild(el("h4", "", "来源评估"));
    if (!assessment || assessment.error) {
      detail.appendChild(el("p", "lks-ws-muted", assessment?.error ? `来源评估失败：${assessment.error}` : "历史数据无来源评估。"));
      return;
    }
    const summary = assessment.summary || {};
    const coverage = assessment.coverage || {};
    const parts = [
      `来源 ${summary.total ?? 0}`,
      `独立 ${summary.independentCount ?? "-"}`,
      `已评估 ${summary.assessed ?? 0}`,
      `无法评估 ${summary.unavailable ?? 0}`,
      summary.averageScore == null ? "平均分 无法计算" : `平均分 ${summary.averageScore}`,
    ];
    detail.appendChild(el("p", "lks-ws-muted", parts.join(" · ")));
    const types = summary.typeDistribution && Object.keys(summary.typeDistribution).length
      ? Object.entries(summary.typeDistribution).map(([type, count]) => `${sourceTypeLabelZh(type)} ${count}`).join(" · ")
      : "";
    if (types) detail.appendChild(el("p", "lks-ws-muted", `类型分布：${types}`));
    const coverageLine = coverage.score == null
      ? "覆盖度：无法计算"
      : `覆盖度：${coverage.score}/100 · 子问题覆盖 ${coverage.subQuestionCoverage == null ? "未知" : Math.round(coverage.subQuestionCoverage * 100) + "%"} · 可核验 ${coverage.verifiableRatio == null ? "未知" : Math.round(coverage.verifiableRatio * 100) + "%"}`;
    detail.appendChild(el("p", "lks-ws-muted", coverageLine));
    if (Array.isArray(coverage.reasons) && coverage.reasons.length) {
      const reasons = el("p", "lks-ws-muted", `覆盖度说明：${coverage.reasons.slice(0, 3).join("；")}`);
      detail.appendChild(reasons);
    }
    const uncertain = Array.isArray(assessment.independence?.uncertain) ? assessment.independence.uncertain.length : 0;
    if (uncertain) detail.appendChild(el("p", "lks-ws-muted", `有 ${uncertain} 对来源关系不确定，未合并计为独立来源。`));
    const box = el("div", "lks-ws-evidence");
    const sourceMap = new Map((task.sources || []).map((source) => [String(source.id || source.url), source]));
    const rows = Object.entries(assessment.sources || {}).slice(0, 8);
    for (const [sourceId, evaluation] of rows) {
      const source = sourceMap.get(String(sourceId)) || {};
      const row = el("div", "lks-ws-evidence-row");
      row.appendChild(el("strong", "", source.title ? String(source.title).slice(0, 60) : sourceId));
      const type = source.sourceType ? sourceTypeLabelZh(source.sourceType) : "类型未知";
      const score = evaluation.score == null ? "无法评估" : `${evaluation.score} 分（${evaluation.status === "partial" ? "部分维度" : "已评估"}）`;
      const author = source.author || "作者未知";
      const published = source.publishedAt || "发布时间未知";
      row.appendChild(el("span", "lks-ws-muted", `${type} · ${score} · ${author} · ${published}`));
      // P1.6-E-C：来源身份新轨只作辅助展示，缺失时如实标“未记录”。
      const identity = source.canonicalSourceId ? `来源 ${source.canonicalSourceId.slice(4, 12)}` : "来源身份未记录";
      row.appendChild(el("span", "lks-ws-muted", identity));
      if (source.deepLinkUrl) row.appendChild(el("span", "lks-ws-muted", `深链 ${String(source.deepLinkUrl).slice(0, 80)}`));
      // Stage 41：来源能否进入逐字引用与报告证据，与“是否相关”分开显示，不隐藏限制。
      if (source.citationAllowed === true) {
        row.appendChild(badge("可逐字引用", "ok"));
      } else if (source.citationAllowed === false) {
        const reason = citationReasonLabel(source.citationReason);
        row.appendChild(badge(reason ? `仅作背景：${reason}` : "仅作背景", "warn"));
      }
      if (Array.isArray(evaluation.reasons) && evaluation.reasons.length) {
        row.appendChild(el("span", "lks-ws-muted", evaluation.reasons.slice(0, 2).join("；")));
      }
      box.appendChild(row);
    }
    if (!rows.length) box.appendChild(el("p", "lks-ws-muted", "没有可展示的来源评估。"));
    detail.appendChild(box);
  }

  /** Stage 41：引用受限原因用中文解释，避免只显示内部代码。 */
  function citationReasonLabel(reason) {
    const map = {
      summary_only: "仅搜索摘要",
      content_failed: "正文抓取失败",
      content_unavailable: "无正文",
      content_kind_homepage: "首页",
      content_kind_navigation: "导航页",
      content_kind_index: "索引页",
      relevance_uncertain: "相关性待确认",
      low_relevance: "相关性偏低",
      irrelevant: "与问题无关",
    };
    return map[String(reason || "")] || "";
  }

  function renderEvidenceChain(task, detail) {
    const evidence = Array.isArray(task?.evidenceChain) ? task.evidenceChain : [];
    if (!evidence.length) return;
    const stats = task.evidenceStats || {};
    detail.appendChild(el("h4", "", `证据链（${evidence.length}）`));
    const verified = evidence.filter((row) => row.verificationStatus === "verified").length;
    const unsupported = evidence.filter((row) => row.verificationStatus !== "verified").length;
    const summary = el("p", "lks-ws-muted", `统一核验通过 ${verified} · 未通过 ${unsupported} · 争议 ${stats.contestedCount || 0} · 来源组 ${stats.sourceGroups || 0}`);
    detail.appendChild(summary);
    const list = el("div", "lks-ws-evidence");
    for (const row of evidence.slice(0, 12)) {
      const item = el("div", "lks-ws-evidence-row");
      item.appendChild(el("strong", "", row.claim || "证据"));
      const control = evidenceCheckOf(row);
      item.appendChild(badge(control.label, control.tone));
      const idText = evidenceIdLabel(row.evidenceId);
      if (idText) item.appendChild(el("span", "lks-ws-evidence-id", idText));
      item.appendChild(el("span", "lks-ws-muted", row.sourceTitle || ""));
      if (row.excerpt) item.appendChild(el("p", "lks-ws-muted", row.excerpt.slice(0, 220)));
      if (row.sourceUrl) {
        const link = el("a", "lks-ws-link", "查看来源");
        link.href = row.sourceUrl; link.target = "_blank"; link.rel = "noopener noreferrer";
        item.appendChild(link);
      }
      list.appendChild(item);
    }
    detail.appendChild(list);
  }

  const ARGUMENT_RISK_LABEL = {
    irrelevant: "论据相关性",
    missing_premise: "前提缺失",
    hasty_generalization: "过度概括",
    causal: "因果跳跃",
    cherry_picking: "选择性取材",
    counterexample: "存在反例",
  };
  const ARGUMENT_STATUS_LABEL = { confirmed: "确认", suspected: "存疑", unknown: "未知" };
  const CONFLICT_DIM_LABEL = {
    sameQuestion: "是否同一问题",
    scopeDiff: "范围差异",
    premiseDiff: "前提差异",
    definitionDiff: "定义差异",
    metricDiff: "数据口径",
    evidenceDiff: "证据差异",
    factualConflict: "事实冲突",
  };
  const RELATION_NUANCE_LABEL = {
    qualifies: "条件性分歧",
    partially_supports: "部分支持",
    extends: "延伸",
    depends_on: "依赖前提",
    unrelated: "不相关",
  };

  function renderViewpoints(task, detail) {
    const all = viewpointsOf(task);
    if (!all.length) return;
    const counts = { all: all.length };
    for (const item of all) counts[item.viewpointType || "opinion"] = (counts[item.viewpointType || "opinion"] || 0) + 1;
    detail.appendChild(el("h4", "", `多观点对比（${all.length} 条）`));
    const filters = el("div", "lks-ws-filters");
    for (const [id, label] of [["all", "全部"], ["opinion", "观点"], ["fact", "事实"], ["argument", "论证"]]) {
      if (id !== "all" && !counts[id]) continue;
      const chip = button(`${label} ${counts[id] || 0}`, () => {
        state.reportViewpointFilter = id;
        renderReportDetail(task);
      }, "lks-ws-filter");
      chip.dataset.vpFilter = id;
      if (state.reportViewpointFilter === id) chip.classList.add("is-active");
      filters.appendChild(chip);
    }
    detail.appendChild(filters);
    const filter = state.reportViewpointFilter;
    const visible = filter === "all" ? all : all.filter((item) => (item.viewpointType || "opinion") === filter);
    const grid = el("div", "lks-ws-viewpoints");
    for (const item of visible.slice(0, 20)) {
      const card = el("article", "lks-ws-viewpoint");
      const top = el("div", "lks-ws-viewpoint-top");
      top.appendChild(badge(item.viewpointType === "fact" ? "事实" : item.viewpointType === "argument" ? "论证" : "观点", "info"));
      top.appendChild(el("span", "lks-ws-muted", item.sourceTitle));
      card.appendChild(top);
      card.appendChild(el("p", "", item.content));
      const claimId = item.claimId || "";
      if (claimId) card.appendChild(el("p", "lks-ws-claimid", `观点 ${claimId}`));
      const argument = claimId && task.argumentAnalysis?.claims ? task.argumentAnalysis.claims[claimId] : null;
      if (argument) {
        const evidenceNote = argument.averageStrength == null ? "无法评估" : `${argument.averageStrength}/100`;
        card.appendChild(el("p", "lks-ws-muted", `论据 ${argument.arguments?.length || 0} 条 · 已绑定证据 ${argument.evidenceCount || 0} 条 · 证据强度 ${evidenceNote}`));
        if (argument.argumentOrigin === "retrieved_sentence") {
          card.appendChild(el("p", "lks-ws-muted", `论据由正文逐字检索（命中 ${Math.round((argument.quoteCoverage || 0) * 100)}%），不计入证据强度加分`));
        } else if (argument.argumentOrigin === "verbatim_excerpt") {
          card.appendChild(el("p", "lks-ws-muted", "论据取自模型给出的正文逐字摘录"));
        }
        const risks = (argument.risks || []).filter((risk) => risk.status !== "unknown").slice(0, 4);
        if (risks.length) {
          const riskBox = el("div", "lks-ws-risk");
          for (const risk of risks) {
            const status = risk.status === "confirmed" ? "bad" : "muted";
            riskBox.appendChild(badge(`${ARGUMENT_RISK_LABEL[risk.kind] || risk.kind}：${ARGUMENT_STATUS_LABEL[risk.status]}`, status));
          }
          card.appendChild(riskBox);
        } else if (argument.unavailable) {
          card.appendChild(el("p", "lks-ws-muted", argument.unavailable));
        }
      }
      // 阶段四十三：核心观点/证据状态常显；补充、前提差异、范围差异与其他关系默认折叠，
      // 真正对立的关系（conflicts/opposes）不折叠，避免被简化隐藏。
      const relations = (task.viewpointRelations || []).filter((relation) => relation.from === item.id || relation.to === item.id);
      const conflictRelations = relations.filter((relation) => relation.type === "conflicts" || relation.type === "opposes");
      const secondaryRelations = relations.filter((relation) => relation.type !== "conflicts" && relation.type !== "opposes");
      if (relations.length) {
        const verified = relations.filter((relation) => relation.status === "verified").length;
        const candidate = relations.filter((relation) => relation.status === "candidate" || relation.status === "inferred").length;
        const chips = el("div", "lks-ws-evidence-status");
        chips.appendChild(el("span", "", "证据状态："));
        chips.appendChild(el("span", "lks-ws-chip", `已验证 ${verified}`));
        chips.appendChild(el("span", "lks-ws-chip", `候选/推断 ${candidate}`));
        chips.appendChild(el("span", "lks-ws-chip", `共 ${relations.length} 条关系`));
        card.appendChild(chips);
      }
      const buildRelationRow = (relation) => {
        const otherId = relation.from === item.id ? relation.to : relation.from;
        const other = (task.viewpoints || []).find((viewpoint) => viewpoint.id === otherId);
        const row = el("div", "lks-ws-relation-row");
        const head = el("div", "lks-ws-relation-head");
        head.appendChild(el("strong", "", `${relationLabel(relation.type)}${other?.claim ? "：" + other.claim.slice(0, 40) : ""}`));
        head.appendChild(el("span", "lks-ws-chip", relationStatusLabel(relation.status)));
        if (relation.nuance && RELATION_NUANCE_LABEL[relation.nuance]) {
          head.appendChild(el("span", "lks-ws-chip", RELATION_NUANCE_LABEL[relation.nuance]));
        }
        row.appendChild(head);
        const confidence = Number.isFinite(relation.confidenceScore) ? ` · 置信度 ${Math.round(relation.confidenceScore * 100)}%` : "";
        row.appendChild(el("p", "lks-ws-muted", `${relationMethodLabel(relation.method)}${confidence} · 证据 ${Array.isArray(relation.evidenceIds) ? relation.evidenceIds.length : 0} 条`));
        if (other?.sourceUrl) {
          const link = el("a", "lks-ws-link", "对方来源");
          link.href = other.sourceUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          row.appendChild(link);
        }
        if (relation.explanation) {
          const why = el("details", "lks-ws-relation-why");
          why.appendChild(el("summary", "", "查看依据"));
          why.appendChild(el("p", "", relation.explanation));
          row.appendChild(why);
        }
        return row;
      };
      if (conflictRelations.length) {
        const box = el("div", "lks-ws-relations lks-ws-relations-conflict");
        box.appendChild(el("p", "lks-ws-relation-title", "对立观点"));
        for (const relation of conflictRelations.slice(0, 2)) box.appendChild(buildRelationRow(relation));
        card.appendChild(box);
      }
      const secondaryNotes = [];
      if (item.explanation) secondaryNotes.push(item.explanation);
      if (item.premises?.length) secondaryNotes.push(`前提：${item.premises.join("；")}`);
      if (item.scope?.length) secondaryNotes.push(`范围：${item.scope.join("；")}`);
      if (secondaryRelations.length || secondaryNotes.length) {
        const more = el("details", "lks-ws-viewpoint-more");
        const count = secondaryRelations.length + secondaryNotes.length;
        more.appendChild(el("summary", "", `其他关系与补充说明（${count}）`));
        if (secondaryRelations.length) {
          const box = el("div", "lks-ws-relations");
          for (const relation of secondaryRelations.slice(0, 4)) box.appendChild(buildRelationRow(relation));
          more.appendChild(box);
        }
        for (const note of secondaryNotes) more.appendChild(el("p", "lks-ws-muted", note));
        card.appendChild(more);
      }
      const meta = el("div", "lks-ws-viewpoint-meta");
      if (item.confidence) meta.appendChild(el("span", "", `置信度 ${item.confidence}`));
      if (item.sourceUrl) {
        const link = el("a", "lks-ws-link", "查看来源");
        link.href = item.sourceUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        meta.appendChild(link);
      }
      card.appendChild(meta);
      grid.appendChild(card);
    }
    if (!visible.length) grid.appendChild(empty("当前筛选下没有观点。"));
    detail.appendChild(grid);
    const explanations = Array.isArray(task.argumentAnalysis?.conflicts) ? task.argumentAnalysis.conflicts : [];
    if (explanations.length) {
      detail.appendChild(el("h4", "", "冲突解释"));
      const box = el("div", "lks-ws-conflicts");
      for (const conflict of explanations.slice(0, 8)) {
        const row = el("div", "lks-ws-conflict");
        const head = el("div", "lks-ws-relation-head");
        head.appendChild(el("strong", "", conflict.claimIds?.join(" ↔ ") || conflict.conflictId || "分歧"));
        const factual = (conflict.dimensions || []).find((dim) => dim.key === "factualConflict");
        head.appendChild(el("span", "lks-ws-chip", factual?.status === "confirmed" ? "事实冲突" : factual?.status === "suspected" ? "疑似事实冲突" : "未确认冲突"));
        row.appendChild(head);
        const parts = (conflict.dimensions || [])
          .filter((dim) => dim.status !== "unknown" && dim.key !== "factualConflict")
          .map((dim) => `${CONFLICT_DIM_LABEL[dim.key] || dim.key}（${ARGUMENT_STATUS_LABEL[dim.status]}）`);
        row.appendChild(el("p", "lks-ws-muted", parts.length ? parts.join(" · ") : "未发现可确认的差异维度"));
        if (conflict.resolution) row.appendChild(el("p", "lks-ws-muted", `处理：${conflict.resolution}`));
        box.appendChild(row);
      }
      detail.appendChild(box);
    }
    const conflicts = Array.isArray(task.report?.evidence)
      ? task.report.evidence.filter((row) => !isPlaceholderAnalysisText(row.claim) && Array.isArray(row.opposingSourceIds) && row.opposingSourceIds.length)
      : [];
    if (conflicts.length) {
      detail.appendChild(el("h4", "", "已知分歧证据"));
      const list = el("div", "lks-ws-evidence");
      for (const row of conflicts.slice(0, 8)) {
        const item = el("div", "lks-ws-evidence-row");
        item.appendChild(el("strong", "", row.claim || "争议"));
        item.appendChild(el("span", "lks-ws-muted", `支持 ${row.supportingSourceIds?.length || 0} · 反对 ${row.opposingSourceIds?.length || 0}`));
        list.appendChild(item);
      }
      detail.appendChild(list);
    } else {
      detail.appendChild(el("p", "lks-ws-muted", "当前来源没有形成明确的对立证据；以上为不同来源的主要观点。"));
    }
  }

  function renderReports() {
    const list = root.querySelector("#lks-ws-report-list");
    const detail = root.querySelector("#lks-ws-report-detail");
    if (!list) return;
    clear(list);
    const reports = state.tasks.filter((task) => task.report || task.hasReport);
    if (!reports.length) {
      list.appendChild(empty("还没有生成报告。完成一次研究后，报告会出现在这里。"));
      return;
    }
    for (const task of reports) {
      // 行本身是可点击区域（div + role=button），删除按钮必须是它的兄弟节点：
      // 按钮里再嵌按钮是非法 HTML，浏览器会把内层按钮甩到外面，点击行为随之错乱。
      const row = el("div", "lks-ws-report-row");
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      const body = el("div", "lks-ws-report-body");
      const titleLine = el("strong", "", reportTitle(task));
      if (reportMeta(task).favorite) {
        titleLine.className = "lks-ws-report-title is-favorite";
        titleLine.prepend(el("span", "lks-ws-favorite-badge", "★ 已收藏"));
      }
      body.appendChild(titleLine);
      const meta = el("span", "lks-ws-muted");
      const sourceCount = task.report?.references?.length || task.sources?.length || 0;
      const topic = state.topics.find((item) => (item.topicId || item.id) === reportMeta(task).topicId);
      meta.textContent = `${statusLabel(task.status, task.completion)} · ${dateTime(task.updatedAt)}${sourceCount ? ` · ${sourceCount} 个来源` : ""}${topic ? ` · 专题：${topic.name}` : ""}`;
      body.appendChild(meta);
      row.appendChild(body);
      const remove = el("button", "lks-ws-report-delete", "删除");
      remove.type = "button";
      remove.title = "删除这份报告（不影响已存入知识库的资产）";
      remove.setAttribute("aria-label", `删除报告：${reportTitle(task)}`);
      remove.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (remove.disabled) return;
        remove.disabled = true;
        try {
          await deleteTask(task);
        } finally {
          remove.disabled = false;
        }
      });
      row.appendChild(remove);
      const isActive = state.activeReportId === task.taskId;
      if (isActive) row.classList.add("is-active");
      row.dataset.reportId = task.taskId || "";
      const openReport = async () => {
        // 阶段四十三：点击的报告必须有唯一定位目标；用序号丢弃过期响应，避免旧请求覆盖新目标。
        const seq = (state.reportRequestSeq || 0) + 1;
        state.reportRequestSeq = seq;
        state.activeReportId = task.taskId || "";
        for (const node of list.querySelectorAll(".lks-ws-report-row")) {
          node.classList.toggle("is-active", node === row);
        }
        const result = await api()?.getResearch?.({ taskId: task.taskId });
        if (seq !== state.reportRequestSeq) return; // 已被更新的点击取代
        const failed = result?.ok === false;
        const full = failed ? task : result?.data?.task || task;
        renderReportDetail(full);
        detail.hidden = false;
        detail.dataset.reportId = task.taskId || "";
        if (failed) toastMessage("报告详情加载失败，已显示列表缓存内容，可稍后重试。", "warn");
        await focusReportDetail(task.taskId, seq);
      };
      row.addEventListener("click", openReport);
      row.addEventListener("keydown", (event) => {
        if (event.target !== row) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openReport();
      });
      list.appendChild(row);
    }
  }

  function nextFrame() {
    return new Promise((resolve) => {
      const view = root.ownerDocument?.defaultView || window;
      if (typeof view.requestAnimationFrame === "function") view.requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 16);
    });
  }

  function clearReportHighlight() {
    if (!state.reportHighlightTimer) return;
    clearTimeout(state.reportHighlightTimer);
    state.reportHighlightTimer = null;
    for (const node of root.querySelectorAll(".lks-ws-report-focus")) node.classList.remove("lks-ws-report-focus");
  }

  /**
   * 等待真实渲染完成后滚动到报告正文。
   * 不使用固定延迟：先等两帧，再确认目标已挂载且有布局高度；
   * 目标被更新的点击替换（seq 过期）时直接放弃。
   */
  async function focusReportDetail(reportId, seq) {
    const main = root.querySelector(".lks-ws-main");
    const detail = root.querySelector("#lks-ws-report-detail");
    if (!main || !detail) return false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await nextFrame();
      if (Number(seq) !== Number(state.reportRequestSeq || 0)) return false;
      if (!detail.hidden && detail.isConnected && detail.getBoundingClientRect().height > 0 &&
          (!reportId || detail.dataset.reportId === reportId)) {
        break;
      }
    }
    if (Number(seq) !== Number(state.reportRequestSeq || 0) || detail.hidden) return false;
    clearReportHighlight();
    // 用即时滚动而不是 smooth：列表/详情可能在下一帧重建，平滑动画会被打断在中间位置。
    // 每次滚动后再量一次，偏差大于 24px 就重试，覆盖“重建后位置被夹回”的竞态。
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (Number(seq) !== Number(state.reportRequestSeq || 0) || detail.hidden) return false;
      const mainRect = main.getBoundingClientRect();
      const shift = detail.getBoundingClientRect().top - mainRect.top;
      const maxTop = Math.max(0, main.scrollHeight - main.clientHeight);
      const top = Math.max(0, Math.min(main.scrollTop + shift - 12, maxTop));
      main.scrollTop = top;
      await nextFrame();
      if (Math.abs(detail.getBoundingClientRect().top - main.getBoundingClientRect().top - 12) <= 24) break;
    }
    detail.classList.add("lks-ws-report-focus");
    state.reportHighlightTimer = setTimeout(() => {
      detail.classList.remove("lks-ws-report-focus");
      state.reportHighlightTimer = null;
    }, 1600);
    return true;
  }

  function renderReportDetail(task) {
    const detail = root.querySelector("#lks-ws-report-detail");
    if (!detail) return;
    clear(detail);
    detail.hidden = false;
    detail.dataset.reportId = task?.taskId || "";
    const report = task.report;
    if (!report) {
      detail.appendChild(empty("该任务还没有报告。可以先查看执行记录，或在研究页面重试。"));
      detail.appendChild(button("返回报告列表", () => { detail.hidden = true; }, "lks-ws-link"));
      return;
    }
    const actions = el("div", "lks-ws-actions");
    actions.appendChild(button("返回报告列表", () => { detail.hidden = true; }, "lks-ws-link"));
    actions.appendChild(button("继续研究", () => {
      const query = `${task.query || task.title || report.title || "这个主题"} 的争议、证据缺口和后续研究`;
      switchTab("home");
      const input = root.querySelector("#lks-ws-research-input");
      if (input) { input.value = query; input.focus(); }
      toastMessage("已填入继续研究的问题，请确认后开始。");
    }, "lks-ws-outline"));
    actions.appendChild(button("存入知识库", async () => {
      const result = await api()?.kbDeposit?.(task.taskId);
      if (result?.ok === false) return toastMessage(result.error?.message || "存入知识库失败。", "warn");
      toastMessage("研究成果已存入知识库。", "ok");
    }, "lks-ws-primary"));
    actions.appendChild(button("导出 Markdown", () => exportReport(task), "lks-ws-outline"));
    actions.appendChild(button(reportMeta(task).favorite ? "取消收藏" : "收藏", () => patchReportMeta(task, { favorite: !reportMeta(task).favorite }), "lks-ws-outline"));
    actions.appendChild(button("重命名", () => openReportMetaEditor(task, "title"), "lks-ws-outline"));
    actions.appendChild(button("归入专题", () => openReportMetaEditor(task, "topic"), "lks-ws-outline"));
    actions.appendChild(button("删除报告任务", () => deleteTask(task), "lks-ws-danger"));
    detail.appendChild(actions);

    detail.appendChild(el("h2", "", reportTitle(task)));
    const meta = el("p", "lks-ws-muted");
    const topic = state.topics.find((item) => (item.topicId || item.id) === reportMeta(task).topicId);
    const adaptive = Array.isArray(task.adaptiveRounds) && task.adaptiveRounds.length ? ` · 自适应 ${task.adaptiveRounds.length} 轮` : "";
    meta.textContent = `${statusLabel(task.status, task.completion)} · ${report.generationMethod === "local_analysis_fallback" ? "本地分析综合（模型超时）" : "模型综合"} · ${task.sources?.length || 0} 个来源${adaptive}${topic ? ` · 专题：${topic.name}` : ""}`;
    detail.appendChild(meta);
    if (report.summaryOnly) detail.appendChild(el("p", "lks-ws-warning", "本报告只基于摘要或有限正文，不能视为全文研究结论。"));
    else if (report.partial) detail.appendChild(el("p", "lks-ws-warning", "本报告基于部分正文与摘要混合资料，来源范围已分别标注。"));
    const quality = task.quality || task.evaluation || null;
    if (quality) {
      const box = el("div", "lks-ws-quality");
      const title = el("div", "lks-ws-quality-head");
      title.appendChild(el("strong", "", "研究质量（启发式，不是概率）"));
      title.appendChild(el("span", "lks-ws-muted", `算法 ${quality.scoreVersion || "legacy"}`));
      box.appendChild(title);
      const grid = el("div", "lks-ws-quality-grid");
      const dimensions = [
        ["内容完整度", quality.completeness],
        ["证据可信度", quality.evidenceReliability],
        ["主题覆盖度", quality.topicCoverage],
      ];
      for (const [label, dimension] of dimensions) {
        const item = el("div", "lks-ws-quality-item");
        item.appendChild(el("span", "lks-ws-muted", label));
        item.appendChild(el("strong", "", dimension?.label || (dimension?.score == null ? "无法评估" : `${dimension.score} 分`)));
        item.appendChild(el("span", "lks-ws-muted", dimension?.score == null ? "没有足够数据" : `${dimension.score} / 100`));
        grid.appendChild(item);
      }
      box.appendChild(grid);
      const overall = quality.overall || { label: quality.qualityLabel, score: quality.score, status: "legacy" };
      const overallLine = el("p", "lks-ws-quality-overall");
      overallLine.textContent = `综合质量：${overall.label || (overall.score == null ? "无法评估" : `${overall.score} 分`)}${overall.score != null ? `（${overall.score}/100）` : ""}`;
      box.appendChild(overallLine);
      const warnings = [...(quality.completeness?.reasons || []), ...(quality.evidenceReliability?.reasons || []), ...(quality.topicCoverage?.reasons || []), ...(quality.warnings || [])];
      const uniqueWarnings = [...new Set(warnings)];
      if (uniqueWarnings.length) {
        const list = el("ul", "lks-ws-quality-warnings");
        for (const line of uniqueWarnings.slice(0, 6)) list.appendChild(el("li", "", line));
        box.appendChild(list);
      }
      detail.appendChild(box);
    }

    for (const [key, label] of [
      ["abstract", "研究摘要"], ["background", "研究背景"], ["method", "研究方法"],
      ["sourceOverview", "来源与内容质量"], ["discussion", "综合讨论"], ["conclusion", "研究结论"],
    ]) {
      if (report[key]) {
        detail.appendChild(el("h4", "", label));
        detail.appendChild(el("p", "", report[key]));
      }
    }
    const findings = Array.isArray(report.keyFindings) ? report.keyFindings.filter((item) => !isPlaceholderAnalysisText(item)) : [];
    if (findings.length) {
      detail.appendChild(el("h4", "", "主要发现"));
      const list = el("ul", "lks-ws-list");
      for (const item of findings.slice(0, 12)) list.appendChild(el("li", "", item));
      detail.appendChild(list);
    }
    renderViewpoints(task, detail);
    const evidenceRows = Array.isArray(report.evidence) ? report.evidence.filter((row) => !isPlaceholderAnalysisText(row.claim || row.summary)) : [];
    if (evidenceRows.length) {
      detail.appendChild(el("h4", "", "关键证据"));
      const table = el("div", "lks-ws-evidence");
      for (const row of evidenceRows.slice(0, 12)) {
        const item = el("div", "lks-ws-evidence-row");
        item.appendChild(el("strong", "", row.claim || row.summary || "证据"));
        item.appendChild(el("span", "lks-ws-muted", row.supporting_source_ids?.join("、") || row.sourceId || ""));
        table.appendChild(item);
      }
      detail.appendChild(table);
    }
    renderEvidenceChain(task, detail);
    renderSearchStats(task, detail);
    renderSourceAssessment(task, detail);
    renderTraceability(task, detail);
    renderReportSections(task, detail);
    renderQualityV3(task, detail);
    if (Array.isArray(task.adaptiveRounds) && task.adaptiveRounds.length) {
      detail.appendChild(el("h4", "", "自适应探索轮次"));
      const rounds = el("div", "lks-ws-evidence");
      for (const round of task.adaptiveRounds.slice(0, 3)) {
        const row = el("div", "lks-ws-round");
        row.appendChild(el("strong", "lks-ws-round-label", `第 ${round.round || 1} 轮`));
        const counts = `知乎搜索 ${round.zhihuSearches || 0} · Web 搜索 ${round.webSearches || 0} · 失败 ${round.failedSearches || 0} · 新增来源 ${round.newSources || 0} · 新增独立来源 ${round.newIndependentSources || 0} · 新证据 ${round.newEvidence || 0} · 新分析 ${round.newAnalyses || 0}`;
        const plan = Array.isArray(round.queryPlan) && round.queryPlan.length
          ? round.queryPlan.map((item) => `[${item.provider === "web" ? "Web" : "知乎"}] ${item.query}`).join(" / ")
          : (round.queries || []).join(" / ");
        row.appendChild(el("span", "lks-ws-muted", `${counts}${plan ? ` · 查询：${plan}` : ""}`));
        const types = round.sourceTypes && Object.keys(round.sourceTypes).length
          ? `来源类型：${Object.entries(round.sourceTypes).map(([type, count]) => `${sourceTypeLabelZh(type)} ${count}`).join(" · ")}`
          : "";
        if (types) row.appendChild(el("span", "lks-ws-muted", types));
        const qualityBits = [];
        if (round.qualityBefore !== null && round.qualityBefore !== undefined) qualityBits.push(`质量 ${round.qualityBefore}→${round.qualityAfter ?? "?"}`);
        if (typeof round.qualityDelta === "number") qualityBits.push(`变化 ${round.qualityDelta > 0 ? "+" : ""}${round.qualityDelta}`);
        if (typeof round.marginalBenefit === "number") qualityBits.push(`边际收益 ${Math.round(round.marginalBenefit * 100)}%`);
        if (Array.isArray(round.resolvedGapIds) && round.resolvedGapIds.length) qualityBits.push(`消解缺口 ${round.resolvedGapIds.length}`);
        if (Array.isArray(round.unresolvedGapIds) && round.unresolvedGapIds.length) qualityBits.push(`剩余缺口 ${round.unresolvedGapIds.length}`);
        if (qualityBits.length) row.appendChild(el("span", "lks-ws-muted", qualityBits.join(" · ")));
        if (round.effect && typeof round.effect === "object") {
          const unmet = Array.isArray(round.effect.unmet) ? round.effect.unmet : [];
          const text = round.effect.positive
            ? "增量：正向（六条判据全部满足）"
            : `增量：未满足 ${unmet.map((key) => EFFECT_UNMET_LABEL[key] || key).join("、")}`;
          row.appendChild(el("span", "lks-ws-muted", text));
        }
        if (round.quotaBlocked) row.appendChild(el("span", "lks-ws-muted", "配额：有相关结果被来源上限拦下"));
        const failures = Array.isArray(round.failureReasons) && round.failureReasons.length
          ? `本轮失败：${round.failureReasons.slice(0, 3).map((reason) => String(reason).replace(/^[a-z_]+:\s*/, "")).join("；")}`
          : "";
        if (failures) row.appendChild(el("span", "lks-ws-muted", failures));
        rounds.appendChild(row);
      }
      if (task.adaptiveStopReason) rounds.appendChild(el("p", "lks-ws-muted", `停止原因：${stopReasonLabel(task.adaptiveStopReason)}`));
      detail.appendChild(rounds);
      const openGaps = (Array.isArray(task.gaps) ? task.gaps : []).filter((gap) => !gap.status || ["open", "searching", "blocked"].includes(gap.status));
      if (openGaps.length) {
        detail.appendChild(el("h4", "", "未解决的知识缺口"));
        const box = el("div", "lks-ws-evidence");
        for (const gap of openGaps.slice(0, 8)) {
          const row = el("div", "lks-ws-evidence-row");
          row.appendChild(el("strong", "", gap.description || gapTypeLabel(gap.type)));
          const confidence = typeof gap.confidence === "number" ? ` · 置信度 ${Math.round(gap.confidence * 100)}%` : "";
          const basisKind = gap.provenance ? (gap.provenance.observed ? "观测到" : "规则推测") : "";
          const basis = Array.isArray(gap.provenance?.basis) && gap.provenance.basis.length ? ` · 依据：${gap.provenance.basis.slice(0, 2).join("；")}` : "";
          row.appendChild(el("span", "lks-ws-muted", `${gapTypeLabel(gap.type)}${confidence}${basisKind ? ` · ${basisKind}` : ""} · 偏好来源：${preferredSourceLabel(gap.preferredSource)} · 状态：${gapStatusLabel(gap.status)}${gap.sourceReason ? ` · ${gap.sourceReason}` : ""}${basis}`));
          box.appendChild(row);
        }
        detail.appendChild(box);
      }
    }
    if (Array.isArray(report.comparison) && report.comparison.length) {
      detail.appendChild(el("h4", "", "观点比较"));
      const table = el("div", "lks-ws-evidence");
      for (const row of report.comparison.slice(0, 12)) {
        const item = el("div", "lks-ws-evidence-row");
        item.appendChild(el("strong", "", row.dimension || "比较维度"));
        item.appendChild(el("span", "lks-ws-muted", row.summary || ""));
        table.appendChild(item);
      }
      detail.appendChild(table);
    }
    if (Array.isArray(report.sourceAnalyses) && report.sourceAnalyses.length) {
      detail.appendChild(el("h4", "", "逐篇观点与证据"));
      for (const analysis of report.sourceAnalyses.slice(0, 10)) {
        const box = el("details", "lks-ws-analysis");
        const kindLabel = CONTENT_KIND_LABELS[analysis.contentKind] || "";
        const skipLabel = analysis.evidenceEligible === false && analysis.ineligibilityReason
          ? ` · 未进入证据分析：${INELIGIBILITY_LABELS[analysis.ineligibilityReason] || analysis.ineligibilityReason}`
          : "";
        const kindPart = kindLabel ? ` · ${kindLabel}` : "";
        const summary = el("summary", "", `${analysis.title || analysis.sourceId || "来源"} · ${contentStatusLabel(analysis.contentStatus)}${kindPart}${skipLabel}`);
        box.appendChild(summary);
        if (analysis.summary) box.appendChild(el("p", "", isPlaceholderAnalysisText(analysis.summary) ? "该来源未形成可用的结构化结论。" : analysis.summary));
        if (Array.isArray(analysis.keyPoints) && analysis.keyPoints.length) {
          const list = el("ul", "lks-ws-list");
          for (const point of analysis.keyPoints.slice(0, 8)) list.appendChild(el("li", "", point));
          box.appendChild(list);
        }
        detail.appendChild(box);
      }
    }
    if (Array.isArray(report.references) && report.references.length) {
      detail.appendChild(el("h4", "", "来源与引用"));
      const checks = report.references.map(citationCheckOf);
      const counts = { verified: 0, missing_source: 0, missing_excerpt: 0, unverified: 0 };
      for (const check of checks) counts[check.key] = (counts[check.key] || 0) + 1;
      detail.appendChild(el("p", "lks-ws-muted", `已验证 ${counts.verified} · 无摘录 ${counts.missing_excerpt} · 来源缺失 ${counts.missing_source} · 未通过 ${report.references.length - counts.verified}`));
      const list = el("div", "lks-ws-references");
      for (let index = 0; index < report.references.length; index += 1) {
        const ref = report.references[index];
        const check = checks[index];
        const item = el("div", "lks-ws-reference");
        item.appendChild(el("strong", "", ref.title || ref.sourceId || "来源"));
        item.appendChild(el("span", "lks-ws-muted", ref.url || ""));
        item.appendChild(badge(check.label, check.key === "verified" ? "ok" : "warn"));
        const refId = evidenceIdLabel(ref.evidenceId);
        if (refId) item.appendChild(el("span", "lks-ws-evidence-id", refId));
        item.appendChild(el("span", "lks-ws-muted", `摘录 ${ref.excerptLength ?? String(ref.excerpt || "").trim().length} 字 · ${check.reason}`));
        if (check.hidden) {
          item.appendChild(el("span", "lks-ws-muted", "模型概述（非原文，已隐藏）"));
        }
        if (ref.legacyVerificationStatus && ref.legacyVerificationStatus !== ref.verificationStatus) {
          item.appendChild(el("span", "lks-ws-muted", `历史标记 ${ref.legacyVerificationStatus}，已按统一核验重判`));
        }
        list.appendChild(item);
      }
      detail.appendChild(list);
    }
    if (Array.isArray(report.futureResearch) && report.futureResearch.length) {
      detail.appendChild(el("h4", "", "后续研究"));
      const list = el("ul", "lks-ws-list");
      for (const item of report.futureResearch.slice(0, 10)) list.appendChild(el("li", "", item));
      detail.appendChild(list);
    }
    if (Array.isArray(report.limitations) && report.limitations.length) {
      detail.appendChild(el("h4", "", "局限"));
      const list = el("ul", "lks-ws-list");
      for (const item of report.limitations.slice(0, 10)) list.appendChild(el("li", "", item));
      detail.appendChild(list);
    }
  }

  function reportMarkdown(task) {
    const report = task?.report || {};
    const lines = [`# ${report.title || task?.query || "研究报告"}`, ""];
    for (const [key, label] of [["abstract", "摘要"], ["background", "背景"], ["method", "方法"], ["sourceOverview", "来源质量"], ["discussion", "讨论"], ["conclusion", "结论"]]) {
      if (report[key]) lines.push(`## ${label}`, "", String(report[key]), "");
    }
    if (Array.isArray(report.keyFindings)) {
      lines.push("## 主要发现", "");
      report.keyFindings.filter((item) => !isPlaceholderAnalysisText(item)).forEach((item, index) => lines.push(`${index + 1}. ${item}`));
      lines.push("");
    }
    if (Array.isArray(report.comparison) && report.comparison.length) {
      lines.push("## 观点比较", "");
      report.comparison.forEach((row) => lines.push(`- **${row.dimension || "维度"}**：${row.summary || ""}`));
      lines.push("");
    }
    if (Array.isArray(report.evidence) && report.evidence.length) {
      lines.push("## 关键证据", "");
      report.evidence.filter((row) => !isPlaceholderAnalysisText(row.claim)).forEach((row) => lines.push(`- ${row.claim || ""}（${row.type || "unknown"}，${row.verificationStatus || "unverified"}）`));
      lines.push("");
    }
    if (Array.isArray(report.sourceAnalyses) && report.sourceAnalyses.length) {
      lines.push("## 逐篇分析", "");
      report.sourceAnalyses.forEach((item) => {
        lines.push(`### ${item.title || item.sourceId || "来源"}`, "", `状态：${contentStatusLabel(item.contentStatus)}`, "");
        if (item.summary && !isPlaceholderAnalysisText(item.summary)) lines.push(item.summary, "");
        if (Array.isArray(item.keyPoints)) item.keyPoints.forEach((point) => lines.push(`- ${point}`));
        lines.push("");
      });
    }
    if (Array.isArray(report.limitations) && report.limitations.length) {
      lines.push("## 局限", "");
      report.limitations.forEach((item) => lines.push(`- ${item}`));
      lines.push("");
    }
    if (Array.isArray(report.futureResearch) && report.futureResearch.length) {
      lines.push("## 后续研究", "");
      report.futureResearch.forEach((item) => lines.push(`- ${item}`));
      lines.push("");
    }
    if (Array.isArray(report.references)) {
      lines.push("## 来源", "");
      report.references.forEach((ref) => {
        const check = citationCheckOf(ref);
        const excerpt = String(ref.excerpt || "").trim();
        lines.push(`- ${ref.title || ref.sourceId || "来源"}: ${ref.url || ""}（${check.label}；${check.reason}；摘录 ${excerpt.length} 字）`);
        if (excerpt) lines.push(`  > ${excerpt.slice(0, 300)}`);
      });
      lines.push("");
    }
    lines.push("---", `任务：${task?.taskId || ""}`, `生成：刘看山知识探索工作台`);
    return lines.join("\n");
  }

  function exportReport(task) {
    try {
      const blob = new Blob([reportMarkdown(task)], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${(task.report?.title || "research-report").replace(/[\\/:*?"<>|]/g, "-").slice(0, 60)}.md`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toastMessage("Markdown 已导出。", "ok");
    } catch (error) {
      toastMessage(error.message || "导出失败。", "warn");
    }
  }

  async function deleteTask(task) {
    if (!window.confirm("删除报告任务不会删除已存入知识库的资产。确认删除？")) return;
    const result = await api()?.deleteResearch?.({ taskId: task.taskId });
    if (result?.ok === false) return toastMessage(result.error?.message || "删除失败。", "warn");
    toastMessage("报告任务已删除。");
    state.reportTask = null;
    const detail = root.querySelector("#lks-ws-report-detail");
    if (detail) detail.hidden = true;
    await loadTasks();
  }

  async function discoverSearch() {
    const input = root.querySelector("#lks-ws-discover-query");
    const query = String(input?.value || "").trim();
    if (!query) return toastMessage("请输入搜索关键词。", "warn");
    state.discover.query = query;
    state.discover.mode = "search";
    await runDiscover();
  }

  async function discoverHot() {
    state.discover.mode = "hot";
    state.discover.query = "";
    await runDiscover();
  }

  async function runDiscover() {
    const status = root.querySelector("#lks-ws-discover-status");
    const list = root.querySelector("#lks-ws-discover-results");
    if (status) status.textContent = "正在请求知乎…";
    if (list) clear(list);
    state.discover.loading = true;
    const result = state.discover.mode === "hot"
      ? await api()?.zhihuHot?.({ limit: 10 })
      : await api()?.zhihuSearch?.({ query: state.discover.query, count: 8 });
    state.discover.loading = false;
    if (result?.ok === false) {
      state.discover.error = result.error?.message || "知乎请求失败。";
      if (status) status.textContent = state.discover.error;
      return;
    }
    const data = result?.data || {};
    state.discover.items = Array.isArray(data.items) ? data.items : Array.isArray(data.results) ? data.results : Array.isArray(data.list) ? data.list : [];
    if (status) status.textContent = `已返回 ${state.discover.items.length} 条结果 · ${data.sourceMethod || "真实接口"}`;
    renderDiscoverResults();
  }

  function renderDiscoverResults() {
    const list = root.querySelector("#lks-ws-discover-results");
    if (!list) return;
    clear(list);
    root.querySelectorAll(".lks-ws-filter").forEach((chip) => {
      const active = chip.dataset.filter === state.discover.filter;
      chip.classList.toggle("is-active", active);
      chip.setAttribute("aria-pressed", active ? "true" : "false");
    });
    if (!state.discover.items.length) { list.appendChild(empty("没有返回结果，请换一个关键词或检查知乎 CLI 状态。")); return; }
    const items = state.discover.filter === "all"
      ? state.discover.items
      : state.discover.items.filter((item) => (item.contentType || item.type) === state.discover.filter);
    if (!items.length) { list.appendChild(empty("当前类型没有结果，切换其他筛选试试。")); return; }
    for (const item of items) {
      const card = el("button", "lks-ws-result");
      card.type = "button";
      const top = el("div", "lks-ws-result-top");
      top.appendChild(badge(item.contentType || item.type || "内容"));
      if (item.author?.name || item.author) top.appendChild(el("span", "lks-ws-muted", item.author?.name || item.author));
      if (item.sourceMethod) top.appendChild(badge(item.sourceMethod, "ok"));
      card.appendChild(top);
      card.appendChild(el("strong", "", item.title || "未命名内容"));
      const summary = item.summary || item.snippet || item.excerpt || "";
      if (summary) card.appendChild(el("p", "lks-ws-result-summary", summary));
      card.addEventListener("click", () => showDiscoverDetail(item));
      list.appendChild(card);
    }
  }

  async function showDiscoverDetail(item) {
    state.detail = item;
    const box = root.querySelector("#lks-ws-discover-detail");
    if (!box) return;
    clear(box);
    box.hidden = false;
    const actions = el("div", "lks-ws-actions");
    actions.appendChild(button("返回结果", () => { box.hidden = true; }, "lks-ws-link"));
    actions.appendChild(button("保存到知识库", () => saveSearchResult(item), "lks-ws-primary"));
    actions.appendChild(button("以此发起研究", () => {
      switchTab("home");
      const input = root.querySelector("#lks-ws-research-input");
      if (input) input.value = item.title || state.discover.query;
      toastMessage("已填入研究问题，请确认后开始。");
    }, "lks-ws-outline"));
    box.appendChild(actions);
    box.appendChild(el("h2", "", item.title || "内容详情"));
    box.appendChild(el("p", "lks-ws-muted", `${item.contentType || item.type || "内容"} · ${item.sourceMethod || ""}`));
    const summary = item.summary || item.snippet || item.content || "";
    box.appendChild(el("p", "", summary));
    if (item.url) {
      const link = el("a", "lks-ws-link", item.url);
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      box.appendChild(link);
    }
    const content = await api()?.zhihuContent?.({ url: item.url });
    if (content?.ok === false) {
      box.appendChild(el("p", "lks-ws-warning", content.error?.message || "该内容无已缓存正文，只能显示搜索摘要。"));
    } else if (content?.data?.content) {
      box.appendChild(el("h4", "", "已缓存正文"));
      box.appendChild(el("p", "lks-ws-pre", content.data.content.slice(0, 8000)));
    }
  }

  async function saveSearchResult(item) {
    const type = item.contentType === "article" ? "zhihu_article" : item.contentType === "answer" ? "zhihu_answer" : "zhihu_question";
    const result = await api()?.kbRequest?.("/kb/assets", {
      method: "POST",
      body: {
        type,
        title: item.title || "知乎内容",
        summary: item.summary || item.snippet || "",
        content: item.content || item.snippet || "",
        source: { url: item.url || "", type: "zhihu", author: item.author?.name || item.author || "", method: item.sourceMethod || "official_api" },
        tags: Array.isArray(item.tags) ? item.tags : [],
      },
    });
    if (!result) return toastMessage("保存失败。", "warn");
    if (result.duplicate) return toastMessage("该来源已在知识库中。");
    toastMessage("已保存到知识库。", "ok");
  }

  async function open(options = {}) {
    if (!root) mount();
    state.open = true;
    state.error = "";
    root.hidden = false;
    document.body.classList.add("lks-workspace-open");
    if (options.tab) switchTab(options.tab);
    await loadStatus();
    await loadTasks();
    await maybeOnboarding();
    if (options.onboarding) openOnboarding(0, true);
    if (options.taskId) {
      const task = state.tasks.find((item) => item.taskId === options.taskId);
      if (task) openTask(task);
    }
  }

  function close() {
    state.open = false;
    state.onboarding.visible = false;
    window.clearTimeout(state.pollTimer);
    state.pollTimer = null;
    if (root) root.hidden = true;
    document.body.classList.remove("lks-workspace-open");
  }

  const module = { mount, open, close, get isOpen() { return state.open; } };
  window.LiuKanshanKnowledgeWorkspace = module;
})();

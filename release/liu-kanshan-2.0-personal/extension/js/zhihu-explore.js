/* 阶段三十二：知乎搜索/热榜发现面板。
 * 只调用本地 Agent Core 的 /zhihu/*；不持有 Key，不访问 Cookie，不抓取页面。
 */
(function () {
  "use strict";
  if (window.LiuKanshanZhihuExplore) return;

  const TYPE_LABELS = { question: "问题", answer: "回答", article: "专栏文章", pin: "想法", video: "视频" };
  const SOURCE_LABELS = { official_api: "官方接口", page_dom: "页面读取", manual_selection: "手动选区", user_provided: "用户提供", mock_data: "模拟数据" };
  const state = { open: false, tab: "search", items: [], query: "", busy: false, error: "" };
  let panelEl = null;
  let root = null;

  function api() {
    return window.LiuKanshanAgent || null;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function setStatus(message, tone) {
    const node = root?.querySelector(".lks-zhihu-status");
    if (!node) return;
    node.textContent = message || "";
    node.dataset.tone = tone || "";
  }

  function openLink(url) {
    if (!/^https?:/i.test(String(url || ""))) return;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function analyzeItem(item) {
    const summary = String(item.summary || item.snippet || "").trim();
    if (!summary) {
      setStatus("这条内容没有可用摘要，暂时不能分析。", "warn");
      return;
    }
    window.dispatchEvent(new CustomEvent("lks-zhihu-analyze", {
      detail: { title: item.title || "知乎内容", url: item.url || "", summary },
    }));
    close();
  }

  function render() {
    if (!root) return;
    root.querySelectorAll("[data-tab]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.tab === state.tab);
    });
    root.querySelector(".lks-zhihu-searchrow").hidden = state.tab !== "search";
    const list = root.querySelector(".lks-zhihu-list");
    list.textContent = "";
    if (state.busy) {
      list.appendChild(el("p", "lks-zhihu-empty", "正在向知乎获取内容…"));
      return;
    }
    if (state.error) {
      list.appendChild(el("p", "lks-zhihu-empty", state.error));
      return;
    }
    if (!state.items.length) {
      list.appendChild(el("p", "lks-zhihu-empty", state.tab === "hot" ? "热榜暂无内容。" : "输入关键词搜索知乎问题、回答与文章。"));
      return;
    }
    for (const item of state.items) {
      const card = el("article", "lks-zhihu-item");
      const head = el("div", "lks-zhihu-item-head");
      head.appendChild(el("span", "lks-zhihu-type", item.typeLabel || TYPE_LABELS[item.contentType] || "内容"));
      if (item.sourceMethod) head.appendChild(el("span", "lks-zhihu-source", SOURCE_LABELS[item.sourceMethod] || "来源"));
      if (item.author) head.appendChild(el("span", "lks-zhihu-author", item.author));
      card.appendChild(head);
      card.appendChild(el("h4", "lks-zhihu-title", item.title || "未命名内容"));
      if (item.summary) card.appendChild(el("p", "lks-zhihu-summary", item.summary));
      const actions = el("div", "lks-zhihu-actions");
      if (item.url) {
        const open = el("button", "lks-zhihu-link", "打开原文");
        open.type = "button";
        open.addEventListener("click", () => openLink(item.url));
        actions.appendChild(open);
      }
      const analyze = el("button", "lks-zhihu-analyze", "交给刘看山");
      analyze.type = "button";
      analyze.addEventListener("click", () => analyzeItem(item));
      actions.appendChild(analyze);
      card.appendChild(actions);
      list.appendChild(card);
    }
  }

  async function load(mode) {
    const agent = api();
    if (!agent) {
      state.error = "刘看山 Agent 接口尚未加载。";
      render();
      return;
    }
    state.busy = true;
    state.error = "";
    state.tab = mode;
    render();
    try {
      const result = mode === "hot"
        ? await agent.zhihuHot({ limit: 10 })
        : await agent.zhihuSearch({ query: state.query, count: 5 });
      if (!result || result.ok !== true || !result.data) {
        state.items = [];
        state.error = result?.error?.message || "知乎能力暂时不可用。";
      } else {
        state.items = Array.isArray(result.data.items) ? result.data.items : [];
        if (!state.items.length) state.error = mode === "hot" ? "热榜暂时为空。" : "没有找到相关知乎内容。";
      }
      setStatus(state.error, state.error ? "warn" : "");
    } catch {
      state.items = [];
      state.error = "知乎能力暂时不可用。";
      setStatus(state.error, "warn");
    } finally {
      state.busy = false;
      render();
    }
  }

  function mount(host) {
    if (root) return;
    panelEl = host;
    root = el("section", "lks-zhihu-explore");
    root.id = "lks-zhihu-explore";
    root.hidden = true;
    root.setAttribute("aria-label", "知乎发现");

    const header = el("div", "lks-zhihu-header");
    header.appendChild(el("strong", "lks-zhihu-heading", "发现知乎"));
    const closeBtn = el("button", "lks-zhihu-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭知乎发现");
    closeBtn.addEventListener("click", close);
    header.appendChild(closeBtn);
    root.appendChild(header);

    const tabs = el("div", "lks-zhihu-tabs");
    for (const [id, label] of [["search", "搜索"], ["hot", "热榜"]]) {
      const button = el("button", "lks-zhihu-tab", label);
      button.type = "button";
      button.dataset.tab = id;
      button.addEventListener("click", () => {
        if (id === "hot") load("hot");
        else { state.tab = "search"; state.items = []; render(); }
      });
      tabs.appendChild(button);
    }
    root.appendChild(tabs);

    const searchRow = el("form", "lks-zhihu-searchrow");
    const input = el("input", "lks-zhihu-input");
    input.type = "search";
    input.placeholder = "搜索知乎问题、回答、文章…";
    input.setAttribute("aria-label", "知乎搜索关键词");
    const submit = el("button", "lks-zhihu-submit", "搜索");
    submit.type = "submit";
    searchRow.appendChild(input);
    searchRow.appendChild(submit);
    searchRow.addEventListener("submit", (event) => {
      event.preventDefault();
      state.query = input.value.trim();
      if (!state.query) {
        setStatus("请输入关键词。", "warn");
        return;
      }
      load("search");
    });
    root.appendChild(searchRow);

    const status = el("p", "lks-zhihu-status");
    status.setAttribute("role", "status");
    root.appendChild(status);
    const list = el("div", "lks-zhihu-list");
    list.setAttribute("aria-live", "polite");
    root.appendChild(list);
    root.appendChild(el("p", "lks-zhihu-foot", "搜索与热榜来自本机知乎开放能力；摘要不代表全文。"));

    panelEl.appendChild(root);
    render();
  }

  function open() {
    if (!root) return;
    state.open = true;
    root.hidden = false;
    root.querySelector(".lks-zhihu-input")?.focus();
  }

  function close() {
    state.open = false;
    if (root) root.hidden = true;
  }

  window.LiuKanshanZhihuExplore = { mount, open, close, search: (query) => { state.query = query; return load("search"); }, hot: () => load("hot") };
})();

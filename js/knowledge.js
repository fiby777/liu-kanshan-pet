/* 阶段三十三：知识分析覆盖层。只调用本地 Agent Core；不直连模型。 */
(function () {
  "use strict";
  if (window.LiuKanshanKnowledge) return;

  const STORAGE_KEY = "knowledgeReports";
  const MAX_REPORTS = 50;
  const state = { open: false, tab: "single", busy: false, error: "", result: null, saved: false };
  let panel = null;
  let root = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function api() { return window.LiuKanshanAgent || null; }
  function setStatus(message, tone) {
    const node = root?.querySelector(".lks-knowledge-status");
    if (!node) return;
    node.textContent = message || "";
    node.dataset.tone = tone || "";
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function section(title, text) {
    const box = el("div", "lks-knowledge-section");
    box.appendChild(el("h4", "", title));
    box.appendChild(el("p", "", text || "未提供"));
    return box;
  }

  function listBlock(title, items, render) {
    const box = el("div", "lks-knowledge-section");
    box.appendChild(el("h4", "", title));
    if (!Array.isArray(items) || !items.length) {
      box.appendChild(el("p", "lks-knowledge-muted", "原文未提供"));
      return box;
    }
    const list = el("ul", "lks-knowledge-list");
    for (const item of items.slice(0, 12)) {
      const li = el("li", "");
      if (typeof render === "function") render(li, item);
      else li.textContent = typeof item === "string" ? item : (item.content || item.claim || item.statement || "");
      list.appendChild(li);
    }
    box.appendChild(list);
    return box;
  }

  function sourceBlock(sources) {
    const box = el("div", "lks-knowledge-section");
    box.appendChild(el("h4", "", "来源"));
    const list = el("div", "lks-knowledge-sources");
    (Array.isArray(sources) ? sources : []).slice(0, 12).forEach((source, index) => {
      const row = el("a", "lks-knowledge-source", `[${index + 1}] ${source.title || source.sourceContentId || "知乎内容"}`);
      row.href = source.sourceUrl || "#";
      row.target = "_blank";
      row.rel = "noopener noreferrer";
      if (!source.sourceUrl) row.removeAttribute("href");
      list.appendChild(row);
    });
    if (!list.childNodes.length) list.appendChild(el("p", "lks-knowledge-muted", "原文未提供"));
    box.appendChild(list);
    return box;
  }

  function comparisonBlock(comparison, sources) {
    const box = el("div", "lks-knowledge-section");
    box.appendChild(el("h4", "", "观点比较"));
    const rows = Array.isArray(comparison?.rows) ? comparison.rows : [];
    if (!rows.length) {
      box.appendChild(el("p", "lks-knowledge-muted", "没有可比较的维度。"));
      return box;
    }
    const table = el("table", "lks-knowledge-table");
    const head = el("tr");
    head.appendChild(el("th", "", "维度"));
    const ids = Array.from(new Set(rows.flatMap((row) => (row.values || []).map((cell) => cell.sourceContentId)).filter(Boolean)));
    for (const id of ids) {
      const source = (sources || []).find((item) => item.sourceContentId === id || item.contentId === id);
      head.appendChild(el("th", "", source?.title || source?.author || id || "回答"));
    }
    table.appendChild(head);
    for (const row of rows) {
      const tr = el("tr");
      tr.appendChild(el("td", "", row.dimension || "未命名"));
      for (const id of ids) {
        const cell = (row.values || []).find((entry) => entry.sourceContentId === id);
        tr.appendChild(el("td", "", cell && cell.status !== "not_provided" ? cell.value : "未提供"));
      }
      table.appendChild(tr);
    }
    box.appendChild(table);
    return box;
  }

  function render() {
    if (!root) return;
    const body = root.querySelector(".lks-knowledge-body");
    clear(body);
    root.querySelectorAll("[data-ktab]").forEach((button) => button.classList.toggle("is-active", button.dataset.ktab === state.tab));
    root.querySelector(".lks-knowledge-single").hidden = state.tab !== "single";
    root.querySelector(".lks-knowledge-multi").hidden = state.tab !== "multi";
    if (state.busy) body.appendChild(el("p", "lks-knowledge-muted", "正在分析，请稍候…"));
    else if (state.error) body.appendChild(el("p", "lks-knowledge-error", state.error));
    else if (!state.result) body.appendChild(el("p", "lks-knowledge-muted", "选择单篇分析或多观点比较。"));
    else {
      const result = state.result;
      if (result.kind === "single") {
        body.appendChild(section("主题", result.summary?.topic));
        body.appendChild(section("主要观点", result.summary?.main_point));
        body.appendChild(section("价值", result.summary?.value));
        body.appendChild(section("结论", result.summary?.conclusion));
        body.appendChild(listBlock("核心观点", result.viewpoints, (li, item) => {
          li.appendChild(el("strong", "", item.content || ""));
          if (item.explanation) li.appendChild(el("span", "", `：${item.explanation}`));
        }));
        body.appendChild(listBlock("关键概念", result.concepts, (li, item) => {
          li.appendChild(el("strong", "", item.term || ""));
          if (item.meaning) li.appendChild(el("span", "", `：${item.meaning}`));
        }));
        body.appendChild(listBlock("证据与分类", result.classifications, (li, item) => {
          li.textContent = `${item.claim || ""}（${item.type || "未分类"} / ${item.status || "未验证"}）`;
        }));
        body.appendChild(listBlock("值得继续思考", result.questions));
        body.appendChild(sourceBlock(result.sources));
      } else {
        body.appendChild(section("核心摘要", result.summary));
        body.appendChild(comparisonBlock(result.comparison, result.sources));
        body.appendChild(listBlock("共同观点/共识", result.consensus, (li, item) => {
          li.textContent = `${item.statement || ""}（${item.type || "explicit"}）`;
        }));
        body.appendChild(listBlock("争议", result.disagreements, (li, item) => {
          li.textContent = `${item.issue || ""}：${item.positionA?.claim || "未提供"} / ${item.positionB?.claim || "未提供"}`;
        }));
        body.appendChild(listBlock("证据与局限", result.evidence, (li, item) => {
          li.textContent = `${item.claim || ""}（${item.status || "未验证"}）`;
        }));
        body.appendChild(listBlock("不确定性", result.uncertainties));
        body.appendChild(section("AI 综合分析（非作者原话）", result.integrated_analysis));
        body.appendChild(listBlock("后续研究问题", result.further_questions));
        body.appendChild(sourceBlock(result.sources));
      }
      const actions = el("div", "lks-knowledge-actions");
      const save = el("button", "lks-knowledge-save", state.saved ? "已保存" : "保存报告");
      save.type = "button";
      save.disabled = state.saved;
      save.addEventListener("click", saveReport);
      actions.appendChild(save);
      body.appendChild(actions);
    }
  }

  function setTab(tab) {
    state.tab = tab === "multi" ? "multi" : "single";
    state.error = "";
    render();
  }

  async function analyzeCurrent() {
    if (state.busy) return;
    const reader = window.LiuKanshanReader;
    if (!reader || typeof reader.readCurrentZhihuPage !== "function") {
      state.error = "当前页面没有可用的正文读取器。";
      render();
      return;
    }
    state.busy = true; state.error = ""; state.result = null; state.saved = false; render();
    try {
      const extract = await reader.readCurrentZhihuPage();
      if (!extract || extract.success === false || !String(extract.content || "").trim()) {
        throw new Error(extract?.message || "没有读取到正文，请先选中文字或打开可见正文。");
      }
      const result = await api().knowledgeAnalyze({
        content: extract.content, contentId: extract.contentId || extract.content_id || "",
        title: extract.title || "", author: extract.author || "", url: extract.url || location.href,
        contentType: extract.content_type || extract.contentType || "generic_text", sections: extract.sections || [],
      });
      if (!result || result.ok !== true || !result.data) throw new Error(result?.error?.message || "知识分析暂时不可用。");
      state.result = result.data;
      setStatus("分析完成；来源与不确定性已保留。", "");
   
    } catch (error) {
      state.error = error?.message || "知识分析失败。";
      setStatus(state.error, "warn");
    } finally {
      state.busy = false; render();
    }
  }

  async function compareUrls() {
    if (state.busy) return;
    const input = root.querySelector(".lks-knowledge-urls");
    const urls = String(input?.value || "").split(/\s+/).map((item) => item.trim()).filter(Boolean).slice(0, 5);
    if (urls.length < 2) { state.error = "至少需要两条已打开并缓存的知乎内容链接。"; render(); return; }
    state.busy = true; state.error = ""; state.result = null; state.saved = false; render();
    try {
      const result = await api().knowledgeCompare({ urls });
      if (!result || result.ok !== true || !result.data) throw new Error(result?.error?.message || "知识比较暂时不可用。");
      state.result = result.data;
      setStatus("比较完成；未提供的维度已标记。", "");
    } catch (error) {
      state.error = error?.message || "知识比较失败。";
      setStatus(state.error, "warn");
    } finally { state.busy = false; render(); }
  }

  async function saveReport() {
    if (!state.result || state.saved) return;
    const record = {
      id: state.result.reportId || `report_${Date.now()}`,
      title: state.result.summary?.topic || state.result.title || "知识分析",
      createdAt: new Date().toISOString(),
      version: state.result.version || 1,
      result: state.result,
    };
    try {
      const data = await new Promise((resolve) => chrome.storage.local.get([STORAGE_KEY], resolve));
      const list = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
      const next = [record, ...list.filter((item) => item.id !== record.id)].slice(0, MAX_REPORTS);
      await new Promise((resolve, reject) => chrome.storage.local.set({ [STORAGE_KEY]: next }, () => {
        if (chrome.runtime?.lastError) reject(new Error(chrome.runtime.lastError.message)); else resolve();
      }));
      state.saved = true; setStatus("报告已保存到本地知识分析记录。", "");
      render();
    } catch (error) { setStatus("保存失败：" + (error?.message || "存储不可用"), "warn"); }
  }

  function mount(host) {
    if (root) return;
    panel = host;
    root = el("section", "lks-knowledge");
    root.id = "lks-knowledge";
    root.hidden = true;
    const header = el("div", "lks-knowledge-header");
    header.appendChild(el("strong", "", "知识分析"));
    const library = el("button", "lks-knowledge-library", "知识库");
    library.id = "lks-knowledge-library";
    library.type = "button"; library.addEventListener("click", () => window.LiuKanshanKnowledgeSpace?.open?.());
    header.appendChild(library);
    const close = el("button", "lks-knowledge-close", "×");
    close.type = "button"; close.setAttribute("aria-label", "关闭知识分析");
    close.addEventListener("click", () => window.LiuKanshanKnowledge.close());
    header.appendChild(close);
    root.appendChild(header);
    const tabs = el("div", "lks-knowledge-tabs");
    for (const [id, label] of [["single", "单篇理解"], ["multi", "多观点比较"]]) {
      const button = el("button", "lks-knowledge-tab", label);
      button.type = "button"; button.dataset.ktab = id;
      button.addEventListener("click", () => setTab(id));
      tabs.appendChild(button);
    }
    root.appendChild(tabs);
    const single = el("div", "lks-knowledge-single");
    const read = el("button", "lks-knowledge-primary", "分析当前知乎页面");
    read.type = "button"; read.addEventListener("click", analyzeCurrent);
    single.appendChild(read);
    const multi = el("div", "lks-knowledge-multi");
    multi.appendChild(el("p", "lks-knowledge-muted", "输入 2–5 个已打开并缓存的知乎回答/文章链接："));
    const textarea = el("textarea", "lks-knowledge-urls");
    textarea.rows = 4; textarea.placeholder = "每行一个知乎链接";
    multi.appendChild(textarea);
    const compare = el("button", "lks-knowledge-primary", "比较这些观点");
    compare.type = "button"; compare.addEventListener("click", compareUrls);
    multi.appendChild(compare);
    const status = el("div", "lks-knowledge-status");
    root.appendChild(single); root.appendChild(multi); root.appendChild(status);
    root.appendChild(el("div", "lks-knowledge-body"));
    panel.appendChild(root);
    setTab("single");
  }

  function open() { if (root) { state.open = true; root.hidden = false; render(); } }
  function close() { state.open = false; if (root) root.hidden = true; }
  window.LiuKanshanKnowledge = { mount, open, close };
})();

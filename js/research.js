/* 阶段三十四：自主研究覆盖层。只调用本地 Agent Core；不读网页 Cookie。 */
(function () {
  "use strict";
  if (window.LiuKanshanResearch) return;

  const ACTIVE = new Set(["searching", "analyzing", "evaluating", "continuing", "generating_report"]);
  const state = { open: false, busy: false, task: null, tasks: [], error: "", timer: null };
  let panel = null;
  let root = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function api() { return window.LiuKanshanAgent || null; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function taskOf(result) { return result && result.ok !== false && result.data ? (result.data.task || result.data) : null; }
  function setStatus(message, tone) {
    const node = root?.querySelector(".lks-research-status");
    if (!node) return;
    node.textContent = message || "";
    node.dataset.tone = tone || "";
  }
  function stopPoll() {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
  }
  function schedulePoll() {
    stopPoll();
    if (!state.task || !ACTIVE.has(state.task.status) || !state.open) return;
    state.timer = setTimeout(() => refreshTask(state.task.taskId), 1500);
  }

  function button(label, action, className = "") {
    const node = el("button", "lks-research-action " + className, label);
    node.type = "button";
    node.addEventListener("click", () => runAction(action));
    return node;
  }

  function statusLabel(status, completion) {
    if (status === "completed" && completion === "partial") return "部分完成";
    return ({
      created: "已创建", understanding: "已拆解", waiting_confirmation: "待确认计划",
      searching: "检索中", analyzing: "分析中", evaluating: "评估中", continuing: "继续执行",
      generating_report: "生成报告", completed: "已完成", paused: "已暂停",
      cancelled: "已取消", failed: "失败",
    })[status] || status || "未知";
  }

  function sourceLabel(source) {
    const status = source.contentStatus || (source.availability === "full" ? "FULL_TEXT" : source.availability === "summary" ? "SUMMARY_ONLY" : "FAILED");
    if (status === "FULL_TEXT") return "全文";
    if (status === "PARTIAL_TEXT") return "部分正文";
    if (status === "SUMMARY_ONLY") return "仅摘要";
    if (status === "PENDING") return "待获取";
    return "不可用";
  }

  function renderTextBlocks(section, report) {
    for (const [key, label] of [
      ["abstract", "研究摘要"], ["background", "研究背景与问题"], ["method", "研究方法与资料范围"],
      ["sourceOverview", "来源与内容质量"], ["discussion", "综合讨论"], ["conclusion", "研究结论"],
    ]) {
      if (!report[key]) continue;
      section.appendChild(el("h5", "", label));
      section.appendChild(el("p", "", String(report[key])));
    }
  }

  function renderStringList(section, label, values) {
    if (!Array.isArray(values) || !values.length) return;
    section.appendChild(el("h5", "", label));
    const list = el("ul", "lks-research-list");
    for (const item of values) {
      const text = typeof item === "string" ? item : item.summary || item.content || item.claim || "";
      if (text) list.appendChild(el("li", "", String(text)));
    }
    section.appendChild(list);
  }

  function reportMarkdown(report) {
    const lines = [`# ${report.title || "研究报告"}`, ""];
    for (const [key, label] of [["abstract", "研究摘要"], ["background", "研究背景与问题定义"], ["method", "研究方法与资料范围"], ["sourceOverview", "来源列表及内容质量"], ["discussion", "综合讨论"], ["conclusion", "研究结论"]]) {
      if (report[key]) lines.push(`## ${label}`, "", String(report[key]), "");
    }
    if (report.keyFindings?.length) {
      lines.push("## 核心发现", "");
      for (const item of report.keyFindings) lines.push(`- ${typeof item === "string" ? item : item.summary || item.content || item.claim || ""}`);
      lines.push("");
    }
    if (report.limitations?.length) lines.push("## 研究局限", "", ...report.limitations.map((item) => `- ${item}`), "");
    if (report.futureResearch?.length) lines.push("## 后续研究建议", "", ...report.futureResearch.map((item) => `- ${item}`), "");
    if (report.references?.length) {
      lines.push("## 参考来源", "");
      for (const item of report.references) lines.push(`- ${item.title || item.sourceId || "来源"}：${item.url || "无链接"}（${item.verificationStatus || "unverified"}）`);
    }
    return lines.join("\n").trim() + "\n";
  }

  function renderTask(task) {
    state.task = task;
    const body = root.querySelector(".lks-research-body");
    clear(body);
    const head = el("section", "lks-research-card");
    head.appendChild(el("div", "lks-research-kicker", statusLabel(task.status, task.completion)));
    head.appendChild(el("h3", "", task.title || "未命名研究"));
    head.appendChild(el("p", "lks-research-muted", `${task.topic || ""} · ${task.subQuestions?.length || 0} 个子问题 · ${task.explorationPlan?.length || 0} 个计划步骤`));
    const bar = el("div", "lks-research-progress");
    const fill = el("div", "lks-research-progress-fill");
    fill.style.width = `${Math.max(0, Math.min(100, task.progress?.percent || 0))}%`;
    bar.appendChild(fill);
    head.appendChild(bar);
    head.appendChild(el("p", "lks-research-muted", task.progress?.message || task.stopReason || ""));
    const actions = el("div", "lks-research-actions");
    if (task.status === "created") actions.appendChild(button("拆解问题", "decompose"));
    if (task.status === "understanding") actions.appendChild(button("生成研究计划", "plan"));
    if (task.status === "waiting_confirmation") actions.appendChild(button("开始研究", "start", "is-primary"));
    if (ACTIVE.has(task.status)) {
      actions.appendChild(button("暂停", "pause"));
      actions.appendChild(button("取消", "cancel", "is-danger"));
    }
    if (task.status === "paused") {
      actions.appendChild(button("继续", "resume", "is-primary"));
      actions.appendChild(button("取消", "cancel", "is-danger"));
    }
    if (task.status === "completed" && task.report) {
      actions.appendChild(button("导出 Markdown", "export"));
      actions.appendChild(button("存入知识库", "deposit", "is-primary"));
    }
    if (actions.childNodes.length) head.appendChild(actions);
    body.appendChild(head);

    if (task.explorationPlan?.length) {
      const plan = el("section", "lks-research-section");
      plan.appendChild(el("h4", "", "执行计划"));
      const list = el("ol", "lks-research-steps");
      for (const step of task.explorationPlan.slice(0, 40)) {
        const li = el("li", "lks-research-step");
        li.dataset.status = step.status || "pending";
        li.appendChild(el("strong", "", `${step.stepId} · ${step.objective || step.stepType}`));
        li.appendChild(el("span", "", `${step.selectedTool} · ${step.status || "pending"}`));
        list.appendChild(li);
      }
      plan.appendChild(list);
      body.appendChild(plan);
    }

    if (task.sources?.length) {
      const sources = el("section", "lks-research-section");
      sources.appendChild(el("h4", "", `来源（${task.sources.length}）`));
      for (const source of task.sources.slice(0, 12)) {
        const link = el("a", "lks-research-source", source.title || source.url);
        link.href = source.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.appendChild(el("span", "lks-research-source-badge", sourceLabel(source)));
        sources.appendChild(link);
      }
      body.appendChild(sources);
    }

    if (task.evaluation) {
      const ev = el("section", "lks-research-section");
      ev.appendChild(el("h4", "", "质量与缺口"));
      if (task.evaluation.completeness) {
        const dims = [
          ["内容完整度", task.evaluation.completeness],
          ["证据可信度", task.evaluation.evidenceReliability],
          ["主题覆盖度", task.evaluation.topicCoverage],
        ];
        const dimList = el("ul", "lks-research-list");
        for (const [label, dim] of dims) {
          dimList.appendChild(el("li", "", `${label}：${dim?.label || "无法评估"}${dim?.score == null ? "" : `（${dim.score}/100）`}`));
        }
        ev.appendChild(dimList);
        ev.appendChild(el("p", "", `综合质量：${task.evaluation.overall?.label || task.evaluation.qualityLabel || "无法评估"}${task.evaluation.score == null ? "" : `（${task.evaluation.score}/100，启发式）`}`));
      } else {
        ev.appendChild(el("p", "", `质量分 ${task.evaluation.score ?? "—"}（旧算法）`));
      }
      ev.appendChild(el("p", "", `全文 ${task.evaluation.fullSources ?? 0} · 部分正文 ${task.evaluation.partialSources ?? 0} · 摘要 ${task.evaluation.summarySources ?? 0} · 失败 ${task.evaluation.failedSources ?? 0}`));
      ev.appendChild(el("p", "", `全文率 ${task.evaluation.fullTextRate ?? 0}% · 有效正文率 ${task.evaluation.effectiveTextRate ?? 0}% · 分析完成率 ${task.evaluation.analysisRate ?? 0}% · 已验证引用率 ${task.evaluation.citationRate ?? 0}%`));
      if (task.evaluation.gaps?.length) {
        const list = el("ul", "lks-research-list");
        for (const gap of task.evaluation.gaps) list.appendChild(el("li", "", gap));
        ev.appendChild(list);
      }
      body.appendChild(ev);
    }

    if (task.report) {
      const report = el("section", "lks-research-section");
      report.appendChild(el("h4", "", task.report.title || "正式研究报告"));
      if (task.report.summaryOnly) report.appendChild(el("p", "lks-research-warning", "本报告仅基于官方摘要，未获取全文，不能视为全文研究结论。"));
      else if (task.report.partial) report.appendChild(el("p", "lks-research-warning", "本报告基于部分正文与摘要混合资料，已分别标注分析范围。"));
      renderTextBlocks(report, task.report);
      renderStringList(report, "核心发现", task.report.keyFindings);
      if (task.report.sourceAnalyses?.length) {
        report.appendChild(el("h5", "", "逐篇资料分析"));
        for (const item of task.report.sourceAnalyses.slice(0, 20)) {
          const details = el("details", "lks-research-analysis");
          details.appendChild(el("summary", "", `${item.title || item.sourceId} · ${item.contentStatus}`));
          details.appendChild(el("p", "", item.summary || "未提供分析摘要"));
          renderStringList(details, "关键点", item.keyPoints);
          renderStringList(details, "证据", item.evidence);
          renderStringList(details, "局限", item.limitations);
          report.appendChild(details);
        }
      }
      if (task.report.comparison?.length) {
        report.appendChild(el("h5", "", "多观点比较"));
        for (const row of task.report.comparison) {
          report.appendChild(el("p", "", `${row.dimension || "比较"}：${row.summary || ""}`));
        }
      }
      if (task.evidenceMatrix?.length) {
        report.appendChild(el("h5", "", "证据矩阵"));
        for (const evidence of task.evidenceMatrix.slice(0, 20)) {
          report.appendChild(el("p", "", `${evidence.claim || "未命名证据"} · ${evidence.type || "unknown"} · ${evidence.verificationStatus || "unverified"}`));
        }
      }
      renderStringList(report, "研究局限", task.report.limitations);
      renderStringList(report, "后续研究", task.report.futureResearch);
      if (task.report.references?.length) {
        report.appendChild(el("h5", "", "引用来源"));
        for (const reference of task.report.references.slice(0, 30)) {
          const link = el("a", "lks-research-source", reference.title || reference.sourceId);
          if (reference.url) {
            link.href = reference.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
          }
          link.appendChild(el("span", "lks-research-source-badge", reference.verificationStatus === "verified" ? "已验证" : "未验证"));
          report.appendChild(link);
        }
      }
      body.appendChild(report);
    }
    schedulePoll();
  }

  async function refreshTask(id) {
    if (!api()?.getResearch) return;
    const result = await api().getResearch({ taskId: id });
    const task = taskOf(result);
    if (!task) { setStatus(result?.error?.message || "读取研究任务失败。", "warn"); return; }
    renderTask(task);
  }

  async function refreshList() {
    if (!api()?.listResearch) return;
    const result = await api().listResearch({});
    if (result?.ok === false) { setStatus(result.error?.message || "读取研究历史失败。", "warn"); return; }
    state.tasks = result?.data?.tasks || [];
    const box = root?.querySelector(".lks-research-history");
    if (!box) return;
    clear(box);
    if (!state.tasks.length) { box.appendChild(el("span", "lks-research-muted", "还没有研究任务。")); return; }
    for (const task of state.tasks.slice(0, 12)) {
      const item = el("button", "lks-research-history-item", `${task.title} · ${statusLabel(task.status)}`);
      item.type = "button";
      item.addEventListener("click", () => refreshTask(task.taskId));
      box.appendChild(item);
    }
  }

  async function runAction(action) {
    if (state.busy || !state.task || !api()) return;
    state.busy = true;
    setStatus("正在处理…");
    try {
      if (action === "export") {
        const markdown = reportMarkdown(state.task.report || {});
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${(state.task.title || "研究报告").replace(/[\/:*?"<>|]/g, "_")}.md`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus("Markdown 已导出。");
        return;
      }
      if (action === "deposit") {
        if (!window.LiuKanshanKnowledgeSpace?.deposit) throw new Error("个人知识空间尚未就绪。");
        await window.LiuKanshanKnowledgeSpace.deposit(state.task.taskId);
        setStatus("研究成果已存入知识库。");
        return;
      }
      const fn = {
        decompose: api().decomposeResearch, plan: api().planResearch, start: api().startResearch,
        pause: api().pauseResearch, resume: api().resumeResearch, cancel: api().cancelResearch,
      }[action];
      const result = await fn({ taskId: state.task.taskId });
      const task = taskOf(result);
      if (!task) { setStatus(result?.error?.message || "操作失败。", "warn"); return; }
      setStatus(action === "start" || action === "resume" ? "研究已开始，进度会自动刷新。" : "已更新。");
      renderTask(task);
      refreshList();
    } catch (error) {
      setStatus(error.message || "操作失败。", "warn");
    } finally { state.busy = false; }
  }

  async function createTask() {
    if (state.busy || !api()?.createResearch) return;
    const input = root.querySelector(".lks-research-goal");
    const query = String(input.value || "").trim();
    if (query.length < 4) { setStatus("请把研究目标写得更具体一些。", "warn"); return; }
    state.busy = true;
    setStatus("正在理解研究目标…");
    try {
      const result = await api().createResearch({ query });
      const task = taskOf(result);
      if (!task) { setStatus(result?.error?.details?.clarificationQuestion || result?.error?.message || "创建研究任务失败。", "warn"); return; }
      input.value = "";
      setStatus("任务已创建，可以开始拆解。");
      renderTask(task);
      refreshList();
    } finally { state.busy = false; }
  }

  function mount(host) {
    panel = host;
    if (root) return;
    root = el("section", "lks-research");
    root.id = "lks-research";
    root.hidden = true;
    const head = el("div", "lks-research-head");
    head.appendChild(el("strong", "", "自主研究"));
    const close = el("button", "lks-research-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "关闭自主研究");
    close.addEventListener("click", () => module.close());
    head.appendChild(close);
    root.appendChild(head);
    const form = el("div", "lks-research-form");
    const input = el("textarea", "lks-research-goal");
    input.rows = 3;
    input.placeholder = "例如：研究 AI Agent 在 2025 年的技术路线和主要争议";
    form.appendChild(input);
    const create = el("button", "lks-research-create", "创建研究任务");
    create.type = "button";
    create.addEventListener("click", createTask);
    form.appendChild(create);
    root.appendChild(form);
    const history = el("div", "lks-research-history");
    root.appendChild(history);
    const status = el("p", "lks-research-status");
    root.appendChild(status);
    const body = el("div", "lks-research-body");
    root.appendChild(body);
    panel.appendChild(root);
  }

  const module = {
    mount,
    open() {
      if (!root) return;
      state.open = true;
      root.hidden = false;
      setStatus("");
      refreshList();
      if (state.task) renderTask(state.task);
      else root.querySelector(".lks-research-goal")?.focus();
    },
    close() {
      state.open = false;
      stopPoll();
      if (root) root.hidden = true;
    },
    refresh() { return state.task ? refreshTask(state.task.taskId) : refreshList(); },
  };
  window.LiuKanshanResearch = module;
})();

from pathlib import Path

p = Path('js/knowledge-workspace.js')
s = p.read_text(encoding='utf-8')
s = s.replace('''    reportTask: null,
    onboarding:''', '''    reportTask: null,
    reportViewpointFilter: "all",
    topics: [],
    onboarding:''', 1)
anchor = '  function renderReports() {'
helpers = '''  function reportMeta(task) {
    return task?.reportMeta && typeof task.reportMeta === "object" ? task.reportMeta : {};
  }

  function reportTitle(task) {
    return reportMeta(task).title || task?.report?.title || task?.query || task?.title || "研究报告";
  }

  async function patchReportMeta(task, patch) {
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
    const result = await api()?.kbRequest?.("/kb/topics?limit=100");
    if (result?.ok !== false) state.topics = result?.data?.items || result?.data?.topics || [];
    return state.topics;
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
      detail.appendChild(bar);
      input.focus();
      return;
    }
    ensureTopics().then((topics) => {
      const select = el("select", "lks-ws-select");
      select.setAttribute("aria-label", "报告专题");
      const none = el("option", "", "不归入专题");
      none.value = "";
      select.appendChild(none);
      topics.forEach((topic) => {
        const option = el("option", "", topic.name || "未命名专题");
        option.value = topic.topicId || topic.id || "";
        select.appendChild(option);
      });
      select.value = reportMeta(task).topicId || "";
      bar.appendChild(select);
      bar.appendChild(button("保存", async () => {
        if (await patchReportMeta(task, { topicId: select.value })) bar.remove();
      }, "lks-ws-primary"));
      bar.appendChild(button("取消", () => bar.remove(), "lks-ws-outline"));
      if (!topics.length) bar.appendChild(el("span", "lks-ws-muted", "还没有专题，可先在知识库创建。"));
      detail.appendChild(bar);
    });
  }

  function viewpointsOf(task) {
    const analyses = task?.sourceAnalyses && typeof task.sourceAnalyses === "object" ? Object.values(task.sourceAnalyses) : [];
    const items = [];
    for (const analysis of analyses) {
      const viewpoints = analysis?.analysis?.viewpoints;
      if (!Array.isArray(viewpoints)) continue;
      for (const viewpoint of viewpoints) {
        if (!viewpoint?.content) continue;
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
      if (item.explanation) card.appendChild(el("p", "lks-ws-muted", item.explanation));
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
    const conflicts = Array.isArray(task.report?.evidence)
      ? task.report.evidence.filter((row) => Array.isArray(row.opposingSourceIds) && row.opposingSourceIds.length)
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

'''
assert anchor in s
s = s.replace(anchor, helpers + anchor, 1)
old = '''    actions.appendChild(button("导出 Markdown", () => exportReport(task), "lks-ws-outline"));
    actions.appendChild(button("删除报告任务", () => deleteTask(task), "lks-ws-danger"));
    detail.appendChild(actions);

    detail.appendChild(el("h2", "", report.title || "研究报告"));'''
new = '''    actions.appendChild(button("导出 Markdown", () => exportReport(task), "lks-ws-outline"));
    actions.appendChild(button(reportMeta(task).favorite ? "取消收藏" : "收藏", () => patchReportMeta(task, { favorite: !reportMeta(task).favorite }), "lks-ws-outline"));
    actions.appendChild(button("重命名", () => openReportMetaEditor(task, "title"), "lks-ws-outline"));
    actions.appendChild(button("归入专题", () => openReportMetaEditor(task, "topic"), "lks-ws-outline"));
    actions.appendChild(button("删除报告任务", () => deleteTask(task), "lks-ws-danger"));
    detail.appendChild(actions);

    detail.appendChild(el("h2", "", reportTitle(task)));'''
assert old in s
s = s.replace(old, new, 1)
old2 = '''    if (Array.isArray(report.evidence) && report.evidence.length) {
      detail.appendChild(el("h4", "", "关键证据"));'''
new2 = '''    renderViewpoints(task, detail);
    if (Array.isArray(report.evidence) && report.evidence.length) {
      detail.appendChild(el("h4", "", "关键证据"));'''
assert old2 in s
s = s.replace(old2, new2, 1)
old3 = '''      row.appendChild(el("strong", "", task.report.title || task.query || task.title || "研究报告"));
      const meta = el("span", "lks-ws-muted");
      const sourceCount = task.report.references?.length || task.sources?.length || 0;
      meta.textContent = `${statusLabel(task.status, task.completion)} · ${dateTime(task.updatedAt)}${sourceCount ? ` · ${sourceCount} 个来源` : ""}`;'''
new3 = '''      row.appendChild(el("strong", "", `${reportMeta(task).favorite ? "★ " : ""}${reportTitle(task)}`));
      const meta = el("span", "lks-ws-muted");
      const sourceCount = task.report.references?.length || task.sources?.length || 0;
      meta.textContent = `${statusLabel(task.status, task.completion)} · ${dateTime(task.updatedAt)}${sourceCount ? ` · ${sourceCount} 个来源` : ""}`;'''
assert old3 in s
s = s.replace(old3, new3, 1)
p.write_text(s, encoding='utf-8')
print('workspace viewpoints/meta added')

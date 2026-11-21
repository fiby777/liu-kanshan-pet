(() => {
  "use strict";

  const API = window.LiuKanshanAgent;
  const STATUS = {
    idle: "未开始",
    starting: "准备开始",
    running: "专注中",
    paused: "已暂停",
  };
  const STATUS_CLASS = {
    draft: "草稿",
    active: "进行中",
    paused: "已暂停",
    completed: "已完成",
    cancelled: "已取消",
    pending: "待开始",
    in_progress: "进行中",
    done: "已完成",
  };

  let refs = null;
  let callbacks = {};
  let snapshot = null;
  let active = false;
  let timer = null;
  let inFlight = false;
  let refreshSeq = 0;
  let commandInFlight = "";

  function text(value, fallback) {
    const result = String(value == null ? "" : value).trim();
    return result || (fallback || "");
  }

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function setStatus(message, kind) {
    if (!refs || !refs.status) return;
    refs.status.textContent = message || "";
    refs.status.dataset.kind = kind || "";
    refs.status.hidden = !message;
    callbacks.onStatus?.(message, kind);
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return text(value);
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  async function request(path, options) {
    if (!API?.learningRequest) throw new Error("学习服务尚未加载");
    return API.learningRequest(path, options);
  }

  function selectedTaskId() {
    return refs?.focusTask ? String(refs.focusTask.value || "") : "";
  }

  function renderFocus(snapshotData) {
    if (!refs?.focusTask) return;
    const previous = refs.focusTask.value;
    const tasks = (snapshotData.tasks || []).filter((task) => task.status !== "done" && task.status !== "cancelled");
    refs.focusTask.textContent = "";
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = tasks.length ? "不关联具体任务" : "暂无待学习任务";
    refs.focusTask.appendChild(empty);
    tasks.forEach((task) => {
      const option = document.createElement("option");
      option.value = task.id;
      option.textContent = task.title;
      refs.focusTask.appendChild(option);
    });
    const localTasks = (callbacks.getLocalTasks?.() || []).filter(
      (item) => item && !item.done && !item.learningId && String(item.text || "").trim()
    );
    localTasks.forEach((item) => {
      const option = document.createElement("option");
      option.value = "local:" + item.id;
      option.textContent = item.text + "（本地任务，开始时同步）";
      refs.focusTask.appendChild(option);
    });
    if (previous && Array.from(refs.focusTask.options).some((option) => option.value === previous)) {
      refs.focusTask.value = previous;
    }

    const focus = snapshotData.focus || { status: "idle" };
    const task = (snapshotData.tasks || []).find((item) => item.id === focus.taskId);
    if (refs.focusState) {
      const label = STATUS[focus.status] || "未开始";
      refs.focusState.textContent = focus.taskId
        ? `${label}${task ? "：" + task.title : ""}${focus.minutes ? " · " + focus.minutes + " 分钟" : ""}`
        : "专注会关联到所选任务，结束后自动保存记录。";
      refs.focusState.dataset.status = focus.status || "idle";
    }
  }

  function renderPlans(plans) {
    if (!refs?.planList) return;
    refs.planList.textContent = "";
    if (!plans.length) {
      refs.planList.appendChild(element("p", "lks-study-empty", "还没有学习计划。可以让刘看山根据知识库安排一份。"));
      return;
    }
    plans.slice(0, 4).forEach((plan) => {
      const card = element("article", "lks-learning-plan");
      const head = element("div", "lks-learning-plan-head");
      head.appendChild(element("strong", "lks-learning-plan-name", plan.name));
      const badge = element("span", "lks-learning-badge", STATUS_CLASS[plan.status] || plan.status);
      badge.dataset.status = plan.status;
      head.appendChild(badge);
      card.appendChild(head);
      if (plan.goal) card.appendChild(element("p", "lks-learning-plan-goal", plan.goal));

      if (plan.status === "draft") {
        const draftWrap = element("div", "lks-learning-drafts");
        (plan.draftTasks || []).forEach((draft) => {
          const row = element("div", "lks-learning-draft");
          row.appendChild(element("span", "lks-learning-draft-title", draft.title));
          row.appendChild(element("span", "lks-learning-draft-meta", draft.estimatedMinutes ? draft.estimatedMinutes + " 分钟" : "待安排"));
          const remove = element("button", "lks-learning-link", "移除");
          remove.type = "button";
          remove.setAttribute("aria-label", "从计划中移除：" + draft.title);
          remove.addEventListener("click", () => updateDraft(plan, draft));
          row.appendChild(remove);
          draftWrap.appendChild(row);
        });
        card.appendChild(draftWrap);
        const actions = element("div", "lks-learning-actions");
        const confirm = element("button", "lks-btn lks-btn--primary lks-learning-small", "确认计划");
        confirm.type = "button";
        confirm.addEventListener("click", () => confirmPlan(plan.id, confirm));
        const cancel = element("button", "lks-learning-link", "取消");
        cancel.type = "button";
        cancel.addEventListener("click", () => setPlanStatus(plan.id, "cancelled"));
        actions.appendChild(confirm);
        actions.appendChild(cancel);
        card.appendChild(actions);
      } else {
        const total = Array.isArray(plan.confirmedTaskIds) ? plan.confirmedTaskIds.length : (plan.draftTasks || []).length;
        card.appendChild(element("p", "lks-learning-plan-meta", `已确认 ${total} 项任务`));
        const actions = element("div", "lks-learning-actions");
        if (plan.status === "active") {
          const pause = element("button", "lks-learning-link", "暂停计划");
          pause.type = "button";
          pause.addEventListener("click", () => setPlanStatus(plan.id, "paused"));
          actions.appendChild(pause);
        } else if (plan.status === "paused") {
          const resume = element("button", "lks-learning-link", "恢复计划");
          resume.type = "button";
          resume.addEventListener("click", () => setPlanStatus(plan.id, "active"));
          actions.appendChild(resume);
        }
        if (actions.childNodes.length) card.appendChild(actions);
      }
      refs.planList.appendChild(card);
    });
  }

  function renderReviews(reviews) {
    if (!refs?.reviewList) return;
    refs.reviewList.textContent = "";
    const nowMs = Date.now();
    const due = reviews.filter((review) => new Date(review.dueAt).getTime() <= nowMs);
    const upcoming = reviews
      .filter((review) => new Date(review.dueAt).getTime() > nowMs)
      .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))
      .slice(0, 3);
    if (!due.length) {
      refs.reviewList.appendChild(element("p", "lks-study-empty", "今天没有到期复习。"));
    }
    due.slice(0, 4).forEach((review) => {
      const row = element("div", "lks-learning-review");
      const main = element("div", "lks-learning-review-main");
      main.appendChild(element("strong", "lks-learning-review-title", review.title || "待复习知识"));
      main.appendChild(
        element(
          "span",
          "lks-learning-review-meta",
          `${formatDate(review.dueAt)} · 已复习 ${review.reviewCount || 0} 次`
        )
      );
      row.appendChild(main);
      const done = element("button", "lks-learning-link", "完成复习");
      done.type = "button";
      done.setAttribute("aria-label", "完成复习：" + (review.title || ""));
      done.addEventListener("click", () => completeReview(review.id, done));
      row.appendChild(done);
      refs.reviewList.appendChild(row);
    });
    upcoming.forEach((review) => {
      refs.reviewList.appendChild(
        element(
          "p",
          "lks-learning-upcoming",
          "下次复习：" + (review.title || "知识") + " · " + formatDate(review.dueAt)
        )
      );
    });
  }

  function renderRecords(records) {
    if (!refs?.recordList) return;
    refs.recordList.textContent = "";
    if (!records.length) {
      refs.recordList.appendChild(element("p", "lks-study-empty", "今天还没有专注记录。"));
      return;
    }
    records.slice(0, 5).forEach((record) => {
      const row = element("div", "lks-learning-record");
      const main = element("div", "lks-learning-record-main");
      main.appendChild(element("span", "lks-learning-record-topic", record.topic || "学习记录"));
      main.appendChild(
        element(
          "span",
          "lks-learning-record-meta",
          `${record.minutes || 0} 分钟${record.summarySource === "agent" ? " · AI 总结" : ""}`
        )
      );
      if (record.summary) main.appendChild(element("p", "lks-learning-record-summary", record.summary));
      row.appendChild(main);
      const actions = element("div", "lks-learning-record-actions");
      const addAction = (label, handler, className = "") => {
        const btn = element("button", "lks-learning-link " + className, label);
        btn.type = "button";
        btn.addEventListener("click", () => handler(btn));
        actions.appendChild(btn);
      };
      addAction("编辑", async () => {
        const editor = element("textarea", "lks-learning-record-edit");
        editor.value = record.summary || "";
        editor.rows = 2;
        const save = element("button", "lks-learning-primary", "保存");
        const cancel = element("button", "lks-learning-link", "取消");
        const editRow = element("div", "lks-learning-record-edit-row");
        editRow.append(editor, save, cancel);
        row.appendChild(editRow);
        cancel.addEventListener("click", () => editRow.remove());
        save.addEventListener("click", async () => {
          save.disabled = true;
          try {
            await request(`/learning/records/${encodeURIComponent(record.id)}`, { method: "PATCH", body: { summary: editor.value } });
            setStatus("学习记录已保存。", "ok");
            await refresh(true);
          } catch (error) {
            save.disabled = false;
            setStatus(error.message || "学习记录保存失败。", "warn");
          }
        });
      });
      addAction("删除", async (btn) => {
        if (btn.dataset.armed !== "1") {
          btn.dataset.armed = "1";
          btn.textContent = "确认删除";
          btn.dataset.tone = "danger";
          window.setTimeout(() => { if (btn.dataset.armed === "1") { btn.dataset.armed = ""; btn.textContent = "删除"; btn.dataset.tone = ""; } }, 4000);
          return;
        }
        try {
          await request(`/learning/records/${encodeURIComponent(record.id)}`, { method: "DELETE" });
          setStatus("学习记录已删除。", "ok");
          await refresh(true);
        } catch (error) {
          setStatus(error.message || "学习记录删除失败。", "warn");
        }
      });
      if (record.kbAssetIds?.length) {
        addAction("查看知识卡", () => {
          window.LiuKanshanKnowledgeSpace?.open?.();
        });
      } else {
        addAction("存入知识库", async (btn) => {
          btn.disabled = true;
          const space = window.LiuKanshanKnowledgeSpace;
          if (!space?.saveAsset) { btn.disabled = false; return setStatus("知识库尚未加载。", "warn"); }
          try {
            const saved = await space.saveAsset({
              type: "note",
              title: record.topic || "学习记录",
              summary: record.summary || `${record.minutes || 0} 分钟学习记录`,
              content: record.summary || "",
              source: { kind: "learning_record", id: record.id },
              tags: ["学习记录"],
            });
            const assetId = saved?.asset?.id;
            if (!assetId) throw new Error("知识库没有返回资产记录。");
            await request(`/learning/records/${encodeURIComponent(record.id)}`, { method: "PATCH", body: { kbAssetIds: [...(record.kbAssetIds || []), assetId] } });
            setStatus("学习记录已存入知识库。", "ok");
            await refresh(true);
          } catch (error) {
            btn.disabled = false;
            setStatus(error.message || "存入知识库失败。", "warn");
          }
        });
      }
      if (actions.childNodes.length) row.appendChild(actions);
      refs.recordList.appendChild(row);
    });
  }

  function render(snapshotData) {
    snapshot = snapshotData;
    renderFocus(snapshotData);
    renderPlans(snapshotData.plans || []);
    renderReviews(snapshotData.reviews || []);
    renderRecords(snapshotData.records || []);
    const stats = snapshotData.stats || {};
    if (refs.reviewValue) {
      refs.reviewValue.textContent = String(stats.dueReviews ?? 0);
      refs.reviewValue.dataset.learningSynced = "1";
    }
    if (refs.focusValue) refs.focusValue.textContent = Number(stats.minutes) > 0 ? `${stats.minutes} 分钟` : "未开始";
    if (refs.planCount) refs.planCount.textContent = `${(snapshotData.plans || []).length} 个计划`;
    if (snapshotData.pendingCommand && snapshotData.pendingCommand.status === "pending") {
      dispatchCommand(snapshotData.pendingCommand);
    }
  }

  function dispatchCommand(command) {
    if (!command || commandInFlight === command.id) return;
    commandInFlight = command.id;
    document.dispatchEvent(new CustomEvent("lks-learning-focus-command", { detail: { command } }));
    setTimeout(() => {
      if (commandInFlight === command.id) commandInFlight = "";
    }, 5000);
  }

  async function refresh() {
    if (!active || inFlight || !refs) return;
    inFlight = true;
    const seq = ++refreshSeq;
    try {
      const data = await API.learningSnapshot();
      if (seq !== refreshSeq) return;
      callbacks.onTasks?.(data.tasks || []);
      render(data);
      setStatus("学习数据已同步。", "ok");
    } catch (error) {
      if (seq !== refreshSeq) return;
      setStatus(error?.message || "学习服务暂时不可用。", "warn");
    } finally {
      inFlight = false;
    }
  }

  async function updateDraft(plan, draft) {
    try {
      const draftTasks = (plan.draftTasks || []).filter((item) => item !== draft);
      await request(`/learning/plans/${encodeURIComponent(plan.id)}`, { method: "PATCH", body: { draftTasks } });
      await refresh();
    } catch (error) {
      setStatus(error.message, "warn");
    }
  }

  async function confirmPlan(id, button) {
    if (button) button.disabled = true;
    try {
      await request(`/learning/plans/${encodeURIComponent(id)}/confirm`, { method: "POST", body: {} });
      setStatus("计划已确认，学习任务已加入今日任务。", "ok");
      await refresh();
    } catch (error) {
      setStatus(error.message, "warn");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function setPlanStatus(id, status) {
    try {
      await request(`/learning/plans/${encodeURIComponent(id)}`, { method: "PATCH", body: { status } });
      await refresh();
    } catch (error) {
      setStatus(error.message, "warn");
    }
  }

  async function completeReview(id, button) {
    if (button) button.disabled = true;
    try {
      await request(`/learning/reviews/${encodeURIComponent(id)}/complete`, {
        method: "POST",
        body: { feedback: "basic" },
      });
      setStatus("复习已记录，下一次复习已安排。", "ok");
      await refresh();
    } catch (error) {
      setStatus(error.message, "warn");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function completeFocus(input = {}) {
    const taskId = text(input.taskId);
    const minutes = Math.max(0, Math.round(Number(input.minutes) || 0));
    if (!minutes) return;
    try {
      await request("/learning/focus/complete", {
        method: "POST",
        body: {
          taskId,
          minutes,
          startedAt: input.startedAt || "",
          endedAt: new Date().toISOString(),
          summary: text(input.summary),
        },
      });
      if (refs?.focusSummary) refs.focusSummary.value = "";
      setStatus("本次专注已保存到学习记录。", "ok");
      await refresh();
    } catch (error) {
      setStatus("专注记录保存失败：" + error.message, "warn");
    }
  }

  async function ackCommand(id, focusStatus) {
    try {
      await request(`/learning/commands/${encodeURIComponent(id)}/ack`, {
        method: "POST",
        body: { focusStatus },
      });
      commandInFlight = "";
      await refresh();
    } catch (error) {
      commandInFlight = "";
      setStatus(error.message, "warn");
    }
  }

  function setActive(next) {
    active = Boolean(next) && Boolean(API?.learningSnapshot);
    if (active) {
      refresh();
      if (!timer) timer = setInterval(() => { if (!document.hidden) refresh(); }, 8000);
    } else if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function init(options = {}) {
    callbacks = options;
    refs = {
      status: document.getElementById("lks-learning-status"),
      focusTask: document.getElementById("lks-focus-task"),
      focusSummary: document.getElementById("lks-focus-summary"),
      focusState: document.getElementById("lks-learning-focus-state"),
      planList: document.getElementById("lks-learning-plan-list"),
      planCount: document.getElementById("lks-learning-plan-count"),
      reviewList: document.getElementById("lks-learning-review-list"),
      recordList: document.getElementById("lks-learning-record-list"),
      reviewValue: document.getElementById("lks-study-review-value"),
      focusValue: document.getElementById("lks-study-focus-value"),
    };
    if (!refs.focusTask) return false;
    refs.focusTask.addEventListener("change", () => {
      if (refs.focusSummary) refs.focusSummary.focus();
    });
    window.__lksLearningCenter = { getSnapshot: () => snapshot };
    return true;
  }

  window.LiuKanshanLearningCenter = {
    init,
    setActive,
    refresh,
    completeFocus,
    ackCommand,
    getSelectedTaskId: selectedTaskId,
    getSnapshot: () => snapshot,
    statusLabel: (status) => STATUS[status] || status,
    isAvailable: () => Boolean(API?.learningSnapshot),
  };
})();

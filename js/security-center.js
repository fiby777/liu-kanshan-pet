/* 阶段二十九：本地数据与密钥安全中心。只展示状态/创建备份/恢复，不读取完整 API Key。 */
(() => {
  "use strict";

  const BACKUP_KEYS = [
    "chatDisplay", "chatContext", "chatSummary", "chatConversationId",
    "quickNotes", "readingNotes", "readingHistory", "readingLibrary",
    "tasks", "pomodoro", "mood", "usage",
    "memories", "memoryCandidates", "memoryUpdates", "memoryAnalyzed", "memorySettings", "memoryDismissed",
    "idleSettings", "emotionSettings", "proactiveSettings", "proactiveState", "petPosition",
    "learningMistakes", "learningGoals", "learningRecords", "learningReviews", "learningMastery",
  ];

  const CATEGORY_LABELS = {
    chatDisplay: "聊天记录",
    chatContext: "聊天上下文",
    chatSummary: "聊天摘要",
    chatConversationId: "对话标识",
    quickNotes: "知识纸条",
    readingNotes: "阅读笔记",
    readingHistory: "阅读历史",
    readingLibrary: "阅读资料",
    tasks: "今日任务",
    pomodoro: "番茄钟",
    mood: "情绪签到",
    usage: "使用统计",
    memories: "长期记忆",
    memoryCandidates: "待确认记忆",
    memoryUpdates: "记忆更新",
    memoryAnalyzed: "语义分析记录",
    memorySettings: "记忆设置",
    memoryDismissed: "已忽略记忆",
    idleSettings: "待机设置",
    emotionSettings: "情绪设置",
    proactiveSettings: "互动设置",
    proactiveState: "互动状态",
    petPosition: "桌宠位置",
    learningMistakes: "错题本",
    learningGoals: "学习目标",
    learningRecords: "学习记录",
    learningReviews: "复习记录",
    learningMastery: "掌握度",
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function allBrowserData() {
    return new Promise((resolve) => {
      chrome.storage.local.get(BACKUP_KEYS, (items) => {
        if (chrome.runtime?.lastError) {
          resolve({});
          return;
        }
        const out = {};
        for (const key of BACKUP_KEYS) if (items[key] !== undefined) out[key] = items[key];
        resolve(out);
      });
    });
  }

  function categoryCounts(data) {
    return BACKUP_KEYS.filter((key) => key in data).map((key) => ({
      key,
      label: CATEGORY_LABELS[key] || key,
      count: Array.isArray(data[key]) ? data[key].length : data[key] == null ? 0 : 1,
      bytes: new Blob([JSON.stringify(data[key] ?? null)]).size,
    }));
  }

  function fmtSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  function fmtTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("zh-CN", { hour12: false });
  }

  window.LiuKanshanSecurityCenter = (() => {
    let host = null;
    let overlay = null;
    let busy = false;
    let lastStatus = null;

    function api() {
      return window.LiuKanshanAgent || null;
    }

    function setStatus(message, tone = "") {
      const node = overlay?.querySelector("#lks-security-status");
      if (!node) return;
      node.textContent = message || "";
      node.dataset.tone = tone;
    }

    function setBusy(value) {
      busy = Boolean(value);
      overlay?.querySelectorAll("button, input").forEach((node) => {
        node.disabled = busy;
      });
    }

    function renderBackups(backups = []) {
      const list = overlay?.querySelector("#lks-security-backups");
      if (!list) return;
      list.replaceChildren();
      if (!backups.length) {
        list.append(el("p", "lks-security-empty", "还没有加密备份。"));
        return;
      }
      for (const item of backups) {
        const row = el("div", "lks-security-backup");
        const info = el("div", "lks-security-backup-info");
        info.append(el("strong", "", fmtTime(item.createdAt)));
        info.append(el("span", "", `${fmtSize(item.sizeBytes)} · ${item.serverFileCount || 0} 个后端文件 · v${item.version || "?"}`));
        const actions = el("div", "lks-security-backup-actions");
        const restore = el("button", "lks-secondary", "恢复");
        restore.type = "button";
        restore.dataset.backupId = item.id;
        restore.dataset.action = "restore";
        const remove = el("button", "lks-danger", "删除");
        remove.type = "button";
        remove.dataset.backupId = item.id;
        remove.dataset.action = "delete";
        actions.append(restore, remove);
        row.append(info, actions);
        list.append(row);
      }
    }

    function renderData(data) {
      const list = overlay?.querySelector("#lks-security-data");
      if (!list) return;
      list.replaceChildren();
      const rows = categoryCounts(data).filter((row) => row.count > 0);
      if (!rows.length) {
        list.append(el("p", "lks-security-empty", "当前浏览器存储中还没有可备份的数据。"));
        return;
      }
      for (const row of rows) {
        const item = el("div", "lks-security-data-row");
        item.append(el("span", "", row.label));
        item.append(el("span", "lks-security-muted", `${row.count} 项 · ${fmtSize(row.bytes)}`));
        list.append(item);
      }
    }

    async function refresh() {
      const agent = api();
      if (!agent) {
        setStatus("Agent Core 接口未加载。", "error");
        return;
      }
      setBusy(true);
      try {
        const [statusResult, backupsResult] = await Promise.all([
          agent.getSecurityStatus(),
          agent.listSecurityBackups(),
        ]);
        if (!statusResult.ok) {
          setStatus(statusResult.error?.message || "安全状态读取失败。", "error");
          return;
        }
        lastStatus = statusResult.data;
        const data = await allBrowserData();
        renderData(data);
        renderBackups(backupsResult.ok ? backupsResult.data : []);
        const status = statusResult.data || {};
        overlay.querySelector("#lks-security-summary").textContent =
          `安全存储：${status.credentialStoreAvailable ? "可用" : "不可用"} · 模型 ${status.modelCount || 0} 个 · ` +
          `已配置密钥 ${status.configuredKeyCount || 0} 个 · 备份 ${(status.backups || []).length} 个`;
        setStatus("状态已刷新。", "success");
      } catch (error) {
        setStatus("安全状态读取失败。", "error");
      } finally {
        setBusy(false);
      }
    }

    async function createBackup() {
      const agent = api();
      const input = overlay?.querySelector("#lks-security-password");
      const password = input?.value || "";
      if (!agent || busy) return;
      if (password.length < 8) {
        setStatus("备份密码至少 8 位。", "error");
        return;
      }
      setBusy(true);
      try {
        const browserData = await allBrowserData();
        const categories = Object.keys(browserData);
        const result = await agent.createSecurityBackup({ password, browserData, categories });
        if (!result.ok) {
          setStatus(result.error?.message || "备份失败。", "error");
          return;
        }
        input.value = "";
        setStatus("加密备份已创建。", "success");
        await refresh();
      } finally {
        setBusy(false);
      }
    }

    async function restoreBackup(id) {
      const agent = api();
      if (!agent || busy) return;
      const password = overlay?.querySelector("#lks-security-password")?.value || "";
      if (password.length < 8) {
        setStatus("恢复需要输入该备份的密码。", "error");
        return;
      }
      if (!window.confirm("恢复会覆盖当前本地数据。确定继续？")) return;
      setBusy(true);
      try {
        const result = await agent.restoreSecurityBackup(id, password);
        if (!result.ok) {
          setStatus(result.error?.message || "恢复失败。", "error");
          return;
        }
        const browserData = result.data?.browserData && typeof result.data.browserData === "object"
          ? result.data.browserData
          : {};
        const safe = {};
        for (const key of BACKUP_KEYS) if (Object.prototype.hasOwnProperty.call(browserData, key)) safe[key] = browserData[key];
        await chrome.storage.local.set(safe);
        setStatus("恢复完成；页面将刷新以重新加载数据。", "success");
        window.setTimeout(() => window.location.reload(), 800);
      } finally {
        setBusy(false);
      }
    }

    async function deleteBackup(id) {
      const agent = api();
      if (!agent || busy) return;
      if (!window.confirm("删除这个备份？删除后无法恢复。")) return;
      setBusy(true);
      try {
        const result = await agent.deleteSecurityBackup(id);
        if (!result.ok) {
          setStatus(result.error?.message || "删除失败。", "error");
          return;
        }
        setStatus("备份已删除。", "success");
        await refresh();
      } finally {
        setBusy(false);
      }
    }

    function open() {
      if (!overlay) return;
      overlay.hidden = false;
      refresh();
    }

    function close() {
      if (overlay) overlay.hidden = true;
    }

    function mount(parent) {
      if (!parent || overlay) return;
      host = parent;
      overlay = el("section", "lks-security");
      overlay.id = "lks-security-center";
      overlay.hidden = true;
      overlay.innerHTML = `
        <header class="lks-security-header">
          <div><strong>数据与安全</strong><span>本地加密备份 · 密钥状态</span></div>
          <button type="button" class="lks-security-close" aria-label="关闭">×</button>
        </header>
        <div class="lks-security-body">
          <p id="lks-security-summary" class="lks-security-summary">读取中…</p>
          <p id="lks-security-status" class="lks-security-state" role="status"></p>
          <section class="lks-security-block">
            <h3>创建加密备份</h3>
            <p class="lks-security-hint">密码不会保存；忘记密码将无法恢复。API Key 不进入备份。</p>
            <div class="lks-security-form">
              <input id="lks-security-password" type="password" maxlength="200" autocomplete="new-password" placeholder="备份密码（至少 8 位）" />
              <button id="lks-security-backup" class="lks-primary" type="button">创建备份</button>
            </div>
          </section>
          <section class="lks-security-block">
            <h3>本地数据</h3>
            <div id="lks-security-data" class="lks-security-data"></div>
          </section>
          <section class="lks-security-block">
            <h3>备份记录</h3>
            <div id="lks-security-backups" class="lks-security-backups"></div>
          </section>
        </div>`;
      parent.append(overlay);
      overlay.querySelector(".lks-security-close").addEventListener("click", close);
      overlay.querySelector("#lks-security-backup").addEventListener("click", createBackup);
      overlay.querySelector("#lks-security-backups").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;
        if (button.dataset.action === "restore") restoreBackup(button.dataset.backupId);
        if (button.dataset.action === "delete") deleteBackup(button.dataset.backupId);
      });
    }

    return { mount, open, close, refresh };
  })();
})();

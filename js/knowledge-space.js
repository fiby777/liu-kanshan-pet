/* 刘看山 · 个人知识空间：知识资产、专题、标签、图谱、检索。 */
(function () {
  "use strict";
  const API = () => window.LiuKanshanAgent;
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const TYPE_LABELS = { zhihu_question: "知乎问题", zhihu_answer: "知乎回答", zhihu_article: "专栏文章", web_article: "网页", note: "笔记", card: "卡片", viewpoint: "观点", evidence: "证据", source: "来源", research_report: "研究报告", research_result: "研究结果", learning_summary: "学习总结", manual: "手动" };
  const VERIFICATION_LABELS = { verified: "已验证", unverified: "未验证", disputed: "有争议", inferred: "推断", cited: "已引用", unknown: "未知" };
  const METHOD_LABELS = { rule: "规则推断", model: "模型推断", manual: "人工建立", import: "导入" };
  const CONFIDENCE_LABELS = { high: "高", medium: "中", low: "低" };
  const RELATION_TYPE_LABELS = { related: "相关", related_to: "跨报告相关", supports: "支持", opposes: "反对", supplements: "补充", prerequisite: "前置", same_topic: "同主题", cites: "引用", evidence_for: "证据支持", evidence_against: "证据反对", derived_from: "来自", contains_claim: "包含观点", contradicts: "相互矛盾" };
  const RELATION_STATUS_LABELS = { verified: "已验证", inferred: "推断", candidate: "仅候选", unsupported: "无依据", pending: "待确认" };
  const FRESHNESS_LABELS = { current: "信息较新", possibly_outdated: "可能过时", superseded: "已被取代" };
  const CHAIN_TYPES = new Set(["research_report", "research_result", "viewpoint", "evidence", "source"]);
  const state = { open: false, tab: "home", stats: null, assets: [], topics: [], tags: [], graph: null, detail: null, editing: false, busy: false, chain: null, chainLoading: false, relationFilter: "all", links: null, linksLoading: false };

  let root = null;
  let content = null;
  let status = null;

  function request(path, options) {
    if (!API()?.kbRequest) return Promise.reject(new Error("知识库接口不可用"));
    return API().kbRequest(path, options);
  }

  function setStatus(text, tone) {
    if (!status) return;
    status.textContent = text || "";
    status.dataset.tone = tone || "";
  }

  async function loadStats() {
    state.stats = await request("/kb/stats");
  }

  async function loadAssets(filters = {}) {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== "") params.set(key, String(value)); });
    const result = await request(`/kb/assets${params.toString() ? `?${params}` : ""}`);
    state.assets = Array.isArray(result.items) ? result.items : [];
    return result;
  }

  async function loadTopics() { const result = await request("/kb/topics"); state.topics = Array.isArray(result.topics) ? result.topics : []; }
  async function loadTags() { const result = await request("/kb/tags"); state.tags = Array.isArray(result.tags) ? result.tags : []; }
  async function loadGraph() { state.graph = await request("/kb/graph?limit=60"); }

  async function loadChain(assetId) {
    state.chainLoading = true; setStatus("加载证据链…");
    try {
      state.chain = await request(`/kb/evidence-graph?assetId=${encodeURIComponent(assetId)}`);
      setStatus("");
    } catch (error) {
      state.chain = null;
      setStatus(error.message || "证据链加载失败", "warn");
    } finally {
      state.chainLoading = false;
      render();
    }
  }

  function badge(text, className) { const node = el("span", `lks-kb-badge ${className || ""}`.trim(), text); return node; }

  function renderChain(asset) {
    const wrap = el("div", "lks-kb-chain");
    const head = el("div", "lks-kb-chain-head");
    head.appendChild(el("h4", "", "证据链"));
    head.appendChild(el("small", "lks-kb-muted", "报告 → 观点 → 证据 → 来源，仅展示真实沉淀的节点。"));
    wrap.appendChild(head);
    const actions = el("div", "lks-kb-actions");
    const toggle = el("button", "lks-kb-secondary", state.chain ? "重新加载证据链" : "展开证据链");
    toggle.type = "button";
    toggle.disabled = state.chainLoading;
    toggle.addEventListener("click", () => { state.chain = null; loadChain(asset.id); });
    actions.appendChild(toggle);
    wrap.appendChild(actions);
    const chain = state.chain;
    if (!chain) return wrap;
    const nodes = Array.isArray(chain.nodes) ? chain.nodes : [];
    const edges = Array.isArray(chain.edges) ? chain.edges : [];
    const counts = chain.counts || {};
    wrap.appendChild(el("p", "lks-kb-muted", `观点 ${counts.claims || 0} · 证据 ${counts.evidence || 0} · 来源 ${counts.sources || 0}`));
    if (!counts.claims && !counts.evidence) {
      wrap.appendChild(el("p", "lks-kb-muted", "这条报告还没有可追溯的观点与证据，重新沉淀后会生成。"));
      return wrap;
    }
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const evidenceOf = (claimId) => edges
      .filter((edge) => edge.fromId === claimId && (edge.type === "evidence_for" || edge.type === "evidence_against"))
      .map((edge) => ({ edge, node: byId.get(edge.toId) }))
      .filter((item) => item.node);
    const sourcesOf = (evidenceId) => edges
      .filter((edge) => edge.fromId === evidenceId && edge.type === "cites")
      .map((edge) => byId.get(edge.toId))
      .filter(Boolean);
    const claims = nodes.filter((node) => node.type === "viewpoint");
    const orphans = nodes.filter((node) => node.type === "evidence").filter((node) => !claims.some((claim) => evidenceOf(claim.id).some((item) => item.node.id === node.id)));
    const renderEvidence = (node, edge) => {
      const row = el("div", "lks-kb-evidence");
      const verification = node.metadata?.verificationStatus || "unknown";
      const line = el("div", "lks-kb-evidence-head");
      line.appendChild(badge(VERIFICATION_LABELS[verification] || verification, `lks-kb-badge-${verification}`));
      if (edge?.type === "evidence_against") line.appendChild(badge("反对", "lks-kb-badge-against"));
      else line.appendChild(badge("支持", "lks-kb-badge-for"));
      const evidenceId = String(node.metadata?.evidenceId || "");
      if (/^ev_[0-9a-f]{16}$/.test(evidenceId)) line.appendChild(el("small", "lks-kb-badge-id", `证据 ${evidenceId.slice(3, 11)}`));
      if (node.metadata?.algorithmVersion) line.appendChild(el("small", "lks-kb-muted", node.metadata.algorithmVersion));
      if (edge?.method) line.appendChild(el("small", "lks-kb-muted", METHOD_LABELS[edge.method] || edge.method));
      if (edge?.confidence) line.appendChild(el("small", "lks-kb-muted", `置信度 ${CONFIDENCE_LABELS[edge.confidence] || edge.confidence}`));
      row.appendChild(line);
      const excerpt = node.content || node.metadata?.excerpt || node.metadata?.claim || "";
      row.appendChild(el("p", "lks-kb-evidence-text", excerpt || "（无摘录）"));
      if (node.metadata?.reason) row.appendChild(el("small", "lks-kb-muted", `原因：${node.metadata.reason}`));
      sourcesOf(node.id).forEach((source) => {
        const lineSource = el("small", "lks-kb-muted");
        lineSource.textContent = `来源：${source.title || "未命名来源"}`;
        row.appendChild(lineSource);
        if (source.source?.url) {
          const link = el("a", "lks-kb-link", "查看来源");
          link.href = source.source.url; link.target = "_blank"; link.rel = "noopener noreferrer";
          row.appendChild(link);
        }
      });
      return row;
    };
    claims.forEach((claim) => {
      const block = el("div", "lks-kb-claim");
      const title = el("div", "lks-kb-claim-head");
      title.appendChild(el("strong", "", claim.title || claim.metadata?.claim || "观点"));
      if (claim.metadata?.status) title.appendChild(badge(claim.metadata.status, "lks-kb-badge-status"));
      block.appendChild(title);
      const items = evidenceOf(claim.id);
      if (!items.length) block.appendChild(el("p", "lks-kb-muted", "这条观点还没有关联证据。"));
      items.forEach((item) => block.appendChild(renderEvidence(item.node, item.edge)));
      wrap.appendChild(block);
    });
    if (orphans.length) {
      wrap.appendChild(el("h4", "", "其他证据"));
      orphans.forEach((node) => wrap.appendChild(renderEvidence(node, null)));
    }
    return wrap;
  }

  function assetCard(asset) {
    const card = el("button", "lks-kb-asset");
    card.type = "button";
    card.dataset.id = asset.id;
    card.appendChild(el("span", "lks-kb-type", TYPE_LABELS[asset.type] || asset.type));
    const body = el("span", "lks-kb-asset-body");
    body.appendChild(el("strong", "", asset.title || "未命名知识"));
    body.appendChild(el("small", "", asset.summary || (asset.content || "").slice(0, 80)));
    card.appendChild(body);
    card.addEventListener("click", () => showAsset(asset.id));
    return card;
  }

  async function showAsset(id) {
    try {
      setStatus("加载知识详情…");
      const result = await request(`/kb/assets/${encodeURIComponent(id)}`);
      state.detail = result;
      state.chain = null;
      state.links = null;
      state.relationFilter = "all";
      render();
      setStatus("");
    } catch (error) { setStatus(error.message || "知识详情加载失败", "warn"); }
  }

  function renderDetail() {
    const detail = state.detail;
    if (!detail?.asset) return el("p", "lks-kb-muted", "知识不存在。");
    const asset = detail.asset;
    const wrap = el("div", "lks-kb-detail");
    const back = el("button", "lks-kb-back", "← 返回知识列表");
    back.type = "button"; back.addEventListener("click", () => { state.detail = null; state.editing = false; state.chain = null; render(); });
    wrap.appendChild(back);
    const typeRow = el("div", "lks-kb-type-row");
    typeRow.appendChild(el("div", "lks-kb-type", TYPE_LABELS[asset.type] || asset.type));
    const freshness = asset.freshness || asset.metadata?.freshness || null;
    if (freshness?.status) {
      typeRow.appendChild(badge(FRESHNESS_LABELS[freshness.status] || freshness.status, `lks-kb-badge-fresh-${freshness.status}`));
    } else if (asset.type === "research_report" || asset.type === "source") {
      typeRow.appendChild(el("small", "lks-kb-muted", "未标记时效"));
    }
    wrap.appendChild(typeRow);
    wrap.appendChild(el("h3", "", asset.title || "未命名知识"));
    if (state.editing) {
      const form = el("div", "lks-kb-edit");
      const title = el("input", "lks-kb-input"); title.value = asset.title || ""; title.placeholder = "标题";
      const summary = el("input", "lks-kb-input"); summary.value = asset.summary || ""; summary.placeholder = "摘要";
      const content = el("textarea", "lks-kb-input"); content.value = asset.content || ""; content.rows = 5; content.placeholder = "正文";
      const note = el("textarea", "lks-kb-input"); note.value = asset.note || ""; note.rows = 2; note.placeholder = "用户备注";
      const actions = el("div", "lks-kb-actions");
      const save = el("button", "lks-kb-primary", "保存修改"); save.type = "button";
      const cancel = el("button", "lks-kb-secondary", "取消"); cancel.type = "button"; cancel.addEventListener("click", () => { state.editing = false; render(); });
      save.addEventListener("click", async () => {
        if (!title.value.trim()) { setStatus("标题不能为空", "warn"); return; }
        save.disabled = true; setStatus("保存修改中…");
        try {
          await request(`/kb/assets/${encodeURIComponent(asset.id)}`, { method: "PUT", body: { title: title.value.trim(), summary: summary.value.trim(), content: content.value.trim(), note: note.value.trim() } });
          state.editing = false; await showAsset(asset.id); setStatus("知识已更新");
        } catch (error) { setStatus(error.message || "保存修改失败", "warn"); }
        finally { save.disabled = false; }
      });
      actions.appendChild(save); actions.appendChild(cancel);
      [title, summary, content, note, actions].forEach((node) => form.appendChild(node));
      wrap.appendChild(form);
    } else {
      if (asset.summary) wrap.appendChild(el("p", "lks-kb-summary", asset.summary));
      wrap.appendChild(el("p", "lks-kb-content-text", asset.content || "暂无正文"));
      if (asset.note) wrap.appendChild(el("p", "lks-kb-muted", `备注：${asset.note}`));
      if (asset.source?.url) {
        const link = el("a", "lks-kb-link", "打开原文");
        link.href = asset.source.url; link.target = "_blank"; link.rel = "noopener noreferrer";
        wrap.appendChild(link);
      }
      const actions = el("div", "lks-kb-actions");
      const edit = el("button", "lks-kb-secondary", "编辑"); edit.type = "button"; edit.addEventListener("click", () => { state.editing = true; render(); });
      const del = el("button", "lks-kb-danger", "删除"); del.type = "button";
      del.addEventListener("click", async () => {
        if (!window.confirm("删除这条知识？相关标签、专题与关系会被清理。")) return;
        try { await request(`/kb/assets/${encodeURIComponent(asset.id)}`, { method: "DELETE" }); state.detail = null; await Promise.all([loadStats(), loadAssets(), loadTopics(), loadTags()]); render(); setStatus("知识已删除"); }
        catch (error) { setStatus(error.message || "删除失败", "warn"); }
      });
      actions.appendChild(edit); actions.appendChild(del); wrap.appendChild(actions);
    }
    if (CHAIN_TYPES.has(asset.type)) wrap.appendChild(renderChain(asset));
    const tags = el("p", "lks-kb-muted");
    tags.textContent = `标签：${asset.tags?.length ? asset.tags.map((id) => state.tags.find((tag) => tag.id === id)?.name || id).join("、") : "无"} · 更新时间：${new Date(asset.updatedAt || asset.createdAt).toLocaleString()}`;
    wrap.appendChild(tags);
    const topicLine = el("p", "lks-kb-muted");
    topicLine.textContent = `专题：${asset.topicIds?.length ? asset.topicIds.map((id) => state.topics.find((topic) => topic.id === id)?.name || id).join("、") : "未归档"}`;
    wrap.appendChild(topicLine);
    if (state.topics.length) {
      const assign = el("div", "lks-kb-actions");
      const select = el("select", "lks-kb-input");
      state.topics.forEach((topic) => { const option = el("option", "", topic.name); option.value = topic.id; select.appendChild(option); });
      const add = el("button", "lks-kb-secondary", "加入专题"); add.type = "button";
      add.addEventListener("click", async () => { try { await request(`/kb/assets/${encodeURIComponent(asset.id)}/topics/${encodeURIComponent(select.value)}`, { method: "POST", body: {} }); await showAsset(asset.id); setStatus("已加入专题"); } catch (error) { setStatus(error.message || "加入专题失败", "warn"); } });
      assign.appendChild(select); assign.appendChild(add); wrap.appendChild(assign);
    }
    if (state.tags.length) {
      const assign = el("div", "lks-kb-actions");
      const select = el("select", "lks-kb-input");
      state.tags.forEach((tag) => { const option = el("option", "", tag.name); option.value = tag.id; select.appendChild(option); });
      const add = el("button", "lks-kb-secondary", "添加标签"); add.type = "button";
      add.addEventListener("click", async () => { try { await request(`/kb/assets/${encodeURIComponent(asset.id)}/tags/${encodeURIComponent(select.value)}`, { method: "POST", body: {} }); await showAsset(asset.id); setStatus("已添加标签"); } catch (error) { setStatus(error.message || "添加标签失败", "warn"); } });
      assign.appendChild(select); assign.appendChild(add); wrap.appendChild(assign);
    }
    if (state.assets.length > 1) {
      const relate = el("div", "lks-kb-relate");
      relate.appendChild(el("h4", "", "建立知识关联"));
      const target = el("select", "lks-kb-input");
      state.assets.filter((item) => item.id !== asset.id).forEach((item) => { const option = el("option", "", item.title); option.value = item.id; target.appendChild(option); });
      const type = el("select", "lks-kb-input");
      [["related", "相关"], ["supports", "支持"], ["opposes", "反对"], ["supplements", "补充"], ["prerequisite", "前置"], ["same_topic", "同主题"], ["cites", "引用"], ["evidence_for", "证据支持"]].forEach(([value, label]) => { const option = el("option", "", label); option.value = value; type.appendChild(option); });
      const add = el("button", "lks-kb-secondary", "建立关联"); add.type = "button";
      add.addEventListener("click", async () => {
        try { await request("/kb/relations", { method: "POST", body: { fromId: asset.id, toId: target.value, type: type.value, description: "用户创建的知识关联" } }); await showAsset(asset.id); setStatus("知识关联已建立"); }
        catch (error) { setStatus(error.message || "建立关联失败", "warn"); }
      });
      relate.appendChild(target); relate.appendChild(type); relate.appendChild(add); wrap.appendChild(relate);
    }
    if (detail.relations?.length) {
      const typeOf = (id) => state.assets.find((item) => item.id === id)?.type || "";
      const isCrossReport = (rel) => typeOf(rel.fromId) === "research_report" && typeOf(rel.toId) === "research_report" && rel.fromId !== rel.toId;
      const crossCount = detail.relations.filter(isCrossReport).length;
      const head = el("div", "lks-kb-relation-head");
      head.appendChild(el("h4", "", "知识关系"));
      const filter = el("select", "lks-kb-input lks-kb-relation-filter");
      [["all", `全部关系（${detail.relations.length}）`], ["cross", `仅跨报告（${crossCount}）`]].forEach(([value, label]) => {
        const option = el("option", "", label); option.value = value;
        if (state.relationFilter === value) option.selected = true;
        filter.appendChild(option);
      });
      filter.addEventListener("change", () => { state.relationFilter = filter.value; render(); });
      head.appendChild(filter);
      wrap.appendChild(head);
      const rows = detail.relations.filter((rel) => state.relationFilter !== "cross" || isCrossReport(rel));
      if (!rows.length) wrap.appendChild(el("p", "lks-kb-muted", "没有符合筛选条件的关系。"));
      rows.forEach((rel) => {
        const other = state.assets.find((item) => item.id === (rel.fromId === asset.id ? rel.toId : rel.fromId));
        const row = el("div", "lks-kb-relation");
        const line = el("div", "lks-kb-relation-line");
        line.appendChild(el("strong", "", RELATION_TYPE_LABELS[rel.type] || rel.type));
        line.appendChild(el("span", "lks-kb-muted", rel.fromId === asset.id ? "→" : "←"));
        const target = el("button", "lks-kb-link", other?.title || rel.toId);
        target.type = "button"; target.addEventListener("click", () => showAsset(other?.id || rel.toId));
        line.appendChild(target);
        if (rel.status) line.appendChild(badge(RELATION_STATUS_LABELS[rel.status] || rel.status, `lks-kb-badge-status-${rel.status}`));
        row.appendChild(line);
        const meta = [METHOD_LABELS[rel.method] || rel.method, rel.confidence || rel.confidenceScore ? `置信度 ${rel.confidence ? (CONFIDENCE_LABELS[rel.confidence] || rel.confidence) : rel.confidenceScore}` : "", Array.isArray(rel.evidenceIds) && rel.evidenceIds.length ? `证据 ${rel.evidenceIds.length} 条` : "无证据"].filter(Boolean).join(" · ");
        row.appendChild(el("small", "lks-kb-muted", meta));
        if (rel.description) row.appendChild(el("p", "lks-kb-muted", rel.description));
        if (rel.explanation) row.appendChild(el("small", "lks-kb-muted", `依据：${rel.explanation}`));
        wrap.appendChild(row);
      });
    }
    if (asset.type === "research_report") {
      const section = el("div", "lks-kb-links");
      const head = el("div", "lks-kb-relation-head");
      head.appendChild(el("h4", "", "跨报告关联"));
      const button = el("button", "lks-kb-secondary", state.linksLoading ? "计算中…" : "计算跨报告关联");
      button.type = "button";
      button.disabled = state.linksLoading;
      button.addEventListener("click", async () => {
        state.linksLoading = true; render();
        try {
          const data = await request("/kb/cross-report-links?limit=50");
          state.links = Array.isArray(data?.links) ? data.links : [];
        } catch (error) { setStatus(error.message || "跨报告关联计算失败", "warn"); }
        finally { state.linksLoading = false; render(); }
      });
      head.appendChild(button);
      section.appendChild(head);
      if (state.links) {
        const mine = state.links.filter((link) => link.fromId === asset.id || link.toId === asset.id);
        if (!mine.length) section.appendChild(el("p", "lks-kb-muted", "没有发现与其他报告的明确关联（需要共享证据、来源或观点）。"));
        mine.forEach((link) => {
          const otherId = link.fromId === asset.id ? link.toId : link.fromId;
          const other = state.assets.find((item) => item.id === otherId);
          const row = el("div", "lks-kb-link-row");
          const line = el("div", "lks-kb-relation-line");
          line.appendChild(el("strong", "", RELATION_TYPE_LABELS[link.type] || link.type));
          const target = el("button", "lks-kb-link", other?.title || otherId);
          target.type = "button"; target.addEventListener("click", () => showAsset(otherId));
          line.appendChild(target);
          if (link.status) line.appendChild(badge(RELATION_STATUS_LABELS[link.status] || link.status, `lks-kb-badge-status-${link.status}`));
          row.appendChild(line);
          row.appendChild(el("small", "lks-kb-muted", [
            METHOD_LABELS[link.method] || link.method,
            typeof link.confidenceScore === "number" ? `置信度 ${Math.round(link.confidenceScore * 100)}%` : "",
            (link.evidenceIds || []).length ? `共同证据 ${link.evidenceIds.length} 条` : "无共同证据",
          ].filter(Boolean).join(" · ")));
          if (link.explanation) row.appendChild(el("small", "lks-kb-muted", `依据：${link.explanation}`));
          section.appendChild(row);
        });
      }
      wrap.appendChild(section);
    }
    if (detail.related?.length) {
      wrap.appendChild(el("h4", "", "相关知识"));
      detail.related.forEach((item) => wrap.appendChild(assetCard(item)));
    }
    return wrap;
  }

  function renderHome() {
    const wrap = el("div", "lks-kb-home");
    if (state.stats) {
      const stats = el("div", "lks-kb-stats");
      [["资产", state.stats.assets], ["专题", state.stats.topics], ["标签", state.stats.tags], ["关系", state.stats.relations]].forEach(([label, value]) => {
        const cell = el("div", "lks-kb-stat"); cell.appendChild(el("strong", "", String(value ?? 0))); cell.appendChild(el("span", "", label)); stats.appendChild(cell);
      });
      wrap.appendChild(stats);
    }
    const form = el("div", "lks-kb-create");
    form.appendChild(el("h4", "", "快速保存知识"));
    const title = el("input", "lks-kb-input"); title.placeholder = "标题"; title.maxLength = 200;
    const summary = el("input", "lks-kb-input"); summary.placeholder = "摘要（可选）"; summary.maxLength = 500;
    const contentInput = el("textarea", "lks-kb-input"); contentInput.placeholder = "核心内容或笔记"; contentInput.rows = 3;
    const url = el("input", "lks-kb-input"); url.placeholder = "来源链接（可选）"; url.maxLength = 500;
    const type = el("select", "lks-kb-input"); [["manual", "手动知识"], ["card", "知识卡片"], ["note", "笔记"], ["viewpoint", "观点"], ["evidence", "证据"]].forEach(([value, label]) => { const option = el("option", "", label); option.value = value; type.appendChild(option); });
    const save = el("button", "lks-kb-primary", "保存到知识库"); save.type = "button";
    save.addEventListener("click", async () => {
      const titleText = title.value.trim();
      if (!titleText) { setStatus("标题不能为空", "warn"); return; }
      save.disabled = true; setStatus("保存中…");
      try {
        await request("/kb/assets", { method: "POST", body: { type: type.value, title: titleText, summary: summary.value.trim(), content: contentInput.value.trim(), source: { url: url.value.trim() } } });
        title.value = ""; summary.value = ""; contentInput.value = ""; url.value = "";
        await Promise.all([loadStats(), loadAssets()]);
        setStatus("已保存到知识库");
        render();
      } catch (error) { setStatus(error.message || "保存失败", "warn"); }
      finally { save.disabled = false; }
    });
    [title, summary, contentInput, url, type, save].forEach((node) => form.appendChild(node));
    wrap.appendChild(form);
    wrap.appendChild(el("h4", "", "最近知识"));
    if (!state.assets.length) wrap.appendChild(el("p", "lks-kb-muted", "知识库还是空的。保存第一条知识，或在阅读/研究完成后沉淀。"));
    state.assets.slice(0, 8).forEach((asset) => wrap.appendChild(assetCard(asset)));
    return wrap;
  }

  function renderAssets() {
    const wrap = el("div", "lks-kb-assets");
    const search = el("div", "lks-kb-search");
    const input = el("input", "lks-kb-input"); input.placeholder = "搜索标题、正文、标签…"; input.value = state.query || "";
    const button = el("button", "lks-kb-secondary", "搜索"); button.type = "button";
    const run = async () => { try { setStatus("检索中…"); const result = await request(`/kb/search?q=${encodeURIComponent(input.value.trim())}`); state.assets = result.items || []; state.query = input.value; render(); setStatus(`找到 ${result.total} 条`); } catch (error) { setStatus(error.message || "检索失败", "warn"); } };
    button.addEventListener("click", run); input.addEventListener("keydown", (event) => { if (event.key === "Enter") run(); });
    search.appendChild(input); search.appendChild(button); wrap.appendChild(search);
    if (!state.assets.length) wrap.appendChild(el("p", "lks-kb-muted", "没有匹配的知识。"));
    state.assets.forEach((asset) => wrap.appendChild(assetCard(asset)));
    return wrap;
  }

  function renderTopics() {
    const wrap = el("div", "lks-kb-topics");
    const form = el("div", "lks-kb-actions");
    const input = el("input", "lks-kb-input"); input.placeholder = "新专题名称";
    const add = el("button", "lks-kb-primary", "+ 新建专题"); add.type = "button";
    add.addEventListener("click", async () => {
      if (!input.value.trim()) { setStatus("专题名称不能为空", "warn"); return; }
      try { await request("/kb/topics", { method: "POST", body: { name: input.value.trim() } }); input.value = ""; await loadTopics(); render(); setStatus("专题已创建"); } catch (error) { setStatus(error.message || "创建失败", "warn"); }
    });
    form.appendChild(input); form.appendChild(add); wrap.appendChild(form);
    if (!state.topics.length) wrap.appendChild(el("p", "lks-kb-muted", "还没有专题。"));
    state.topics.forEach((topic) => {
      const row = el("div", "lks-kb-row");
      const body = el("div", "lks-kb-row-body"); body.appendChild(el("strong", "", topic.name)); body.appendChild(el("small", "", `${topic.assetCount || 0} 条知识${topic.description ? ` · ${topic.description}` : ""}`)); row.appendChild(body);
      const del = el("button", "lks-kb-danger", "删除"); del.type = "button"; del.addEventListener("click", async () => { if (!window.confirm("删除专题不会删除知识，确认？")) return; try { await request(`/kb/topics/${topic.id}`, { method: "DELETE" }); await loadTopics(); render(); setStatus("专题已删除"); } catch (error) { setStatus(error.message || "删除失败", "warn"); } });
      row.appendChild(del); wrap.appendChild(row);
    });
    return wrap;
  }

  function renderTags() {
    const wrap = el("div", "lks-kb-tags");
    const form = el("div", "lks-kb-actions");
    const input = el("input", "lks-kb-input"); input.placeholder = "新标签名称";
    const add = el("button", "lks-kb-primary", "+ 新建标签"); add.type = "button";
    add.addEventListener("click", async () => {
      if (!input.value.trim()) { setStatus("标签名称不能为空", "warn"); return; }
      try { await request("/kb/tags", { method: "POST", body: { name: input.value.trim() } }); input.value = ""; await loadTags(); render(); setStatus("标签已创建"); } catch (error) { setStatus(error.message || "创建失败", "warn"); }
    });
    form.appendChild(input); form.appendChild(add); wrap.appendChild(form);
    if (!state.tags.length) wrap.appendChild(el("p", "lks-kb-muted", "还没有标签。"));
    state.tags.forEach((tag) => { const chip = el("span", "lks-kb-chip", `${tag.name} · ${tag.usageCount || 0}`); wrap.appendChild(chip); });
    return wrap;
  }

  function renderGraph() {
    const wrap = el("div", "lks-kb-graph");
    if (!state.graph?.nodes?.length) { wrap.appendChild(el("p", "lks-kb-muted", "还没有可展示的知识关系。")); return wrap; }
    const nodes = state.graph.nodes.slice(0, 40);
    const edges = (state.graph.edges || []).filter((edge) => nodes.some((node) => node.id === edge.fromId) && nodes.some((node) => node.id === edge.toId));
    const width = 300; const height = 360; const cx = width / 2; const cy = height / 2; const radius = 115;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`); svg.setAttribute("class", "lks-kb-map");
    const positions = new Map();
    nodes.forEach((node, index) => {
      const angle = (Math.PI * 2 * index) / nodes.length - Math.PI / 2;
      positions.set(node.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
    });
    edges.forEach((edge) => {
      const a = positions.get(edge.fromId); const b = positions.get(edge.toId); if (!a || !b) return;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", a.x); line.setAttribute("y1", a.y); line.setAttribute("x2", b.x); line.setAttribute("y2", b.y);
      line.setAttribute("class", "lks-kb-edge"); svg.appendChild(line);
    });
    nodes.forEach((node) => {
      const position = positions.get(node.id);
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", position.x); circle.setAttribute("cy", position.y); circle.setAttribute("r", 7);
      circle.setAttribute("class", "lks-kb-node"); circle.dataset.id = node.id;
      circle.addEventListener("click", () => showAsset(node.id));
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title"); title.textContent = node.title || node.id; circle.appendChild(title);
      svg.appendChild(circle);
      const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
      label.setAttribute("x", position.x + 10); label.setAttribute("y", position.y + 4); label.setAttribute("class", "lks-kb-node-label");
      label.textContent = (node.title || "未命名").slice(0, 12);
      svg.appendChild(label);
    });
    wrap.appendChild(svg);
    wrap.appendChild(el("p", "lks-kb-muted", `${nodes.length} 个节点 · ${edges.length} 条关系 · 点击节点查看详情`));
    return wrap;
  }

  function render() {
    if (!content) return;
    content.innerHTML = "";
    if (state.detail) { content.appendChild(renderDetail()); return; }
    if (state.tab === "home") content.appendChild(renderHome());
    else if (state.tab === "assets") content.appendChild(renderAssets());
    else if (state.tab === "topics") content.appendChild(renderTopics());
    else if (state.tab === "tags") content.appendChild(renderTags());
    else content.appendChild(renderGraph());
  }

  async function open(tab) {
    state.open = true;
    if (root) root.hidden = false;
    if (tab) state.tab = tab;
    setStatus("加载知识库…");
    try {
      await Promise.all([loadStats(), loadAssets({ limit: 50 }), loadTopics(), loadTags()]);
      if (state.tab === "graph") await loadGraph();
      setStatus("");
      render();
    } catch (error) { setStatus(error.message || "知识库加载失败", "warn"); }
  }

  function close() { state.open = false; if (root) root.hidden = true; }

  function mount(panel) {
    if (root) return;
    root = el("div", "lks-kb-space"); root.id = "lks-knowledge-space"; root.hidden = true;
    const header = el("div", "lks-kb-head");
    header.appendChild(el("strong", "", "个人知识空间"));
    const closeButton = el("button", "lks-kb-close", "×"); closeButton.type = "button"; closeButton.setAttribute("aria-label", "关闭知识空间"); closeButton.addEventListener("click", close);
    header.appendChild(closeButton); root.appendChild(header);
    const tabs = el("div", "lks-kb-tabs");
    [["home", "概览"], ["assets", "知识"], ["topics", "专题"], ["tags", "标签"], ["graph", "图谱"]].forEach(([id, label]) => {
      const button = el("button", "lks-kb-tab", label); button.type = "button"; button.dataset.tab = id;
      button.addEventListener("click", async () => {
        state.tab = id; state.detail = null; state.editing = false;
        try {
          if (id === "graph") await loadGraph();
          else if (id === "assets") { state.query = ""; await loadAssets(); }
          else if (id === "topics") await Promise.all([loadTopics(), loadStats()]);
          else if (id === "tags") await Promise.all([loadTags(), loadStats()]);
          else if (id === "home") await Promise.all([loadStats(), loadAssets()]);
        } catch (error) { setStatus(error.message || "加载失败", "warn"); }
        render();
      });
      tabs.appendChild(button);
    });
    root.appendChild(tabs);
    status = el("p", "lks-kb-status"); root.appendChild(status);
    content = el("div", "lks-kb-content"); root.appendChild(content);
    panel.appendChild(root);
  }

  async function deposit(taskId) {
    if (!API()?.kbDeposit) throw new Error("知识库接口不可用");
    const result = await API().kbDeposit(taskId);
    await Promise.all([loadStats(), loadAssets()]);
    return result;
  }

  async function saveAsset(payload) {
    const result = await request("/kb/assets", { method: "POST", body: payload });
    await Promise.all([loadStats(), loadAssets()]);
    return result;
  }

  async function openAsset(id) {
    await open("assets");
    await showAsset(id);
  }

  async function openTopic() {
    await open("topics");
  }

  window.LiuKanshanKnowledgeSpace = { mount, open, close, deposit, saveAsset, openAsset, openTopic };
})();

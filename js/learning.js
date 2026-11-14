/**
 * 阶段十五：学习助手前端逻辑与界面。
 *
 * 只通过 window.LiuKanshanAgent 请求本机 Agent Core；
 * 不直接调用模型，不保存 API Key。学习记录保存在 chrome.storage.local。
 */
(() => {
  "use strict";

  const AGENT_API = window.LiuKanshanAgent;
  const STORAGE_KEYS = {
    sessions: "learningSessions",
    notes: "learningNotes",
    weaknesses: "learningWeaknesses",
    progress: "learningProgress",
  };
  const LIMITS = { sessions: 10, notes: 100, weaknesses: 50 };
  const SUBJECTS = {
    math: "高等数学",
    linear_algebra: "线性代数",
    circuit: "电路分析",
    physics: "物理",
    programming: "编程",
    other: "通用",
  };
  const LEVELS = { L1: "L1 入门", L2: "L2 基础", L3: "L3 综合", L4: "L4 进阶" };
  const MODES = [
    {
      id: "explain",
      label: "讲解",
      action: "explain",
      placeholder: "例如：什么是拉格朗日中值定理？",
      options: [
        ["basic", "基础理解"],
        ["system", "系统讲解"],
        ["exam", "考试技巧"],
        ["advanced", "进阶拓展"],
      ],
    },
    {
      id: "tutor",
      label: "引导",
      action: "tutor",
      placeholder: "例如：这道题不要直接给答案，先给我提示。",
      options: [
        ["hint", "只给提示"],
        ["step", "一步一步"],
        ["full", "完整解析"],
        ["check", "检查思路"],
      ],
    },
    {
      id: "practice",
      label: "练习",
      action: "practice_generate",
      placeholder: "例如：给我五道中等难度的隐函数求导题。",
      options: [],
    },
    {
      id: "organize",
      label: "整理",
      action: "organize",
      placeholder: "把要整理的学习内容粘贴到下方材料区，或描述整理要求。",
      options: [
        ["organize", "笔记 + 卡片"],
        ["summarize", "只做总结"],
      ],
    },
    {
      id: "plan",
      label: "计划",
      action: "plan",
      placeholder: "例如：帮我安排今天的高数学习任务，先补薄弱点。",
      options: [],
    },
    {
      id: "progress",
      label: "进度",
      action: "progress",
      placeholder: "",
      options: [],
    },
  ];
  const PROVIDER_LABELS = { glm: "GLM 主模型", zhihu: "知乎直答", local: "本地提示" };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function text(value, max = 3000) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }

  function clampList(value, limit) {
    return Array.isArray(value) ? value.slice(0, limit) : [];
  }

  function hasStorage() {
    return Boolean(globalThis.chrome && chrome.storage && chrome.storage.local);
  }

  function storageGet(keys) {
    return new Promise((resolve) => {
      if (!hasStorage()) {
        resolve({});
        return;
      }
      try {
        chrome.storage.local.get(keys, (items) => resolve(items || {}));
      } catch {
        resolve({});
      }
    });
  }

  function storageSet(items) {
    return new Promise((resolve) => {
      if (!hasStorage()) {
        resolve();
        return;
      }
      try {
        chrome.storage.local.set(items, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  function normalizeNote(item) {
    if (!item || typeof item !== "object") return null;
    const title = text(item.title, 120);
    if (!title) return null;
    return {
      id: text(item.id, 80) || uid("note"),
      title,
      subject: SUBJECTS[item.subject] ? item.subject : "other",
      topic: text(item.topic, 120),
      summary: text(item.summary, 3000),
      key_points: clampList(item.key_points, 12).map((x) => text(x, 300)).filter(Boolean),
      formulas: clampList(item.formulas, 10).map((x) => text(x, 300)).filter(Boolean),
      examples: clampList(item.examples, 8).map((x) => text(x, 500)).filter(Boolean),
      common_mistakes: clampList(item.common_mistakes, 8).map((x) => text(x, 300)).filter(Boolean),
      cards: clampList(item.cards, 12)
        .map((card) => ({ front: text(card && card.front, 300), back: text(card && card.back, 800) }))
        .filter((card) => card.front && card.back),
      source_type: item.source_type === "reading" ? "reading" : "assistant",
      source_reference: text(item.source_reference, 300),
      created_at: text(item.created_at, 40) || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  function normalizeWeakness(item) {
    if (!item || typeof item !== "object") return null;
    const topic = text(item.topic, 120);
    if (!topic) return null;
    return {
      id: text(item.id, 80) || uid("weak"),
      topic,
      subject: SUBJECTS[item.subject] ? item.subject : "other",
      evidence: clampList(item.evidence, 8).map((x) => text(x, 300)).filter(Boolean),
      status: ["observing", "watch", "practicing", "mastered"].includes(item.status) ? item.status : "observing",
      suggestion: text(item.suggestion, 500),
      created_at: text(item.created_at, 40) || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  function normalizeProgress(value) {
    const source = value && typeof value === "object" ? value : {};
    return {
      sessions: Math.max(0, Number(source.sessions) || 0),
      practice_total: Math.max(0, Number(source.practice_total) || 0),
      practice_correct: Math.max(0, Number(source.practice_correct) || 0),
      minutes: Math.max(0, Number(source.minutes) || 0),
      updated_at: text(source.updated_at, 40) || "",
    };
  }

  function normalizeSession(item) {
    if (!item || typeof item !== "object") return null;
    const id = text(item.id, 80);
    if (!id) return null;
    return {
      id,
      action: text(item.action, 30),
      mode: text(item.mode, 20),
      subject: SUBJECTS[item.subject] ? item.subject : "other",
      topic: text(item.topic, 120),
      level: LEVELS[item.level] ? item.level : "L2",
      status: text(item.status, 40) || "completed",
      question: text(item.question, 1200),
      created_at: text(item.created_at, 40) || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  function providerLabel(provider) {
    return PROVIDER_LABELS[provider] || "未知来源";
  }

  function actionLabel(action) {
    const config = MODES.find((item) => item.action === action);
    return config ? config.label : "学习";
  }

  function mergeById(list, item, limit) {
    const next = [item].concat(list.filter((entry) => entry.id !== item.id));
    return next.slice(0, limit);
  }

  class LearningAssistant {
    constructor() {
      this.state = {
        mode: "explain",
        options: new Map([
          ["explain", "basic"],
          ["tutor", "step"],
          ["organize", "organize"],
        ]),
        notes: [],
        weaknesses: [],
        progress: normalizeProgress(),
        sessions: [],
        pendingPractice: null,
        lastAction: "",
        lastResult: null,
        busy: false,
        noteQuery: "",
      };
      this.container = null;
      this.callbacks = {};
      this.nodes = {};
    }

    mount(container, options = {}) {
      this.container = container;
      this.callbacks = options;
      this.build();
      this.load().then(() => {
        this.renderArchive();
        this.setMode(this.state.mode);
      });
    }

    build() {
      const root = this.container;
      root.textContent = "";
      root.classList.add("lks-learning");

      root.appendChild(
        el(
          "p",
          "lks-page-intro",
          "学习助手只在你点击后把问题或材料交给本机 Agent Core。普通聊天仍走对话；这里不会自动抓取页面或保存未确认的学习记录。"
        )
      );

      const modes = el("div", "lks-learning-modes");
      modes.setAttribute("role", "tablist");
      modes.setAttribute("aria-label", "学习方式");
      this.nodes.modeButtons = {};
      MODES.forEach((config) => {
        const button = el("button", "lks-learning-mode", config.label);
        button.type = "button";
        button.dataset.mode = config.id;
        button.setAttribute("role", "tab");
        button.addEventListener("click", () => this.setMode(config.id));
        modes.appendChild(button);
        this.nodes.modeButtons[config.id] = button;
      });
      root.appendChild(modes);

      this.nodes.form = el("div", "lks-learning-form");
      this.nodes.question = el("textarea", "lks-learning-question");
      this.nodes.question.rows = 4;
      this.nodes.question.maxLength = 1200;
      this.nodes.question.setAttribute("aria-label", "学习问题或要求");
      this.nodes.form.appendChild(this.nodes.question);

      this.nodes.contextLabel = el("label", "lks-learning-label", "学习材料（可选）");
      this.nodes.context = el("textarea", "lks-learning-context");
      this.nodes.context.rows = 3;
      this.nodes.context.maxLength = 3000;
      this.nodes.context.setAttribute("aria-label", "学习材料");
      this.nodes.form.appendChild(this.nodes.contextLabel);
      this.nodes.form.appendChild(this.nodes.context);

      const row = el("div", "lks-learning-row");
      this.nodes.subject = el("select", "lks-learning-select");
      this.nodes.subject.setAttribute("aria-label", "学科");
      Object.entries(SUBJECTS).forEach(([value, label]) => {
        const option = el("option", "", label);
        option.value = value;
        this.nodes.subject.appendChild(option);
      });
      this.nodes.level = el("select", "lks-learning-select");
      this.nodes.level.setAttribute("aria-label", "难度");
      Object.entries(LEVELS).forEach(([value, label]) => {
        const option = el("option", "", label);
        option.value = value;
        this.nodes.level.appendChild(option);
      });
      this.nodes.mode = el("select", "lks-learning-select");
      this.nodes.mode.setAttribute("aria-label", "讲解或辅导方式");
      row.appendChild(this.nodes.subject);
      row.appendChild(this.nodes.level);
      row.appendChild(this.nodes.mode);
      this.nodes.form.appendChild(row);

      this.nodes.submit = el("button", "lks-learning-submit", "开始学习");
      this.nodes.submit.type = "button";
      this.nodes.submit.addEventListener("click", () => this.ask());
      this.nodes.form.appendChild(this.nodes.submit);
      root.appendChild(this.nodes.form);

      this.nodes.status = el("p", "lks-learning-status", "");
      this.nodes.status.setAttribute("role", "status");
      root.appendChild(this.nodes.status);

      this.nodes.result = el("section", "lks-learning-result");
      this.nodes.result.hidden = true;
      root.appendChild(this.nodes.result);

      this.nodes.archive = el("section", "lks-learning-archive");
      root.appendChild(this.nodes.archive);
    }

    setMode(mode) {
      const config = MODES.find((item) => item.id === mode) || MODES[0];
      this.state.mode = config.id;
      Object.entries(this.nodes.modeButtons).forEach(([id, button]) => {
        const active = id === config.id;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-selected", active ? "true" : "false");
      });

      const isProgress = config.id === "progress";
      this.nodes.form.hidden = isProgress;
      this.nodes.question.placeholder = config.placeholder;
      this.nodes.mode.textContent = "";
      const options = config.options.length ? config.options : [["", "无"]];
      options.forEach(([value, label]) => {
        const option = el("option", "", label);
        option.value = value;
        this.nodes.mode.appendChild(option);
      });
      const current = this.state.options.get(config.id);
      this.nodes.mode.value = options.some(([value]) => value === current) ? current : options[0][0];
      this.nodes.mode.disabled = config.options.length === 0;
      this.nodes.contextLabel.hidden = config.id === "plan" ? false : false;
      this.nodes.submit.textContent = isProgress ? "刷新进度" : "开始学习";
      this.nodes.submit.hidden = false;

      if (isProgress) {
        this.renderProgress();
      } else {
        this.nodes.result.hidden = true;
        this.nodes.status.textContent = "";
        this.nodes.result.textContent = "";
      }
    }

    async load() {
      const items = await storageGet(Object.values(STORAGE_KEYS));
      this.state.sessions = clampList(items[STORAGE_KEYS.sessions], LIMITS.sessions)
        .map(normalizeSession)
        .filter(Boolean);
      this.state.notes = clampList(items[STORAGE_KEYS.notes], LIMITS.notes)
        .map(normalizeNote)
        .filter(Boolean);
      this.state.weaknesses = clampList(items[STORAGE_KEYS.weaknesses], LIMITS.weaknesses)
        .map(normalizeWeakness)
        .filter(Boolean);
      this.state.progress = normalizeProgress(items[STORAGE_KEYS.progress]);
    }

    async persist() {
      await storageSet({
        [STORAGE_KEYS.sessions]: this.state.sessions.slice(0, LIMITS.sessions),
        [STORAGE_KEYS.notes]: this.state.notes.slice(0, LIMITS.notes),
        [STORAGE_KEYS.weaknesses]: this.state.weaknesses.slice(0, LIMITS.weaknesses),
        [STORAGE_KEYS.progress]: this.state.progress,
      });
    }

    buildPayload() {
      const config = MODES.find((item) => item.id === this.state.mode) || MODES[0];
      const modeValue = this.nodes.mode.value || this.state.options.get(config.id) || "";
      const action = config.id === "organize" && modeValue === "summarize" ? "summarize" : config.action;
      return {
        action,
        mode: action === "summarize" ? "" : modeValue,
        subject: this.nodes.subject.value,
        level: this.nodes.level.value,
        topic: text(this.nodes.question.value, 120),
        question: text(this.nodes.question.value, 1200),
        context: text(this.nodes.context.value, 3000),
        existing_tasks: this.callbacks.getTasks ? this.callbacks.getTasks() : [],
        history: this.state.sessions.slice(0, 3).flatMap((session) =>
          session.question
            ? [
                { role: "user", content: session.question },
                { role: "assistant", content: `${actionLabel(session.action)}：${session.topic || "已完成"}` },
              ]
            : []
        ),
      };
    }

    setBusy(busy, message) {
      this.state.busy = busy;
      this.nodes.submit.disabled = busy;
      if (message !== undefined) this.nodes.status.textContent = message;
    }

    async ask() {
      if (this.state.busy) return;
      const config = MODES.find((item) => item.id === this.state.mode) || MODES[0];
      if (config.id === "progress") {
        this.renderProgress();
        return;
      }
      const payload = this.buildPayload();
      if (!payload.question && !payload.context && !payload.topic) {
        this.setBusy(false, "先写下想学的知识点或问题。");
        this.nodes.question.focus();
        return;
      }
      if (!AGENT_API || typeof AGENT_API.learn !== "function") {
        this.setBusy(false, "Agent Core 接口未加载，请刷新页面。");
        return;
      }

      this.setBusy(true, "刘看山正在整理学习内容…");
      this.callbacks.onActivity && this.callbacks.onActivity("learning_started");
      const result = await AGENT_API.learn(payload);
      if (!result.ok) {
        this.setBusy(false, result.error && result.error.message ? result.error.message : "学习请求失败。");
        return;
      }

      this.state.lastAction = result.action;
      this.state.lastResult = result;
      this.setBusy(false, `${providerLabel(result.provider)} · ${result.duration_ms || 0}ms`);
      this.recordSession(payload, result);
      this.renderResult(result);
      this.renderArchive();
      this.callbacks.onActivity && this.callbacks.onActivity("learning_completed");
    }

    recordSession(payload, result) {
      const session = normalizeSession({
        id: uid("learn"),
        action: result.action,
        mode: payload.mode,
        subject: payload.subject,
        topic: payload.topic,
        level: payload.level,
        status: "completed",
        question: payload.question,
      });
      if (!session) return;
      this.state.sessions = mergeById(this.state.sessions, session, LIMITS.sessions);
      this.state.progress.sessions += 1;
      this.state.progress.updated_at = new Date().toISOString();
      this.persist();
    }

    section(title, textValue) {
      const block = el("div", "lks-learning-section");
      block.appendChild(el("h4", "", title));
      if (textValue) block.appendChild(el("p", "", textValue));
      return block;
    }

    appendListSection(box, title, values) {
      const section = this.listSection(title, values);
      if (section) box.appendChild(section);
    }

    listSection(title, values) {
      if (!values || values.length === 0) return null;
      const block = el("div", "lks-learning-section");
      block.appendChild(el("h4", "", title));
      const list = el("ul", "lks-learning-list");
      values.forEach((value) => list.appendChild(el("li", "", value)));
      block.appendChild(list);
      return block;
    }

    renderResult(response) {
      const result = response.result || {};
      const box = this.nodes.result;
      box.textContent = "";
      box.hidden = false;

      const head = el("div", "lks-learning-result-head");
      head.appendChild(el("strong", "", result.title || actionLabel(response.action)));
      head.appendChild(
        el(
          "span",
          "lks-learning-source",
          `${providerLabel(response.provider)}${response.fallback_level === 3 ? " · 降级" : ""}`
        )
      );
      box.appendChild(head);

      if (response.warnings && response.warnings.length) {
        const warning = el("p", "lks-learning-warning", response.warnings.join(" "));
        box.appendChild(warning);
      }

      switch (response.action) {
        case "explain":
          if (result.overview) box.appendChild(this.section("一句话理解", result.overview));
          (result.sections || []).forEach((section) => {
            if (section.heading || section.content) {
              box.appendChild(this.section(section.heading || "讲解", section.content));
            }
          });
          this.appendListSection(box, "关键点", result.key_points);
          if (result.example) box.appendChild(this.section("例子", result.example));
          this.appendListSection(box, "易错点", result.pitfalls);
          if (result.summary) box.appendChild(this.section("小结", result.summary));
          break;
        case "tutor":
          if (result.step_title) box.appendChild(this.section("当前步骤", result.step_title));
          if (result.guidance) box.appendChild(this.section("引导", result.guidance));
          if (result.question) box.appendChild(this.section("轮到你了", result.question));
          if (result.hint) box.appendChild(this.section("提示", result.hint));
          if (result.summary) box.appendChild(this.section("小结", result.summary));
          break;
        case "practice_generate":
          this.renderPractice(result, box);
          break;
        case "practice_evaluate":
          this.renderEvaluation(result, box);
          break;
        case "summarize":
        case "organize":
          this.renderNotesResult(result, box);
          break;
        case "plan":
          this.renderPlan(result, box);
          break;
        case "weakness":
          this.renderWeaknessResult(result, box);
          break;
        default:
          box.appendChild(el("p", "", "已收到学习结果。"));
      }

      if (this.nodes.status) this.nodes.status.textContent = "完成。";
    }

    renderPractice(result, box) {
      this.state.pendingPractice = {
        questions: result.questions || [],
        topic: this.nodes.question.value.trim(),
        subject: this.nodes.subject.value,
      };
      if (!result.questions || result.questions.length === 0) {
        box.appendChild(el("p", "lks-learning-warning", "没有生成可用题目，请补充知识点或稍后重试。"));
        return;
      }
      box.appendChild(this.section("说明", result.notes || "先独立作答，再提交批改。"));
      const list = el("div", "lks-learning-practice");
      this.state.pendingPractice.answerInputs = [];
      result.questions.forEach((question, index) => {
        const card = el("div", "lks-learning-question");
        card.appendChild(el("h4", "", `第 ${index + 1} 题（${question.difficulty}）`));
        card.appendChild(el("p", "", question.question));
        if (question.hint) card.appendChild(el("p", "lks-learning-hint", `提示：${question.hint}`));
        const input = el("textarea", "lks-learning-answer");
        input.rows = 2;
        input.setAttribute("aria-label", `第 ${index + 1} 题答案`);
        input.placeholder = "写下你的答案或思路…";
        card.appendChild(input);
        this.state.pendingPractice.answerInputs.push(input);
        list.appendChild(card);
      });
      box.appendChild(list);
      const submit = el("button", "lks-learning-submit", "提交批改");
      submit.type = "button";
      submit.addEventListener("click", () => this.evaluatePractice(result));
      box.appendChild(submit);
    }

    async evaluatePractice(result) {
      const pending = this.state.pendingPractice;
      if (!pending || this.state.busy) return;
      const answer = result.questions
        .map((question, index) => {
          const input = pending.answerInputs[index];
          return `题目 ${index + 1}：${question.question}\n我的答案：${input ? input.value.trim() : ""}`;
        })
        .join("\n\n");
      if (!answer.replace(/我的答案：/g, "").trim()) {
        this.nodes.status.textContent = "先写下答案再提交批改。";
        return;
      }
      this.setBusy(true, "正在检查思路…");
      const response = await AGENT_API.learn({
        action: "practice_evaluate",
        subject: pending.subject,
        topic: pending.topic,
        question: pending.topic,
        answer,
        context: result.questions.map((q) => q.question).join("\n"),
      });
      this.setBusy(false, response.ok ? "批改完成。" : "批改失败。");
      if (!response.ok) {
        this.nodes.status.textContent = response.error.message || "批改失败。";
        return;
      }
      this.state.progress.practice_total += result.questions.length;
      if (response.result.verdict === "correct") {
        this.state.progress.practice_correct += result.questions.length;
      }
      this.state.progress.updated_at = new Date().toISOString();
      this.persist();
      this.renderResult(response);
    }

    renderEvaluation(result, box) {
      const verdicts = { correct: "正确", partly_correct: "部分正确", incorrect: "需要修正", unclear: "不确定" };
      box.appendChild(this.section("结论", `${verdicts[result.verdict] || "不确定"} · ${result.score}/100`));
      this.appendListSection(box, "做对的部分", result.correct_parts);
      this.appendListSection(box, "问题", result.issues);
      if (result.explanation) box.appendChild(this.section("原因分析", result.explanation));
      if (result.next_step) box.appendChild(this.section("下一步", result.next_step));
      if (result.verdict !== "correct") {
        const button = el("button", "lks-learning-secondary", "记录为薄弱点证据");
        button.type = "button";
        button.addEventListener("click", () => this.recordWeakness(result));
        box.appendChild(button);
      }
    }

    recordWeakness(result) {
      const topic = this.state.pendingPractice ? this.state.pendingPractice.topic : "";
      if (!topic) {
        this.nodes.status.textContent = "缺少知识点，暂时无法记录。";
        return;
      }
      const existing = this.state.weaknesses.find((item) => item.topic === topic);
      const evidence = (result.issues || []).slice(0, 2);
      if (existing) {
        existing.evidence = (existing.evidence || []).concat(evidence).slice(-8);
        existing.status = existing.evidence.length >= 2 ? "practicing" : "observing";
        existing.updated_at = new Date().toISOString();
      } else {
        const weakness = normalizeWeakness({
          topic,
          subject: this.state.pendingPractice.subject,
          evidence,
          status: evidence.length >= 2 ? "watch" : "observing",
          suggestion: result.next_step || "",
        });
        if (!weakness) return;
        this.state.weaknesses = mergeById(this.state.weaknesses, weakness, LIMITS.weaknesses);
      }
      this.persist();
      this.renderArchive();
      this.nodes.status.textContent = "已记录为薄弱点证据，可稍后在进度中查看。";
    }

    renderNotesResult(result, box) {
      if (result.summary) box.appendChild(this.section("核心内容", result.summary));
      this.appendListSection(box, "要点", result.key_points);
      this.appendListSection(box, "概念", result.concepts);
      this.appendListSection(box, "公式", result.formulas);
      this.appendListSection(box, "例子", result.examples);
      this.appendListSection(box, "易错点", result.common_mistakes);
      if (result.cards && result.cards.length) {
        const cards = el("div", "lks-learning-cards");
        result.cards.forEach((card) => {
          cards.appendChild(this.section(card.front, card.back));
        });
        box.appendChild(cards);
      }
      const button = el("button", "lks-learning-submit", "保存为知识卡片");
      button.type = "button";
      button.addEventListener("click", () => this.saveNoteFromResult(result));
      box.appendChild(button);
    }

    saveNoteFromResult(result) {
      const note = normalizeNote({
        title: result.title,
        subject: this.nodes.subject.value,
        topic: this.nodes.question.value.trim(),
        summary: result.summary,
        key_points: result.key_points,
        formulas: result.formulas,
        examples: result.examples,
        common_mistakes: result.common_mistakes,
        cards: result.cards,
        source_type: "assistant",
      });
      if (!note) return;
      this.state.notes = mergeById(this.state.notes, note, LIMITS.notes);
      this.persist();
      this.renderArchive();
      this.nodes.status.textContent = "已保存到学习档案。";
    }

    renderPlan(result, box) {
      if (result.rationale) box.appendChild(this.section("安排理由", result.rationale));
      const tasks = Array.isArray(result.tasks) ? result.tasks : [];
      if (tasks.length === 0) {
        box.appendChild(el("p", "lks-learning-warning", "信息不足，暂时没有生成计划。"));
        this.appendListSection(box, "需要确认", result.questions);
        return;
      }
      const list = el("div", "lks-learning-plan");
      this.state.pendingPlan = [];
      tasks.forEach((task) => {
        const label = el("label", "lks-learning-plan-item");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = true;
        label.appendChild(check);
        const body = el("span", "", task.text);
        body.appendChild(
          el(
            "small",
            "",
            ` ${SUBJECTS[task.subject] || ""}${task.topic ? " · " + task.topic : ""} · ${task.estimated_minutes} 分钟 · ${task.priority}`
          )
        );
        label.appendChild(body);
        list.appendChild(label);
        this.state.pendingPlan.push({ task, check });
      });
      box.appendChild(el("p", "lks-learning-hint", "计划不会自动写入今日任务，请勾选后确认。"));
      box.appendChild(list);
      const button = el("button", "lks-learning-submit", "加入今日任务");
      button.type = "button";
      button.addEventListener("click", () => this.adoptPlan());
      box.appendChild(button);
    }

    adoptPlan() {
      const selected = (this.state.pendingPlan || [])
        .filter((item) => item.check.checked)
        .map((item) => item.task);
      if (selected.length === 0) {
        this.nodes.status.textContent = "请至少选择一个任务。";
        return;
      }
      if (!this.callbacks.addTasks) {
        this.nodes.status.textContent = "当前页面无法写入今日任务。";
        return;
      }
      const added = this.callbacks.addTasks(selected);
      this.nodes.status.textContent = added
        ? `已加入 ${added} 个学习任务。`
        : "没有加入任务，请检查今日任务上限。";
      this.renderArchive();
    }

    renderWeaknessResult(result, box) {
      if (result.summary) box.appendChild(this.section("说明", result.summary));
      const items = Array.isArray(result.weaknesses) ? result.weaknesses : [];
      if (items.length === 0) {
        box.appendChild(el("p", "", "目前证据不足，不生成薄弱点。"));
        return;
      }
      const button = el("button", "lks-learning-submit", "保存为薄弱点候选");
      button.type = "button";
      button.addEventListener("click", () => {
        items.forEach((item) => {
          const weakness = normalizeWeakness(item);
          if (weakness && weakness.evidence.length >= 2) {
            this.state.weaknesses = mergeById(this.state.weaknesses, weakness, LIMITS.weaknesses);
          }
        });
        this.persist();
        this.renderArchive();
        this.nodes.status.textContent = "已保存薄弱点候选。";
      });
      box.appendChild(button);
    }

    renderArchive() {
      const archive = this.nodes.archive;
      if (!archive) return;
      archive.textContent = "";
      const title = el("div", "lks-learning-archive-head");
      title.appendChild(el("h3", "", "学习档案"));
      title.appendChild(el("span", "", `${this.state.notes.length} 张卡片 · ${this.state.weaknesses.length} 个薄弱点`));
      archive.appendChild(title);

      const search = el("input", "lks-learning-search");
      search.type = "search";
      search.placeholder = "搜索知识卡片…";
      search.value = this.state.noteQuery || "";
      search.addEventListener("input", () => {
        this.state.noteQuery = search.value.trim();
        this.renderArchiveLists();
      });
      archive.appendChild(search);

      this.nodes.archiveList = el("div", "lks-learning-archive-list");
      archive.appendChild(this.nodes.archiveList);
      this.renderArchiveLists();
    }

    renderArchiveLists() {
      const list = this.nodes.archiveList;
      if (!list) return;
      list.textContent = "";
      const query = (this.state.noteQuery || "").toLowerCase();
      const notes = this.state.notes.filter(
        (note) => !query || note.title.toLowerCase().includes(query) || note.topic.toLowerCase().includes(query)
      );

      const noteBlock = el("div", "lks-learning-archive-block");
      noteBlock.appendChild(el("h4", "", "知识卡片"));
      if (notes.length === 0) {
        noteBlock.appendChild(el("p", "lks-learning-empty", "还没有保存的知识卡片。"));
      } else {
        notes.forEach((note) => {
          const item = el("article", "lks-learning-note");
          item.appendChild(el("strong", "", note.title));
          item.appendChild(
            el("small", "", `${SUBJECTS[note.subject]}${note.topic ? " · " + note.topic : ""} · ${note.key_points.length} 个要点`)
          );
          if (note.summary) item.appendChild(el("p", "", note.summary.slice(0, 160)));
          const actions = el("div", "lks-learning-item-actions");
          const edit = el("button", "lks-learning-link", "编辑");
          edit.type = "button";
          edit.addEventListener("click", () => this.editNote(note));
          const remove = el("button", "lks-learning-link is-danger", "删除");
          remove.type = "button";
          remove.addEventListener("click", () => this.deleteNote(note.id));
          actions.appendChild(edit);
          actions.appendChild(remove);
          item.appendChild(actions);
          noteBlock.appendChild(item);
        });
      }
      list.appendChild(noteBlock);

      const weakBlock = el("div", "lks-learning-archive-block");
      weakBlock.appendChild(el("h4", "", "薄弱知识点"));
      if (this.state.weaknesses.length === 0) {
        weakBlock.appendChild(el("p", "lks-learning-empty", "还没有记录薄弱点。"));
      } else {
        this.state.weaknesses.forEach((item) => {
          const row = el("div", "lks-learning-weakness");
          row.appendChild(el("strong", "", item.topic));
          row.appendChild(
            el("small", "", `${SUBJECTS[item.subject]} · ${
              item.status === "mastered"
                ? "已掌握"
                : item.status === "observing"
                  ? `观察中（还需 ${Math.max(1, 2 - item.evidence.length)} 次证据）`
                  : item.status === "practicing"
                    ? "练习中"
                    : "待巩固"
            }`)
          );
          if (item.suggestion) row.appendChild(el("p", "", item.suggestion));
          const actions = el("div", "lks-learning-item-actions");
          if (item.status !== "mastered") {
            const master = el("button", "lks-learning-link", "标记已掌握");
            master.type = "button";
            master.addEventListener("click", () => this.markMastered(item.id));
            actions.appendChild(master);
          }
          const remove = el("button", "lks-learning-link is-danger", "删除");
          remove.type = "button";
          remove.addEventListener("click", () => this.deleteWeakness(item.id));
          actions.appendChild(remove);
          row.appendChild(actions);
          weakBlock.appendChild(row);
        });
      }
      list.appendChild(weakBlock);
    }

    renderProgress() {
      const box = this.nodes.result;
      box.hidden = false;
      box.textContent = "";
      box.appendChild(el("div", "lks-learning-result-head")).appendChild(el("strong", "", "学习进度"));
      const stats = el("div", "lks-learning-stats");
      const entries = [
        ["学习会话", this.state.progress.sessions],
        ["练习题", this.state.progress.practice_total],
        ["答对", this.state.progress.practice_correct],
        ["知识卡片", this.state.notes.length],
        ["薄弱点", this.state.weaknesses.filter((item) => item.status !== "observing").length],
      ];
      entries.forEach(([label, value]) => {
        const item = el("div", "lks-learning-stat");
        item.appendChild(el("strong", "", String(value)));
        item.appendChild(el("span", "", label));
        stats.appendChild(item);
      });
      box.appendChild(stats);
      this.nodes.status.textContent = "统计来自本地学习记录，不包含页面阅读时长。";
      this.renderArchive();
    }

    editNote(note) {
      const title = window.prompt("编辑知识卡片标题", note.title);
      if (title === null) return;
      const summary = window.prompt("编辑核心内容（可留空）", note.summary || "");
      if (summary === null) return;
      note.title = text(title, 120) || note.title;
      note.summary = text(summary, 3000);
      note.updated_at = new Date().toISOString();
      this.persist();
      this.renderArchive();
      this.nodes.status.textContent = "知识卡片已更新。";
    }

    deleteNote(id) {
      this.state.notes = this.state.notes.filter((item) => item.id !== id);
      this.persist();
      this.renderArchive();
    }

    markMastered(id) {
      const item = this.state.weaknesses.find((entry) => entry.id === id);
      if (!item) return;
      item.status = "mastered";
      item.updated_at = new Date().toISOString();
      this.persist();
      this.renderArchive();
    }

    deleteWeakness(id) {
      this.state.weaknesses = this.state.weaknesses.filter((item) => item.id !== id);
      this.persist();
      this.renderArchive();
    }

    getState() {
      return {
        notes: this.state.notes.slice(),
        weaknesses: this.state.weaknesses.slice(),
        progress: { ...this.state.progress },
        sessions: this.state.sessions.slice(),
      };
    }
  }

  const instance = new LearningAssistant();
  window.LiuKanshanLearning = {
    mount(container, options) {
      instance.mount(container, options);
      return instance;
    },
    getState() {
      return instance.getState();
    },
    SUBJECTS,
    LEVELS,
  };
})();

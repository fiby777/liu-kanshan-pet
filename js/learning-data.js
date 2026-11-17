/**
 * 阶段二十七：学习数据层（错题、目标、记录、复习、掌握度）。
 *
 * 只使用 chrome.storage.local，不接模型、不读取页面。所有写入返回明确结果，
 * 失败时保留旧数据并由调用方提示，不伪造成功。
 */
(() => {
  "use strict";

  const VERSION = 1;
  const KEYS = {
    mistakes: "learningMistakes",
    goals: "learningGoals",
    records: "learningRecords",
    reviews: "learningReviews",
    mastery: "learningMastery",
  };
  const LIMITS = { mistakes: 500, goals: 40, records: 500, reviews: 1000, mastery: 300 };
  const ERROR_TYPES = [
    "concept",
    "formula",
    "calculation",
    "reading",
    "reasoning",
    "method",
    "forgotten",
    "other",
  ];
  const ERROR_LABELS = {
    concept: "概念理解",
    formula: "公式使用",
    calculation: "计算",
    reading: "审题",
    reasoning: "推理",
    method: "方法选择",
    forgotten: "知识点遗忘",
    other: "其他",
  };
  const MASTERY_STATES = ["unlearned", "learning", "basic", "mastered", "review"];
  const MASTERY_LABELS = {
    unlearned: "未学习",
    learning: "学习中",
    basic: "初步掌握",
    mastered: "已掌握",
    review: "需要复习",
  };
  const REVIEW_INTERVALS = [1, 3, 7, 14, 30, 60];

  function text(value, max = 2000) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }
  function list(value, max = 20) {
    return Array.isArray(value) ? value.map((item) => text(item, 500)).filter(Boolean).slice(0, max) : [];
  }
  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function nowIso() {
    return new Date().toISOString();
  }
  function dayKey(iso) {
    const value = text(iso, 40);
    return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "";
  }
  function addDays(iso, days) {
    const date = new Date(iso || Date.now());
    date.setDate(date.getDate() + Math.max(1, Number(days) || 1));
    return date.toISOString();
  }
  function hasStorage() {
    return Boolean(globalThis.chrome && chrome.storage && chrome.storage.local);
  }
  function get(keys) {
    return new Promise((resolve, reject) => {
      if (!hasStorage()) {
        resolve({});
        return;
      }
      try {
        chrome.storage.local.get(keys, (items) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message || "读取失败"));
            return;
          }
          resolve(items || {});
        });
      } catch (error) {
        reject(error);
      }
    });
  }
  function set(items) {
    return new Promise((resolve, reject) => {
      if (!hasStorage()) {
        reject(new Error("当前环境不支持本地存储"));
        return;
      }
      try {
        chrome.storage.local.set(items, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message || "保存失败"));
            return;
          }
          resolve(true);
        });
      } catch (error) {
        reject(error);
      }
    });
  }
  function clamp(listValue, limit) {
    return Array.isArray(listValue) ? listValue.slice(0, limit) : [];
  }
  function normalizeSubject(value) {
    return ["math", "linear_algebra", "circuit", "physics", "programming", "other"].includes(value)
      ? value
      : "other";
  }

  function normalizeMistake(item) {
    if (!item || typeof item !== "object") return null;
    const question = text(item.question, 3000);
    if (!question) return null;
    const createdAt = text(item.createdAt, 40) || nowIso();
    const errorType = ERROR_TYPES.includes(item.errorType) ? item.errorType : "other";
    const mastery = MASTERY_STATES.includes(item.mastery) ? item.mastery : "learning";
    return {
      id: text(item.id, 80) || uid("mistake"),
      subject: normalizeSubject(item.subject),
      chapter: text(item.chapter, 120),
      topic: text(item.topic, 160),
      question,
      userAnswer: text(item.userAnswer, 3000),
      correctAnswer: text(item.correctAnswer, 3000),
      errorType,
      errorLabel: ERROR_LABELS[errorType],
      reason: text(item.reason, 1200),
      solutionSteps: list(item.solutionSteps, 20),
      source: ["manual", "practice", "reveal", "review"].includes(item.source) ? item.source : "manual",
      note: text(item.note, 800),
      mastery,
      reviewCount: Math.max(0, Number(item.reviewCount) || 0),
      lastReviewedAt: text(item.lastReviewedAt, 40),
      reviewDueAt: text(item.reviewDueAt, 40) || addDays(createdAt, 1),
      createdAt,
      updatedAt: text(item.updatedAt, 40) || createdAt,
    };
  }

  function normalizeGoal(item) {
    if (!item || typeof item !== "object") return null;
    const title = text(item.title, 160);
    if (!title) return null;
    return {
      id: text(item.id, 80) || uid("goal"),
      title,
      subject: normalizeSubject(item.subject),
      topic: text(item.topic, 160),
      targetDate: dayKey(item.targetDate),
      progress: Math.max(0, Math.min(100, Number(item.progress) || 0)),
      status: ["active", "done", "paused"].includes(item.status) ? item.status : "active",
      note: text(item.note, 500),
      createdAt: text(item.createdAt, 40) || nowIso(),
      updatedAt: nowIso(),
    };
  }

  function normalizeRecord(item) {
    if (!item || typeof item !== "object") return null;
    const topic = text(item.topic) || text(item.title);
    if (!topic) return null;
    return {
      id: text(item.id, 80) || uid("record"),
      date: dayKey(item.date) || dayKey(nowIso()),
      subject: normalizeSubject(item.subject),
      topic: text(topic, 160),
      action: text(item.action, 40),
      mode: text(item.mode, 40),
      minutes: Math.max(0, Math.min(600, Number(item.minutes) || 0)),
      summary: text(item.summary, 1000),
      createdAt: text(item.createdAt, 40) || nowIso(),
    };
  }

  function normalizeReview(item) {
    if (!item || typeof item !== "object") return null;
    const mistakeId = text(item.mistakeId, 80);
    if (!mistakeId) return null;
    return {
      id: text(item.id, 80) || uid("review"),
      mistakeId,
      feedback: ["mastered", "basic", "again", "relearn"].includes(item.feedback) ? item.feedback : "basic",
      reviewedAt: text(item.reviewedAt, 40) || nowIso(),
      nextDueAt: text(item.nextDueAt, 40) || "",
    };
  }

  function normalizeMastery(item) {
    if (!item || typeof item !== "object") return null;
    const topic = text(item.topic, 160);
    if (!topic) return null;
    return {
      key: text(item.key, 200) || `${normalizeSubject(item.subject)}:${topic}`,
      subject: normalizeSubject(item.subject),
      topic,
      state: MASTERY_STATES.includes(item.state) ? item.state : "unlearned",
      evidenceCount: Math.max(0, Number(item.evidenceCount) || 0),
      lastEvidenceAt: text(item.lastEvidenceAt, 40),
      updatedAt: text(item.updatedAt, 40) || nowIso(),
    };
  }

  function normalizeBundle(raw) {
    return {
      version: VERSION,
      mistakes: clamp(raw[KEYS.mistakes], LIMITS.mistakes).map(normalizeMistake).filter(Boolean),
      goals: clamp(raw[KEYS.goals], LIMITS.goals).map(normalizeGoal).filter(Boolean),
      records: clamp(raw[KEYS.records], LIMITS.records).map(normalizeRecord).filter(Boolean),
      reviews: clamp(raw[KEYS.reviews], LIMITS.reviews).map(normalizeReview).filter(Boolean),
      mastery: clamp(raw[KEYS.mastery], LIMITS.mastery).map(normalizeMastery).filter(Boolean),
    };
  }

  async function load() {
    const raw = await get(Object.values(KEYS));
    return normalizeBundle(raw);
  }

  async function saveAll(data) {
    const normalized = normalizeBundle({
      [KEYS.mistakes]: data.mistakes,
      [KEYS.goals]: data.goals,
      [KEYS.records]: data.records,
      [KEYS.reviews]: data.reviews,
      [KEYS.mastery]: data.mastery,
    });
    await set({
      [KEYS.mistakes]: normalized.mistakes,
      [KEYS.goals]: normalized.goals,
      [KEYS.records]: normalized.records,
      [KEYS.reviews]: normalized.reviews,
      [KEYS.mastery]: normalized.mastery,
    });
    return normalized;
  }

  function sameQuestion(a, b) {
    return String(a || "").replace(/\s+/g, "").slice(0, 300) === String(b || "").replace(/\s+/g, "").slice(0, 300);
  }

  function findDuplicate(data, candidate) {
    return (data.mistakes || []).find(
      (item) => item.subject === candidate.subject && sameQuestion(item.question, candidate.question)
    );
  }

  function sortByDue(listValue) {
    return listValue.slice().sort((a, b) => String(a.reviewDueAt || "").localeCompare(String(b.reviewDueAt || "")));
  }

  function dueMistakes(data, at = new Date()) {
    const today = at.toISOString();
    return sortByDue((data.mistakes || []).filter((item) => item.mastery !== "mastered" && item.reviewDueAt <= today));
  }

  function filterMistakes(data, filters = {}) {
    const query = text(filters.query, 100).toLowerCase();
    return sortByDue(
      (data.mistakes || []).filter((item) => {
        if (filters.subject && filters.subject !== "all" && item.subject !== filters.subject) return false;
        if (filters.errorType && filters.errorType !== "all" && item.errorType !== filters.errorType) return false;
        if (filters.mastery && filters.mastery !== "all" && item.mastery !== filters.mastery) return false;
        if (!query) return true;
        return [item.question, item.topic, item.chapter, item.reason].join(" ").toLowerCase().includes(query);
      })
    );
  }

  function reviewInterval(reviewCount, feedback) {
    if (feedback === "relearn") return 1;
    if (feedback === "again") return Math.max(1, REVIEW_INTERVALS[0]);
    const index = Math.min(REVIEW_INTERVALS.length - 1, Math.max(0, Number(reviewCount) || 0));
    return REVIEW_INTERVALS[index];
  }

  function upsertMastery(data, subject, topic, nextState, at = nowIso()) {
    const key = `${normalizeSubject(subject)}:${text(topic, 160)}`;
    if (!text(topic, 160)) return;
    const existing = data.mastery.find((item) => item.key === key);
    if (existing) {
      existing.state = nextState;
      existing.evidenceCount += 1;
      existing.lastEvidenceAt = at;
      existing.updatedAt = at;
    } else {
      data.mastery.push(
        normalizeMastery({
          key,
          subject,
          topic,
          state: nextState,
          evidenceCount: 1,
          lastEvidenceAt: at,
          updatedAt: at,
        })
      );
    }
  }

  async function addMistake(input, { confirm = false } = {}) {
    const data = await load();
    const candidate = normalizeMistake({ ...input, source: input.source || "manual" });
    if (!candidate) return { ok: false, code: "INVALID", message: "题目内容不能为空。" };
    if (!confirm) return { ok: false, code: "CONFIRM_REQUIRED", message: "需要确认后才会保存错题。", candidate };
    const duplicate = findDuplicate(data, candidate);
    if (duplicate) return { ok: false, code: "DUPLICATE", message: "这道题已经在错题本中。", item: duplicate };
    data.mistakes.unshift(candidate);
    const saved = await saveAll(data);
    return { ok: true, item: candidate, data: saved };
  }

  async function updateMistake(id, patch) {
    const data = await load();
    const index = data.mistakes.findIndex((item) => item.id === id);
    if (index < 0) return { ok: false, code: "NOT_FOUND", message: "错题不存在。" };
    const merged = normalizeMistake({ ...data.mistakes[index], ...patch, id, updatedAt: nowIso() });
    data.mistakes[index] = merged;
    const saved = await saveAll(data);
    return { ok: true, item: merged, data: saved };
  }

  async function deleteMistake(id) {
    const data = await load();
    const next = data.mistakes.filter((item) => item.id !== id);
    if (next.length === data.mistakes.length) return { ok: false, code: "NOT_FOUND", message: "错题不存在。" };
    data.mistakes = next;
    const saved = await saveAll(data);
    return { ok: true, data: saved };
  }

  async function recordReview(mistakeId, feedback = "basic", subject = "other", topic = "") {
    const data = await load();
    const item = data.mistakes.find((entry) => entry.id === mistakeId);
    if (!item) return { ok: false, code: "NOT_FOUND", message: "错题不存在。" };
    const reviewedAt = nowIso();
    const interval = reviewInterval(item.reviewCount + 1, feedback);
    const nextDueAt = addDays(reviewedAt, interval);
    item.reviewCount += 1;
    item.lastReviewedAt = reviewedAt;
    item.reviewDueAt = nextDueAt;
    item.mastery =
      feedback === "mastered" ? "mastered" : feedback === "relearn" ? "review" : feedback === "again" ? "review" : "learning";
    item.updatedAt = reviewedAt;
    const review = normalizeReview({ mistakeId, feedback, reviewedAt, nextDueAt });
    data.reviews.unshift(review);
    upsertMastery(data, subject || item.subject, topic || item.topic, item.mastery, reviewedAt);
    const saved = await saveAll(data);
    return { ok: true, item, review, nextDueAt, data: saved };
  }

  async function addGoal(input) {
    const data = await load();
    const goal = normalizeGoal(input);
    if (!goal) return { ok: false, code: "INVALID", message: "目标名称不能为空。" };
    data.goals.unshift(goal);
    const saved = await saveAll(data);
    return { ok: true, item: goal, data: saved };
  }

  async function updateGoal(id, patch) {
    const data = await load();
    const index = data.goals.findIndex((item) => item.id === id);
    if (index < 0) return { ok: false, code: "NOT_FOUND", message: "目标不存在。" };
    const merged = normalizeGoal({ ...data.goals[index], ...patch, id });
    data.goals[index] = merged;
    const saved = await saveAll(data);
    return { ok: true, item: merged, data: saved };
  }

  async function deleteGoal(id) {
    const data = await load();
    data.goals = data.goals.filter((item) => item.id !== id);
    const saved = await saveAll(data);
    return { ok: true, data: saved };
  }

  async function addRecord(input) {
    const data = await load();
    const record = normalizeRecord(input);
    if (!record) return { ok: false, code: "INVALID", message: "学习主题不能为空。" };
    data.records.unshift(record);
    if (record.topic) upsertMastery(data, record.subject, record.topic, "learning", record.createdAt);
    const saved = await saveAll(data);
    return { ok: true, item: record, data: saved };
  }

  function buildStats(data, now = new Date()) {
    const subjectCounts = {};
    for (const record of data.records) subjectCounts[record.subject] = (subjectCounts[record.subject] || 0) + 1;
    return {
      mistakes: data.mistakes.length,
      due: dueMistakes(data, now).length,
      mastered: data.mistakes.filter((item) => item.mastery === "mastered").length,
      goals: data.goals.filter((item) => item.status === "active").length,
      records: data.records.length,
      reviews: data.reviews.length,
      subjects: subjectCounts,
      mastery: data.mastery.reduce((acc, item) => {
        acc[item.state] = (acc[item.state] || 0) + 1;
        return acc;
      }, {}),
    };
  }

  function ensureArray(value) {
    return Array.isArray(value) ? value : [];
  }

  async function exportBundle() {
    const data = await load();
    return { app: "liu-kanshan", version: VERSION, exportedAt: nowIso(), data };
  }

  async function importBundle(payload, { merge = true } = {}) {
    if (!payload || typeof payload !== "object" || !payload.data) {
      return { ok: false, code: "INVALID", message: "导入文件格式不正确。" };
    }
    const incoming = normalizeBundle({
      [KEYS.mistakes]: ensureArray(payload.data.mistakes),
      [KEYS.goals]: ensureArray(payload.data.goals),
      [KEYS.records]: ensureArray(payload.data.records),
      [KEYS.reviews]: ensureArray(payload.data.reviews),
      [KEYS.mastery]: ensureArray(payload.data.mastery),
    });
    if (!merge) return { ok: true, data: await saveAll(incoming) };
    const current = await load();
    const mergeList = (a, b, key) => {
      const map = new Map(a.map((item) => [item[key], item]));
      b.forEach((item) => {
        if (item[key] && !map.has(item[key])) map.set(item[key], item);
      });
      return [...map.values()];
    };
    const merged = {
      mistakes: mergeList(current.mistakes, incoming.mistakes, "id"),
      goals: mergeList(current.goals, incoming.goals, "id"),
      records: mergeList(current.records, incoming.records, "id"),
      reviews: mergeList(current.reviews, incoming.reviews, "id"),
      mastery: mergeList(current.mastery, incoming.mastery, "key"),
    };
    return { ok: true, data: await saveAll(merged) };
  }

  window.LiuKanshanLearningData = {
    VERSION,
    KEYS,
    LIMITS,
    ERROR_TYPES,
    ERROR_LABELS,
    MASTERY_STATES,
    MASTERY_LABELS,
    load,
    saveAll,
    addMistake,
    updateMistake,
    deleteMistake,
    recordReview,
    dueMistakes,
    filterMistakes,
    addGoal,
    updateGoal,
    deleteGoal,
    addRecord,
    buildStats,
    exportBundle,
    importBundle,
    normalizeMistake,
  };
})();

/**
 * 阶段三十六：学习计划、任务、会话、记录、复习与专注命令服务。
 *
 * 这里是学习数据的唯一后端事实源；知识库只通过 kbAssetIds 关联，
 * 不复制知识正文，也不把学习记录写入长期记忆。
 */
import { LearningError } from "./errors.js";
import {
  LEARNING_LIMITS,
  addDays,
  localDateKey,
  makeId,
  normalizePlan,
  normalizeRecord,
  normalizeReview,
  normalizeTask,
  text,
} from "./schema.js";

const PRIORITIES = new Set(["high", "normal", "low"]);
const REVIEW_DAYS = Object.freeze({ mastered: 14, basic: 7, again: 1, relearn: 1 });

function nowIso(now) {
  return new Date(now()).toISOString();
}

function activeTask(task) {
  return task && !task.deletedAt && task.status !== "cancelled";
}

function sortTasks(a, b) {
  const rank = { in_progress: 0, pending: 1, paused: 2, done: 3 };
  const byStatus = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
  if (byStatus !== 0) return byStatus;
  return String(a.createdAt).localeCompare(String(b.createdAt));
}

export function createLearningService({ store, now = Date.now, kbService = null, logger = console } = {}) {
  if (!store) throw new Error("createLearningService 需要 store");

  async function init() {
    await store.init();
  }

  async function read() {
    return store.read();
  }

  function findTask(state, id) {
    const task = state.tasks.find((item) => item.id === id && !item.deletedAt);
    if (!task || task.status === "cancelled") {
      throw new LearningError("LEARNING_TASK_NOT_FOUND", "学习任务不存在", { status: 404 });
    }
    return task;
  }

  function findPlan(state, id) {
    const plan = state.plans.find((item) => item.id === id && item.status !== "cancelled");
    if (!plan) throw new LearningError("LEARNING_PLAN_NOT_FOUND", "学习计划不存在", { status: 404 });
    return plan;
  }

  function todayTasks(state, date) {
    const key = text(date, 20) || localDateKey(now());
    return state.tasks
      .filter((task) => activeTask(task) && task.date === key)
      .sort(sortTasks);
  }

  function taskPublic(task) {
    return { ...task };
  }

  function statsOf(state, date) {
    const key = text(date, 20) || localDateKey(now());
    const tasks = todayTasks(state, key);
    const done = tasks.filter((task) => task.status === "done");
    const records = state.records.filter((record) => record.date === key && record.status !== "cancelled");
    const due = state.reviews.filter((review) => review.status === "pending" && String(review.dueAt) <= nowIso(now));
    return {
      date: key,
      tasks: tasks.length,
      done: done.length,
      pending: tasks.filter((task) => task.status !== "done").length,
      inProgress: tasks.filter((task) => task.status === "in_progress").length,
      minutes: records.reduce((sum, record) => sum + record.minutes, 0),
      dueReviews: due.length,
      activePlans: state.plans.filter((plan) => plan.status === "active").length,
      draftPlans: state.plans.filter((plan) => plan.status === "draft").length,
      currentTaskId: state.focus && state.focus.status !== "idle" ? state.focus.taskId : "",
    };
  }

  function createRecordInState(state, input = {}) {
    const createdAt = nowIso(now);
    const task = input.taskId ? state.tasks.find((item) => item.id === input.taskId) : null;
    const record = normalizeRecord({
      id: makeId("record", now()),
      taskId: task ? task.id : text(input.taskId, 80),
      planId: text(input.planId || (task && task.planId), 80),
      sessionId: text(input.sessionId, 80),
      topic: text(input.topic || (task && task.title) || "学习", 200),
      date: text(input.date, 20) || localDateKey(now()),
      startedAt: input.startedAt,
      endedAt: input.endedAt || createdAt,
      minutes: Number(input.minutes) || 0,
      status: input.status || "completed",
      summary: input.summary,
      summarySource: input.summarySource === "ai" ? "ai" : "user",
      kbAssetIds: input.kbAssetIds || (task && task.kbAssetIds) || [],
      createdAt,
    }, now());
    if (!record) throw new LearningError("LEARNING_RECORD_INVALID", "学习记录缺少主题");
    state.records.push(record);
    if (state.records.length > LEARNING_LIMITS.records) state.records.splice(0, state.records.length - LEARNING_LIMITS.records);
    return record;
  }

  async function createTask(input = {}) {
    const title = text(input.title || input.text, LEARNING_LIMITS.title);
    if (!title) throw new LearningError("LEARNING_TASK_TITLE_REQUIRED", "学习任务标题不能为空");
    const clientRequestId = text(input.clientRequestId, 100);
    return store.update((state) => {
      if (clientRequestId) {
        const existing = state.tasks.find((item) => item.clientRequestId === clientRequestId && !item.deletedAt);
        if (existing) return { task: taskPublic(existing), duplicate: true };
      }
      const date = text(input.date, 20) || localDateKey(now());
      if (!input.allowDuplicate) {
        const same = state.tasks.find((item) => activeTask(item) && item.date === date && item.title === title && (item.planId || "") === text(input.planId, 80));
        if (same) return { task: taskPublic(same), duplicate: true };
      }
      const task = normalizeTask({
        id: makeId("task", now()),
        title,
        description: input.description,
        goal: input.goal,
        planId: input.planId,
        topicId: input.topicId,
        kbAssetIds: input.kbAssetIds || input.assetIds,
        estimatedMinutes: input.estimatedMinutes,
        priority: PRIORITIES.has(input.priority) ? input.priority : "normal",
        status: "pending",
        date,
        dueDate: input.dueDate,
        source: ["agent", "plan", "manual"].includes(input.source) ? input.source : "manual",
        clientRequestId,
        createdAt: nowIso(now),
      }, now());
      state.tasks.push(task);
      if (state.tasks.length > LEARNING_LIMITS.tasks) state.tasks.splice(0, state.tasks.length - LEARNING_LIMITS.tasks);
      return { task: taskPublic(task), duplicate: false };
    });
  }

  async function updateTask(id, patch = {}) {
    return store.update((state) => {
      const task = findTask(state, id);
      if (patch.title !== undefined) {
        const title = text(patch.title, LEARNING_LIMITS.title);
        if (!title) throw new LearningError("LEARNING_TASK_TITLE_REQUIRED", "学习任务标题不能为空");
        task.title = title;
      }
      if (patch.description !== undefined) task.description = text(patch.description, 1200);
      if (patch.goal !== undefined) task.goal = text(patch.goal, 600);
      if (patch.estimatedMinutes !== undefined) task.estimatedMinutes = Math.max(0, Math.min(600, Number(patch.estimatedMinutes) || 0));
      if (patch.priority !== undefined) task.priority = PRIORITIES.has(patch.priority) ? patch.priority : task.priority;
      if (patch.status !== undefined) {
        if (!["pending", "in_progress", "done", "paused"].includes(patch.status)) {
          throw new LearningError("LEARNING_TASK_STATUS_INVALID", "学习任务状态不合法");
        }
        if (patch.status === "done" && task.status !== "done") {
          task.completedAt = nowIso(now);
        }
        task.status = patch.status;
      }
      if (patch.date !== undefined) task.date = text(patch.date, 20) || task.date;
      if (patch.kbAssetIds !== undefined) task.kbAssetIds = Array.isArray(patch.kbAssetIds) ? patch.kbAssetIds.slice(0, 12) : task.kbAssetIds;
      task.updatedAt = nowIso(now);
      return { task: taskPublic(task) };
    });
  }

  async function completeTask(id, input = {}) {
    return store.update((state) => {
      const task = findTask(state, id);
      const wasDone = task.status === "done";
      const minutes = Number(input.minutes);
      if (task.status !== "done") {
        task.status = "done";
        task.completedAt = nowIso(now);
        task.completionSummary = text(input.summary, LEARNING_LIMITS.summary);
        task.actualMinutes = Math.max(0, Math.min(1440, task.actualMinutes + (Number.isFinite(minutes) ? Math.max(0, minutes) : 0)));
        task.updatedAt = nowIso(now);
      }
      let record = null;
      if (!wasDone) {
        record = createRecordInState(state, {
          taskId: task.id,
          planId: task.planId,
          topic: task.title,
          minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : task.actualMinutes,
          status: "completed",
          summary: input.summary,
          summarySource: "user",
          kbAssetIds: task.kbAssetIds,
        });
      }
      const plan = task.planId ? state.plans.find((item) => item.id === task.planId) : null;
      if (plan && plan.status === "active") {
        const remaining = state.tasks.filter((item) => item.planId === plan.id && activeTask(item) && item.status !== "done");
        if (remaining.length === 0) plan.status = "completed";
        plan.updatedAt = nowIso(now);
      }
      return { task: taskPublic(task), record, duplicate: wasDone };
    });
  }

  async function deleteTask(id) {
    return store.update((state) => {
      const task = findTask(state, id);
      task.status = "cancelled";
      task.deletedAt = nowIso(now);
      task.updatedAt = task.deletedAt;
      if (state.focus && state.focus.taskId === task.id) {
        state.focus = { status: "idle", taskId: "", minutes: 0, startedAt: "", updatedAt: nowIso(now) };
      }
      return { task: taskPublic(task) };
    });
  }

  async function listTasks(query = {}) {
    const state = await read();
    const date = text(query.date, 20);
    const status = text(query.status, 30);
    const planId = text(query.planId, 80);
    const limit = Math.min(LEARNING_LIMITS.pageSize, Math.max(1, Number(query.limit) || 50));
    let items = state.tasks.filter(activeTask);
    if (date) items = items.filter((task) => task.date === date);
    if (status) items = items.filter((task) => task.status === status);
    if (planId) items = items.filter((task) => task.planId === planId);
    items = items.sort(sortTasks).slice(0, limit);
    return { tasks: items.map(taskPublic), total: items.length };
  }

  async function getTask(id) {
    const state = await read();
    return { task: taskPublic(findTask(state, id)) };
  }

  async function createPlan(input = {}) {
    const name = text(input.name || input.title, LEARNING_LIMITS.title);
    if (!name) throw new LearningError("LEARNING_PLAN_NAME_REQUIRED", "学习计划名称不能为空");
    return store.update((state) => {
      const plan = normalizePlan({
        id: makeId("plan", now()),
        name,
        goal: input.goal,
        topic: input.topic,
        kbTopicId: input.kbTopicId,
        kbAssetIds: input.kbAssetIds || input.assetIds,
        startDate: input.startDate,
        endDate: input.endDate,
        status: "draft",
        draftTasks: Array.isArray(input.draftTasks)
          ? input.draftTasks
          : Array.isArray(input.tasks) ? input.tasks : [],
        createdAt: nowIso(now),
      }, now());
      state.plans.push(plan);
      if (state.plans.length > LEARNING_LIMITS.plans) state.plans.splice(0, state.plans.length - LEARNING_LIMITS.plans);
      return { plan, requiresConfirmation: true };
    });
  }

  async function updatePlan(id, patch = {}) {
    return store.update((state) => {
      const plan = findPlan(state, id);
      if (plan.status !== "draft" && patch.status === "draft") {
        throw new LearningError("LEARNING_PLAN_CONFLICT", "已确认的计划不能再改回草稿");
      }
      if (patch.name !== undefined) {
        const name = text(patch.name, LEARNING_LIMITS.title);
        if (!name) throw new LearningError("LEARNING_PLAN_NAME_REQUIRED", "学习计划名称不能为空");
        plan.name = name;
      }
      if (patch.goal !== undefined) plan.goal = text(patch.goal, 1200);
      if (patch.startDate !== undefined) plan.startDate = text(patch.startDate, 20);
      if (patch.endDate !== undefined) plan.endDate = text(patch.endDate, 20);
      if (patch.status !== undefined) {
        if (!["active", "paused", "cancelled"].includes(patch.status)) {
          throw new LearningError("LEARNING_PLAN_STATUS_INVALID", "计划状态只能改为进行中、暂停或取消");
        }
        plan.status = patch.status;
      }
      const nextDrafts = Array.isArray(patch.draftTasks)
        ? patch.draftTasks
        : Array.isArray(patch.tasks) ? patch.tasks : null;
      if (nextDrafts && plan.status === "draft") {
        plan.draftTasks = nextDrafts.slice(0, LEARNING_LIMITS.draftTasks);
      }
      plan.updatedAt = nowIso(now);
      return { plan };
    });
  }

  async function confirmPlan(id) {
    return store.update((state) => {
      const plan = findPlan(state, id);
      if (plan.status === "active" || plan.status === "completed") {
        const existing = state.tasks.filter((task) => task.planId === plan.id && !task.deletedAt);
        return { plan, tasks: existing.map(taskPublic), duplicate: true };
      }
      if (!plan.draftTasks.length) throw new LearningError("LEARNING_PLAN_EMPTY", "计划没有可执行的任务");
      const date = plan.startDate && plan.startDate > localDateKey(now()) ? plan.startDate : localDateKey(now());
      const created = [];
      for (const draft of plan.draftTasks.slice(0, LEARNING_LIMITS.draftTasks)) {
        const task = normalizeTask({
          id: makeId("task", now()),
          title: draft.title,
          description: draft.description,
          goal: draft.goal || plan.goal,
          planId: plan.id,
          topicId: draft.topicId,
          kbAssetIds: draft.kbAssetIds.length ? draft.kbAssetIds : plan.kbAssetIds,
          estimatedMinutes: draft.estimatedMinutes,
          priority: draft.priority,
          status: "pending",
          date: /^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate || "") ? draft.dueDate : date,
          dueDate: draft.dueDate,
          source: "plan",
          createdAt: nowIso(now),
        }, now());
        state.tasks.push(task);
        created.push(task);
      }
      plan.status = "active";
      plan.confirmedTaskIds = created.map((task) => task.id);
      plan.updatedAt = nowIso(now);
      return { plan, tasks: created.map(taskPublic), duplicate: false };
    });
  }

  async function listPlans(query = {}) {
    const state = await read();
    const status = text(query.status, 30);
    let plans = state.plans.filter((plan) => plan.status !== "cancelled");
    if (status) plans = plans.filter((plan) => plan.status === status);
    return { plans: plans.slice(-50).reverse(), total: plans.length };
  }

  async function listRecords(query = {}) {
    const state = await read();
    const date = text(query.date, 20);
    const taskId = text(query.taskId, 80);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    let records = state.records.filter((record) => record.status !== "cancelled");
    if (date) records = records.filter((record) => record.date === date);
    if (taskId) records = records.filter((record) => record.taskId === taskId);
    records = records.slice(-limit).reverse();
    return { records, total: records.length };
  }

  async function createRecord(input = {}) {
    return store.update((state) => ({ record: createRecordInState(state, input) }));
  }

  async function updateRecord(id, patch = {}) {
    const recordId = text(id, 80);
    return store.update((state) => {
      const record = state.records.find((item) => item.id === recordId && item.status !== "cancelled");
      if (!record) throw new LearningError("LEARNING_RECORD_NOT_FOUND", "学习记录不存在", { status: 404 });
      if (patch.summary !== undefined) record.summary = text(patch.summary, 2000);
      if (patch.status !== undefined) {
        if (!["completed", "partial", "cancelled"].includes(patch.status)) throw new LearningError("LEARNING_RECORD_STATUS_INVALID", "学习记录状态不合法", { status: 400 });
        record.status = patch.status;
      }
      if (patch.minutes !== undefined) record.minutes = Math.max(0, Math.min(1440, Number(patch.minutes) || 0));
      if (patch.kbAssetIds !== undefined) record.kbAssetIds = Array.isArray(patch.kbAssetIds) ? patch.kbAssetIds.map((item) => text(item, 80)).filter(Boolean).slice(0, 20) : record.kbAssetIds;
      record.updatedAt = nowIso(now);
      return { record };
    });
  }

  async function deleteRecord(id) {
    const recordId = text(id, 80);
    return store.update((state) => {
      const index = state.records.findIndex((item) => item.id === recordId);
      if (index < 0) throw new LearningError("LEARNING_RECORD_NOT_FOUND", "学习记录不存在", { status: 404 });
      const [record] = state.records.splice(index, 1);
      return { record };
    });
  }

  async function listReviews(query = {}) {
    const state = await read();
    const dueOnly = query.due === true || query.due === "true";
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    let reviews = state.reviews.filter((review) => review.status === "pending");
    if (dueOnly) reviews = reviews.filter((review) => String(review.dueAt) <= nowIso(now));
    reviews = reviews.sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt))).slice(0, limit);
    return { reviews, total: reviews.length };
  }

  async function createReview(input = {}) {
    const title = text(input.title, LEARNING_LIMITS.title) || "待复习知识";
    return store.update((state) => {
      const assetId = text(input.assetId, 80);
      const taskId = text(input.taskId, 80);
      const existing = state.reviews.find((review) => review.status === "pending" && (
        (assetId && review.assetId === assetId) || (taskId && review.taskId === taskId)
      ));
      if (existing) return { review: existing, duplicate: true };
      const review = normalizeReview({
        id: makeId("review", now()),
        title,
        assetId,
        taskId,
        topicId: input.topicId,
        dueAt: input.dueAt || addDays(nowIso(now), 1),
        intervalDays: 1,
        status: "pending",
        createdAt: nowIso(now),
      }, now());
      if (!review) throw new LearningError("LEARNING_REVIEW_INVALID", "复习内容不能为空");
      state.reviews.push(review);
      if (state.reviews.length > LEARNING_LIMITS.reviews) state.reviews.splice(0, state.reviews.length - LEARNING_LIMITS.reviews);
      return { review, duplicate: false };
    });
  }

  async function completeReview(id, input = {}) {
    return store.update((state) => {
      const review = state.reviews.find((item) => item.id === id);
      if (!review) throw new LearningError("LEARNING_REVIEW_NOT_FOUND", "复习任务不存在", { status: 404 });
      const feedback = ["mastered", "basic", "again", "relearn"].includes(input.feedback) ? input.feedback : "basic";
      const days = REVIEW_DAYS[feedback] || 7;
      const reviewedAt = nowIso(now);
      review.status = "done";
      review.feedback = feedback;
      review.reviewCount += 1;
      review.lastReviewedAt = reviewedAt;
      review.nextDueAt = addDays(reviewedAt, days);
      review.updatedAt = reviewedAt;
      const next = normalizeReview({
        id: makeId("review", now()),
        title: review.title,
        assetId: review.assetId,
        taskId: review.taskId,
        topicId: review.topicId,
        dueAt: review.nextDueAt,
        intervalDays: Math.min(365, Math.max(1, (review.intervalDays || 1) * 2)),
        status: "pending",
        reviewCount: review.reviewCount,
        lastReviewedAt: reviewedAt,
        createdAt: reviewedAt,
      }, now());
      state.reviews.push(next);
      return { review, next, feedback, days };
    });
  }

  async function setTaskStatus(id, status) {
    return updateTask(id, { status });
  }

  async function getFocus() {
    const state = await read();
    return { focus: state.focus || { status: "idle", taskId: "", minutes: 0 }, pendingCommand: state.commands.find((item) => item.status === "pending") || null };
  }

  async function createFocusCommand(type, input = {}) {
    if (!["start", "pause", "resume", "stop"].includes(type)) {
      throw new LearningError("LEARNING_FOCUS_COMMAND_INVALID", "专注命令不合法");
    }
    return store.update((state) => {
      const taskId = text(input.taskId, 80) || (state.focus && state.focus.taskId) || "";
      if (type === "start") {
        if (!taskId) throw new LearningError("LEARNING_TASK_REQUIRED", "请先选择学习任务");
        const task = findTask(state, taskId);
        if (task.status === "done") throw new LearningError("LEARNING_TASK_DONE", "已完成任务不再启动专注");
        task.status = "in_progress";
        task.updatedAt = nowIso(now);
        state.focus = { status: "starting", taskId, minutes: Math.max(1, Math.min(120, Number(input.minutes) || 25)), startedAt: nowIso(now), updatedAt: nowIso(now) };
      } else if (type === "pause") {
        state.focus.status = "paused";
        state.focus.updatedAt = nowIso(now);
      } else if (type === "resume") {
        state.focus.status = "running";
        state.focus.updatedAt = nowIso(now);
      } else {
        state.focus = { status: "idle", taskId: "", minutes: 0, startedAt: "", updatedAt: nowIso(now) };
      }
      const command = {
        id: makeId("cmd", now()),
        type,
        taskId: state.focus.taskId || taskId,
        minutes: state.focus.minutes || 0,
        status: "pending",
        createdAt: nowIso(now),
        appliedAt: "",
      };
      state.commands.push(command);
      if (state.commands.length > LEARNING_LIMITS.commands) state.commands.splice(0, state.commands.length - LEARNING_LIMITS.commands);
      return { command, focus: state.focus };
    });
  }

  async function ackCommand(id, input = {}) {
    return store.update((state) => {
      const command = state.commands.find((item) => item.id === id);
      if (!command) throw new LearningError("LEARNING_COMMAND_NOT_FOUND", "专注命令不存在", { status: 404 });
      command.status = "applied";
      command.appliedAt = nowIso(now);
      if (input.focusStatus && state.focus) {
        state.focus.status = ["idle", "starting", "running", "paused"].includes(input.focusStatus) ? input.focusStatus : state.focus.status;
      }
      return { command, focus: state.focus };
    });
  }

  async function completeFocus(input = {}) {
    return store.update((state) => {
      const taskId = text(input.taskId || (state.focus && state.focus.taskId), 80);
      const task = taskId ? state.tasks.find((item) => item.id === taskId && !item.deletedAt) : null;
      const minutes = Math.max(0, Math.min(1440, Number(input.minutes) || 0));
      const startedAt = text(input.startedAt, 40) || (state.focus && state.focus.startedAt) || nowIso(now);
      const endedAt = text(input.endedAt, 40) || nowIso(now);
      const session = {
        id: makeId("session", now()),
        taskId,
        planId: task ? task.planId : "",
        startedAt,
        endedAt,
        focusMinutes: minutes,
        breakMinutes: Math.max(0, Number(input.breakMinutes) || 0),
        status: input.status === "cancelled" ? "cancelled" : "completed",
        interruptedReason: text(input.interruptedReason, 300),
        createdAt: nowIso(now),
      };
      state.sessions.push(session);
      if (state.sessions.length > LEARNING_LIMITS.sessions) state.sessions.splice(0, state.sessions.length - LEARNING_LIMITS.sessions);
      let record = null;
      if (minutes > 0 && session.status === "completed") {
        record = createRecordInState(state, {
          taskId,
          planId: session.planId,
          sessionId: session.id,
          topic: task ? task.title : text(input.topic, 200) || "专注学习",
          startedAt,
          endedAt,
          minutes,
          status: "completed",
          summary: input.summary,
          kbAssetIds: task ? task.kbAssetIds : [],
        });
        if (task) {
          task.actualMinutes += minutes;
          task.lastSessionId = session.id;
          task.updatedAt = nowIso(now);
        }
      }
      state.focus = { status: "idle", taskId: "", minutes: 0, startedAt: "", updatedAt: nowIso(now) };
      return { session, record, focus: state.focus };
    });
  }

  async function snapshot(query = {}) {
    const state = await read();
    const date = text(query.date, 20) || localDateKey(now());
    const tasks = todayTasks(state, date);
    const plans = state.plans.filter((plan) => ["draft", "active", "paused"].includes(plan.status));
    const reviews = state.reviews
      .filter((review) => review.status === "pending")
      .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)))
      .slice(0, 20);
    const records = state.records.filter((record) => record.date === date).slice(-10).reverse();
    const focus = state.focus || { status: "idle", taskId: "", minutes: 0 };
    const pendingCommand = state.commands.find((item) => item.status === "pending") || null;
    return {
      date,
      tasks: tasks.map(taskPublic),
      plans,
      reviews,
      records,
      stats: statsOf(state, date),
      focus,
      pendingCommand,
      updatedAt: state.updatedAt,
    };
  }

  async function stats(date) {
    return statsOf(await read(), date);
  }

  return {
    init,
    read,
    snapshot,
    stats,
    listTasks,
    getTask,
    createTask,
    updateTask,
    completeTask,
    deleteTask,
    setTaskStatus,
    createPlan,
    updatePlan,
    confirmPlan,
    listPlans,
    listRecords,
    createRecord,
    updateRecord,
    deleteRecord,
    listReviews,
    createReview,
    completeReview,
    getFocus,
    createFocusCommand,
    ackCommand,
    completeFocus,
    store,
    kbService,
    logger,
  };
}

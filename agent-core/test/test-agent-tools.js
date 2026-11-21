import assert from "node:assert/strict";
import test from "node:test";

import { createToolRegistry, normalizeToolName } from "../agent/tools.js";

function fakeExec(response, calls) {
  return (binary, args, options, callback) => {
    calls.push({ binary, args, options });
    callback(null, JSON.stringify(response), "");
  };
}

test("工具注册表：白名单、别名与只读权限", () => {
  const registry = createToolRegistry({ binaryPath: process.execPath });
  const names = registry.list().map((tool) => tool.name);
  assert.deepEqual(names, [
    "zhihu_search",
    "zhihu_global_search",
    "zhihu_hot",
    "zhihu_get_question",
    "zhihu_get_answer",
    "zhihu_get_article",
    "tasks_list",
    "memory_search",
    "page_context",
    "knowledge_analyze_content",
    "knowledge_compare_answers",
    "knowledge_generate_report",
    "research_generate_report",
    "knowledge_analyze_evidence",
    "kb_search",
    "kb_get_asset",
    "kb_list_topics",
    "kb_list_tags",
    "kb_get_relations",
    "kb_get_reports",
    "kb_get_cards",
    "kb_suggest_relations",
    "kb_save_asset",
    "learning_tasks",
    "learning_plans",
    "learning_focus",
    "learning_records",
    "learning_reviews",
    "learning_note",
    "web_search",
    "web_fetch",
  ]);
  assert.equal(normalizeToolName("zhihu.search"), "zhihu_search");
  assert.equal(normalizeToolName("hot"), "zhihu_hot");
  assert.equal(normalizeToolName("kb.search"), "kb_search");
  assert.equal(normalizeToolName("shell"), null);
  assert.deepEqual(registry.list().filter((tool) => tool.permission !== "read").map((tool) => tool.name), [
    "kb_save_asset",
    "learning_tasks",
    "learning_plans",
    "learning_focus",
    "learning_records",
    "learning_reviews",
  ]);
});

test("知乎搜索：固定子命令、数组参数、URL 与 HTML 清理", async () => {
  const calls = [];
  const registry = createToolRegistry({
    binaryPath: process.execPath,
    execFileImpl: fakeExec({
      Code: 0,
      Data: {
        Items: [{
          Title: "<b>AI Agent</b> 讨论",
          AuthorName: "小林",
          ContentText: "<p>观点</p>",
          Url: "https://www.zhihu.com/question/1",
          VoteUpCount: 12,
        }, {
          Title: "危险",
          Url: "javascript:alert(1)",
        }],
      },
    }, calls),
  });
  const result = await registry.execute("zhihu.search", { query: "AI Agent", count: 3 });
  assert.equal(result.ok, true);
  assert.equal(result.data.items.length, 2);
  assert.equal(result.data.items[0].title, "AI Agent 讨论");
  assert.equal(result.data.items[0].summary, "观点");
  assert.equal(result.data.items[0].url, "https://www.zhihu.com/question/1");
  assert.equal(result.data.items[1].url, "");
  assert.deepEqual(calls[0].args.slice(0, 4), ["search", "zhihu", "--query", "AI Agent"]);
  assert.equal(calls[0].options.shell, undefined);
});

test("工具参数：未知工具和越界参数不会执行", async () => {
  let called = 0;
  const registry = createToolRegistry({
    binaryPath: process.execPath,
    execFileImpl: (...args) => { called += 1; args[3](null, "{}", ""); },
  });
  const unknown = await registry.execute("shell", { command: "rm -rf /" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, "UNKNOWN_TOOL");
  const bad = await registry.execute("zhihu_search", { query: "", count: 99 });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, "INVALID_ARGS");
  assert.equal(called, 0);
});

test("工具超时：返回 TOOL_TIMEOUT，不抛到上层", async () => {
  const registry = createToolRegistry({
    binaryPath: process.execPath,
    execFileImpl: (_bin, _args, _opts, callback) => {
      const error = new Error("timeout");
      error.killed = true;
      error.code = "ETIMEDOUT";
      callback(error, "", "timeout");
    },
  });
  const result = await registry.execute("zhihu_hot", { limit: 3 });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "TOOL_TIMEOUT");
});

test("本地工具只读：任务、记忆与页面快照", async () => {
  const registry = createToolRegistry({ binaryPath: process.execPath });
  const context = {
    tasks: [{ id: "t1", text: "复习", done: false, subject: "数学" }],
    memories: [{ category: "learning", content: "喜欢逐步引导" }],
    page: { title: "文章", url: "https://zhuanlan.zhihu.com/p/1", content: "正文", content_type: "article" },
  };
  const tasks = await registry.execute("tasks_list", {}, { context });
  assert.equal(tasks.ok, true);
  assert.equal(tasks.data.items[0].text, "复习");
  const memory = await registry.execute("memory_search", { query: "逐步" }, { context });
  assert.equal(memory.data.items.length, 1);
  const page = await registry.execute("page_context", {}, { context });
  assert.equal(page.data.items[0].title, "文章");
  const missing = await registry.execute("page_context", {}, { context: {} });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, "PAGE_NOT_AVAILABLE");
});

test("工具认证错误映射，不输出凭据", async () => {
  const registry = createToolRegistry({
    binaryPath: process.execPath,
    execFileImpl: (_bin, _args, _opts, callback) => {
      callback(null, JSON.stringify({ Code: 401, Message: "AUTH_REQUIRED：请登录" }), "");
    },
  });
  const result = await registry.execute("zhihu_search", { query: "AI" });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "TOOL_AUTH_REQUIRED");
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("知识库工具：检索、读取与受控保存", async () => {
  const saved = [];
  const kbService = {
    search: async (query) => ({ items: [{ id: "kb_1", title: query, type: "card" }], total: 1 }),
    getAsset: async (id) => ({ asset: { id, title: "知识" }, relations: [] }),
    createAsset: async (input) => { saved.push(input); return { asset: { id: "kb_2", title: input.title }, duplicate: false }; },
  };
  const registry = createToolRegistry({ binaryPath: process.execPath, kbService });
  const found = await registry.execute("kb_search", { query: "Agent" });
  assert.equal(found.ok, true);
  assert.equal(found.data.items[0].title, "Agent");
  const asset = await registry.execute("kb_get_asset", { id: "kb_1" });
  assert.equal(asset.ok, true);
  const write = await registry.execute("kb_save_asset", { title: "新知识", content: "内容", type: "card" });
  assert.equal(write.ok, true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].type, "card");
});

test("学习工具：任务、计划确认、专注与复习走真实 service", async () => {
  const calls = [];
  const learningService = {
    listTasks: async () => ({ tasks: [{ id: "task_1", title: "已有任务" }] }),
    createTask: async (input) => { calls.push(["createTask", input]); return { task: { id: "task_2", title: input.title }, duplicate: false }; },
    updateTask: async (id, patch) => ({ task: { id, ...patch } }),
    completeTask: async (id, input) => { calls.push(["completeTask", id, input]); return { task: { id, status: "done" } }; },
    deleteTask: async (id) => ({ task: { id, status: "cancelled" } }),
    createPlan: async (input) => { calls.push(["createPlan", input]); return { plan: { id: "plan_1", status: "draft" } }; },
    confirmPlan: async (id) => { calls.push(["confirmPlan", id]); return { plan: { id, status: "active" }, tasks: [{ id: "task_3" }] }; },
    listPlans: async () => ({ plans: [] }),
    updatePlan: async (id, patch) => ({ plan: { id, ...patch } }),
    getFocus: async () => ({ focus: { status: "idle" }, pendingCommand: null }),
    createFocusCommand: async (type, input) => { calls.push(["focus", type, input]); return { command: { id: "cmd_1", type }, focus: { status: "starting" } }; },
    listRecords: async () => ({ records: [] }),
    createRecord: async (input) => { calls.push(["record", input]); return { record: { id: "record_1", ...input } }; },
    listReviews: async () => ({ reviews: [] }),
    createReview: async (input) => ({ review: { id: "review_1", ...input }, duplicate: false }),
    completeReview: async (id) => ({ review: { id, status: "done" }, next: { id: "review_2" } }),
    getTask: async (id) => ({ task: { id, title: "任务纸条", goal: "理解" } }),
  };
  const registry = createToolRegistry({ binaryPath: process.execPath, learningService });
  const created = await registry.execute("learning_tasks", { action: "create", title: "新任务", estimatedMinutes: 20 });
  assert.equal(created.ok, true);
  assert.equal(calls[0][1].source, "agent");
  const inferred = await registry.execute("learning_tasks", { title: "模型省略 action 时仍创建" });
  assert.equal(inferred.ok, true);
  assert.equal(inferred.data.items[0].title, "模型省略 action 时仍创建");
  const aliased = await registry.execute("learning_tasks", { action: "add", title: "别名创建" });
  assert.equal(aliased.ok, true);
  assert.equal(aliased.data.items[0].title, "别名创建");
  const plan = await registry.execute("learning_plans", { action: "create", name: "计划", tasks: [{ title: "任务 A" }] });
  assert.equal(plan.ok, true);
  assert.equal(plan.data.requiresConfirmation, true);
  const confirmed = await registry.execute("learning_plans", { action: "confirm", id: "plan_1" });
  assert.equal(confirmed.ok, true);
  assert.equal(calls.some((call) => call[0] === "confirmPlan"), true);
  const focus = await registry.execute("learning_focus", { action: "start", taskId: "task_2", minutes: 25 });
  assert.equal(focus.ok, true);
  assert.equal(focus.data.focus.status, "starting");
  const review = await registry.execute("learning_reviews", { action: "complete", id: "review_1", feedback: "mastered" });
  assert.equal(review.ok, true);
  assert.equal(review.data.items.length, 2);
});

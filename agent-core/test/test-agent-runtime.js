import assert from "node:assert/strict";
import test from "node:test";

import { createAgentRuntime, classifyAgentGoal } from "../agent/runtime.js";
import { createTaskStore } from "../agent/task-store.js";

function fakeTools(items = [], delayMs = 0) {
  const calls = [];
  return {
    calls,
    list: () => [{ name: "zhihu_search", description: "test", permission: "read" }],
    async execute(name, args, { signal } = {}) {
      calls.push({ name, args });
      if (delayMs) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, delayMs);
          signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(Object.assign(new Error("cancelled"), { code: "TOOL_CANCELLED", name: "ToolError" }));
          }, { once: true });
        });
      }
      return {
        ok: true,
        tool: name,
        args,
        data: { items },
        summary: `返回 ${items.length} 条结果`,
        duration_ms: delayMs,
      };
    },
  };
}

function completer({ plan = null, final = "最终回答" } = {}) {
  const calls = [];
  return {
    calls,
    async complete({ messages }) {
      calls.push(messages);
      const system = messages.find((message) => message.role === "system")?.content || "";
      if (system.includes("任务规划器")) {
        return { text: typeof plan === "function" ? plan() : plan ?? "", provider: "glm", usage: null };
      }
      return { text: final, provider: "glm", usage: null };
    },
  };
}

test("分类：普通聊天不启动工具，搜索/页面/任务才需要", () => {
  assert.equal(classifyAgentGoal("你好，今天怎么样？").requiresTools, false);
  assert.equal(classifyAgentGoal("什么是人工智能 Agent？").requiresTools, false);
  assert.equal(classifyAgentGoal("帮我搜索知乎上关于 AI Agent 的讨论").requiresTools, true);
  assert.equal(classifyAgentGoal("看看今天知乎热榜").suggestedTools.includes("zhihu_hot"), true);
  assert.equal(classifyAgentGoal("查看今日任务").suggestedTools.includes("tasks_list"), true);
  assert.equal(classifyAgentGoal("按我之前的学习习惯安排", { memories: [{ content: "x" }] }).suggestedTools.includes("memory_search"), true);
});

test("普通聊天：只调用最终整理，不调用工具", async () => {
  const store = createTaskStore();
  const tools = fakeTools();
  const model = completer({ final: "你好呀，今天想做什么？" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "你好" });
  assert.equal(task.status, "completed");
  assert.equal(task.reply, "你好呀，今天想做什么？");
  assert.equal(task.provider, "agent-glm");
  assert.equal(tools.calls.length, 0);
  assert.equal(task.steps.every((step) => step.status === "completed"), true);
});

test("搜索任务：结构化计划、工具结果、来源和最终回答", async () => {
  const store = createTaskStore();
  const items = [
    { title: "AI Agent 讨论", url: "https://www.zhihu.com/question/1", summary: "观点" },
    { title: "另一个回答", url: "https://www.zhihu.com/question/2", summary: "补充" },
  ];
  const tools = fakeTools(items);
  const model = completer({ final: "我找到两条相关讨论。" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "帮我搜索知乎上关于 AI Agent 的讨论" });
  assert.equal(task.status, "completed");
  assert.equal(task.kind, "tool_task");
  assert.equal(task.steps.filter((step) => step.tool).length, 1);
  assert.equal(task.sources.length, 2);
  assert.equal(tools.calls[0].name, "zhihu_search");
  assert.equal(model.calls.at(-1)[1].content.includes("AI Agent 讨论"), true);
  assert.equal(task.steps.every((step) => step.status === "completed"), true);
});

test("复杂研究：模型计划非法时回退确定性计划，不崩溃", async () => {
  const store = createTaskStore();
  const tools = fakeTools([{ title: "来源", url: "https://www.zhihu.com/q/1" }]);
  const model = completer({ plan: "这不是 JSON", final: "整理完成。" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "研究 AI Agent 的发展，并整理一个学习路线" });
  assert.equal(task.status, "completed");
  assert.equal(task.plan_source, "deterministic");
  assert.equal(task.kind, "research");
  assert.equal(task.reply, "整理完成。");
});

test("真实模型计划：经过白名单后只执行合法工具", async () => {
  const store = createTaskStore();
  const tools = fakeTools([{ title: "来源", url: "https://www.zhihu.com/q/1" }]);
  const plan = JSON.stringify({
    goal: "研究",
    requires_tools: true,
    steps: [
      { id: "s1", title: "搜索", tool: "zhihu.search", args: { query: "AI", count: 3 } },
      { id: "s2", title: "非法", tool: "shell", args: {} },
      { id: "s3", title: "整理", tool: null, args: {} },
    ],
  });
  const model = completer({ plan, final: "完成。" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "研究 AI Agent 的发展，看看知乎上的讨论" });
  assert.equal(task.plan_source, "model");
  assert.equal(task.steps.filter((step) => step.tool).length, 2);
  assert.deepEqual(tools.calls.map((call) => call.name), ["kb_search", "zhihu_search"]);
});

test("取消：中止工具并返回 cancelled，不把失败伪装成完成", async () => {
  const store = createTaskStore();
  const tools = fakeTools([{ title: "x" }], 60);
  const model = completer({ final: "不会到达" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  let taskId = "";
  const promise = runtime.run({
    goal: "搜索知乎 AI Agent 讨论",
    onTaskCreated: (task) => {
      taskId = task.id;
      setTimeout(() => runtime.cancel(taskId), 5);
    },
  });
  const task = await promise;
  assert.equal(task.status, "cancelled");
  assert.match(task.reply, /取消/);
});

test("任务状态：创建后可轮询，终态不会重复取消", async () => {
  const store = createTaskStore();
  const task = store.create({ goal: "g" });
  assert.equal(store.get(task.id).status, "queued");
  store.update(task.id, { status: "completed", reply: "done" });
  assert.equal(store.get(task.id).status, "completed");
  assert.equal(store.cancel(task.id).status, "completed");
});

test("任务存储：最多保留上限并清理最旧终态", () => {
  const store = createTaskStore({ max: 3, now: () => 0 });
  const first = store.create({ goal: "a" });
  store.update(first.id, { status: "completed" });
  store.create({ goal: "b" });
  store.create({ goal: "c" });
  store.create({ goal: "d" });
  assert.equal(store.list().length <= 3, true);
  assert.equal(store.get(first.id), null);
});

test("知识库研究：模型计划遗漏 kb_search 时仍强制检索本地知识", async () => {
  const store = createTaskStore();
  const tools = fakeTools([{ title: "本地 Agent 笔记", url: "https://example.com/kb", summary: "本地知识" }]);
  const plan = JSON.stringify({
    goal: "研究知识库",
    steps: [
      { id: "s1", title: "搜索全网", tool: "zhihu_global_search", args: { query: "Agent" } },
      { id: "s2", title: "整理结果", tool: null, args: {} },
    ],
  });
  const model = completer({ plan, final: "已结合本地知识整理。" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "研究我的知识库里的 Agent 资料" });
  assert.equal(task.status, "completed");
  assert.equal(task.steps.some((step) => step.tool === "kb_search"), true);
  assert.equal(tools.calls.some((call) => call.name === "kb_search"), true);
  assert.equal(task.steps.filter((step) => step.tool).length <= 4, true);
});

test("学习写入失败：任务必须失败且不能伪装成已创建", async () => {
  const store = createTaskStore();
  const calls = [];
  const tools = {
    list: () => [],
    async execute(name, args) {
      calls.push({ name, args });
      return { ok: false, tool: name, args, error: { code: "TOOL_FAILED", message: "学习服务不可用" }, duration_ms: 1 };
    },
  };
  const plan = JSON.stringify({
    goal: "创建学习任务",
    requires_tools: true,
    steps: [
      { id: "s1", title: "创建任务", tool: "learning_tasks", args: { action: "create", title: "复习中值定理" } },
      { id: "s2", title: "整理", tool: null, args: {} },
    ],
  });
  const model = completer({ plan, final: "已经帮你创建好了。" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "帮我创建一个今日学习任务：复习中值定理" });
  assert.equal(task.status, "failed");
  assert.match(task.reply, /没有真正完成/);
  assert.equal(task.reply.includes("已经帮你创建"), false);
  assert.equal(calls.some((call) => call.name === "learning_tasks"), true);
});

test("学习计划：制定计划必须生成 draft 写入步骤", async () => {
  const store = createTaskStore();
  const tools = fakeTools();
  const model = completer({ final: "已生成学习计划草稿。" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "帮我制定一个两周的 AI Agent 学习计划，每天 30 分钟，先给草稿" });
  const planCall = tools.calls.find((call) => call.name === "learning_plans");
  assert.equal(task.status, "completed");
  assert.ok(planCall, "未调用 learning_plans");
  assert.equal(planCall.args.action, "create");
  assert.ok(Array.isArray(planCall.args.tasks) && planCall.args.tasks.length >= 3, "计划草稿任务不足");
  assert.match(planCall.args.name, /学习计划/);
});

test("学习任务创建：模型只查询时补充真实创建步骤", async () => {
  const store = createTaskStore();
  const calls = [];
  const tools = {
    list: () => [],
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "learning_tasks" && args.action === "list") {
        return { ok: true, data: { kind: "learning", items: [], total: 0 }, duration_ms: 1 };
      }
      return { ok: true, data: { kind: "learning", items: [{ id: "task_new", title: args.title, status: "pending" }], total: 1 }, duration_ms: 1 };
    },
  };
  const plan = JSON.stringify({
    goal: "查询任务",
    steps: [
      { id: "s1", title: "查询任务", tool: "learning_tasks", args: { action: "list" } },
      { id: "s2", title: "整理", tool: null, args: {} },
    ],
  });
  const model = completer({ plan, final: "已创建。" });
  const runtime = createAgentRuntime({ complete: model.complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "请帮我创建一个今天的学习任务：复习线性代数，预计20分钟，优先级高。" });
  const writes = calls.filter((call) => call.name === "learning_tasks" && call.args.action === "create");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].args.title, "复习线性代数");
  assert.equal(writes[0].args.priority, "high");
  assert.equal(task.status, "completed");
});

test("DAG：多前置依赖全部完成后才执行后继节点", async () => {
  const store = createTaskStore();
  const calls = [];
  const tools = {
    list: () => [],
    async execute(name, args) {
      calls.push({ name, args });
      return { ok: true, tool: name, args, data: { items: [] }, summary: "ok", duration_ms: 1 };
    },
  };
  const plan = JSON.stringify({
    goal: "研究依赖执行",
    requires_tools: true,
    steps: [
      { id: "a", title: "A", tool: "tasks_list", args: { id: "a" } },
      { id: "b", title: "B", tool: "kb_search", args: { query: "b" } },
      { id: "c", title: "C", tool: "learning_tasks", args: { action: "list" }, depends_on: ["a", "b"] },
      { id: "fin", title: "整理", tool: null, args: {} },
    ],
  });
  const runtime = createAgentRuntime({ complete: completer({ plan, final: "完成" }).complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "研究依赖执行，先查任务再查知识" });
  assert.equal(task.status, "completed");
  assert.deepEqual(calls.map((call) => call.args.id || call.args.query || call.args.action), ["a", "b", "list"]);
  assert.equal(task.steps.find((step) => step.id === "c").status, "completed");
});

test("DAG：前置失败的后继保持 blocked，不执行工具", async () => {
  const store = createTaskStore();
  const calls = [];
  const tools = {
    list: () => [],
    async execute(name, args) {
      calls.push({ name, args });
      if (name === "kb_search") {
        return { ok: false, tool: name, args, error: { code: "FAIL", message: "搜索失败" }, duration_ms: 1 };
      }
      return { ok: true, tool: name, args, data: { items: [] }, summary: "ok", duration_ms: 1 };
    },
  };
  const plan = JSON.stringify({
    goal: "研究失败依赖",
    requires_tools: true,
    steps: [
      { id: "a", title: "A", tool: "tasks_list", args: { id: "a" } },
      { id: "b", title: "B", tool: "kb_search", args: { query: "b" } },
      { id: "c", title: "C", tool: "learning_tasks", args: { action: "list" }, depends_on: ["a", "b"] },
      { id: "fin", title: "整理", tool: null, args: {} },
    ],
  });
  const runtime = createAgentRuntime({ complete: completer({ plan, final: "不应成功" }).complete, toolRegistry: tools, store });
  const task = await runtime.run({ goal: "研究失败依赖，先查任务再查知识" });
  const c = task.steps.find((step) => step.id === "c");
  assert.equal(c.status, "blocked");
  assert.equal(calls.some((call) => call.args.action === "list"), false);
  assert.equal(task.status, "partial");
});

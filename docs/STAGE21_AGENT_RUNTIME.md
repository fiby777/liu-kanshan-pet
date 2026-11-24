# STAGE21_AGENT_RUNTIME.md

版本：0.21.0  
实现：`agent-core/agent/runtime.js`、`task-store.js`、`completer.js`、`server.js`

## 1. 入口

```js
createAgentRuntime({
  complete,       // ({messages, maxTokens, timeoutMs, signal}) => {text, provider, usage}
  toolRegistry,   // createToolRegistry(...)
  store,          // createTaskStore(...)
  logger,
  now,
})
```

返回：

```js
{
  run({ goal, context, signal, onTaskCreated }),
  getTask(id),
  cancel(id),
  listTasks(),
  classify(goal, context),
  listTools(),
}
```

## 2. 输入

```json
{
  "goal": "搜索知乎上关于 AI Agent 的讨论，整理 3 个核心观点",
  "context": {
    "tasks": [{ "id": "t1", "text": "复习中值定理", "done": false }],
    "memories": [{ "category": "learning", "content": "喜欢分步推导" }],
    "page": {
      "title": "如何学习高等数学",
      "url": "https://www.zhihu.com/question/1002",
      "content_type": "question",
      "content": "页面可见正文..."
    }
  }
}
```

限制：

- goal ≤ 1200 字符
- tasks ≤ 20，单条 120 字
- memories ≤ 6，单条 220 字
- page ≤ 6000 字
- 其他限制见 `agent/config.js`

## 3. HTTP 接口

### POST /agent/run

立即返回 202：

```json
{
  "ok": true,
  "task_id": "agent_...",
  "task": { "status": "pending", "goal": "...", "steps": [] },
  "request_id": "..."
}
```

后台继续执行。

### GET /agent/tasks/:id

返回 public task：

```json
{
  "ok": true,
  "task": {
    "id": "agent_...",
    "status": "running",
    "current_step": "step-2",
    "steps": [
      { "title": "搜索知乎讨论", "tool": "zhihu_search", "status": "completed", "summary": "获取 5 条结果" },
      { "title": "整理结果", "tool": null, "status": "running" }
    ],
    "sources": [],
    "reply": "",
    "provider": "agent-glm",
    "fallback_level": 1
  }
}
```

不暴露 AbortController、内部堆栈或凭据。

### POST /agent/tasks/:id/cancel

取消尚未完成的任务，状态变为 `cancelled`。

### GET /agent/tools

返回只读工具清单。

## 4. 状态机

```text
pending
  → planning
  → running
  → waiting_tool (调用工具时)
  → running
  → completed / failed / cancelled
```

终态不会再次取消或重复完成。

## 5. 规划

研究类任务：

1. 构造 system + user 规划 Prompt，要求严格 JSON。
2. 解析第一个完整 JSON 对象。
3. 校验工具白名单、参数、步骤数。
4. 如果计划没有整理步骤，自动补一个 `tool: null`。
5. 任何失败都回退到确定性计划。

确定性计划按分类生成，最多 5 步，工具最多 4 次。

## 6. 执行循环

```text
for step of steps:
  检查取消/总时限
  非工具步骤 → 标记 completed
  工具步骤 → waiting_tool → registry.execute
  成功 → 记录 sources + summary
  失败 → 记录 error，不伪造成功
```

每个工具独立超时；整体 120 秒；超过工具调用上限的步骤标失败，不继续调用。

## 7. 评估与最终回答

评估结果：

```js
{
  tool_count,
  successful_count,
  source_count,
  incomplete,   // 无成功工具或没有来源
  has_errors
}
```

最终 Prompt 只包含：

- 用户目标
- 步骤摘要
- 关键工具结果（截断）
- sources
- 评估状态
- 不可信数据声明

工具原文不会整段塞入上下文；最终回答限制 2200 字符。

## 8. 取消

- 每个任务有独立 AbortController。
- 取消会 abort 工具子进程/模型调用，并阻止后续步骤。
- 已经完成的步骤保留；最终状态 `cancelled`。
- 取消不会删除任务记录。

## 9. 失败与降级

- 规划失败 → 确定性计划。
- 工具失败 → 该步骤 failed，继续后续步骤。
- 最终模型失败 → 本地模板，`provider=agent-local`、`fallback_level=3`。
- 服务不支持/超时 → 前端显示真实失败，不伪造完成。

## 10. 当前限制

- 任务仅内存存储，不支持刷新恢复。
- 任务不能断点续跑。
- 不支持并行工具调用。
- 工具只读，不包含写入/发布操作。
- 分类以规则为主，复杂语义仍可能误判。

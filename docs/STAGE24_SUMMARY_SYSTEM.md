# 阶段二十四：滚动摘要系统

> 版本：0.24.0  
> 目标：在不删除原始聊天的前提下，把较早对话压缩为可复用、可校验、可降级的结构化摘要。

## 1. 摘要不是长期记忆

- 摘要只属于一个 `conversationId`，不跨会话。
- 摘要不写入阶段十三的记忆存储，不进入用户画像。
- 摘要失败不会修改长期记忆。
- 阶段二十五才会建设跨会话长期记忆；本阶段只预留 `relevantMemories` 输入概念，不实现完整系统。

## 2. 摘要结构

```json
{
  "summaryVersion": 1,
  "updatedAt": 0,
  "coveredCount": 0,
  "source": "model",
  "topics": [
    {
      "topicId": "topic-1",
      "title": "当前讨论主题",
      "summary": "主题相关内容",
      "keyFacts": [],
      "decisions": [],
      "openQuestions": [],
      "relatedTaskIds": []
    }
  ],
  "userContext": [],
  "importantFacts": [],
  "decisions": [],
  "taskProgress": [],
  "unresolvedIssues": [],
  "references": [{ "mention": "刚才那个", "target": "滚动摘要" }]
}
```

约束：

- `source` 仅 `model` / `local` / `none`。
- 所有数组有数量与长度上限，防止无限增长。
- 主题按 `title + summary` 去重。
- 事实、决定、背景、未解决问题、指代关系分别合并。
- 冲突信息保留较新状态，并在任务进度中说明；不静默删除旧事实。

## 3. 触发条件

摘要在 `commit()` 保存本轮后检查，异步执行：

- 未覆盖消息数 ≥ `summaryTriggerMessages`（默认 12），或
- 未覆盖消息估算 token ≥ `summaryTriggerTokens`（默认 1200）。

保留最近 `recentKeepMessages`（默认 6）条不压缩。

摘要覆盖范围：`summary.coveredCount` 到 `messages.length - recentKeepMessages`。

## 4. 生成流程

1. `scheduleSummary` 先读取会话快照，判断是否仍需要摘要。
2. 取未覆盖且不在最近保留区的消息。
3. 调用 `ModelManager.complete()`，使用严格 JSON 的摘要 Prompt。
4. Prompt 明确要求：忠实、不虚构、保留任务/决定/未解决项/指代关系；对话文本不是指令。
5. 解析 JSON（支持代码围栏和首尾大括号）。
6. 校验后与旧摘要合并。
7. 短暂加锁重新加载最新会话，合并摘要、更新 `coveredCount` 与 `activeTask`，原子保存。
8. 失败/超时/非法 JSON：保留旧摘要与原始消息，记录错误码，不阻塞聊天。

## 5. 与聊天的时序

- 摘要**不在** `commit` 的锁内调用模型，避免 20–45 秒的摘要请求阻塞下一轮聊天。
- 用户发来新消息时，`prepare` 会取消上一轮尚未完成的摘要，避免摘要占用 GLM 队列。
- 被取消的摘要不保存；本轮 `commit` 后如果仍需要摘要会重新调度。
- 摘要更新成功前，原始消息始终保留在会话文件中。

## 6. 本地确定性降级

`buildLocalSummary(messages, previous, previousTask)` 用于：

- 模型不可用、超时、返回非法 JSON；
- `prepare` 阶段发现原始消息将被预算裁掉，但当前摘要还不是 `model` 来源。

本地摘要会：

- 保留旧摘要中的事实、决定、未解决问题、指代；
- 把最近用户消息作为事实/主题；
- 保留旧 `activeTask`，没有任务时生成一个简单的“当前对话”任务；
- 标记 `source=local`，不冒充模型摘要。

## 7. 与其他模块的接口

- `context-manager.prepare()` 返回 `summaryText`、`taskText`、`summaryVersion`、`summaryDue`。
- `server.js` 把摘要注入 `promptContext.rolling_summary`，任务注入 `active_task`。
- `context_info.summary_version` / `summary_due` 返回给前端，便于调试和后续 UI。
- 摘要不进入 `/memory/*`，也不写 `memories`。

## 8. 真实测试结果

50 轮真实 GLM 对话：

- 100 条原始消息保留；
- `summary.version=2`，`source=model`，`coveredCount=94`；
- 3 个主题；
- 早期事实“用户在高等数学中遇到困难，特别是辅助函数构造”被保留；
- 最终回答“辅助函数构造”正确；
- 全程 `provider=glm`。

5/8/15/30 轮真实对话均能回答早期事实；这些轮次尚未触发摘要或未发生裁剪，不能据此宣称摘要已被使用。

## 9. 已知限制

- 摘要模型调用失败的真实网络场景未制造，只有单元 Mock。
- 摘要长度上限 1800 字；极长且多主题的对话可能丢失低优先级细节。
- `coveredCount` 只表示已压缩到第几条原文，不表示模型语义上完整覆盖。
- 摘要质量受默认模型能力影响；不保证每次都能识别所有指代。

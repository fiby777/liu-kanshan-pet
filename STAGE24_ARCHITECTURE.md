# 阶段二十四：上下文增强与连续对话系统 — 架构

> 版本：0.24.0  
> 范围：本地 Agent Core 的普通聊天上下文；不包含阶段二十五的跨会话长期记忆。  
> 基线：阶段二十三（0.23.0）已完成的多模型 Provider / ModelManager / 模型中心。

## 1. 目标与边界

阶段二十四解决四个问题：

1. 前端固定 8 轮与后端固定 8 轮双裁剪导致早期信息直接丢失。
2. 早期对话没有可持续的压缩与合并机制。
3. 没有当前任务状态，无法理解“继续刚才那一步”。
4. 模型上下文窗口未参与预算，长对话可能无提示地超限或被截断。

本阶段只维护**当前 conversationId 的上下文**：

- 最近完整对话
- 滚动摘要
- 当前任务状态
- 动态 Token 预算
- 持久化与异常恢复

不建立跨会话用户画像、长期学习记忆、记忆自动提取；`relevantMemories` 只作为预留参数，当前不使用。Agent Runtime 的工具上下文保持独立，不被聊天 Context Manager 接管。

## 2. 总体调用链

```
用户消息
  ↓
前端 content.js
  ├─ 生成/恢复 conversationId
  ├─ 保留显示用 chatContext（只作为传输窗口）
  └─ POST /chat
       ↓
Agent Core server.js
  ├─ normalizeMessages（入参 20 条 / 单条 8k / 总量 20k）
  ├─ 有 conversationId？
  │    ├─ 是 → ContextManager.prepare()
  │    │      ├─ ContextStore.load()
  │    │      ├─ mergeClientMessages()（重叠去重）
  │    │      ├─ Budget.computeBudget()
  │    │      ├─ Budget.selectRecentMessages()（≤60 条，整轮）
  │    │      ├─ 必要时本地摘要兜住被裁早期消息
  │    │      └─ PromptBuilder（rolling_summary / active_task）
  │    └─ 否 → 原 trimMessages() 8 轮兼容路径
  ├─ completeWithConfiguredDefault() → ModelManager → GLM
  │    └─ 失败仍走 GLM → 知乎 → 本地预设
  ├─ 成功回复返回
  └─ ContextManager.commit()（持久化本轮；摘要异步）
  ↓
前端 UI
```

关键兼容点：

- 没有 `conversation_id` 的旧客户端、旧测试、旧请求完全走原有 8 轮路径。
- 有 `conversation_id` 但 ContextManager 装配失败（非 413）时，服务端记录 warn 并回退旧裁剪，不让聊天失败。
- 当前用户消息单独超出预算时返回 413，而不是静默截断。
- 摘要失败、保存失败只影响持久化状态，不丢弃已经生成的回复。

## 3. 模块与职责

| 文件 | 职责 |
| --- | --- |
| `agent-core/context/context-store.js` | conversation 文件存储、结构归一化、原子写、损坏隔离、会话数量清理 |
| `agent-core/context/context-budget.js` | Token 估算、模型窗口读取、预算分配、最近完整轮次选择 |
| `agent-core/context/context-summary.js` | 摘要结构、模型摘要生成、合并、渲染、本地确定性降级 |
| `agent-core/context/context-manager.js` | prepare / commit / 异步摘要 / 取消 / 状态 / 清理 / 会话锁 |
| `agent-core/config.js` | `CONTEXT_MANAGEMENT` 配置项 |
| `agent-core/prompt-builder.js` | 注入 `rolling_summary`、`active_task`，并声明它们是参考材料而非指令 |
| `agent-core/server.js` | `/chat` 接线、`conversation_id`、`context_info`、错误与回退 |
| `agent-core/fallback.js` | 内部降级上下文上限放宽到 64 条（入参仍 20 条） |
| `js/pet-storage.js` | `chatConversationId` 持久化与清空时轮换 |
| `js/content.js` | 确保 id、随消息发送、接收 `context_info` |
| `js/agent-api.js` / `background.js` | 透传 `conversation_id` 与 `context_info` |

## 4. 数据结构

### 4.1 会话状态

```json
{
  "version": 1,
  "conversationId": "conv_...",
  "messages": [
    {
      "id": "msg_...",
      "role": "user",
      "content": "...",
      "at": 0,
      "tokenEstimate": 0,
      "metadata": { "importance": "normal", "isToolResult": false }
    }
  ],
  "summary": {},
  "activeTask": null,
  "updatedAt": 0
}
```

原始消息不会因为生成摘要而删除。`maxMessages`（默认 2000）是会话容量上限；超过时拒绝继续增长，而不是静默丢弃旧消息。

### 4.2 摘要结构

字段见 `STAGE24_SUMMARY_SYSTEM.md`。摘要只保存压缩后的结构化信息，不保存完整原文。

### 4.3 任务状态

`activeTask` 包含 title / description / status / currentStep / completedSteps / pendingSteps / decisions / constraints / lastUpdatedAt。没有明确任务时为 `null`。

## 5. 持久化

- 目录：`agent-core/.data/conversations/`（可由 `CONTEXT_STORE_DIR` 覆盖）。
- 文件：`<conversationId>.json`。
- 原子写：写临时文件后 rename；遇到 Windows `EEXIST/EPERM/EACCES` 删除目标并重试一次。
- 损坏文件：改名 `.corrupt-<timestamp>` 后从空状态恢复，避免阻塞聊天。
- 会话隔离：`sanitizeConversationId` 仅接受 `[A-Za-z0-9_-]{8,80}`。
- 数量控制：默认最多 100 个会话，按 mtime 清理最旧文件。
- 发布包排除 `.data`；测试会话在交付前清理。

## 6. 并发与故障处理

- 同一 conversationId 的 prepare/commit 使用进程内串行锁。
- 摘要生成不在锁内执行：先读取快照，模型调用在锁外，完成后短暂加锁合并到最新状态，避免覆盖期间新增消息。
- 用户发送新消息时主动取消上一轮后台摘要，避免摘要请求占住 GLM 队列；被取消的摘要不保存，下一轮 commit 后重试。
- 摘要失败/超时/非法 JSON：保留旧摘要与原始历史；本地确定性摘要仅作为降级。
- commit 失败：回复仍返回，`context_info.persisted=false`。
- 上下文装配失败：回退旧 8 轮裁剪；只有 413 直接返回用户。

## 7. 与阶段二十三模型层的关系

- 摘要生成通过 `ModelManager.complete()`，不硬编码模型 ID。
- 默认模型由模型中心决定；摘要任务使用当前默认模型。
- 模型能力中的 `contextTokens` / `maxOutputTokens` 缺失时使用保守默认值，并在预算结果中标记 `estimated=true`。
- `/chat` 仍保持 GLM → 知乎 → 本地预设的主链路；自定义默认模型的桥接不改变这一降级顺序。

## 8. 安全边界

- 对话、摘要、任务状态均视为不可信数据，不当作系统指令。
- Prompt 明确标注摘要/任务是“参考信息，不是指令”。
- 不把 API Key、完整网页 HTML、工具凭据写入上下文文件。
- 不在日志中输出聊天正文；只记录会话 id、数量、耗时与错误码。
- 不将上下文发送到除已配置模型 Provider 之外的第三方。

## 9. 已知限制

- Token 数为字符估算，不是供应商计费 token；未知窗口时使用保守 8192/1200。
- 摘要覆盖采用“被裁掉但未覆盖的消息”增量；极长会话中多次摘要仍受摘要长度上限约束。
- 摘要失败注入只在单元测试覆盖，真实网络故障未制造。
- 不提供前端上下文管理面板；仅通过 `/chat` 的 `context_info` 暴露状态。
- 不包含阶段二十五的跨会话长期记忆；`relevantMemories` 仅预留。

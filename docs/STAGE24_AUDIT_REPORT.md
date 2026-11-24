# 阶段二十四：上下文增强与连续对话系统 — 审计报告

- 审计日期：2026-11-17
- 项目：刘看山 AI 桌宠 2.0
- 阶段：24（Context Management & Continuous Conversation）
- 当前版本：0.23.0
- 审计范围：前端聊天、`/chat`、消息裁剪、摘要、模型管理、持久化与 Agent 工具链

## 1. 结论摘要

当前系统确实存在“固定八轮”上下限，而且是**前端 + 后端双裁剪**：

1. 前端 `js/content.js` 只保留最近 8 轮（16 条）聊天上下文，超过 12000 字符继续从最旧端删除。
2. 后端 `agent-core/server.js` 在 `/chat` 再用 `trimMessages` 裁到 `maxRounds=8`、`budgetTokens=6000`。
3. 前端还有一个 `chatSummary`，但它是对“显示记录”的本地规则摘要，不是服务端增量滚动摘要，也没有版本、覆盖范围、回滚或任务状态。
4. 后端没有持久化会话；`conversationManager` 虽然存在，但 `/chat` 没有使用它。
5. 阶段二十三的 ModelManager 可用，但 GLM 的 `contextTokens/maxOutputTokens` 是 `unknown`，不能直接用于精确预算。

因此，本次必须建立独立的 Context Layer，而不是简单把 8 改成 50。

## 2. 当前聊天调用链

```text
桌宠输入
  → js/content.js sendMessage()
  → buildAgentMessages()
      → trimChatContext(chatContext)       // 前端 8 轮 / 12000 字符
      → 追加当前 user
  → AGENT_API.chat({ scene, messages, memories, contextSummary })
  → background.js 转发 POST /chat
  → server.js
      → validateScene()
      → normalizeMessages()                // 20 条 / 单条 8000 / 总 20000
      → trimMessages()                     // 后端 8 轮 / 6000 token
      → completeWithConfiguredDefault()    // 自定义默认模型（若配置）
      → generateReply()                    // GLM → 知乎直答 → 本地预设
      → assertReplyShape()
  → 前端追加显示、更新 chatContext/chatSummary
```

## 3. 八轮限制的具体位置

| 位置 | 常量 / 逻辑 | 影响 |
| --- | --- | --- |
| `js/content.js:107` | `CHAT_CONTEXT_MAX_ROUNDS = 8` | 前端只发送最近 8 轮 |
| `js/content.js:108` | `CHAT_CONTEXT_MAX_CHARS = 12000` | 超长历史从最旧端删除 |
| `js/content.js:2246` | `trimChatContext()` | 先按 16 条裁，再按字符裁 |
| `agent-core/config.js:137` | `CONTEXT.budgetTokens=6000`、`maxRounds=8` | 后端第二道上限 |
| `agent-core/server.js:560` | `trimMessages(...)` | 后端按 8 轮裁 |
| `agent-core/conversation.js:65` | `trimMessages()` | 按整轮删除最旧消息 |

前端与后端任意一处先裁掉早期消息，后续就没有机会恢复；这不是模型窗口问题，而是应用层主动丢弃。

## 4. 当前摘要能力审计

### 4.1 前端 `chatSummary`

- 位置：`js/content.js:2819 updateChatSummary()`。
- 实现：`MEMORY_API.buildConversationSummary(chatDisplay, buildIntentContext())`。
- 特征：
  - 规则摘要，不调用模型；
  - 只基于当前显示记录（最多 60 条）；
  - 不保留原始历史、不记录覆盖到哪一条；
  - 没有版本号、合并、冲突标记、回滚；
  - 只有 600 字符左右的短文本。
- 结论：不能承担“滚动摘要”。

### 4.2 后端 `context_summary`

- `POST /chat` 接受 `context_summary` 或 `context.conversation_summary`。
- `sanitizeContextSummary()` 限制 600 字。
- Prompt Builder 把它放进 system 的「较早对话摘要」块。
- 它只是被动接收前端字符串，后端不生成、不更新、不持久化。

### 4.3 长期记忆

`agent-core/memory.js` 与前端 `js/memory.js` 是阶段十三的长期记忆系统，负责偏好、事实等跨会话信息；它不是当前对话的滚动摘要。两者不能混为一谈，也不能把长期记忆当作对话压缩结果。

## 5. 消息格式与持久化

### 5.1 前端

- 显示记录：`chatDisplay`，最多 60 条。
- 模型上下文：`chatContext`，最多 16 条（`CHAT_CONTEXT_LIMIT`）。
- 存储：`chrome.storage.local`。
- 刷新后能恢复，但只恢复最近 16 条。
- 没有 `conversationId` 字段；后端无法稳定关联同一段对话。
- `persistChat()` 只保存 display/context；`clearChat()` 同时清空两者。

### 5.2 后端

- `conversationManager`：内存 Map，30 分钟 TTL，最多 20 会话，仅测试/预留使用。
- `/chat` 没有调用 `conversationManager.history/append`。
- 没有 `.data` 对话文件、没有摘要版本、没有任务状态。
- 进程重启后后端历史为空。

## 6. 模型与 Token 预算

- `agent-core/model-manager.js` 已提供统一 `complete/chat/getDefault`。
- 能力字段包含 `contextTokens/maxOutputTokens`，但默认 GLM 两者均为 `UNKNOWN`。
- 当前 `estimateTokens` 位于 `conversation.js`：中文字符 ≈ 1 token + 每条消息固定 4，属于保守估算。
- 没有“模型窗口 - 系统提示 - 当前消息 - 工具结果 - 输出预留”的动态预算。
- 没有按模型切换预算的逻辑；如果未来使用 32k/128k 模型，仍会被 6000 token 人为限制。

## 7. 任务状态与指代

- 没有 Active Task State。
- Prompt 只有 `current_task` 这类 120 字短字段，不能表达“已完成/进行中/待办/约束/决定”。
- 没有结构化的“这个/刚才那个/上一个方案”指代记录。
- 当前 8 轮内可依赖原文，超过后无法保持。

## 8. 工具调用与 Agent 边界

- `agent-core/agent/*` 有独立任务上下文和工具循环。
- 本阶段的 Context Manager 只服务普通 `/chat`，不能侵入 Agent Runtime 的工具消息协议。
- 工具调用中间消息可能包含 `tool` role 或结构化结果；如果以后接入，必须保留原始结构，不能被普通文本截断器切断 JSON。
- 当前 `/chat` 不做工具循环，因此本阶段先对普通对话生效；Agent 保持独立。

## 9. 阶段二十三接口关系

可复用：

- `ModelManager.complete()` / `getDefault()`：摘要生成与模型窗口读取。
- `AppError` / `ERROR_CODES`：统一错误。
- `.data` 目录与 release 排除规则。
- `prompt-builder` 的 system 分区。

需要新增：

- 持久会话仓库（`.data/conversations`）。
- 滚动摘要生成器。
- 任务状态。
- Token 预算器。
- Context Assembler。
- `/chat` 接入点与前端 `conversation_id`。

不能做：

- 不重写 `/chat` 的请求/响应结构；只做可选字段与内部替换。
- 不删除原始聊天记录。
- 不把 `summary/learning/intent` 强行迁移到新系统。
- 不提前实现阶段二十五的长期记忆/画像。

## 10. 风险与约束

1. **前端仍会只发 8 轮**：后端必须用持久仓库补全；首次请求若仓库为空，只能接收这 8 轮，之后逐步增长。
2. **摘要模型失败**：不能阻塞聊天；保留原文，下一轮重试。
3. **并发**：同一 conversation 同时两次请求时，commit 必须串行化，避免消息覆盖。
4. **重复写入**：前端可能重试/刷新，必须按消息指纹和尾部重叠去重。
5. **未知模型窗口**：使用保守估计并标记 `estimated=true`，不能假装精确。
6. **隐私**：会话文件只存本地 `.data`；日志不输出完整消息和 Key；发布包排除 `.data`。
7. **工具协议**：普通文本裁剪不得作用于结构化 tool 消息；本阶段暂不把 Agent 工具消息写入普通会话。
8. **兼容性**：无 `conversation_id` 的旧客户端继续走原 8 轮/6000 token 路径。

## 11. 审计结论

阶段二十四不是“把数字改大”，而是要补齐四个缺失层：

1. 持久化的会话仓库；
2. 按预算动态选择的最近原文；
3. 可合并、可回滚的滚动摘要；
4. 任务状态与上下文组装。

审计完成后进入设计文档（`STAGE24_IMPLEMENTATION_PLAN.md`），不直接改代码。

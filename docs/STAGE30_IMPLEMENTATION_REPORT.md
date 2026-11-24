# 阶段三十：对话系统双模式实施报告

## 1. 完成情况

- [x] 普通聊天 / Agent 两个明确模式与前端切换入口。
- [x] 两个模式使用独立消息处理入口：Chat → `/chat`，Agent → `/agent/run`。
- [x] 普通聊天不执行本地写操作，不自动调用 Agent 工具。
- [x] Agent 模式使用现有 Agent Runtime 与工具。
- [x] Chat / Agent 历史与会话 ID 隔离，Agent 结果不写回 Chat。
- [x] 模式持久化、刷新恢复、旧聊天记录兼容。
- [x] 后端 mode 白名单与默认安全处理。
- [x] 模型、上下文、长期记忆、知乎工具、本地功能回归。

## 2. 文件变更

### 新增

- `tests/browser/stage30.js`
- `STAGE30_ARCHITECTURE.md`
- `STAGE30_IMPLEMENTATION_REPORT.md`
- `STAGE30_TEST_REPORT.md`

### 修改

- `js/pet-storage.js`：`chatMode`、`agentContext`、`agentConversationId`，旧记录 mode 兼容。
- `js/content.js`：模式栏、Chat/Agent 分支、Agent 上下文隔离、模式标识、重写 `looksLikeLocalAction` 的问题识别。
- `js/agent-api.js`：Chat 固定 `mode=chat`，Agent 固定 `mode=agent`，透传 `mode`。
- `background.js`：聊天/Agent mode、Agent context history。
- `css/design-system.css`：模式栏、模式标识样式。
- `agent-core/server.js`：`normalizeMessageMode`、`/chat` 与 `/agent/run` 模式校验、响应 mode、Agent history。
- `agent-core/providers/errors.js`：`MODE_MISMATCH`。
- `agent-core/agent/runtime.js`：规划上下文带 history。
- `tests/browser/stage21.js`：Agent 用例显式切到 Agent；普通聊天显式切到 Chat。
- `agent-core/test/test-server.js`：模式路由测试。
- 版本、README、AI 架构、系统架构、安装文档、发布脚本。

## 3. 关键实现

### 普通聊天

1. 读取当前冻结的 `messageMode`。
2. 用意图识别做分类，但**不执行** intent router 的本地写动作。
3. 命中本地写操作时，回复“请切换到 Agent”，不修改任务/番茄钟/签到/设置。
4. 功能使用方法问题（“怎么创建任务”）允许普通模型或只读本地说明回答。
5. `/chat` 请求带 `mode: "chat"`、Chat context、Chat conversation id。

### Agent

1. 不再依赖 `shouldStartAgent()` 关键词判定。
2. 直接 `runAgentGoal` → `/agent/run`，请求带 `mode: "agent"`。
3. Agent 进度卡/轮询/取消保持原有实现。
4. Agent 结果写入 `agentContext`，不写 `chatContext`，不更新 Chat 摘要。

### 后端

- `/chat`：默认 chat；`agent` → 409；非法 → 400。
- `/agent/run`：默认 agent；`chat` → 409。
- 两端响应回 `mode`，便于前端核验来源。

## 4. 上下文隔离

| 数据 | Chat | Agent |
|---|---|---|
| 展示记录 | `chatDisplay`（每条带 mode） | 同左 |
| 历史上下文 | `chatContext` | `agentContext` |
| 会话 ID | `chatConversationId` | `agentConversationId` |
| 工具步骤/任务 | 不写入 | Agent Runtime 任务卡与 agentContext |
| 摘要 | 仅 Chat | 不写 Chat 摘要 |

模型配置、人格接口、长期记忆与安全配置继续共享。

## 5. 已知限制

- Agent Tool Registry 目前没有本地任务/番茄钟写入工具；Agent 模式仍复用阶段三以来的前端 IntentRouter 本地快捷动作。该路径能保持原有功能，但绕过后端 Tool Registry，属于明确的架构债；后续应将本地写操作收口为受控工具。
- 普通聊天与 Agent 共用同一条 `chatDisplay` 展示流，但每条消息有 mode；满足“同一界面保留记录”，不是两个独立聊天窗口。
- 未新增人格系统接口实现；阶段三十一只预留统一接入位置。
- 未修改模型优先级、模型中心或长期记忆。

## 6. 回滚方式

- 恢复 `manifest.json` 版本与阶段三十文件即可回到 0.29；数据层新键不会破坏旧数据：旧客户端忽略 `chatMode/agentContext/agentConversationId`，`chatDisplay` 无 mode 时按 Chat 处理。

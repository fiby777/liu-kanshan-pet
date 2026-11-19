# 阶段三十：对话系统双模式架构

## 1. 目标与边界

阶段三十只解决“普通聊天与 Agent 功能混用”，不新增人格系统、不扩展 Agent 规划算法。两种模式共享现有模型中心、上下文管理、长期记忆、个性化、知乎 CLI Skill 与桌宠 UI，但拥有独立的入口、消息历史与执行边界。

## 2. 旧链路

```text
用户输入
  → 本地 IntentRouter 直接执行任务/番茄钟写操作
  → shouldStartAgent() 关键词判断
  → Agent Runtime 或本地功能查询
  → /chat 普通模型
```

问题：

- 没有显式 mode；是否执行工具由关键词和意图隐式决定。
- 普通聊天可以直接创建任务、启动番茄钟。
- Agent 完成后的消息写回 `chatContext`，污染普通聊天上下文。
- `/chat` 与 `/agent/run` 都没有模式校验。

## 3. 新链路

### 普通聊天

```text
用户输入（mode=chat）
  → Chat 入口
  → 仅做意图分类/记忆检索
  → 本地写操作识别 → 提示切换 Agent，不执行
  → 只读功能查询（任务/番茄钟/纸条等）
  → /chat（mode=chat）
  → 当前模型 + 上下文 + 记忆 + 个性化
```

普通聊天不会进入 `/agent/run`，不写入任务/番茄钟/签到/设置，也不把 Agent 工具结果作为聊天历史。

### Agent

```text
用户输入（mode=agent）
  → Agent 入口
  → 既有本地快捷动作 IntentRouter（任务/番茄钟/纸条/情绪）
  → 未命中时 /agent/run（mode=agent）
  → Agent Runtime 规划、Tool Registry 权限校验、工具执行
  → 任务卡轮询
  → 结果写入 agentContext
```

Agent 模式保留了阶段三以来的前端本地快捷动作，以兼容既有任务/番茄钟/纸条/情绪能力；
其余 Agent 工具调用由后端 Tool Registry 承担。前端本地写操作尚未收口到后端 Tool Registry，
属于本阶段保留的架构债，详见“安全与限制”。

## 4. 请求模式契约

- `/chat`：`mode` 缺省为 `chat`；`mode=chat` 通过；`mode=agent` 返回 409 `MODE_MISMATCH`；其他值返回 400 `INVALID_REQUEST`。
- `/agent/run`：`mode` 缺省为 `agent`；`mode=agent` 通过；`mode=chat` 返回 409 `MODE_MISMATCH`。
- `/chat` 响应带 `mode:"chat"`；Agent 202 与终态响应带 `mode:"agent"`。
- 旧客户端不传 mode：分别安全落到 Chat / Agent 各自入口，不改变旧行为。

## 5. 前端状态与持久化

`chrome.storage.local`：

- `chatMode`：`chat` / `agent`，刷新恢复。
- `chatDisplay`：共享展示记录，每条消息带 `mode`；旧记录缺少 mode 时按 chat 读取。
- `chatContext` / `chatConversationId`：只属于 Chat。
- `agentContext` / `agentConversationId`：只属于 Agent。
- 切换模式不清空任何记录；清空对话同时清理两套上下文与 Agent 任务。

## 6. 上下文隔离

- Chat 请求只发送 `chatContext`、Chat conversation id、普通聊天摘要与记忆。
- Agent 请求只发送 `agentContext`、Agent conversation id、任务上下文；Agent 的工具步骤、结果和任务状态不写回 Chat。
- 模型配置、人格接口、用户偏好/长期记忆、安全配置按设计共享。
- 同一时刻只允许一个发送流程；发送时冻结 mode，快速切换不会导致同一条消息被两个入口执行。

## 7. 安全与限制

- Agent 的联网/知乎等工具必须经后端 Tool Registry；普通聊天不调用这些工具。
- 普通聊天对任务/番茄钟/纸条/情绪等写操作只做说明并提示切换 Agent，不产生写操作。
- Agent 模式的既有本地快捷动作仍由前端 IntentRouter 执行（阶段三至二十九的能力），尚未收口到后端 Tool Registry。
  这是本阶段明确的架构债；阶段三十一及以后应将任务、番茄钟、纸条、情绪等本地写操作改为受控工具，统一权限、审计与错误处理。
- 未改变模型优先级、模型中心、长期记忆、上下文管理、知乎 Skill 或安全中心。

## 8. 前端改动点

- 聊天顶部两段式模式栏：`#lks-mode-chat` / `#lks-mode-agent`，`aria-pressed` 与 active 状态。
- Agent 消息显示 `Agent · 模型` 与 `Agent` 模式标识；普通聊天显示既有来源。
- 发送时按钮禁用、`aria-busy` 与状态文案区分普通回复/Agent 任务。

## 9. 相关文件

- `js/content.js`
- `js/pet-storage.js`
- `js/agent-api.js`
- `background.js`
- `css/design-system.css`
- `agent-core/server.js`
- `agent-core/providers/errors.js`
- `agent-core/agent/runtime.js`
- `tests/browser/stage30.js`
- `agent-core/test/test-server.js`


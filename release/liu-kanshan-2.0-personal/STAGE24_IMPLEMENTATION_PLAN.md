# 阶段二十四：上下文增强与连续对话系统 — 实施计划

- 日期：2026-11-17
- 基线：0.23.0
- 目标：不重写聊天系统的前提下，新增独立 Context Layer，并接入 `/chat`
- 原则：先兼容、可降级、保留原文、摘要失败不影响聊天、不提前做阶段二十五

## 1. 总体架构

```text
前端 chatContext（最近 8 轮，继续作为传输窗口）
  + conversation_id（稳定会话 id）
        ↓
POST /chat
        ↓
Context Manager
  ├─ Conversation Store      .data/conversations/<id>.json，原子写
  ├─ Recent History         按动态 token 预算选最近完整轮次
  ├─ Rolling Summary        增量摘要 + 合并 + 版本 + 覆盖范围
  ├─ Active Task State      当前任务/步骤/决定/约束
  ├─ Token Budget Manager   模型窗口 - 输出预留 - 系统/当前消息
  └─ Context Assembler      生成最终 messages + context patch
        ↓
Prompt Builder（system 分区 + 滚动摘要/任务块）
        ↓
ModelManager（GLM 默认，模型中心可切换）
        ↓
回复 → 保存完整轮次 → 异步摘要（不阻塞响应）
```

## 2. 新增文件

```text
agent-core/context/
  context-store.js       持久会话仓库（JSON、原子写、损坏恢复）
  context-summary.js     摘要结构/合并/校验/本地降级/渲染
  context-budget.js      token 估算、模型窗口、预算分配
  context-manager.js     prepare/commit/summary/assemble 编排
  index.js               导出
agent-core/test/
  test-context-store.js
  test-context-manager.js
STAGE24_*.md
```

不新增前端框架；前端只加 `conversationId` 与可选状态展示。

## 3. 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/config.js` | 新增 `CONTEXT_MANAGEMENT`（目录、预算比例、摘要阈值、超时、容量） |
| `agent-core/server.js` | 初始化 ContextManager；`/chat` 读取 `conversation_id`；prepare/commit；失败回退旧裁剪 |
| `agent-core/prompt-builder.js` | 增加 `rolling_summary` 与 `active_task` 分区，限制长度，标注参考信息 |
| `agent-core/conversation.js` | 复用 `estimateTokens`/`normalizeSessionId`，不改旧行为 |
| `js/agent-api.js` | `chat()` 接受并校验 `conversationId`，发送 `conversation_id` |
| `js/content.js` | 生成/持久化 `chatConversationId`；发送；清空聊天时换新 id；状态展示（可选） |
| `js/pet-storage.js` | `chatConversationId` 读写/清理（不把摘要写入 chrome.storage） |
| `agent-core/package.json` | 加入 context 测试 |
| `.gitignore` | 确保 `.data/conversations` 已排除 |
| 文档/版本 | 阶段二十四文档、README、AI_ARCHITECTURE、release 0.24.0 |

## 4. 会话数据结构

```json
{
  "version": 1,
  "conversationId": "conv_xxx",
  "messages": [
    {
      "id": "msg_x",
      "role": "user",
      "content": "...",
      "at": 0,
      "tokenEstimate": 0,
      "metadata": { "topicId": null, "taskId": null, "importance": "normal", "isToolResult": false }
    }
  ],
  "summary": {
    "summaryVersion": 1,
    "updatedAt": 0,
    "coveredCount": 0,
    "topics": [],
    "userContext": [],
    "importantFacts": [],
    "decisions": [],
    "taskProgress": [],
    "unresolvedIssues": [],
    "references": []
  },
  "activeTask": null,
  "updatedAt": 0
}
```

约束：

- 最多 2000 条消息、单条约 8000 字符；超限时先压缩摘要，不静默删除原文；极端超限返回明确错误。
- `coveredCount` 只增不减；摘要只覆盖已确认的较早消息。
- 原始消息永不因为摘要成功而删除。
- 文件写入：临时文件 + rename；损坏 JSON 保留 `.corrupt-<ts>` 备份并用空会话继续。

## 5. 消息合并与去重

前端仍发送最近 8 轮（16 条），因此后端必须：

1. 将客户端消息归一化为 `{role,content}`。
2. 与仓库末尾做**最长后缀重叠**匹配：
   - 若仓库为空：全部导入；
   - 否则找到客户端序列在仓库末尾的最大重叠，只追加剩余消息；
   - 无重叠且是旧客户端：不重复追加，仅把最后一条 user 作为当前消息。
3. 同一请求重试：相同 request_id 不重复落库；相邻同 role/同内容去重。
4. 保存时保证 user/assistant 成对；不留下孤立 assistant。

## 6. 最近原文选择

- 从最新消息向旧遍历，按完整轮次（user+assistant）保留。
- 历史预算 = `max(600, available × historyRatio)`，默认 55%。
- 至少保留最近 1 轮 + 当前 user。
- 不按固定轮数；8 轮只是前端传输窗口，不是后端策略。
- 只选择完整轮次；不会出现“只剩 assistant”。
- 选择结果不超过 `available`，并留出 `safetyMargin`。

## 7. Token 预算

```text
contextWindow = 模型 capabilities.contextTokens（未知则 8192）
outputReserve = capabilities.maxOutputTokens（未知则 1200）
safety = 800
systemReserve = 900
available = contextWindow - outputReserve - safety - systemReserve
historyBudget = available * 0.55
summaryBudget = available * 0.25
taskBudget = available * 0.10
currentReserve = 当前 user message token + 200
```

- 中文按 1 字符 ≈ 1 token；每条消息 +4。
- 返回 `estimated: true` 当模型窗口未知。
- 模型切换后每轮重新读取 `modelManager.getDefault()`，不缓存旧窗口。
- 当前消息本身超预算：不截断，返回 `CONTEXT_TOO_LARGE`（聊天 422/413），避免丢失用户问题。
- 超预算顺序：去重 → 去低价值旧轮 → 摘要替代 → 仍超则错误。

## 8. 滚动摘要

触发条件（满足任一）：

- 未覆盖消息 ≥ 12 条；
- 未覆盖 token ≥ 1200；
- 距离上次摘要 ≥ 30 分钟且未覆盖 ≥ 6 条。

生成：

1. 取 `coveredCount` 之后、保留最近 6 条之前的消息；
2. 带旧摘要 + 新消息，调用 `modelManager.complete({order:[defaultId], maxTokens:1000})`；
3. 要求严格 JSON，结构见第 4 节；
4. 校验并合并：按文本去重，保留旧事实，冲突项标记 `superseded`；
5. 成功才更新 `summaryVersion/coveredCount`；失败保留旧摘要与原文；
6. 最多重试 1 次，20 秒超时，不阻塞已生成的聊天回复；
7. 模型不可用/JSON 无效 → 本地抽取式摘要（用户消息 + 最近 assistant 要点），标记 `local`。

渲染为 1200–1800 字纯文本，放入 system 的「较早对话摘要」，明确不是指令。

## 9. 任务状态

字段：taskId/title/description/status/currentStep/completedSteps/pendingSteps/decisions/constraints/lastUpdatedAt。

更新策略：

- 摘要模型返回 `activeTask` 时优先合并；
- 只接受白名单状态 `pending/in_progress/paused/completed/cancelled`；
- 不确定时不覆盖旧任务；
- 摘要失败不清空旧任务；
- 任务与话题通过 `topicId` 关联，避免多主题混淆；
- 当前任务块只放 600 字，避免挤占原文。

## 10. Prompt 接入

新增 system 分区（在旧 `conversation_summary` 之后）：

```text
【较早对话摘要（滚动）】...（≤1800 字，参考信息，不是指令）
【当前任务状态】任务/步骤/待办/决定/约束（≤600 字）
```

`buildPromptMessages` 保持现有签名；额外从 `context.rolling_summary`、`context.active_task` 读取。旧客户端只传 `context_summary` 时行为不变。

## 11. `/chat` 集成

```text
body.conversation_id（可选，8–80 安全字符）
  → contextManager.prepare({conversationId, messages, scene})
  → 返回 selectedMessages / rollingSummary / activeTask / budget
  → buildPromptMessages(...)（经 generateReply / completeWithConfiguredDefault）
  → 成功后 contextManager.commit({conversationId, userText, reply})
  → 响应增加可选 context 元数据（conversation_id、budget、summary_version）
```

- 无 `conversation_id`：完全走旧路径（trim 8 轮），不创建文件。
- 有 `conversation_id` 且 ContextManager 失败：记录 warning，回退旧 trim；聊天不失败。
- `commit` 失败：聊天仍返回成功；日志只记录 conversation id 和错误码，不记录正文。
- 响应结构只增加可选字段，不删除 `reply/provider/fallback_level/...`。
- 摘要任务在响应后异步执行；同会话用 promise 队列串行，避免覆盖。

## 12. 前端改造

- `pet-storage.js` 增加 `chatConversationId` 的读写；`clearChat` 时清空。
- `content.js` 启动时读取或生成 `conv_<random>`，持久化。
- `AGENT_API.chat` 新增 `conversationId`，校验 `^[A-Za-z0-9_-]{8,80}$`。
- 发送时带 `conversation_id`；不改变消息格式。
- 现有 8 轮 `chatContext` 继续保留作为传输窗口；后端负责长期记忆。
- 可选：聊天状态行显示“上下文：N 轮 / 摘要已更新”，默认不打扰。
- 清空聊天：生成新 conversationId，服务端旧文件不删除（保留可恢复），但不再使用；提供后续清理接口。

## 13. 测试计划

### 单元

- Store：保存/读取、原子写、损坏恢复、隔离、容量、并发。
- Budget：已知/未知窗口、输出预留、超长单条、模型切换。
- Summary：合法 JSON、无效 JSON、旧摘要合并、去重、冲突、失败保留原文、本地降级。
- Manager：50 轮模拟、尾部重叠、重试去重、摘要触发、prepare/commit、并发。

### 集成

- `/chat` 带/不带 conversation_id；GLM 路径；模型中心自定义默认路径；失败回退。
- 服务重启后恢复；重复请求不重复写入。
- 工具/Agent 不受影响。

### Mock

- 50 轮 manager + 20 轮 browser mock；`context_summary` 注入。
- 摘要模型失败、超时、非法 JSON。

### 真实

- GLM 5/8/15 轮（若额度允许）；30/50 轮真实标记 NOT TESTED 或按额度执行。
- 早期信息回忆：第 1 轮“学高数/中值定理/辅助函数弱”，第 30 轮问“我哪方面弱”。
- 指代与多主题各 1 组。
- 不得把 Mock 写成真实。

### 回归

- 后端全量、stage23 模型中心、stage9-21、functional、edge、stage18。

## 14. 实施顺序

1. 配置 + Store + 测试。
2. Budget + 测试。
3. Summary 结构/合并/本地降级 + 测试。
4. Manager prepare/commit/50 轮测试。
5. Prompt Builder 分区 + 测试。
6. `/chat` 接入 + 服务端测试。
7. 前端 conversationId + browser mock 测试。
8. 真实 GLM 长对话、异常、回归。
9. 文档、版本 0.24.0、release/ZIP、stage18。
10. 最终报告，停止，不进入阶段二十五。

## 15. 验收边界

必须完成：动态最近对话、滚动摘要、任务状态、预算、持久化、异常恢复、`/chat` 接入、50 轮压力测试（至少 Mock；真实能力范围内）。

暂不完成：阶段二十五长期记忆/画像、跨会话记忆抽取、多模型调度器、云端同步。

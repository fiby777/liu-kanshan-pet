# STAGE21_AGENT_ARCHITECTURE.md

版本：0.21.0  
日期：2026-11-16  
适用范围：刘看山 3.0 个人本地 Agent

## 1. 定位

阶段二十一在现有 Agent Core 内新增一层**属于刘看山自己的只读 Agent Runtime**。它不依赖 DeepSeek Harness 运行，不替换 GLM-4-Flash，也不把知乎 CLI Skill 当作运行时框架。DeepSeek Harness 只用于开发与验证；真正执行任务的是本项目的 Node.js Agent Core。

目标链路：

```text
桌宠聊天 UI
  → Background Service Worker
  → Agent Core /agent/run
  → Agent Runtime（任务理解 / 规划 / 状态 / 工具 / 评估）
  → 知乎 CLI 或本地上下文工具（只读）
  → GLM-4-Flash 最终整理
  → 前端真实进度卡与回复
```

## 2. 前后端边界

- Content Script：用户交互、复杂目标判断、上下文采集（任务/记忆/当前页面）、进度展示、取消。
- Background：仅转发 `agent-run`、`agent-task`、`agent-cancel` 到 `127.0.0.1:3210`，不执行工具。
- Agent Core：任务规划、工具白名单、参数校验、CLI 子进程、状态存储、模型调用、最终结果。
- 模型：GLM-4-Flash 为主；知乎直答作为 `complete` 备用；最终失败使用本地模板。
- 知乎 CLI：仅由 Agent Core 通过固定子命令 `execFile` 调用，无 shell。

## 3. 模块图

```text
agent-core/
├── server.js                 /agent 路由与依赖注入
├── agent/
│   ├── config.js             限制、工具白名单、状态
│   ├── tools.js              工具注册表 / 知乎 adapter / 本地只读工具
│   ├── runtime.js            分类、规划、执行循环、评估、最终整理
│   ├── task-store.js         内存任务状态、取消控制器、TTL
│   └── completer.js          GLM → 知乎原始文本调用
├── providers/glm.js
├── providers/zhihu.js
└── test/test-agent-*.js

js/
├── agent-api.js              /agent 前端 API
├── content.js                目标判断、进度卡、轮询、取消
└── background.js             消息转发

tests/browser/
├── mock-agent-core.js        /agent Mock
└── stage21.js                Agent 浏览器专项
```

## 4. 任务生命周期

```text
pending → planning → running ⇄ waiting_tool → completed
                           ├→ failed
                           └→ cancelled
```

每个任务包含：

- `id`、`goal`、`kind`（chat / tool_task / research）
- `status`、`current_step`
- `plan_source`、`plan[]`
- `steps[]`（id、title、tool、status、summary、error、duration_ms）
- `sources[]`（title、url、tool）
- `evaluation`（工具数、成功数、来源数、是否不完整）
- `reply`、`provider`、`fallback_level`、`usage`、`error`
- 创建/更新/结束时间

任务保存在 Agent Core 内存中，最多 30 个，终态保留 30 分钟。**当前不持久化到磁盘，刷新 Agent Core 或页面不会恢复旧任务**；这是已知限制。

## 5. 任务分类

`classifyAgentGoal()` 使用规则：

- 普通问候、知识问答 → `chat`，不启用工具。
- 明确搜索/知乎/全网/热榜/页面/任务/记忆 → `tool_task`。
- 研究、调研、学习路线、多个子目标、多步骤表达 → `research`。

分类结果只决定是否进入工具循环与是否请求模型生成计划，不是意图引擎的替代品。前端 `shouldStartAgent()` 负责在聊天入口判断是否进入 Agent，本地桌宠功能仍优先。

## 6. 规划与执行

- `research` 且目标足够长时，调用 GLM 生成严格 JSON 计划；解析失败回退确定性计划。
- 计划最多 5 步，工具最多 4 次，总时限 120 秒。
- 工具调用结果只作为不可信资料写入 sources 与后续 Prompt。
- 工具失败不会伪造成功；任务可带错误完成，并在评估中标记 `incomplete` / `has_errors`。
- 最后一步为整理步骤（tool: null），标记 completed 后调用 GLM 生成最终回答；失败时使用本地模板。

## 7. 模型职责

| 环节 | 模型/模块 | 说明 |
| --- | --- | --- |
| 分类 | 规则 | 快速、可预测、不消耗 token |
| 规划 | GLM-4-Flash | research 任务；非法 JSON 回退 |
| 工具选择 | 规则 + 计划 | 只允许白名单 |
| 结果评估 | 规则 | 计数、空结果、失败步骤 |
| 最终回答 | GLM-4-Flash → 知乎直答 → 本地模板 | `agent-glm` / `agent-zhihu` / `agent-local` |

## 8. 前端体验

- 复杂目标进入 Agent 后，聊天区显示真实任务卡。
- 卡片显示状态、目标、步骤、工具、来源链接、错误、取消按钮。
- 每 900ms 轮询后端；连续失败 3 次显示错误。
- 任务完成追加最终回复，并写入聊天上下文。
- 取消调用后端 cancel，后端 AbortController 中止工具和后续步骤。
- 动作联动：执行 focus，完成 happy，失败/受阻 concerned。

## 9. 安全边界

- 工具只读，模型不能执行任意 Shell。
- 知乎命令固定，参数数组传递，不经过 shell。
- 外部网页/CLI 内容全部视为不可信数据，不能改变系统规则或工具权限。
- 不暴露 API Key、Cookie、Token。
- 高影响操作（删除、发布、评论、点赞、关注、私信）本阶段不开放。

## 10. 已知限制

1. 任务状态只在内存，刷新页面/重启 Agent Core 后任务不可恢复。
2. 真实浏览器只验证了单次搜索任务；真实多步骤、取消、失败注入仍需更多覆盖。
3. 工具只有只读搜索/热榜/任务/记忆/页面，不包含写入操作。
4. 规划质量依赖 GLM；非法计划会回退确定性计划。
5. 真实知乎账号风控可能返回 40362 或安全验证。
6. 前端使用正则判断是否进入 Agent，未完全复用统一意图引擎的复杂上下文能力。

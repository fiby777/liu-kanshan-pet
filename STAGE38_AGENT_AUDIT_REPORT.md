# 阶段三十八审计报告：自主 Agent 执行引擎

> 审计日期：2026-11-21  
> 审计对象：当前工作区 `0.37.0` 的真实代码、测试与运行数据，不以历史报告代替代码。

## 1. 结论摘要

当前刘看山已经有一个**受控的单任务工具执行器**，但还不是可靠的多任务自主 Agent。核心差距如下：

| 能力 | 现状 | 结论 |
|---|---|---|
| 自然语言理解 | 正则关键词 + 部分模型规划 | 不可靠，同义表达容易分流 |
| 结构化计划 | 有 plan/steps，但无依赖、无动态重规划 | 基础可用，需升级 |
| 执行循环 | 按预生成步骤顺序执行一次 | 不是 Observe→Decide 循环 |
| 工具选择 | 规则建议 + 模型计划，白名单 | 可用，需统一 Registry |
| 工具数量 | 29 个（知乎/研究/KB/学习/任务/记忆） | 可复用，缺 Web |
| 结果验证 | 仅检查工具 `ok`；关键写失败会 failed | 缺独立业务验证 |
| 多任务 | 可同时创建多个任务，但没有队列/依赖 | 不足 |
| 持久化 | 任务仅内存，重启丢失 | 不足 |
| 暂停/恢复 | 只有 cancel，无 pause/resume | 不足 |
| 失败恢复 | 无重试、无中断恢复 | 不足 |
| Web 搜索 | 没有通用 Web Search/Fetch | 缺失 |
| 前端可视化 | 知识探索工作台仅展示研究任务 | 需扩展 Agent 任务 |
| 阶段三十六遗留 | 7 项中有多项 PARTIAL | 本阶段专项清理 |

**总体判断：可以扩展现有 Runtime，不需要重写；重写会破坏 Chat/Agent 双模式、Persona、Tool Registry 与阶段三十七工作台。**

## 2. 当前真实架构

```
用户输入
  ↓
js/content.js（聊天 / Agent 模式）
  ↓ background.js
  ↓ POST /agent/run
agent-core/server.js
  ↓
agent/runtime.js
  ├─ classifyAgentGoal()        正则分类
  ├─ makePlan()                 research 才尝试模型 JSON 计划
  ├─ validatePlan()             白名单/步数/工具次数
  ├─ ensureCriticalSteps()      强制 KB / 学习写入
  ├─ for (steps) toolRegistry.execute()
  └─ 最终 GLM 整理 / 本地模板
        ↓
agent/task-store.js（内存 Map，重启丢失）
        ↓
GET /agent/tasks/:id 轮询
```

### 2.1 Agent 主循环

- `agent-core/agent/runtime.js`：约 720 行。
- `AGENT_LIMITS.maxSteps=5`、`maxToolCalls=4`、`maxDuration=120s`。
- 计划在开始时一次性生成，之后只按顺序执行；**不会根据工具结果动态决定下一步**。
- 模型计划仅对 `kind=research && goal.length>12` 启用；其他走确定性计划。
- 工具失败只记录 step.failed；除学习写操作外，任务仍可能 `completed`。
- 最终回复由模型根据工具摘要生成；模型可能声称未执行的操作，现有 `criticalWriteFailure` 只覆盖部分学习写工具。

### 2.2 意图识别

- `classifyAgentGoal()` 使用正则：搜索/研究/学习/KB/任务/页面等。
- 同义表达覆盖有限；例如“系统学习高等数学”“安排学习路线”依赖特定词。
- 不是独立意图分类器，不返回置信度、缺失槽位或澄清问题。
- `/intent` 是另一套规则引擎，未与 `/agent/run` 统一。

### 2.3 工具系统

- `agent-core/agent/tools.js`：`TOOL_DEFS`、`normalizeArgs`、`createToolRegistry`。
- 29 个工具：知乎搜索/热榜/正文、知识分析、正式报告、KB 9 工具、学习 6 工具、任务/记忆/页面。
- 参数校验、白名单、超时、输出裁剪已存在。
- 缺少：统一输出 Schema、权限等级、业务验证器、Web 工具。

### 2.4 任务与状态

- `agent/task-store.js` 为内存 Map，最多 30 条、30 分钟清理。
- 状态：pending/planning/running/waiting_tool/completed/failed/cancelled。
- 无 queued/paused/verifying/partial/interrupted。
- 无持久化、无恢复、无重试、无子任务/依赖。
- 服务重启后前端显示“服务已重启”，但任务实际丢失。

### 2.5 服务与前端

- 路由：`POST /agent/run`、`GET /agent/tasks/:id`、`POST /agent/tasks/:id/cancel`、`GET /agent/tools`。
- 工作台 `js/knowledge-workspace.js` 只管理 `/research/tasks`；Agent 任务仍显示在聊天气泡。
- 桌宠有研究状态 chip，但没有通用 Agent 多任务面板。
- `js/agent-api.js` 没有 Agent list/retry/queue API。

### 2.6 Web 能力

- 只有 `zhihu_global_search`（本机知乎 CLI 的全网搜索）与 `zhihu_get_*`。
- 没有独立 `web_search`、`web_fetch`、SSRF 防护、公开网页正文读取。
- 不能把 `zhihu_global_search` 当作通用 Web Search：它依赖知乎 CLI 的返回范围。

### 2.7 阶段三十六遗留问题现状

| 编号 | 问题 | 当前代码事实 |
|---|---|---|
| S36-01 | 任务详情关联知识资产 | 任务只存 `kbAssetIds`；无任务详情 UI 打开资产 |
| S36-02 | 学习成果编辑/删除/沉淀 | `learning-central` 只能读记录；无 record PATCH/DELETE/KB 沉淀 |
| S36-03 | 自动知识纸条/学习提醒 | 只有复习到期展示；无计划节点/成果回顾提醒 |
| S36-04 | 复杂计划质量/自动重排 | draft 4 任务；无延期重排 |
| S36-05 | Agent 番茄钟真实 E2E | 工具存在，Mock 通过；真实 Agent→前端状态未专项 |
| S36-06 | 加密备份学习恢复 | 备份覆盖 `.data`，但未专项恢复 learning 数据 |
| S36-07 | 知乎真实 A/B | 受登录/网络影响，历史 BLOCKED |

## 3. 可复用模块

必须复用，不重写：

- `agent-core/agent/tools.js` 的 29 工具与参数校验；
- `agent-core/agent/task-store.js` 的任务结构（扩展字段）；
- `agent-core/agent/runtime.js` 的 Persona、最终回复、取消、关键写失败处理；
- `agent-core/learning/*`；`agent-core/kb/*`；`agent-core/research/*`；`agent-core/zhihu/*`；
- `js/knowledge-workspace.js` 的工作台外壳、轮询、报告/知识库；
- `js/content.js` 的模式栏、聊天、工作台入口、桌宠状态；
- `background.js` + `js/agent-api.js` 的隔离通信与超时；
- 现有测试工具 `tests/browser/lib.js`、mock pages、node:test。

## 4. 需要扩展的模块

1. **持久化 Task Store**：`.data/agent/tasks.json`，原子写、重启恢复、interrupted。
2. **NLU/Intent**：结构化 intent（goal、action、slots、confidence、missingSlots、multiGoals），低置信度澄清；模型辅助仅用于模糊输入。
3. **Planner v2**：`depends_on`、`parallel_group`、`verify`、`risk`、`maxRetries`；拓扑排序。
4. **Executor v2**：动态步骤状态、重试分类、暂停/恢复、取消、预算、并发闸门。
5. **Scheduler**：持久化队列、最大并发 1（默认）、多任务隔离、失败不拖垮无关任务。
6. **Tool Registry v2**：输出 Schema、权限等级、验证器、`web_search`/`web_fetch`。
7. **Result Verifier**：创建任务/计划/报告/知识卡/专注状态后读回验证；不能以模型文字判定完成。
8. **Web 安全层**：DuckDuckGo HTML 搜索（可配置禁用）、SSRF/私网/重定向/大小/超时防护。
9. **Workspace Agent Tab**：多任务列表、状态、步骤、工具、暂停/恢复/重试、成果入口。
10. **阶段三十六专项**：七项逐项修复/测试/标记。

## 5. 风险

- 现有 `/agent/run` 返回 202 后异步执行；加队列不能改变聊天模式交互。
- 持久化任务可能与 research 任务重复；保留 research 为专用研究任务，Agent task 引用其 researchTaskId。
- Web 搜索无官方 API 时不能伪造；使用可关闭的公开 HTML 搜索，并在失败时明确 `TOOL_UNAVAILABLE`。
- 工具写操作必须用户明确要求；不得因“自主”放宽权限。
- 阶段三十六遗留修复不得新建平行数据表。

## 6. 审计结论

**采用“扩展现有 Runtime + 新增持久化调度/验证层”的方案，不重写。**

优先级：

1. 持久化任务与多任务队列；
2. 结构化意图/依赖计划；
3. 结果验证（核心缺陷）；
4. 安全 Web 搜索；
5. 工作台 Agent 面板；
6. 阶段三十六七项专项。

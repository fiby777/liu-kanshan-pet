# Agent 生命周期修复报告

## 1. 修改文件

| 文件 | 修改 |
|---|---|
| `agent-core/agent/verifier.js` | 修正工具结果解包，兼容 `{data:{items}}` 与直接 `{items}` |
| `agent-core/agent/task-store.js` | 列表返回步骤摘要；新增终态守卫；记录 `last_progress_at` / `request_received`；取消保持 cancelled |
| `agent-core/agent/runtime.js` | 单条任务写入快路径；复用现有取消/暂停机制 |
| `agent-core/test/test-agent-lifecycle.js` | 新增 4 项生命周期回归 |
| `agent-core/package.json` | 纳入生命周期测试 |
| `js/content.js` | 补全状态文案与终态；取消后立即刷新卡片并停止轮询 |
| `js/knowledge-workspace.js` | Agent 列表真实步骤；active/terminal 轮询间隔；页面隐藏暂停轮询；状态文案 |
| `css/navigation.css` | Agent 状态 chip 样式 |
| `tests/browser/stage38.js` | 增加运行中取消 + 刷新保持 cancelled |
| `tests/browser/stage38-lifecycle.js` | 新增真实后端 + 浏览器刷新测试 |

## 2. 修复结果

### 2.1 任务完成状态

- `learning_tasks create` 成功后 verifier 能读回真实任务；主任务进入 `completed`，不再因读回失败卡在 `partial`。
- 真实任务 `agent_985d93d3bea44122b7` 验证返回 `{ok:true, checked:1, ref:"task_mwq5lhnt_6t47dn"}`。
- 前端终态识别补齐 `partial`、`interrupted`、`awaiting_confirmation`，轮询能停止。

### 2.2 取消

- 取消请求仍经 Background → `/agent/tasks/:id/cancel` → Runtime AbortController。
- 取消成功后立即更新 Chat 卡片；后端返回 `cancelled` 后不再轮询。
- 终态守卫避免旧执行链把 cancelled 改回 running。
- 已验证 planning、running/waiting_tool 取消；Mock UI 取消后刷新仍为 cancelled。
- 取消不删除已成功的副作用；界面只显示任务取消，不回滚已写入的学习任务。

### 2.3 浏览器刷新

- 页面刷新不会调用取消接口；后端任务持续执行。
- 真实测试：任务在 `waiting_tool` 时刷新页面，重新打开工作台 Agent tab；后端状态从 `waiting_tool` 前进到 `verifying`，未被取消。
- 刷新后工作台从 `/agent/tasks` 重新读取步骤与状态，不复用旧内存。

### 2.4 服务重启

- 强制终止 Agent Core 后重启，任务 `agent_8c28c635374a478d96` 被标记为 `interrupted`，错误码 `AGENT_INTERRUPTED`，不会伪装 completed。
- 未自动重跑写操作，避免重复副作用。

### 2.5 简单任务性能

- 明确单条任务创建不再先执行三类查询；保留写后 verifier。
- 实测 `agent_1b6627448a52454cb3`：2 个步骤（`learning_tasks` + final），约 1.9–2.2 秒完成；优化前同路径 5 步。
- 工具步骤从 4 降到 1；未删除权限校验、参数校验和读回验证。

### 2.6 轮询

- Agent tab：有活动任务 2.5s，全部终态 8s；切换 tab 清理 interval；页面隐藏时跳过。
- 终态任务不会重新高频轮询。
- 仍保留手动“刷新”。

## 3. 未改变

- 默认并发仍为 1。
- 未改模型主备顺序、工具白名单、既有 Agent/学习/知识库业务接口。
- 未将 Mock 结果当作真实执行。

## 4. 已知限制

- 简单写任务仍调用最终模型生成回复；尚未改为本地模板。
- `cancelled` 不会撤销已经完成的工具写入，这是有意的安全边界。
- 服务重启后只标记 `interrupted`，不自动恢复；需用户重试。
- 未实现任务 DAG 并行/SSE；轮询仍是现有架构。

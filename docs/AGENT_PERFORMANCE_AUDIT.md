# Agent 性能与任务生命周期审计

审计日期：2026-11-21  
范围：`agent-core/agent/`、`agent-core/server.js`、`background.js`、`js/agent-api.js`、`js/content.js`、`js/knowledge-workspace.js`、`agent-core/test/`。

## 1. 结论摘要

三个用户可见问题都不是模型慢造成的，而是三个独立的状态/契约缺陷：

| 现象 | 根因 | 影响 |
|---|---|---|
| 学习任务已创建，Agent 主任务仍显示“正在理解任务” | `verifier.js` 对工具返回结构多取了一层 `data`，读回校验永远找不到任务 ID；任务被错误终止为 `partial` | 写操作实际成功，但 UI 不停轮询非终态，用户看到“理解中” |
| 运行中任务无法取消/取消看起来无效 | 前端只更新欢迎卡片，取消成功后仍等待下一轮轮询才刷新；前端终态集合缺少 `partial/interrupted` | 按钮可点但界面停留旧状态 |
| 刷新页面后任务像停止 | 任务本身独立于页面运行，但终态识别不完整、任务列表缺少步骤，刷新后 UI 无法正确恢复展示 | 实际任务在跑，界面显示旧状态或空步骤 |

## 2. 原有状态流转

```text
queued
  -> understanding
  -> planning
  -> running
  -> waiting_tool
  -> observing
  -> verifying
  -> completed / partial / failed
```

旁路状态：`paused`、`cancelled`、`interrupted`。取消通过 `AbortController` 中断模型/工具链；服务重启时持久化的非终态任务标记为 `interrupted`，不会伪装完成。

## 3. 详细原因

### 3.1 验证器读错返回结构

Runtime 传入 `verifyStep(step)` 时，`step.result_data` 已经是工具返回的 `data`。原实现：

```js
const data = result?.data && typeof result.data === "object" ? result.data : result;
```

当 `result` 本身是 `{ items: [...] }` 时，`result.data` 不存在，代码正确回退；但调用方传入的是 `step.result_data`，而旧代码又优先取了它内部的 `.data`，最终得到 `undefined`，`firstItem` 永远为 `null`。

修复后先判断传入值自身是否有 `items`，只有外层确实包裹 `{data}` 时才解包。

### 3.2 前端终态集合不完整

`js/content.js` 的 `agentIsTerminal` 旧集合没有 `partial`、`interrupted`、`awaiting_confirmation`；`AGENT_STATUS_TEXT` 也缺少 `understanding`、`verifying` 等。任务进入 `partial` 后仍被当作运行中，轮询不会停止。

工作台 Agent tab 同样使用独立的终态判断，已一并覆盖 `partial`、`interrupted`。

### 3.3 取消刷新滞后

`cancelActiveAgent` 发出取消请求后只恢复按钮，实际卡片要等下一次轮询。若轮询因页面切换/网络失败暂停，用户会认为取消无效。

现在取消成功后立即用后端返回的任务更新卡片；`cancelled` 时清空当前任务 ID、结束发送状态，并停止轮询。

### 3.4 任务列表缺步骤

`task-store.list()` 只返回摘要，没有 `steps/tool_calls`；工作台 Agent tab 因此无法显示真实步骤。现在列表返回最多 20 个步骤摘要（不含参数和结果正文）。

### 3.5 终态被旧执行链覆盖

任何异步收尾都可能用旧的 `store.update` 把 `completed/cancelled` 改回 `running`。`TaskStore.update` 增加终态守卫：终态任务只能保持原状态，旧执行链不得回写运行态。

### 3.6 简单任务走了不必要的查询

明确的“创建一条今日任务”仍先生成 `learning_tasks list`、`learning_plans list`、`learning_reviews list`，再 create，最后模型整理。现在仅对“单条任务创建且无查询词”清理查询步骤，保留写后读回验证。

## 4. 性能基线（实测）

| 任务 | 状态 | 步骤 | 工具步骤 | 耗时 |
|---|---|---:|---:|---:|
| `agent_985d93d3bea44122b7`（快路径前，验证器已修） | completed | 5 | 4 | 2,859 ms |
| `agent_1b6627448a52454cb3`（快路径后） | completed | 2 | 1 | 1,912 ms（时间戳）/ 约 2.22 s（外部轮询） |
| `agent_35125ca754994db2aa`（验证器修复前） | partial | 5 | 4 | 14 ms 后误终止 |

因此简单创建任务：步骤 5→2，工具步骤 4→1，时间约降低 33%。复杂研究任务未做同条件前后对比，标 NOT TESTED。模型调用次数未在任务中单独计量，标 NOT TESTED。

## 5. 未解决/风险

- Agent 简单写任务仍调用一次最终模型生成自然语言回复；尚未改为本地模板。
- 服务重启真实测试以“强制终止进程”完成，任务正确进入 `interrupted`；没有自动恢复执行。
- 浏览器刷新生命周期测试已通过；后台 Service Worker 重启场景未独立覆盖。
- 前端 Agent tab 的真实 UI 取消/刷新使用 Mock + 真实后端分别验证，二者未在同一次测试中组合。
- 没有修改默认并发数 1，也没有引入 DAG 并行。

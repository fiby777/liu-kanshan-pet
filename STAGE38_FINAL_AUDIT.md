# 阶段三十八最终审计

审计时间：2026-11-21  
项目：`C:\Users\郑铄林\Desktop\liu-kanshan-pet`  
当前版本：**0.38.1**  
当前分支：`master`（最近提交 `2d0c454 featAgent 性能与任务生命周期专项`）  
工作区状态：只有本轮测试结果/截图变更，无未提交业务代码修改；未执行 reset/checkout/clean。

## 1. 项目结构

- 前端：Chrome/Edge Manifest V3 原生扩展；`content.js`、`background.js`、`js/*`、`css/*`。
- 后端：`agent-core/`，Node.js 20+ / Express / ES Module，监听 `127.0.0.1:3210`。
- Agent 模块：`agent-core/agent/{runtime,task-store,tools,intent,verifier,config}.js`。
- Web 模块：`agent-core/web/{search,fetch}.js`。
- 工作台：`js/knowledge-workspace.js` + `css/knowledge-workspace.css`。
- 测试：`agent-core/test/*.js`、`tests/browser/*.js`。

## 2. 实际执行链路

```text
POST /agent/run
  → create task (queued)
  → makePlan (classification + deterministic/model)
  → status planning
  → status running
  → for (const step of task.steps)   ← 顺序执行
      → waitWhilePaused
      → 检查 AbortSignal
      → toolRegistry.execute
      → 写 step result_data
      → addSources
      → 继续下一步
  → status verifying（verifyWrites）
  → verifyTask
  → evaluate
  → completed / partial / failed
```

关键代码：`agent-core/agent/runtime.js` 的 `for (const step of task.steps)`。

## 3. DAG 调度审计结论：FAIL

当前 **没有 DAG 调度**：

- `agent-core/agent/` 内没有 `depends_on`、`dependencies`、拓扑排序、ready/blocked 队列实现。
- Plan step 只有 `id/title/tool/args`；没有前置依赖字段。
- Runtime 以 `task.steps` 数组顺序执行，不是依赖图。
- 没有循环依赖检测、前置失败阻断、并行分支调度。
- 没有 DAG 专项测试。

因此，阶段三十八验收要求中的「DAG 依赖调度」未完成，属于**发布准入阻断项**。不进入阶段三十九。

## 4. Agent Runtime

已实现：

- 任务持久化、queued 初始状态、重启后 `interrupted`。
- 计划生成、顺序工具执行、步骤结果记录。
- 暂停/恢复/重试/取消。
- 终态：`completed` / `partial` / `failed` / `cancelled` / `interrupted`。
- 写操作 `verifyWrites` 读回验证；无成功工具不报完成。
- 终态守卫：旧执行链不能把终态改回运行态。

风险：

- 无 DAG；多任务依赖只能靠顺序步骤表达。
- `understanding` 状态在 config 中声明，但实际主链从 queued 直接进 planning，未真正使用该状态。
- 取消不回滚已经完成的写入，属于明确安全语义。
- 服务重启恢复为 `interrupted`，不自动重放。

## 5. 意图理解

- 规则优先的 `classifyAgentGoal`，支持同义归一、多目标、缺失参数澄清。
- 复杂研究目标才进入模型 Planner；简单明确写入走 deterministic/快路径。
- 关键写操作仍受工具白名单和参数校验约束。
- 模型不能直接扩权；工具仍由 Registry 白名单执行。
- 限制：语义理解仍以规则为主，非 research 复杂目标不一定走模型语义理解。

结论：**PARTIAL**，满足基础场景，不等于完整自然语言理解。

## 6. 工具与验证

- 31 个工具，含知乎、KB、学习、研究、Web、任务、记忆、页面。
- `learning_tasks`、`learning_plans`、`learning_focus` 写操作有读回验证。
- `verifyTask` 对关键学习写入执行结果检查，不通过进入 `partial`。
- Web Fetch：公网限制、DNS 校验、重定向逐跳检查、2MB/15s。
- 未发现任意工具调用或前端 Key 暴露。

## 7. 任务生命周期

### 已修复

1. **创建成功但显示 understanding**
   - 根因：verifier 对 `step.result_data` 再次取 `.data`，取不到任务；加上前端终态集合漏项。
   - 修复：兼容直接 `data.items`；前端终态增加 partial/interrupted/awaiting_confirmation。
2. **运行中无法取消**
   - 修复：取消成功后立即刷新卡片；任务终态守卫；planning/waiting_tool 实测取消后保持 cancelled。
3. **刷新后任务停止**
   - 修复：任务持久化 + 工作台从列表恢复；真实浏览器刷新后后端任务继续，未取消。

已验证任务举例：

- `agent_1b6627448a52454cb3`：简单创建任务，2 步，completed，约 2.22s。
- `agent_71cc7181ef1944ad99`：服务重启后 `interrupted` / `AGENT_INTERRUPTED`。

## 8. 前端同步

- Agent tab 活动态 2.5s、终态 8s 轮询。
- 页面隐藏时暂停轮询。
- 终态任务不再高频轮询。
- 工作台列表有步骤和工具调用摘要。
- 刷新后重新打开工作台可从后端恢复列表。
- 限制：真实 UI 对 understanding/running 的实时刻度未逐状态截图验证。

## 9. 安全与数据

- API Key 不进入前端；GLM Key 经本地后端验证后写 DPAPI。
- 未发现前端明文 Key。
- Task Store 原子写，终态保护。
- Web Fetch 私网/localhost/凭据拒绝，DNS/重定向校验。
- `.data` 中保留测试任务；验收未删除用户数据。

## 10. 性能

实测（当前版本）：

- 简单创建任务：**1,671–2,220 ms**，2 步、1 个工具步骤、completed。
- 优化前同代码路径：5 步、4 个工具步骤、约 2,859 ms。
- 复杂任务性能基线：**NOT TESTED**。
- 模型调用次数插桩：**NOT TESTED**。
- 取消生效精确耗时：**NOT TESTED**。

## 11. 阶段三十六遗留

| 项 | 状态 |
|---|---|
| S36-01 任务-知识关联 | PARTIAL（Mock UI；真实未端到端） |
| S36-02 学习成果管理 | PARTIAL（Mock + 后端；真实 UI 未专项） |
| S36-03 自动纸条/提醒 | PARTIAL |
| S36-04 复杂计划重排 | PARTIAL（无自动重排） |
| S36-05 Agent 番茄钟 E2E | NOT TESTED |
| S36-06 加密备份/恢复 | PASS（后端隔离副本；浏览器 UI 未专项） |
| S36-07 知乎真实页 A/B | BLOCKED（外部访问限制） |

## 12. 审计结论

阶段三十八不能以「完整 PASS」验收。核心生命周期问题已修复，但 **DAG 调度未实现**，阶段三十六仍有 PARTIAL/NOT TESTED/BLOCKED 项。项目**不具备进入阶段三十九的条件**；建议先完成 DAG 调度及阶段三十六核心遗留，再做新一轮验收。

# 阶段四十七：暂停、继续与恢复报告

## 一、修复前的问题（逐条对应审计结论）

| 现象 | 根因 |
| --- | --- |
| 点暂停后任务继续跑 | `pause()` 只把状态写成 `paused`，不中止执行、不记录检查点 |
| 暂停状态被覆盖回“检索中” | `executor.save()` 用内存快照整体写回，覆盖掉外部写入的 `paused` |
| 点继续没反应 / 409 | `resume()` 发现 `controllers.has(id)` 就直接拒绝，从不排队 |
| 连续点击产生重复执行 | 没有幂等保护，也没有“恢复中”状态 |
| 服务重启后任务永远“运行中” | 启动时只标 `interrupted`，恢复逻辑不接受 `interrupted` |

## 二、现在的机制

### 2.1 状态机

```
created → searching/analyzing/... ⇄ pausing → paused
                              ↘ resuming → searching/...
任意非终态 → cancelled / interrupted / completed / partial / failed
```

- `pausing`：请求已受理，等待当前工具/模型调用结束；
- `paused`：已停止启动新步骤，检查点已落盘；
- `resuming`：恢复已受理，正在（或即将）重新进入执行；
- `interrupted`：进程重启时被打断，可恢复。

### 2.2 暂停（`service.pause`）

1. 状态必须是可暂停集合（`searching/analyzing/evaluating/continuing/generating_report/pausing/resuming`）；
2. 已经是 `paused` 直接返回（幂等）；
3. 写 `pausedAt` 与检查点：
   ```json
   { "completedSteps": 3, "totalSteps": 8, "stepId": "s4", "at": "2026-12-02T07:22:41.042Z" }
   ```
4. 发 `task_paused` 事件（一个任务一次，重复点击不重复发）；
5. 不强制中止正在执行的 HTTP 请求——等它自然结束（`executor` 在每步开始/结束检查状态，发现 `paused` 立即停止后续步骤），避免把半截结果写坏。

### 2.3 继续（`service.resume`）

1. `completed/partial/failed/cancelled` → `409 RESEARCH_RESUME_CONFLICT`；
2. 已经是 `resuming` → 幂等返回 `{ resumeQueued: true }`，不启动第二个执行实例；
3. 已有执行实例在跑（`controllers.has`）→ 放入 `pendingResume`，返回 `resumeQueued: true`；
4. 否则标记 `resuming` 并启动执行；
5. 执行实例结束时（`finally`）如果存在待恢复标记，自动重新启动**一次**。

执行器从持久化任务读取已有步骤结果，只执行未完成的步骤——**已成功的步骤不会重跑**。

### 2.4 防覆盖

`agent-core/research/executor.js`：

```js
export function preserveFrozenStatus(stored, next) {
  if (FROZEN_STATUSES.includes(next.status)) return {};        // 执行器自己也要写终态时放行
  return { status: stored.status, currentStage: stored.currentStage,
           stopReason: stored.stopReason, pausedAt: stored.pausedAt, checkpoint: stored.checkpoint };
}
```

`save()` 在写盘前重新读一次磁盘，把外部的暂停/取消/中断状态合并回来，保证“用户的操作优先于执行器的旧快照”。

### 2.5 重启恢复

启动时 `interruptStale()` 把非终态任务标为 `interrupted`（写 `stopReason` 与 `interruptions[]`），前端在工作台显示“已中断”并提供“从中断处继续”。不会自动重放，避免重启风暴。

## 三、真实验证（隔离数据目录，真实模型）

`agent-core/scripts/stage47-realtime-check.mjs` → `tests/stage47-realtime-check.json`：

| 步骤 | 结果 |
| --- | --- |
| start | 202，`searching` |
| 事件流出现 `step_started` | 是 |
| pause | 200，`paused`，检查点 `{completedSteps:0,totalSteps:5,stepId:"s1"}`，**6 ms** |
| 再点一次暂停 | 200，仍 `paused`（只发 1 条 `task_paused`） |
| 等 2 s 后读详情 | 仍 `paused`，无报告（没被覆盖） |
| resume | 202，`resuming` |
| 再点一次继续 | 202，`resumeQueued` 分支，未启动第二个实例 |
| cancel | 200，`cancelled` |
| 取消后再恢复 | **409 `RESEARCH_RESUME_CONFLICT`** |
| 事件序号 | 单调递增；类型集合 `task_created/stage_changed/task_started/step_started/task_paused/task_resumed/task_cancelled` |

## 四、前端表现

- 点“暂停”→ 按钮立刻变“暂停中…”并禁用，状态变 `暂停中`，成功 toast 提示“正在等待当前步骤安全结束”；
- 已暂停/已中断 → 显示“继续研究”/“从中断处继续”；
- 继续排队时 toast：“已排队恢复：正在等待当前步骤安全结束。”；
- 页面刷新后从 `/research/tasks/:id` 读真实状态，不依赖前端缓存。

## 五、限制

- 暂停不中断已发出的模型/HTTP 请求（设计如此），因此“立即停止”只到步骤边界，最长等于一个步骤的执行时间。
- 一个任务同一时刻只有一个执行实例；跨进程双开仍由 `controllers` 与状态机约束，多进程并发写同一任务**未测（NOT TESTED）**。
- 检查点记录的是“已完成步骤数 + 当前步骤 ID”，不是工具级中间态。
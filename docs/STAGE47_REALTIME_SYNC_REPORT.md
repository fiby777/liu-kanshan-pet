# 阶段四十七：研究实时状态同步报告

## 一、问题

优化前，研究工作台只能靠“整任务轮询”：每 1.8 s 拉一次 `/research/tasks/:id`（≈78 KB），拿回来后整体重绘活动卡片。结果是：

- 状态更新有最长 1.8 s 的盲区，且负载随任务变大而变重；
- 报告完成后前端只更新列表、不渲染正文，用户必须刷新或重新点开；
- 暂停/继续按钮点完没有即时反馈，只能等下一轮刷新。

## 二、方案：后端事件流 + 前端增量消费

选择**增量事件 + 轻量轮询**，没有引入 SSE/WebSocket：

- Manifest V3 的 Service Worker 随时可能被回收，长连接必须处理重连与鉴权，收益不足以抵消复杂度；
- 事件接口体积只有 68 B（空闲）到几 KB（有事件），1 s 一次的成本远低于原来的 43 KB/s；
- 断线、SW 重启、页面刷新都天然退化为“按 sequence 补齐”，不需要额外的心跳与重放机制。

### 2.1 事件模型

`agent-core/research/events.js`：

```js
{ eventId: "evt_<16hex>", taskId, sequence, eventType, timestamp,
  taskStatus, stepId, stepStatus, progress: { completed, total }, message }
```

事件类型：`task_created` / `task_started` / `task_paused` / `task_resumed` / `task_cancelled` / `task_interrupted` / `stage_changed` / `step_started` / `step_completed` / `step_failed` / `report_ready` / `task_completed` / `task_partial` / `task_failed`。

实现要点：

- **每任务序号单调递增**，序号与日志分离存（`research-events.jsonl` + `research-events-meta.json`），日志裁剪不影响序号；
- **同步落盘**：`fs.appendFileSync` + 同步元数据写，进程崩溃后重启序号不回退（异步写会被“下一个进程立刻读”读到旧值，单测抓到过）；
- 日志超过上限的 1.2 倍时裁到最近 `limit` 条（默认 2000，可用 `LKS_RESEARCH_EVENT_LIMIT` 调整）。

### 2.2 接口

`GET /research/changes?since=<sequence>&taskId=<可选>&limit=<可选>` →

```json
{ "success": true, "data": { "sequence": 46, "events": [ ... ], "truncated": false } }
```

只返回 `sequence > since` 的事件；`taskId` 可只订阅一个任务。

### 2.3 前端

`js/knowledge-workspace.js`：

- `pollFocus()` 间隔：有活动任务 **1 s**、空闲 **4 s**、页面隐藏 **15 s**（隐藏时跳过网络请求）；
- `syncResearchEvents()` 用 `since = state.eventSeq` 拉增量，按 `sequence` 升序应用，**小于等于已应用序号的事件直接丢弃**（防重复、防乱序）；
- `applyEvent()` 只改内存里的任务字段（状态、进度、步骤状态），不下载完整任务；
- 只有进入终态时才 `getResearch` 拉一次完整详情（拿报告），随后 `renderReportDetail()` 自动展示；
- 接口不存在（旧核心）时自动退回原来的详情轮询，向后兼容。

## 三、真实测量

### 3.1 一条真实研究任务（`research_bfe72e7dcb8348978b1684fe`）

| 指标 | 实测 |
| --- | --- |
| 事件总数 | 46 |
| 事件类型 | `task_created`、`stage_changed`、`task_started`、`step_started`、`step_completed`、`report_ready`、`task_partial` |
| 序号单调 | 是 |
| `report_ready` vs `task_partial` | **45 → 46**（报告先落盘，再发完成事件） |
| 轮询总字节 | 23,463 B / 约 135 次 ≈ **174 B/次** |
| 任务状态 | completed / partial，4 个来源，有报告 |

对比优化前：每 1.8 s 一次 78 KB（≈43 KB/s）。现在同样时长约 23 KB，**下降约 2 个数量级**。

### 3.2 前端延迟（Mock 核心，真实扩展）

从 Mock 推进一个步骤到界面显示“步骤已完成”：**843 ms**（轮询 1 s 周期内）。优化前最长 1800 ms 且伴随整卡重绘。

### 3.3 空闲与增量

| 场景 | 延迟 | 体积 |
| --- | --- | --- |
| 空闲增量（无新事件） | 0.8–5.5 ms | 68 B |
| 列表接口（对照，未改） | 63–94 ms | 66–68 KB |

原始数据：`tests/stage47-events-perf.json`、`tests/stage47-real-research.json`、`tests/browser/results-stage47.json`。

## 四、边界与已知限制

- 事件日志是**追加文件**，不是数据库；极端情况下（手工删日志但保留元数据）会出现序号跳跃，前端按“大于已应用序号”处理，不会回放旧状态。
- 事件只覆盖研究任务，Agent 任务与聊天另有各自的轮询通道，本阶段未合并。
- 事件不含正文、Key、Token，`message` 最长 200 字符。
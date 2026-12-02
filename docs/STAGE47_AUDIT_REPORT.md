# 阶段四十七审计报告：性能、实时交互与任务恢复

- 日期：2026-12-02
- 审计对象：阶段四十六交付后的工作区（`main`，HEAD `bc25050`，工作区有未提交修改）
- 方法：只读审计 + 真机复现 + 基线测量。**审计完成前未修改任何业务代码。**
- 结论：研究任务的执行、暂停、恢复、状态同步和报告加载存在 6 个可复现缺陷，其中 2 个会让用户看到“假成功/假暂停”。

---

## 1. 当前执行架构

### 1.1 任务从创建到报告的链路

| 阶段 | 模块 | 关键位置 |
| --- | --- | --- |
| 创建 | `agent-core/research/service.js` `create()` | 生成 `research_<uuid24>`，状态 `created` |
| 拆解 | `decomposer.decompose()` | 状态 `understanding` |
| 计划 | `planner.plan()` | `explorationPlan[]`，状态 `waiting_confirmation` |
| 启动 | `service.start()` → `launch(id)` | 内存 `controllers: Map<taskId, AbortController>`，状态 `searching` |
| 执行 | `executor.run(id, { signal })` | `for (const planned of task.explorationPlan)`（`executor.js:2125`） |
| 步骤 | `executeSearch` / `executeAnalysis` / `executeReport` | 顺序执行，`step.status` 从 `pending` → `completed`/`failed` |
| 报告 | `executeReport()` | 报告对象写入 `task.report`，与步骤完成同一次 `save()` 落盘（`executor.js:2030-2037`） |
| 收尾 | `run()` | `evaluate()` → `progress(task, "completed")`（`executor.js:2188-2195`） |
| 持久化 | `agent-core/research/task-store.js` | 每任务一个 JSON：`.data/research-tasks/<taskId>.json` |

要点：

1. 研究执行是**单进程内存任务**：`controllers` 只在当前 Agent Core 进程内有效。
2. 每个步骤是串行的，没有 DAG 并行；`explorationPlan[].dependencies` 字段存在，但执行器未使用。
3. 状态是**轮询快照**：没有任何事件、订阅或推送通道。

### 1.2 状态模型（实际使用）

`agent-core/research/config.js` 的 `RESEARCH_STATUSES`：`created`、`understanding`、`waiting_confirmation`、`searching`、`analyzing`、`evaluating`、`continuing`、`generating_report`、`paused`、`interrupted`、`completed`、`partial`、`failed`、`cancelled`。

任务书建议的 `queued`、`step_started`、`step_completed`、`pausing`、`resuming`、`aggregating`、`validating` **目前都不存在**。本阶段按“以实际模型为准、保持兼容”处理：不重命名既有状态，只补 `pausing`、`resuming` 两个过渡态，步骤级事件单独表达。

---

## 2. 当前状态通信机制

### 2.1 前端拿到状态的唯一方式：轮询

| 位置 | 间隔 | 请求 |
| --- | --- | --- |
| `js/knowledge-workspace.js:894` `pollFocus()` | 前台 **1800ms**，后台 15000ms 且跳过请求 | `GET /research/tasks/:id`（详情） |
| `js/knowledge-workspace.js:370` Agent 标签 | 有活跃任务 2500ms / 否则 8000ms | `GET /agent/tasks` |
| `js/knowledge-workspace.js:702` `loadTasks()` | 打开工作台、切换标签、任务终态时 | `GET /research/tasks`（全量列表）+ 焦点任务详情 |
| `js/content.js` 研究状态胶囊 | 由工作台 `showAgentStatus()` 派发 `CustomEvent` | 无独立轮询 |

一次 `pollFocus()` 周期 = 列表 66KB + 详情 78KB（基线实测，见 `docs/STAGE47_PERFORMANCE_BASELINE.md`），约 **144KB / 1.8s**。

### 2.2 问题

| 编号 | 问题 | 证据 | 影响 |
| --- | --- | --- | --- |
| A1 | 没有实时通道，最快 1.8s 才看到状态 | `pollFocus` 固定 1800ms | 步骤切换看起来“卡住” |
| A2 | 每轮下载全量列表 + 全量详情 | 66KB + 78KB | 73 个任务时每秒浪费 ~80KB，Agent Core 事件循环被占 |
| A3 | 无请求序号保护，旧响应可覆盖新状态 | `refreshTask()` 无 requestId/seq 判序 | 暂停后紧接的旧 “searching” 响应会把 UI 顶回去 |
| A4 | 只轮询 `focusTask` | `pollFocus` 仅 `state.focusTask` | 其他任务在后台进入终态时 UI 不知道 |
| A5 | 报告完成不自动加载 | 见 §3 | 用户必须手动点开或刷新 |

---

## 3. 当前报告加载机制（根因：不是“没生成”，而是“没去取”）

后端顺序是正确的：`executeReport()` 先把 `task.report` 与 `step.status=completed` 一起 `save()` 落盘（`executor.js:2030-2037`），随后 `run()` 才 `progress(task,"completed")`。所以**不存在“先 completed 再异步生成报告”**。

真正的问题在前端：

1. `refreshTask()`（`js/knowledge-workspace.js:906`）收到终态时只做 `loadTasks()` + `showAgentStatus()`（toast），**从不调用 `renderReportDetail()`**，也不切到报告页。
2. `loadTasks()` 会更新报告列表（`renderReports()`），但报告**正文**只有 `openTask()` / 报告行点击才会渲染。
3. 因此用户看到的是“列表里多了一条报告，但正文区还是空的/旧的”，直觉就是“要刷新才看得到”。

复现：真实核心 + 真实 55 份报告，发起一次研究 → 等待 completed → 不点任何行 → `#lks-ws-report-detail` 仍为上一次的内容或隐藏。

---

## 4. 暂停与继续机制（两个“假成功”缺陷）

### 4.1 暂停的真实行为

`service.pause()`（`service.js:210-224`）只做一件事：把状态写成 `paused`。

- **不 abort** `AbortController`；
- 不把暂停意图传给正在执行的步骤；
- 不保存检查点（`pausedAt`、已完成步骤计数都没有）。

执行器只会在**步骤边界**检查 `latest.status`（`executor.js:2129`、`2154`）。所以：

- 如果暂停发生在长步骤（报告阶段最长 240s）中途，该步骤会继续跑完；
- 用户看到“已暂停”，实际后端仍在执行——任务书写明的“前端认为暂停成功，但后端仍在运行”。

### 4.2 暂停状态会被步骤内的写入覆盖（P0 级）

`executor.save(task, patch)`（`executor.js:257-261`）用**执行开始时的内存快照**整体写回：

```js
const next = { ...task, ...patch, updatedAt: nowIso() };
await store.save(next);
```

如果暂停把磁盘状态改成 `paused`，而当前步骤随后调用 `save()`（`progress()` 会写 `status`），磁盘状态会被**覆盖回 `searching`/`analyzing`/`generating_report`**。已用单测复现（`test-research-realtime.js` 的“暂停不被步骤写入覆盖”用例）。

### 4.3 继续必然 409

`service.resume()`（`service.js:226-233`）先检查 `controllers.has(id)`。暂停不 abort，所以旧执行仍占着 controller：

```js
if (controllers.has(id)) throw new ResearchError("RESEARCH_ALREADY_RUNNING", ...);
```

用户点“继续”得到 409「研究任务正在执行」，直到当前长步骤自然结束。这就是“继续无响应”。

### 4.4 幂等与并发

- 连续两次暂停：第二次 409（状态已是 `paused`），前端只弹一次错误，可接受但不幂等。
- 连续两次继续：第一次成功；第二次可能 409 `RESEARCH_ALREADY_RUNNING`（工作台侧防重复点击不完整）。
- 无 `pausing` / `resuming` 过渡态，按钮无法表达“正在处理”。
- 已完成/已取消的任务继续会被 409 拒绝（这条行为正确）。

### 4.5 页面刷新 / SW 重启 / Agent Core 重启

| 场景 | 现状 | 结论 |
| --- | --- | --- |
| 页面刷新 | 重新打开工作台 → `loadTasks()` 拉真实列表 | 正确（阶段四十五已验证） |
| Service Worker 重启 | 前端只是页面脚本，SW 重启不影响工作台；真实核心继续执行 | 正确 |
| Agent Core 重启 | `service.init()` → `interruptStale()` 把活跃任务标 `interrupted` | 正确，但用户需手动“从中断处继续” |
| Agent Core 重启后“继续” | `resume()` 接受 `interrupted`，但从**当前计划状态**继续，不重跑已完成步骤 | 正确（依赖 `step.status`） |

---

## 5. 性能瓶颈（基线测量见 `STAGE47_PERFORMANCE_BASELINE.md`）

| 编号 | 瓶颈 | 实测 | 原因 |
| --- | --- | --- | --- |
| P1 | 轮询带宽 | 每 1.8s 约 144KB | 全量列表 + 全量详情 |
| P2 | 列表接口 | `GET /research/tasks` p50 **64ms**、66KB | 73 个任务逐个 `load()` 后 `taskSummary()` |
| P3 | 详情接口 | `GET /research/tasks/:id` p50 **3ms**、78KB | 单任务本身不慢，但被每轮轮询重复拉 |
| P4 | DOM 重建 | 每次 `renderActiveTask()` 清空整卡重建，`renderRecentTasks`/`renderReports` 全量 clear | `clear(node)` + 重新 `appendChild` |
| P5 | 无步骤计时 | 900 个历史步骤中 **0** 个带 `timings` | `normalizePlanStep` 白名单直接丢弃未知字段（`schema.js`） |
| P6 | 报告阶段预算 240s | 真实任务报告阶段曾 189–755s | 模型队列 + 3 次重试；本阶段不降低质量，只提高可见性 |

`/workspace/status` p50 61ms 也偏高，但它不是轮询路径，暂不优化。

---

## 6. 问题复现步骤（可重复）

1. 启动：`cd agent-core && node server.js`（3210）。
2. 打开工作台 → 工作台标签 → 输入研究问题 → 开始研究。
3. 观察：步骤状态只在 1.8s 轮询后跳变；暂停按钮点击后状态立刻变 `paused`，但 Agent Core 日志仍在跑当前步骤（`event=step_done` 继续出现）。
4. 在“生成报告”阶段点暂停 → 点“继续” → 返回 409「研究任务正在执行」。
5. 任务完成后**不点击任何报告行**：`#lks-ws-report-detail` 不出现新报告（需刷新或点行）。

真实数据佐证（`.data/research-tasks` 73 个任务）：`completed` 62、`cancelled` 7、`paused` 1、`created` 1、`interrupted` 2；其中 `paused` 的 1 个任务正是“暂停后执行器继续跑完”的残留。

---

## 7. 涉及文件

后端：

- `agent-core/research/service.js`（暂停/继续/启动/控制器）
- `agent-core/research/executor.js`（执行循环、save、report）
- `agent-core/research/task-store.js`（持久化）
- `agent-core/research/schema.js`（状态/步骤归一化，丢弃 timings）
- `agent-core/research/config.js`（状态枚举）
- `agent-core/server.js`（`/research/*` 路由：`2004-2104`）

前端：

- `js/knowledge-workspace.js`（`pollFocus:894`、`refreshTask:906`、`loadTasks:702`、`renderActiveTask:790`、`openTask:932`）
- `js/agent-api.js`（研究请求封装）
- `background.js`（消息桥）

---

## 8. 推荐修复方案（本阶段执行）

### 8.1 实时状态：增量事件 + 自适应轮询（不引入 SSE）

选择理由：MV3 Service Worker 随时休眠，SSE 连接会随页面/Worker 生命周期断开，且扩展页对 `EventSource` 的跨域与鉴权都要额外处理；本项目已有本地 Token 与增量接口基础，**增量轮询 + 事件序列**能用最小复杂度达到同样效果。

设计：

1. 新增 `agent-core/research/events.js`：
   - 追加到 `.data/research-events.jsonl`，全局单调 `sequence`（持久化在 `.data/research-events-meta.json`，重启不回退）；
   - 每条事件：`{ eventId, taskId, sequence, eventType, timestamp, taskStatus, stepId, stepStatus, progress:{completed,total}, message, revision }`；
   - 上限 2000 条，超出按行裁剪（保留最近）；
   - `read(since, { taskId, limit })` 返回 `sequence > since` 的事件，支持按任务过滤。
2. 事件来源必须是真实状态变化：
   - `service.start/pause/resume/cancel` 各发一条；
   - `executor` 在 `step_started`、`step_completed`、`step_failed`、`report_ready`、`task_completed/task_partial/task_failed` 时发；
   - 不发“定时器制造的进度”。
3. 新接口 `GET /research/changes?since=<sequence>&taskId=<id>`：返回 `{ sequence, events, tasks? }`；前端按 `sequence` 去重、忽略乱序。
4. 前端：`pollFocus` 改为 `syncChanges()`——1s 间隔（活跃任务存在时），只拉增量（通常 <1KB）；`document.hidden` 时 15s 且不发请求；收到终态事件后拉一次详情、**自动加载报告**。

### 8.2 报告自动加载

- 终态事件（`completed`/`partial`）且 `hasReport` → `getResearch()` → `renderReportDetail()` + 高亮；若报告页已打开则就地更新，不强制切页（避免打断用户）。
- 列表与详情来自同一次任务对象，避免“列表说有、详情没有”。

### 8.3 暂停/继续

- `pause()`：写 `pausing` → 立刻写 `paused` + `pausedAt` + `checkpoint{completedSteps,totalSteps}`；发 `task_paused` 事件。执行器在 `save()` 中**不覆盖外部状态变更**（保护 `paused`/`cancelled`/`interrupted`）。
- 步骤边界检查保留；长步骤无法安全中断时，事件 `message` 明确“等待当前步骤安全结束”。
- `resume()`：
  - 若 `controllers.has(id)`（旧执行尚未退出）→ 记入 `pendingResume`，状态 `resuming`，返回 202 语义（`resumeQueued: true`），旧执行退出后自动重启；
  - 否则直接 `launch()`；
  - 幂等：重复 resume 只记一次；
  - `completed`/`cancelled` → 409（保持）。
- 前端按钮：`running→暂停`、`pausing→暂停中(禁用)`、`paused→继续`、`resuming→恢复中(禁用)`。

### 8.4 性能

- 列表接口：`ETag`/`since` 增量（列表级 `updatedAt` 最大值），或至少返回 `304` 语义的 `{unchanged:true}`；
- 前端：`renderActiveTask` 局部更新（仅在 `taskId/status/steps 摘要` 变化时重绘，否则只更新进度文本）；
- 步骤计时：`normalizePlanStep` 保留 `timings`；执行器写入 `queuedAt/startedAt/completedAt/durationMs/resultStatus`；
- 服务端：`save()` 写盘改为“同任务串行 + 合并 100ms 内的写入”（可选，先测量再决定）。

### 8.5 测试

- 新增 `agent-core/test/test-research-realtime.js`：事件序列单调、去重、乱序拒绝、暂停不被覆盖、resume 排队、幂等。
- 新增 `tests/browser/stage47-realtime.js`：Mock 下验证步骤实时刷新、终态自动加载报告、暂停/继续按钮状态、刷新后恢复。
- 真实：`agent-core/scripts/stage47-realtime-check.mjs`（真实核心 + 真实 GLM，短任务）。
- 性能复测：同一 `stage47-baseline.mjs` 参数，对比 p50 与轮询字节数。

---

## 9. 数据保护

- 审计与基线全程只读：未创建、未修改、未删除任何研究任务/KB/记忆。
- 基线快照：`tests/stage47-perf-baseline.json`（73 任务、13.87MB、状态分布）。
- 实施时新增字段（`timings`、`pausedAt`、`checkpoint`、`events`）均为**新增、可缺省**，不迁移、不重写历史任务。
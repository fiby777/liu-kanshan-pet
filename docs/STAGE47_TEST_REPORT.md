# 阶段四十七：测试报告

环境：Windows 10.0.26200 / Node v24.22.1 / Edge 158.0.4370.45 / Chrome 未安装。
日志：`tests/backend-stage47.log`、`tests/browser/stage47-regression.log`、`tests/browser/results-stage47.json`、`tests/stage47-realtime-check.json`、`tests/stage47-real-research.json`。

## 一、新增测试

| 测试 | 类型 | 结果 |
| --- | --- | --- |
| `agent-core/test/test-research-realtime.js` | 后端单测（事件流、冻结状态、暂停幂等、恢复排队、取消） | **8/8 PASS** |
| `tests/browser/stage47-realtime.js` | 浏览器 + Mock 核心（真实扩展） | **7/7 PASS** |
| `agent-core/scripts/stage47-realtime-check.mjs` | 真实核心、真实模型、隔离数据 | **PASS** |
| `agent-core/scripts/stage47-real-research-check.mjs` | 真实研究端到端 | **PASS** |
| `agent-core/scripts/stage47-events-perf.mjs` | 增量接口流量对比 | **PASS** |

浏览器实时用例覆盖：创建后立即显示运行、步骤完成与下一步开始实时推送、暂停/继续按钮与真实状态一致、报告生成后自动展示、刷新后从后端恢复、无控制台错误。

## 二、真实事件链（`research_bfe72e7dcb8348978b1684fe`）

- 46 条事件，`sequence` 1→46 无跳变，无重复 `eventId`。
- 顺序：`report_ready`(45) → `task_partial`(46)，报告先于终态事件，与代码顺序一致。
- 步骤耗时：search 14 步 51.7s（max 43.9s）、analysis 5 步 133.4s（max 133.3s）、report 1 步 78.1s；`waitingDurationMs` 全 0。
- 结论：瓶颈在模型调用与网页抓取等待，不在调度排队。

## 三、暂停 / 继续 / 取消（真实、无 Mock）

| 操作 | 响应 | 状态 | 表现 |
| --- | --- | --- | --- |
| start | 202 | searching | 事件流出现 step_started |
| pause | 200（6ms） | paused | 检查点 `completedSteps 0 / totalSteps 5 / stepId s1` |
| pause（重复） | 200 | paused | 只产生 1 条 `task_paused` |
| pause 后等待 2s | — | paused | 步骤不再推进，无报告 |
| resume | 202 | resuming | 事件 task_resumed |
| resume（重复） | 202 | resuming | `resumeQueued:true`，未起第二实例 |
| cancel | 200 | cancelled | `completion:"partial"` |
| cancel 后 resume | 409 | cancelled | `RESEARCH_RESUME_CONFLICT` |

## 四、回归

| 套件 | 结果 |
| --- | --- |
| 后端全量 | **1384 用例 / 1383 PASS / 1 SKIP / 0 FAIL** |
| stage37（工作台） | 12/12 |
| stage44（首启） | 11/11 |
| stage38（Agent 工作台） | 3/3 |
| stage35（知识空间） | 8/8 |
| stage45-demo（演示排练） | 6/6 |
| functional | 28/28 |
| edge-cases | 7/7 |
| 发布包扩展（0.42.0） | `stage46-installed-extension.js` 5/5、`stage46p2-report-jump.js` 11/11 |

唯一断言调整：`test-research-service.js` 中“恢复后状态”由 `continuing` 改为 `resuming`，因状态机新增 `pausing/resuming`，属预期语义变化，已在实现计划中说明，不是为过测试而改实现。

## 五、性能对比（真实测量）

| 指标 | 优化前 | 优化后 |
| --- | --- | --- |
| 前端单步状态更新延迟 | 1800ms（轮询间隔） | **843ms**（SSE 桥接后的增量同步） |
| 每 1.8s 轮询数据量 | 约 144KB（列表 66KB + 详情 78KB） | **174 B/次**（增量事件） |
| 单次研究轮询总量 | — | 23.5KB / 135 次 |
| `/research/changes` 空闲 | — | 68B / 0.8–5.5ms |
| 暂停响应 | 无确认（只写状态） | **6ms** + 检查点 |
| 报告自动展示 | 需刷新 | 事件到达后自动渲染 |
| 后端全量测试 | 1383 pass | 1383 pass（未退化） |

## 六、未测 / 限制

- Chrome：未安装 → **NOT TESTED**（Edge 结果不代表 Chrome）。
- Service Worker 被系统回收（非扩展重载）：**NOT TESTED**。
- 真实长任务（>30 分钟）持续暂停/恢复：**NOT TESTED**（避免占用真实模型额度）。
- 并发多任务同时暂停/恢复：**PARTIAL**（单任务链路已真实验证）。
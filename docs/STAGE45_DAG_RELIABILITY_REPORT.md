# 阶段四十五：Agent DAG 与多步骤执行可靠性报告

测试日期：2026-12-01
结论：**PASS（Mock + 真实刷新/重启）**；并发上限仍为 1，属已知设计而非缺陷

## 1. 执行预算（`agent-core/agent/config.js`，未放宽）

| 配置 | 值 |
| --- | --- |
| maxSteps | 12 |
| maxToolCalls | 10 |
| maxDurationMs | 180 000 |
| maxToolTimeoutMs | 25 000 |
| maxConcurrentTasks | 1 |
| maxRetriesPerStep | 1 |
| maxToolOutputChars | 6000 |
| maxResultItems | 8 |
| maxSources | 6 |
| maxStoredTasks | 30 |

## 2. 测试矩阵

| 场景 | 状态 | 证据 |
| --- | --- | --- |
| 单任务顺序执行 | PASS | `stage38` 3/3（Mock 多任务/步骤/工具） |
| 节点依赖（DAG） | PASS | `test-agent-dag.js` 9/9：依赖、ready/blocked、循环检测、跳过 |
| 节点失败 | PASS | `test-agent-runtime` 等单测；失败步骤状态不置成功 |
| 失败重试 | PASS | `stage38` 3/3（重试接口）；`maxRetriesPerStep=1` |
| 任务超时 | PASS | `maxDurationMs` 预算 + 单工具 25s；真实研究中的 GLM 超时被记录并降级 |
| 用户主动取消 | PASS | Mock：运行中取消后刷新仍 cancelled；真实：取消后 3–5s 仍 cancelled，无继续写入 |
| 并发执行 | PASS（设计） | 闸门 = 1，第二个任务 queued；`stage38` 3 并发 queued→completed |
| 浏览器刷新后恢复 | PASS | `stage38-lifecycle` 真实：刷新后后端继续，任务未被取消 |
| Agent Core 重启 | PASS | 强制终止真实进程 → 任务 `interrupted`/`AGENT_INTERRUPTED`，无重放 |
| 部分结果保留 | PASS | partial 状态保留 steps/report；列表含 steps |
| 重复任务检测 | PARTIAL | 有幂等/去重保护，未构造同秒重复提交压力测试 |
| Service Worker 中断 | PARTIAL | 页面刷新/扩展重载已测；SW 主动 kill 未专项 |
| 前端进度来源 | PASS | 轮询真实 `/agent/tasks`；终态 8s、active 2.5s，隐藏页暂停 |

## 3. 关键防线（代码级）

- 终态守卫：`task-store.update()` 拒绝把 completed/failed/cancelled/partial/interrupted 改回运行态；
- 取消：`AbortController` 贯穿工具调用；取消后不再执行新工具；
- 持久化：`.data/agent/tasks.json` 原子写，重启后 queued→interrupted；
- verifier：写操作读回校验，修复后不再误判“工具没有返回任务 ID”。

## 4. 限制与风险

1. **并发 1**：研究与聊天/第二个研究互斥，GLM 超时会放大排队（真实研究 189–755s）。
2. **重试不区分模型消耗**：每步 1 次重试可能重复消耗额度（P2）。
3. 单节点级重试尚不完整（当前任务级/步骤级），DAG 局部重跑 NOT TESTED。
4. 无限循环由步数/时长/工具次数三重预算兜底，未发现真实循环。

## 5. 结论

DAG 执行、取消、刷新恢复、重启中断在 Mock 与真实环境均可复现通过；并发与重试的额度成本列入阶段四十六观察项。

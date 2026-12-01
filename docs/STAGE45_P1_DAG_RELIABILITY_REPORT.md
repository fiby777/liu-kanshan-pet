# 阶段四十五 P1：DAG 可靠性复验

- 日期：2026-12-01
- 结论：**PASS（进程内 DAG 与生命周期）**；跨进程强制终止仍为 **PARTIAL**（任务中断可识别、不可自动续跑）。

## 1. 复验范围与结果

| 项 | 结果 | 证据 |
| --- | --- | --- |
| DAG 依赖解析（depends_on → ready/blocked） | PASS | `agent-core/test/test-agent-dag.js` 9/9 |
| 环检测与非法依赖拒绝 | PASS | 同上 |
| 暂停/继续（running → paused → running） | PASS | `agent-core/test/test-agent-lifecycle.js` 4/4 |
| 取消（abort + 终态稳定，不被旧执行链覆盖） | PASS | 同上；`test-agent-runtime.js` 14/14 |
| 列表保留步骤/工具（刷新后可见） | PASS | 同上 |
| 半开生命周期/超时收敛 | PASS | `agent-core/test/test-half-open-lifecycle.js` 10/10 |
| 任务持久化（重启后 interrupted） | PASS | `agent-core/test/test-agent-store.js` 1/1 |
| 真实浏览器刷新不取消后端任务 | PASS | `tests/browser/stage38-lifecycle.js` 1/1（真实服务） |
| 强制终止服务进程后任务状态 | PARTIAL | 任务转 `interrupted`/`AGENT_INTERRUPTED`，不重放，也不自动续跑 |

合计 DAG 相关单测 **37 项全通过**（9 + 4 + 14 + 10），无跳过。

## 2. 真实刷新复验（本次重跑）

- 场景：真实 Agent 任务在 `planning/waiting_tool` 阶段刷新页面 → 后端继续执行 → 重新打开工作台看到进度。
- 结果：任务未被取消、状态继续推进（`stage38-lifecycle` PASS）。
- 前端轮询：Agent tab 活动态 2.5s、终态 8s，页面隐藏时暂停（`js/knowledge-workspace.js`）。

## 3. 未测 / 限制

- 跨进程“继续执行”：服务被杀后任务标 `interrupted`，**没有**从断点重放（设计如此，避免重复副作用）；恢复需用户重试。
- 单节点重试仍是任务级重试（不单独重跑失败节点）。
- 浏览器刷新只覆盖 Edge；Chrome 未安装 → BLOCKED。
- 服务强制重启的“真实任务”验证在阶段四十五主体已完成（`agent_8c28c635374a478d96` → interrupted），本轮未重复制造。

## 4. 结论

DAG 在进程内可靠：依赖、就绪/阻塞、环检测、暂停/继续/取消、刷新恢复均有测试与真实证据。
剩下的可靠性缺口是“进程级续跑”，属于设计取舍，已明确记录，不伪装为 PASS。

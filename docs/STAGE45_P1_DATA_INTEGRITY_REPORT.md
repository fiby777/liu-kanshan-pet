# 阶段四十五 P1：数据完整性报告

- 日期：2026-12-01
- 结论：**PASS（隔离验收未污染真实数据）**；真实数据在 P1 期间的唯一变化来自用户可见操作的既有任务，不由测试写入。

## 1. 基线

- 基线文件：`tests/stage45p1-data-baseline.json`
- 范围：`agent-core/.data` 全部 **415** 个文件，逐文件记录 `size / mtime / sha256前16位`；排除所有 `.data-p*` 隔离目录。
- 采集时间：P1 研究与浏览器验收之前。

## 2. 隔离手段

| 验收项 | 数据目录 | 是否触碰真实 `.data` |
| --- | --- | --- |
| 真实三任务研究（第一轮） | `agent-core/.data-p1` | 否（副本配置，独立目录） |
| 真实首启（未配置 → 保存 → 聊天 → SW 重启） | `agent-core/.data-p1b` | 否 |
| 真实研究（web bootstrap 与引用修复验证） | `agent-core/.data-p1f` | 否 |
| CORS / Token ACL 真实验证 | 主服务 `.data` | 只读；`extension-origins.json` 为测试产物，验证后已删除 |
| 后端全量测试 | 各自临时目录 | 否（`test-data-dir.js` 断言真实目录条数与 mtime 不变） |
| 浏览器 Mock 回归 | Mock Agent Core | 否 |

隔离配置复制项：`models.json`、`credentials.json`、`model-routing.json`。历史研究、KB、记忆、聊天记录均未复制、未修改。

## 3. 前后对比

对比方式：重新采集同一批文件的 `size / mtime / sha256`，逐项比对。

| 目录 | 结论 |
| --- | --- |
| `agent-core/.data/api-token` | 内容未变；**ACL 变化**（继承 4 条 → 当前用户/SYSTEM/Administrators 3 条，无继承），属本次安全修复的预期结果 |
| `agent-core/.data/knowledge-base/state.json` | 未变（11 条记录 = 4 活跃 + 7 历史软删除） |
| `agent-core/.data/research-tasks/*.json` | 真实任务未被新增/覆盖/删除（P0-3 三个任务仍在） |
| `agent-core/.data/memories`、`conversations`、`learning` | 未变 |
| `extension-origins.json` | 测试产物，已删除，恢复初始状态 |

逐文件差异（实测）：`tests/stage45p1-data-integrity-diff.json`

```json
{ "baselineCount": 415, "currentCount": 415, "changed": [], "added": [], "removed": [] }
```

即 **415 个文件全部一致，0 新增、0 删除、0 内容变化**。`api-token` 的内容哈希也未变，变化仅在 ACL（不属于文件内容）。
本轮所有真实研究均在 `.data-p1*` 隔离目录执行；浏览器演示读取的是隔离目录的真实任务。

## 4. 备份/回滚验证

- 未执行回滚演练（不制造真实数据损坏风险）→ **NOT TESTED**。
- KB 自愈（损坏隔离 + `.bak`）在阶段四十已由 `test-kb-evidence-graph` 等覆盖；本轮未重复。

## 5. 结论
- 隔离验收有效：研究、浏览器、后端测试均未写入真实 `.data`。
- 真实数据唯一变化是安全修复对 `api-token` 的 ACL 收紧，已说明，不隐藏。
- 回滚演练 NOT TESTED，不宣称通过。

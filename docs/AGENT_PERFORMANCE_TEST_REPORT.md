# Agent 性能与生命周期测试报告

日期：2026-11-21  
版本：0.38.1

## 1. 测试结果总览

| 测试 | 类型 | 结果 |
|---|---|---|
| `test-agent-lifecycle.js` | 后端真实 | PASS 4/4 |
| 全后端套件 | 后端真实 | PASS 500/500 |
| `stage38.js` | 浏览器 Mock | PASS 3/3 |
| `stage38-lifecycle.js` | 浏览器 + 真实 Agent Core | PASS 1/1 |
| `stage37` 工作台 | 浏览器 Mock | PASS 8/8 |
| `stage36-learning` | 浏览器 Mock | PASS 5/5 |
| `stage35` | 浏览器 Mock | PASS 5/5 |
| `stage34` | 浏览器 Mock | PASS 3/3 |
| `functional` | 浏览器 Mock | PASS 28/28 |
| `stage20` | 浏览器 Mock | PASS 7/7 |
| `edge-cases` | 浏览器 Edge | PASS 7/7 |
| 真实简单任务创建 | 真实模型/真实后端 | PASS |
| 真实取消 | 真实后端 | PASS |
| 浏览器刷新 | 真实后端 + 浏览器 | PASS |
| 服务强制重启 | 真实后端 | PASS |
| 复杂任务性能前后对比 | 真实模型 | NOT TESTED |
| 模型调用次数对比 | 未插桩 | NOT TESTED |
| Chrome 浏览器 | 环境限制 | NOT TESTED |

## 2. 任务创建修复验证

**修复前失败样例**：`agent_35125ca754994db2aa`
- 学习任务已创建。
- verifier 报“工具没有返回任务 ID”。
- Agent 主任务 `partial`，步骤 5。

**修复后真实样例**：`agent_985d93d3bea44122b7`
- verifier `{ok:true, checked:1, ref:"task_mwq5lhnt_6t47dn"}`。
- 主任务 `completed`，步骤 5。

**快路径真实样例**：`agent_1b6627448a52454cb3`
- 目标“帮我创建一个今日任务：复习线性代数”。
- 步骤 `learning_tasks → final`，共 2 步。
- 状态 `completed`，回复“今日任务已创建：复习线性代数”。
- 时间：创建时间戳至更新时间 1,912 ms；外部轮询观测约 2.22 s。

## 3. 取消验证

| 场景 | 证据 | 结果 |
|---|---|---|
| planning 取消 | `agent_c283...` 返回 cancelled，后续 7 次查询保持 cancelled | PASS |
| running/waiting_tool 取消 | `agent_5f7e...` / `agent_431...` 返回 cancelled，3–5s 后仍 cancelled | PASS |
| UI 取消运行中任务 | `stage38` 取消 `agent_cancel`，刷新后仍显示“已取消” | PASS（Mock） |
| 已完成任务取消 | API 返回终态冲突/保持完成 | PASS（后端逻辑） |
| 重复取消 | 第二次请求保持 cancelled | PASS |
| 取消后刷新 | Mock 工作台仍为 cancelled | PASS |

取消不会回滚已经写入的学习任务；这是明确的安全语义。

## 4. 刷新验证

`tests/browser/stage38-lifecycle.js`：

1. 通过真实 `/agent/run` 创建任务 `agent_...`。
2. 在工作台 Agent tab 看到真实任务与步骤。
3. 浏览器刷新并重新打开工作台。
4. 后端任务状态从 `waiting_tool` 前进到 `verifying`。
5. 任务列表仍在，未被取消。

结果：**PASS**。截图：`tests/browser/shots/38-lifecycle-before-refresh.png`、`38-lifecycle-after-refresh.png`。

## 5. 服务重启验证

- 创建任务后立即强制终止监听 3210 的 Node 进程。
- 重启 Agent Core。
- 查询原任务：`status=interrupted`，`error.code=AGENT_INTERRUPTED`。
- 没有自动重放写操作，没有伪装 completed。

结果：**PASS**。

## 6. 性能对比

| 指标 | 优化前 | 优化后 |
|---|---:|---:|
| 简单任务步骤数 | 5 | 2 |
| 简单任务工具步骤 | 4 | 1 |
| 简单任务耗时 | 2,859 ms（`agent_985…`） | 1,912 ms 时间戳 / 约 2,220 ms 观测 |
| 创建任务后终态 | 可能 `partial` 卡住 | `completed` |
| Agent tab 终态轮询 | 2.5s 持续 | 8s |
| 终态写入竞态 | 可被旧链覆盖 | 终态守卫阻止 |
| 复杂任务耗时 | 未建立基线 | NOT TESTED |
| 模型调用次数 | 未插桩 | NOT TESTED |

说明：优化前数据来自同代码路径、已修复 verifier 但未启用快路径的真实任务，不是编造的全新基线；复杂任务没有同条件前后对比。

## 7. 发现的问题与限制

- `TaskStore.list()` 只返回步骤摘要，不返回步骤参数/结果正文，避免泄露敏感数据。
- 取消运行中的工具时，已完成的写入无法回滚；UI 会明确显示 cancelled，不回滚数据。
- 浏览器刷新不会取消后端任务；但 Service Worker 被浏览器回收是否影响已有 HTTP 任务未单独测试。
- 简单任务仍调用最终模型生成回复，因此不是纯规则 0 模型调用。
- 页面刷新后若后端服务不可用，界面会显示离线/读取失败，不会伪造任务完成。

## 8. 发布验证

- 版本：0.38.1
- 发布：`release/liu-kanshan-2.0-personal-release.zip`
- 大小：以 `release/` 中实际文件为准
- SHA-256：以 `release/SHA256.txt` 为准（避免文档自引用导致哈希变化）
- `stage18` 发布包验收：**6/6 PASS**
- 关键浏览器回归：`stage38` 3/3、`stage37` 8/8、`stage36-learning` 5/5、`functional` 28/28、`edge-cases` 7/7。
- 全量 stage9–36 未在本版本全部重跑；相关未覆盖项按 NOT TESTED 处理。

## 9. 最终结论

- 创建任务后的主任务状态：**PASS**（真实任务 completed，verifier 读回通过）。
- 运行中取消：**PASS**（planning/waiting_tool 真实取消，终态稳定）。
- 浏览器刷新不取消后端任务：**PASS**（真实浏览器等待工具状态刷新后继续）。
- 服务重启：**PASS**（interrupted，不重放写操作）。
- 简单任务提速：**PASS（有限）**（步骤 5→2、工具 4→1、约 2.9s→2.2s；复杂任务未建立基线）。
- 保留原有 Agent 功能：**PASS**（关键回归）。
- 仍需处理：简单写任务最终模型调用、Service Worker 回收场景、复杂任务性能基线。

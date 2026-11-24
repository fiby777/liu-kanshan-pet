# 阶段三十八补充开发：DAG 测试报告

测试时间：2026-11-21  
版本：0.38.2  
范围：DAG 结构、调度、失败阻断、生命周期、持久化、旧任务兼容、前端依赖展示。

## 1. 测试结论

| 类别 | 结果 |
|---|---|
| DAG 单元测试 A–L | PASS（9 个测试，覆盖 12 个场景） |
| Runtime DAG 集成 | PASS（多前置完成、前置失败阻断） |
| 生命周期回归 | PASS（终态守卫、取消、list steps、verifier） |
| 全后端 | **PASS 515/515** |
| 浏览器 stage38 | **PASS 3/3** |
| 发布验收 | **PASS 6/6（stage18）** |
| 真实 DAG 任务 | PASS（2 步，最终步骤依赖学习写入） |
| 真实服务进程重启后的 DAG 恢复 | PARTIAL（Task Store 重载单测 PASS；未做真实进程中断-恢复全链路） |

## 2. 自动测试

### DAG 专项 `test-agent-dag.js`（9/9）

| 用例 | 场景 | 结果 |
|---|---|---|
| A | A→B→C 依次 ready | PASS |
| B | A/B 并行 ready，C 等待汇合 | PASS |
| C | D 等待 A/B/C | PASS |
| D | B 失败，C blocked，不执行 | PASS |
| E/F | 循环、自我依赖执行前拒绝 | PASS |
| G | 暂停不改变 DAG，恢复 ready | PASS |
| H | 取消剩余节点，保留 completed | PASS |
| I | 失败节点重试后后继恢复 ready | PASS |
| J | 持久化重载保留依赖与 blocked | PASS |
| K | 旧任务无 depends_on 时按原顺序单链 | PASS |
| L | completed 不重复调度，摘要带依赖/阻断原因 | PASS |

### Runtime / 生命周期

```text
node --test test-agent-dag.js test-agent-runtime.js test-agent-lifecycle.js
tests 27
pass 27
fail 0
```

其中 `test-agent-runtime` 14/14，新增：

- 多前置依赖全部完成才执行后继；
- 前置失败后继 blocked，不调用工具。

### 全后端

```text
tests/backend-dag-final.log
471 main + 7 knowledge + 4 HTTP + 8 KB + 25 Agent/learning = 515
pass 515, fail 0
```

## 3. 浏览器测试

`tests/browser/stage38.js` **3/3 PASS**：

1. Agent tab 展示多任务、真实 steps、工具、DAG 依赖与 blocked 文本；
2. 暂停/继续/重试调用真实控制接口；
3. 运行中取消并刷新仍为 cancelled。

截图：`38-agent-dag.png` 展示“依赖 step_1 / step_1, step_2”和 completed 状态。

## 4. 真实 Agent 任务

任务 `agent_5d0db118541d47d4b2`：

- 目标：创建一个今日学习任务；
- provider：`agent-glm`；
- status：`completed`；
- 步骤：
  - `learning-task-write` / `learning_tasks` / completed / depends_on `[]`
  - `step-3` / final / completed / depends_on `["learning-task-write"]`
- 说明：最终整理节点确实等待学习写入完成，验证了 runtime 的 DAG 调度而非单纯数组顺序。

## 5. 失败场景覆盖

- 循环/自我/未知/重复依赖：执行前拒绝，不调用任何工具。
- 前置失败：后继保持 blocked，不执行工具。
- 取消：completed 保留，running/未执行 cancelled，无后续调度。
- 旧任务：无依赖时生成保守单链，前一步失败阻断后续。
- completed 节点：重算不会回到 ready，避免重复写。

## 6. 未完成 / 限制

- **服务进程重启后的 DAG 完整恢复未做实跑**：Task Store 重载单测验证依赖/blocked 保留；实际进程重启仍按现有策略把非终态任务标 `interrupted`，不自动重放。
- **单节点重试未实现**：当前 `retry` 创建新任务复制 goal/plan，不是在原任务 DAG 上只重试失败节点。
- **模型显式依赖生成**：Planner 已可保存 `depends_on`，但真实模型计划是否稳定生成依赖未专项统计；无依赖时保守单链。
- **默认并发仍为 1**：多 ready 节点按数组顺序执行，未开放并行。
- 工具写操作幂等仍依赖既有 verifier/业务去重，DAG 只保证不重复调度 completed 节点。
- 「不可达节点」静态检测未实现；当前只校验重复/未知/循环/自依赖。
- `skipped` 状态保留但暂无自动跳过策略。

## 7. 验收状态

- DAG 数据结构、校验、拓扑调度、失败阻断、暂停/恢复/取消、持久化字段、旧任务兼容、前端展示：**PASS**。
- 真实服务重启全链路、单节点重试：**PARTIAL / NOT TESTED**。
- 阶段三十八整体：**PARTIAL**（DAG 已补，但阶段三十六遗留和上述恢复场景未全部完成）。

## 8. 0.38.2 发布

- 发布目录：`release/liu-kanshan-2.0-personal/`
- ZIP 与 SHA-256 以 `release/SHA256.txt` 为准（文档无法安全自引用自身哈希）。
- `stage18` 6/6 PASS；服务启动后 `/health` ok。

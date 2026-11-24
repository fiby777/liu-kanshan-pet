# 阶段三十八补充开发：DAG 实施计划

基线：0.38.1  
目标：在现有 Agent Runtime 上增量加入真正的依赖调度，不重写工具/规划/验证体系。

## 1. 目标与非目标

### 目标

- Step 级稳定依赖 `depends_on`。
- 执行前 DAG Validator。
- ready / blocked / running / completed / failed / cancelled / skipped 状态。
- 前置失败阻断后继。
- 暂停、恢复、取消、重试兼容。
- DAG 持久化与服务重启恢复。
- 旧任务保守顺序兼容。
- 工作台展示真实依赖与阻断原因。

### 非目标

- 不开放默认并行执行。
- 不新增工具或业务能力。
- 不重写 Planner、Task Store、Verifier。
- 不实现图形化流程编辑器。

## 2. 数据结构

```json
{
  "id": "step-3",
  "title": "整理结果",
  "tool": null,
  "args": {},
  "depends_on": ["step-1", "step-2"],
  "status": "blocked",
  "blocked_reason": "step-1:running，step-2:completed"
}
```

- `id` 在单个 plan 内唯一、稳定。
- 依赖使用 step ID，不使用数组下标。
- 一个节点可依赖多个前置。
- 未知依赖、自依赖、重复 ID、循环依赖在**执行前**拒绝。
- 旧数据没有 `depends_on` 时，按数组顺序生成 `a → b → c` 单链；不推断并行。

## 3. Validator

新增 `agent-core/agent/dag.js`：

- `normalizeDependsOn(value)`：字符串化、去空、去重。
- `validateDag(steps)`：
  - `DAG_EMPTY`
  - `DAG_STEP_ID`
  - `DAG_DUPLICATE_ID`
  - `DAG_SELF_DEPENDENCY`
  - `DAG_UNKNOWN_DEPENDENCY`
  - `DAG_CYCLE`（DFS，返回环路径）
- 校验失败时抛 `ToolError`，不执行任何工具，任务进入明确失败状态。

## 4. 兼容与依赖生成

`sequentialDependencies(steps)`：

- 有计划显式依赖：保留；仅当最终整理步骤完全没有依赖且存在工具步骤时，依赖全部工具步骤。
- 旧计划无任何显式依赖：按原数组建立单链：每步依赖前一步。保持旧版“前一步失败即停”的语义，而不是并行化。
- 默认并发 1；调度循环每次只执行第一个 ready。

## 5. 调度算法

Runtime 每轮：

1. `computeDagStates(task.steps)`：
   - 依赖中有 failed/cancelled/skipped/blocked → 当前 blocked；
   - 所有前置 completed → ready；
   - 其他 → blocked，并写 `blocked_reason`。
2. 取第一个 `ready` 执行。
3. 完成后重新计算后继。
4. 无 ready 时结束：根据 completed / blocked / failed 计算任务终态。
5. 工具失败：自身 failed；后继 blocked，不执行；任务 `partial` 或 `failed`（关键写失败优先）。
6. 所有工具步骤完成才允许最终整理节点 ready。

## 6. 生命周期

- **暂停**：不再取新节点；已运行工具按既有策略完成/中止，完成状态保留。
- **恢复**：重新计算 ready，不重复 completed。
- **取消**：`cancelRemainingSteps` 保留 completed；running/未执行 → cancelled；不再调度。
- **重试**：创建新任务沿用原 goal/plan（当前实现不是原任务内单节点重试，属于已知限制）；DAG 关系随 plan 复制。
- **服务重启**：store 将非终态任务标 `interrupted`；已完成步骤和依赖边保留；不自动重放写操作。

## 7. 持久化

`task-store.js` 的 list steps 输出 `depends_on`、`blocked_reason`；任务完整 steps 继续保存在 `.data/agent/tasks.json`。

## 8. API 与前端

- 不新增 API；`GET /agent/tasks/:id`、`GET /agent/tasks` 返回依赖字段。
- `background.js` / `js/agent-api.js` 的 `normalizeAgentTask` 透传 `depends_on/blocked_reason`。
- 工作台 Agent 步骤显示 `ready/blocked/skipped`、依赖列表和阻断原因。
- 不通过前端推断 DAG；只展示服务端状态。

## 9. 修改文件

- 新增：`agent-core/agent/dag.js`、`agent-core/test/test-agent-dag.js`
- 修改：`runtime.js`、`task-store.js`、`background.js`、`js/agent-api.js`、`js/knowledge-workspace.js`、`css/knowledge-workspace.css`、`test-agent-runtime.js`、`package.json`

## 10. 测试映射

| 用例 | 覆盖 |
|---|---|
| A | 简单依赖 |
| B | 并行分支与汇合 |
| C | 多前置 |
| D | 前置失败阻断 |
| E/F | 循环/自依赖 |
| G | 暂停恢复 ready |
| H | 取消剩余 |
| I | 重试恢复 ready |
| J | store 重载保留 DAG |
| K | 旧任务顺序兼容 |
| L | 已完成节点不重复调度 |

另外：Runtime 多前置/失败阻断、stage38 工作台依赖展示、真实 Agent 任务 `agent_5d0db...` 依赖链。

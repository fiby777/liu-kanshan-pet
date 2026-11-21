# 阶段三十八补充开发：DAG 调度审计

审计时间：2026-11-21  
审计基线：0.38.1  
范围：`agent-core/agent/`、`agent-core/server.js`、工作台 Agent 视图与阶段三十八测试。

## 1. 审计范围与文件

- Planner / Runtime：`agent-core/agent/runtime.js`
- 任务持久化：`agent-core/agent/task-store.js`
- 工具执行：`agent-core/agent/tools.js`、`agent-core/agent/config.js`
- 结果验证：`agent-core/agent/verifier.js`
- 意图：`agent-core/agent/intent.js`
- HTTP / API：`agent-core/server.js`、`background.js`、`js/agent-api.js`
- 工作台：`js/knowledge-workspace.js`、`css/knowledge-workspace.css`
- 测试：`agent-core/test/test-agent-*.js`、`tests/browser/stage38.js`

## 2. 修改前的真实数据结构

修改前，Plan/Step 只有：

```text
step.id / title / tool / args / status / summary / error
```

没有 `depends_on`，没有前置步骤声明。任务持久化保存该数组，但没有边关系。

## 3. 修改前的执行链

`runtime.js` 的执行循环是：

```text
for (const step of task.steps) {
  waitWhilePaused();
  if (signal.aborted) ...
  executeStep(step)
}
```

它按数组下标逐个执行，因此：

- 不是依赖图；
- 无法表达“D 等待 A、B、C”；
- 前置失败时没有 blocked 传播；
- 不能检测循环依赖；
- 旧任务只能依赖数组顺序。

## 4. 审计结论

| 能力 | 修改前 | 结论 |
|---|---|---|
| 依赖字段 | 无 | FAIL |
| DAG 校验 | 无 | FAIL |
| 拓扑 ready/blocked | 无 | FAIL |
| 循环检测 | 无 | FAIL |
| 前置失败阻断 | 无 | FAIL |
| DAG 持久化恢复 | 无 | FAIL |
| 旧任务兼容 | 仅数组顺序 | 需保守保留 |
| 暂停/取消/重试 | 已有 | 可复用 |
| 终态守卫 | 已有 | 可复用 |
| 工具权限/验证 | 已有 | 不修改 |

因此，阶段三十八验收中的 DAG 调度为**阻断项**。

## 5. 可复用能力（避免重写）

- `task-store.js` 已具备原子写、终态保护、list、pause/resume。
- Runtime 已有暂停等待、AbortSignal、工具结果、verifier、partial/failed 终态。
- Server 已有 list / cancel / pause / resume / retry。
- 工作台 Agent 视图已有真实步骤、状态和轮询。
- 工具白名单、参数 Schema、写后验证保持原样。

## 6. 兼容约束

1. 旧任务没有 `depends_on`：按原数组顺序建立保守单链，前一步失败则后续不执行。
2. 不得把所有旧任务改成可并行执行。
3. 默认并发保持为 1；本次只做正确 DAG 调度，不开放未受控并行。
4. 不新增 Agent 工具，不修改工具权限。
5. 不重写 Runtime，只增加 DAG 计算层和循环调度。

## 7. 风险

- 旧计划若有隐含独立分支，保守单链会顺序执行；这是安全默认。
- 模型生成的依赖必须经过 Validator；模型无法确定时退化为顺序链。
- 已完成写操作的幂等仍由工具/verifier 保障，DAG 不重复执行 completed 节点。
- 服务重启时进行中节点沿用 `interrupted` 策略，不自动重放写操作。

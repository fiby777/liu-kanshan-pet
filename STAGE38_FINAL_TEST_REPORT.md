# 阶段三十八最终测试报告

测试日期：2026-11-21  
版本：0.38.2  
测试原则：真实浏览器、后端测试、Mock 测试分开记录；未执行项不写成 PASS。

## 1. 执行命令与结果

### 后端全量

```powershell
cd agent-core
npm test
```

结果：**515/515 PASS**

- 471 主测试
- 7 knowledge
- 4 HTTP
- 8 KB
- 25 Agent/Learning/Store/Backup/DAG

说明：第一次全量运行出现 `test-providers.js` 的“GLM 队列”时序失败（468/469）。隔离运行该文件 **36/36 PASS**；随后全量重跑 **500/500 PASS**。该测试与 Agent 生命周期无关，但属于已知时序敏感项。

### 关键专项

```text
node --test test/test-agent-runtime.js       14/14 PASS
node --test test/test-agent-dag.js            9/9  PASS
node --test test/test-agent-lifecycle.js       4/4  PASS
node --test test/test-agent-lifecycle.js      4/4  PASS
node --test test/test-agent-tools.js          8/8  PASS
node --test test/test-agent-intent.js         3/3  PASS
node --test test/test-web-tools.js            3/3  PASS
```

### 浏览器

```text
node tests/browser/stage38.js            3/3 PASS    Mock
node tests/browser/stage38-lifecycle.js  1/1 PASS    真实 Agent Core
node tests/browser/stage37.js            8/8 PASS    Mock
node tests/browser/stage36-learning.js   5/5 PASS    Mock
node tests/browser/functional.js         28/28 PASS
node tests/browser/edge-cases.js         7/7 PASS
node tests/browser/stage18.js            6/6 PASS    发布包
```

真实浏览器生命周期测试 `stage38-lifecycle.js`：
- 真实创建任务；
- 工作台 Agent tab 显示任务；
- 刷新浏览器；
- 后端任务仍存在且继续，未被取消；
- 本次观测状态为 `planning → planning`（仍在执行，未取消）。

## 2. 模块测试统计

| 模块 | 测试数量 | PASS | MOCK PASS | FAIL | NOT TESTED | BLOCKED |
|---|---:|---:|---:|---:|---:|---:|
| Agent Runtime | 12 | 12 | 0 | 0 | 0 | 0 |
| Task Store | 1 | 1 | 0 | 0 | 0 | 0 |
| Task Lifecycle 单测 | 4 | 4 | 0 | 0 | 0 | 0 |
| Tool Registry/工具 | 8 | 8 | 0 | 0 | 0 | 0 |
| Intent | 3 | 3 | 0 | 0 | 0 | 0 |
| Web Search/Fetch | 3 | 3 | 0 | 0 | 0 | 0 |
| DAG 调度 | 0 | 0 | 0 | **FAIL（未实现）** | 0 | 0 |
| 生命周期浏览器 | 4 | 4 | 3 | 0 | 0 | 0 |
| 性能 | 2 | 1 | 0 | 0 | 1 | 0 |
| 阶段三十六学习 | 5 | 5 | 5（UI） | 0 | 0 | 0 |
| 阶段三十七工作台 | 8 | 8 | 8 | 0 | 0 | 0 |
| 安全/Web | 3 | 3 | 0 | 0 | 0 | 0 |
| 全后端 | 500 | 500 | 0 | 0 | 0 | 0 |
| 发布包 stage18 | 6 | 6 | 0 | 0 | 0 | 0 |

## 3. 生命周期专项结果

| 场景 | 结果 | 证据 |
|---|---|---|
| 创建学习任务后主任务结束 | PASS | `agent_1b6627448a52454cb3` completed，2 步 |
| verifier 读回任务 | PASS | `test-agent-lifecycle` 4/4，真实任务 returned ref |
| planning 取消 | PASS | 取消后持续 cancelled |
| waiting_tool 取消 | PASS | 取消后 3–5s 仍 cancelled |
| understanding 取消 | NOT TESTED | 当前主链未实际进入 understanding |
| verifying 取消 | NOT TESTED | 未构造稳定时序 |
| 已完成任务取消冲突 | NOT TESTED | 未单独复现终态冲突 |
| 浏览器刷新不取消任务 | PASS | 真实 `stage38-lifecycle` |
| 刷新后工作台恢复任务 | PASS | 任务列表仍展示 |
| 服务重启标记 interrupted | PASS | `agent_71cc7181ef1944ad99` → interrupted |
| 终态不可被旧链覆盖 | PASS | `test-agent-lifecycle` |
| Agent tab 取消后刷新保持 | PASS | stage38 3/3（Mock） |

## 4. 性能结果

| 指标 | 优化前 | 优化后 |
|---|---:|---:|
| 简单任务步骤 | 5 | 2 |
| 简单任务工具步骤 | 4 | 1 |
| 简单任务耗时 | 2,859 ms | 1,671–2,220 ms |
| 创建后主任务终态 | 可能 partial | completed |
| Agent tab 终态轮询 | 2.5s | 8s |
| 复杂任务耗时 | 未建立基线 | NOT TESTED |
| 模型调用次数 | 未插桩 | NOT TESTED |
| 取消生效精确耗时 | 未记录 | NOT TESTED |

## 5. 真实与 Mock 边界

真实：
- 真实 Agent Core `/health`、`/agent/run`、`/agent/tasks`、取消、浏览器刷新、服务重启。
- 真实 GLM 简单任务响应（含模型调用）。
- 真实 Web Search 之前已验证；本轮未重复调用外部搜索。

Mock：
- `stage38` 的暂停/继续/重试/取消 UI；
- `stage37` 工作台；
- `stage36-learning` 学习记录 UI；
- `functional` 的模型回复。

## 6. DAG 专项结论

**未通过。** 项目当前没有 DAG 执行器、依赖字段、拓扑排序、ready/blocked 状态、循环检测或 DAG 测试。Runtime 只顺序遍历 `task.steps`。这是阶段三十八验收的阻断项。

## 7. 最终结论

- 生命周期三项核心问题（卡 understanding、无法取消、刷新任务停止）已修复并通过真实测试。
- Agent Runtime 基础执行、持久化、终态保护、取消和刷新恢复可用。
- DAG 调度未实现，阶段三十六仍有 PARTIAL/NOT TESTED/BLOCKED。
- 不能将 0.38.1 视为阶段三十八完整 PASS，也不能进入阶段三十九。


## 附录：0.38.2 DAG 补充

- `test-agent-dag` 9/9（A–L）、runtime 14/14、lifecycle 4/4，共 27/27 PASS。
- 全后端 515/515 PASS（471 主 + 7 knowledge + 4 HTTP + 8 KB + 25 Agent/learning）。
- stage38 **3/3 PASS**，工作台展示依赖/blocked；截图 `38-agent-dag.png`。
- 真实任务 `agent_5d0db118541d47d4b2`：2 步，最终步骤依赖 `learning-task-write`，completed。
- 真实进程重启后的 DAG 全链路恢复 PARTIAL；Task Store 重载 PASS。
- 阶段整体仍 PARTIAL，不进入阶段三十九。

# Stage 41 测试报告（第四～六阶段）

执行时间：2026-11-30（当地时间）。工作区：`main`，HEAD `71adba0`，未提交改动保留，全程无 Git 写操作。

## 1. 后端

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 全量后端 | `cd agent-core && npm test > ../tests/backend-stage41-s4s6.log` | **1337/1337 PASS**，0 fail |

新增并注册到 `agent-core/package.json`：

- `test/test-citation-layers.js` — 8/8
- `test/test-quota-replacement.js` — 4/4
- `test/test-fault-injection-e2e.js` — 6/6

关联回归（本轮复跑）：`test-source-acquisition` 21/21、`test-adaptive-source-routing` 19/19、`test-report-trace` 与 `test-evidence-coverage` 合计 47/47。

## 2. 浏览器（Edge headless + CDP + Mock Agent Core）

| 套件 | 结果 |
| --- | --- |
| `tests/browser/stage37.js`（含新增引用许可断言） | 8/8 |
| `tests/browser/stage35.js` | 8/8 |
| `tests/browser/stage38.js` | 3/3 |
| `tests/browser/stage38-lifecycle.js`（真实 Agent Core） | PASS |

截图：`tests/browser/shots/37-workspace-citation-policy.png`。

## 3. 真实 GLM 单次探针

`agent-core/scripts/p1-7-c-p16-provider-probe.mjs`（一次低成本请求）：

- 直连：`finishReason="stop"`、`finishReasonAvailable=true`、647ms；
- 知识分析：`finish_reason="stop"`、`available=true`、`retry_count=0`、`invalid_response_kind=null`、`selected_model_id="glm"`；
- 未记录 Key、请求头与正文。

## 4. 数据完整性

| 项 | 期望 | 实测 |
| --- | --- | --- |
| 历史任务数量 | 68 | 68 |
| 历史任务聚合哈希 | `ecc41916e59cddcd5def3bced89a7d02` | 一致 |
| 历史任务最新 mtime | 2026-11-28T13:57:05 | 未变化 |
| KB SHA | `a62038dea2f42fb95c1d7445512e98cb` | 一致 |
| KB schema | v1 / 11 资产 / 2 关系 | 一致 |

## 5. 结论口径

- 单元与集成：PASS；
- Mock / 故障注入：**MOCK PASS**（真实 Provider 解析 + 假 fetch）；
- 真实模型：1 次探针 PASS；
- 真实 429 / 欠费 / SW 断连 / 跨进程冷却：**NOT TESTED**；
- 真实研究任务层面的配额替换与新来源增量：**NOT TESTED**（本轮未新建真实任务）。
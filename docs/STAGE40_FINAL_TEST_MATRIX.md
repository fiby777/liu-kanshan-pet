# Stage 40 最终测试矩阵（Final Test Matrix）

- 测试日期：2026-11-30
- 基线：`main` / HEAD `2c6ed6b`
- 说明：本表只记录**本轮实际执行**的结果；历史报告中的数字不直接引用。Mock 测试一律标 `MOCK PASS`，不得当作真实服务验证。

## 1. 全量后端

| 套件 | 结果 | 类型 | 日志 |
| --- | --- | --- | --- |
| 主套件（`test/*.js` 两批） | **1071/1071 PASS** | Unit / Integration / Mock | `tests/backend-stage40-final2.log` |
| knowledge | 7/7 PASS | Integration | 同上 |
| knowledge-server | 4/4 PASS | 本地 HTTP | 同上 |
| KB | 182/182 PASS | Unit / Integration | 同上 |
| learning / agent | 25/25 PASS | Unit / Mock | 同上 |
| **合计** | **1289/1289 PASS** | — | EXIT=0 |

修复前基线为 1284/1284（`tests/backend-stage40-final.log`），本轮新增 `test/test-chat-cooldown-path.js`（5 例）后为 1289。

## 2. 冷却与许可生命周期

| 套件 | 结果 | 类型 |
| --- | --- | --- |
| `test-provider-cooldown.js` | 12/12 PASS | Unit |
| `test-half-open-lifecycle.js` | 10/10 PASS | Unit |
| `test-half-open-races.js` | 8/8 MOCK PASS | Mock 并发 |
| `test-cooldown-concurrency.js` | 8/8 MOCK PASS | Mock 并发 |
| `test-cooldown-registry-isolation.js` | 10/10 PASS | Unit |
| `test-provider-permit-release.js` | 10/10 PASS | Mock（Manager / chat / summary 三层） |
| `test-service-concurrency.js` | 3/3 PASS | 本地 HTTP 集成 |
| `test-chat-cooldown-path.js` | 5/5 PASS | Unit / Mock（本轮新增） |

## 3. 取消、重试与降级

| 套件 | 结果 | 类型 |
| --- | --- | --- |
| `test-chat-cancel-semantics.js` | 5/5 PASS | Mock |
| `test-cancel-chain.js` | 7/7 PASS | Mock |
| `test-model-retry.js` | 15/15 PASS | Mock |
| `test-response-diagnostics.js` | 15/15 PASS | Unit |
| `test-knowledge-diagnostics.js` | 8/8 PASS | Mock（真实 ModelManager + 假 Provider） |
| `test-retry-policy.js` | 10/10 PASS | Unit |
| `test-fallback-cooldown.js` | 9/9 PASS | Unit |
| `test-fallback-consistency.js` | 8/8 PASS | Mock |
| `test-provider-recovery.js` | 8/8 MOCK PASS | Mock |
| `test-summary-cooldown.js` | 6/6 PASS | Mock |

## 4. Provider 元数据与错误分类

| 套件 | 结果 | 类型 |
| --- | --- | --- |
| `test-provider-metadata.js` | 8/8 PASS | Unit |
| `test-glm-error-classification.js` | 12/12 PASS | Unit |
| `test-error-diagnostics.js` | 12/12 PASS | Unit |
| `test-diagnostic-chain.js` | 9/9 PASS | Mock |
| `test-retry-after.js` | 23/23 PASS | Unit |
| `test-rate-wait.js` | 7/7 PASS | Unit |

真实 GLM（一次低成本请求，`tests/stage40-final-provider.json`）：

| 项 | 实测 |
| --- | --- |
| provider / HTTP | `glm` / 200 |
| `finishReason` | `"stop"`（`finishReasonAvailable: true`） |
| 直连耗时 | 1306 ms |
| 知识分析 `finish_reason` / `retry_count` / `attempts` | `stop` / 0 / 1 |
| 真实知乎 | **NOT TESTED** |
| 真实 429 / 欠费 | **NOT TESTED** |

## 5. 研究工程质量（Stage 40 核心能力）

| 套件 | 结果 | 类型 |
| --- | --- | --- |
| `test-evidence-verify.js` | 17/17 PASS | Unit |
| `test-citation-verification.js` | 12/12 PASS | Unit |
| `test-citation-gate.js` | 34/34 PASS | Unit |
| `test-evidence-binding.js` | 15/15 PASS | Unit |
| `test-evidence-coverage.js` | 24/24 PASS | Unit |
| `test-source-identity.js` / `-schema` / `-evidence` / `-kb` | 30/30、6/6、6/6、5/5 PASS | Unit |
| `test-deep-link.js` | 34/34 PASS | Unit |
| `test-source-quality.js` | 5/5 PASS | Unit |
| `test-conflict-detection.js` | 17/17 PASS | Unit |
| `test-conflict-positive-fixture.js` | 4/4 PASS | Unit（7 条人工标注正/负样本，小样本） |
| `test-relation-provenance.js` | 12/12 PASS | Unit |
| `test-quality-v2.js` | 15/15 PASS | Unit |
| `test-report-integrity.js` | 24/24 PASS | Unit |
| `test-report-trace.js` / `test-claim-trace` 相关 | 通过（包含在上表主套件） | Unit |
| `test-query-dedup.js` | 12/12 PASS | Unit |
| `test-adaptive-v2.js` | 27/27 PASS | Unit |
| `test-source-acquisition.js` | 21/21 PASS | Unit |
| `test-kb-evidence-graph.js` / `test-kb-cross-report.js` | 28/28、通过（主套件） | Unit / Integration |

研究质量整体判定：

- 机制层：**PASS**（引用闸门、逐字验证、来源身份、绑定、冲突分类均有测试覆盖）
- 真实样本质量：**PARTIAL**（P1.7-A 基线：一手来源 24/414 = 5.8%，引用 verified 76/193 = 39.4%，自适应正向效果 0/14）
- 大图谱、跨语言改写、真实知乎全链路：**NOT TESTED**

## 6. Stage 35 / 37 / 38 回归

| 套件 | 结果 | 类型 | 日志 |
| --- | --- | --- | --- |
| `tests/browser/stage35.js` | **8/8 PASS** | 浏览器（Mock Agent Core） | `tests/browser/result-stage35-final.log` |
| `tests/browser/stage37.js` | **8/8 PASS** | 浏览器（Mock Agent Core） | `tests/browser/result-stage37-final.log` |
| `tests/browser/stage38.js` | **3/3 PASS** | 浏览器（Mock Agent Core） | `tests/browser/result-stage38-final.log` |
| `tests/browser/stage38-lifecycle.js` | **PASS**（真实服务） | 浏览器 + 真实 Agent Core | `tests/browser/result-stage38-lifecycle-final.log` |

DAG 调度能力由后端套件覆盖（包含在主套件 1071 内）：

| 项 | 结果 |
| --- | --- |
| `test-agent-dag.js`（依赖、ready/blocked、循环检测） | PASS |
| `test-agent-lifecycle.js`（终态守卫、取消、列表步骤、verifier） | PASS |
| `test-research-executor.js`（含 DAG 执行与中断恢复路径） | PASS |
| 失败依赖阻断 / 取消后终态稳定 | 浏览器 `stage38` 与后端用例共同覆盖，PASS |

## 7. NOT TESTED 清单（不计入 PASS）

| 项 | 原因 |
| --- | --- |
| 真实 429 自动恢复 | 不制造真实限流 |
| 真实额度不足恢复 | 不制造欠费 |
| 浏览器 Service Worker 断连 | 无可靠复现环境 |
| 前端断连与主动取消的精确区分 | 现有协议无法区分，保持 `CANCELLED` |
| 跨进程共享冷却 | 单进程部署，未设计 IPC |
| 真实知乎端到端 | 避免无谓认证与额度消耗 |
| 大图谱（数千节点）渲染 | 无真实数据 |
| 移动端 / Chrome 实际安装 | 仅 Edge headless 验证 |

## 8. 结论

- 失败用例：**0**
- 关键回归：全绿
- 真实模型：一次真实 GLM 请求 PASS
- 质量缺口：P1.5 研究质量为 PARTIAL，不阻断运行安全

汇总见 `docs/STAGE40_FINAL_ACCEPTANCE_AUDIT.md` 与 `docs/STAGE40_STAGE41_READINESS_REPORT.md`。
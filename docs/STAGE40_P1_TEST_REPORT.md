# 阶段四十 P1 测试报告

> 范围：P1-1 跨来源研究质量、P1-2 多观点分析增强、P1-3 研究报告质量、P1-4 自适应研究优化、P1-5 知识图谱质量增强，以及 P1 第七阶段的集成与回归。
> 结论：后端 **778/778 PASS**，浏览器回归全部 PASS（两处环境性失败已隔离复跑），三例真实研究完成（技术 / 争议 / 产品），**整体 PARTIAL**：能力全部落地且有真实数据，但真实来源结构仍偏向知乎，Web 一手来源与“新增来源→质量提升”的轮次尚未稳定出现。

测试时间：2026-11-27（Asia/Shanghai）
运行环境：Windows + Node.js 20+，Agent Core 本地 3210，真实 GLM-4-Flash + 知乎搜索 + Bing Web 搜索。

---

## 一、测试分类与统计

| 类别 | 范围 | 结果 | 依据 |
| --- | --- | --- | --- |
| 单元测试（纯函数） | source-quality / arguments / claim-trace / report-sections / adaptive / graph-links / web-search-relevance | PASS | 各测试文件内计数，见下表 |
| 服务级集成 | KB 沉淀、证据图谱、跨报告关联、学习任务、research executor | PASS | `tests/backend-p1-final.log` |
| 浏览器 UI（Mock Agent Core） | functional、stage9–38、edge-cases | PASS（2 项环境性失败隔离复跑后 PASS） | 逐套输出 |
| 真实检索（无模型） | Bing `webSearch` / `fetchPublicPage` | PASS | P0-3 阶段记录 + P1 期间复用 |
| 真实模型（GLM-4-Flash） | 三例真实研究 + 真实 Agent 任务 | PASS（成功返回），但存在 `analysis_failed` | `tests/p1-final-*.json` |
| 真实研究任务 | tech / debate / product | PARTIAL（均 completed/partial） | 同上 |
| 浏览器真实后端 | stage37-real、stage38-lifecycle | PASS | `result-stage38-lifecycle.json` |

---

## 二、后端测试

命令：`cd agent-core && npm test`，日志 `tests/backend-p1-final.log`。

| 测试组 | 数量 | 结果 |
| --- | --- | --- |
| 主服务 / 模型 / 记忆 / Agent / 工具 / 研究（含 P1 新增） | 573 | PASS |
| knowledge（knowledge engine） | 7 | PASS |
| knowledge-server | 4 | PASS |
| KB（kb-service / kb-server / evidence-graph / cross-report / claim-trace） | 169 | PASS |
| learning / agent-lifecycle | 25 | PASS |
| **合计** | **778** | **PASS / 0 FAIL** |

P1 期间新增或扩展的测试文件：

| 文件 | 覆盖 | 数量 |
| --- | --- | --- |
| `test/test-source-quality.js` | 来源类型、七维评分、独立性、覆盖度、缺口 | 27 |
| `test/test-arguments.js` | claimId、论据抽取、风险、证据强度、冲突解释、关系细化 | 34 |
| `test/test-report-trace.js` | 结论→证据追溯、14 章节、质量 V3、partial 原因、质量等级封顶 | 23 |
| `test/test-adaptive-v2.js` | 10 类缺口、规划/去重、11 类停止、决策、账本 | 27 |
| `test/test-kb-cross-report.js` | 跨报告关联、去重分级、时效、幂等、历史只读 | 19 |
| `test/test-web-search-relevance.js` | 查询相关性闸门 | 4 |
| `test/test-evidence-verify.js` | 统一验证算法（P0 收尾，P1 复用） | 16 |
| `test/test-research-executor.js` | 执行器：初始 Web、取消、截断、逐字闸门、检索回退 | 23 |

---

## 三、浏览器回归

| 套件 | 结果 |
| --- | --- |
| functional | 28/28 PASS |
| stage9 / 10 / 11 / 12 / 13 / 13-semantic | 16 / 9 / 10 / 8 / 6 / 6 PASS |
| stage14 / 15 / 16 / 17 / 17-chat | 9 / 7 / 11 / 10 / 8 PASS |
| stage19 / 20 / 21 / 23 / 24 / 25 / 26 / 27 / 28 / 29 | 8 / 7 / 6 / 8 / 4 / 5 / 7 / 8 / 7 / 3 PASS |
| stage30 / 32 / 33 / 34 | 7 / 4 / 4 / 3 PASS |
| stage35 | 8/8 PASS（含跨报告关系、时效标记、证据链） |
| stage36 / stage36-learning | 8 / 5 PASS |
| stage37 | 8/8 PASS（含质量 V3、追溯、轮次账本、来源评估） |
| stage38 / stage38-lifecycle | 3 / 1 PASS |
| edge-cases | 7/7 PASS |

说明（如实记录）：

1. 批量顺序执行时 `stage35` 曾出现 `PASS=4 FAIL=4`，单独复跑 **8/8 PASS**。原因是上一套测试的 Mock 仍占用 3210，属于测试环境串行问题，不是功能回归。
2. `stage38-lifecycle` 在批量执行时因 3210 无真实 Agent Core 报 `ECONNREFUSED`；启动真实服务后复跑 **PASS**（`planning → waiting_tool`，刷新未取消任务，`result-stage38-lifecycle.json` 已落盘）。该脚本跑完 PASS 后关闭浏览器偶发挂起，已手动终止进程，不影响断言结果。
3. `stage31` 没有独立浏览器文件（Persona 由后端测试覆盖）。

---

## 四、三例真实研究

脚本：`agent-core/scripts/p1-final-real.mjs <label> "<goal>" [maxSources]`；原始数据 `tests/p1-final-tech.json`、`p1-final-debate.json`、`p1-final-product.json`。

### 4.1 技术研究 tech

- 主题：`AI Agent 的主要技术架构及其局限性`
- 耗时 517s，toolCalls 18，`completed / partial`
- 来源 5：知乎 4 + Web 1；类型 community 4 / unknown 1；内容 PARTIAL_TEXT 4 / SUMMARY_ONLY 1
- 来源覆盖度 62，缺必需类型 documentation、official
- 分析 5 中 4 成功、1 失败（`当前没有可用模型`）
- 观点 11，关系 55，论据 8，风险 0，冲突 0
- 证据 5（verified 4 / unverified 1）；引用 checked 5 / verified 4 / content_unavailable 1
- 追溯 10：supported 4 / partial 1 / unverifiable 5
- 章节 13/14（缺 unsolved）；V2 58；V3 **68 moderate**（完整 59 / 证据 68 / 深度 94 / 覆盖 58）
- 自适应 1 轮：newSources 0、quality 74→74、边际收益 0、停止 `no_new_value`
- partial 原因：`source_partial`(medium)、`analysis_failed`(high)

### 4.2 争议性议题 debate

- 主题：`AI 会取代人类工作，还是创造新的工作机会？`
- 耗时 808s，toolCalls 38，`completed / partial`
- 来源 5 全部知乎；类型 user_experience 4 / community 1；PARTIAL_TEXT 5
- 来源覆盖度 49，缺 documentation、official
- 分析 5 中 4 成功、1 失败（`模型输出未能解析为结构化分析`）
- 观点 9，关系 36，论据 5，风险 0，冲突 0
- 证据 2（verified 0）；引用 checked 5 / verified **0** / missing_excerpt 5
- 追溯 2：partial 2（无 supported）
- V2 18；V3 **52 low**（完整 41 / 证据 44 / 深度 100）
- 自适应 1 轮 `no_new_value`
- partial 原因：`source_partial`(medium)、`analysis_failed`(high)

### 4.3 产品研究 product

- 主题：`比较 iPhone 16 与华为 Mate 70 的官方参数、独立评测与用户体验差异`
- 耗时 1125s，toolCalls 19，`completed / partial`
- 来源 6：知乎 4 + Web 2；类型 official 1 / user_experience 3 / community 1 / unknown 1；FULL_TEXT 2 / PARTIAL_TEXT 4
- 来源覆盖度 100
- 分析 6 中 4 成功、2 失败（`当前没有可用模型`）
- 观点 28，关系 60，论据 15，风险 3（全部 suspected），冲突 1
- 证据 6（verified 4）；引用 checked 6 / verified 4 / excerpt_mismatch 2
- 追溯 13：supported 4 / partial 2 / unverifiable 7
- V2 72；V3 计算值 84 high → **按新规则封顶为 moderate**
- 自适应 1 轮 `no_new_value`
- partial 原因：`source_partial`(medium)、`analysis_failed`(high)

### 4.4 由真实数据触发的修复

| 问题 | 现象 | 修复 | 验证 |
| --- | --- | --- | --- |
| 质量等级虚高 | product 任务 6 来源中 2 篇分析失败，仍显示 `high` | `capQualityGrade()`：`partialReasons.highestSeverity === "high"` 时 `high → moderate`，只降不升、不改子指标分数、追加 warning | `test-report-trace` 23/23；只读重放 `research_7c2e6be7d25c4f6f8940fb28` 得 `moderate` |

> 该重放只计算新等级，未改写历史任务文件（`report.quality.v3.grade` 仍为历史值），符合“历史数据不覆盖”的约束。

---

## 五、P0 成果复验

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 引用层与证据层使用同一权威验证结果 | PASS | `research_aa792b9471b04bd9b4375fc5` 只读重验，`consistencyAllOk=true` |
| 同一 evidenceId 唯一验证状态 | PASS | 隔离 KB 6 节点状态与报告一致，`kb.allConsistent=true` |
| `missing_excerpt` 不被判定 verified | PASS | debate 案例：5 条引用全 missing_excerpt，0 verified |
| `excerpt_mismatch` 不被判定 verified | PASS | product 案例：2 条 excerpt_mismatch，未计入 verified |
| 历史数据不被旧字段覆盖 | PASS | 重放前后原文件 sha256 不变；历史报告无 v3 时不回填 |
| KB Schema 仍为 v2 | PASS | `KB_SCHEMA_VERSION=2`，本阶段未升级 |

---

## 六、Mock 与真实测试分离

| 项目 | 类型 | 说明 |
| --- | --- | --- |
| `test/*.js` | 单元/服务级，无外部网络 | 真实 Node 运行时，非 Mock 数据 |
| `tests/browser/stage*.js` | 浏览器 UI + Mock Agent Core | 不调用真实模型、不访问真实知乎 |
| `stage37-real` / `stage38-lifecycle` | 浏览器 + 真实 Agent Core | 使用真实本地服务（GLM 可用时真实调用） |
| `p1-final-*.json` | 真实搜索 + 真实 GLM | 三例研究；网络与额度均真实 |
| `p1-5-real-check.mjs` | 真实 KB 数据副本 | 不在线上写入 |

不存在“Mock PASS 记为真实 PASS”的情况；本报告中所有 mock 结论均标注为浏览器 Mock。

---

## 七、成本与耗时（真实测量）

| 案例 | 总耗时 | 工具调用 | 来源 | 分析成功/总数 | 自适应轮次 |
| --- | --- | --- | --- | --- | --- |
| tech | 517s | 18 | 5 | 4/5 | 1 |
| debate | 808s | 38 | 5 | 4/5 | 1 |
| product | 1125s | 19 | 6 | 4/6 | 1 |

- 真实 Token 用量：现有 GLM Provider 未返回可用 `usage`，记为 **unavailable**，未用字符数冒充。
- 关于“模型调用次数”：任务记录仅统计工具调用与来源分析，未单独累计模型 HTTP 次数，本报告不虚构该数字。

---

## 八、NOT TESTED / BLOCKED

| 项 | 状态 | 原因 |
| --- | --- | --- |
| 真实“新增独立来源 → 质量提升”的轮次 | NOT TESTED | 三例真实研究均在首轮后 `no_new_value`，第 2 轮没有新增来源 |
| 真实“观点冲突驱动下一轮搜索” | NOT TESTED | 仅 product 出现 1 条冲突，未触发针对性轮次 |
| 真实“共同证据 → verified 跨报告关系” | NOT TESTED | 线上 KB 仅 2 份报告，无共享 evidenceId |
| 真实“对立观点 → contradicts 跨报告关系” | NOT TESTED | 同上 |
| 真实沉淀 `near` 去重合并 | NOT TESTED | 真实任务未产生近似重复来源 |
| Web 一手官方来源（documentation/official）稳定进入 | BLOCKED | 知乎结果先占满来源配额，Web 补充依赖 Bing，三例中仅 product 拿到 2 条 Web |
| 真实 Token 用量 | NOT TESTED | Provider 未返回 usage |
| 0.40 安装包重建 | 未执行（按约束） | 用户明确不重建 |

---

## 九、复现命令

```bash
# 后端
cd agent-core && npm test

# 三例真实研究（需要真实网络与 GLM 配置）
cd agent-core
node scripts/p1-final-real.mjs tech "AI Agent 的主要技术架构及其局限性" 5
node scripts/p1-final-real.mjs debate "AI 会取代人类工作，还是创造新的工作机会？" 5
node scripts/p1-final-real.mjs product "比较 iPhone 16 与华为 Mate 70 的官方参数、独立评测与用户体验差异" 6

# 引用一致性只读复验
node scripts/stage40-reverify.mjs research_aa792b9471b04bd9b4375fc5

# P1-5 跨报告关联只读冒烟
node scripts/p1-5-real-check.mjs

# 浏览器回归（需先释放 3210；stage38-lifecycle 需真实 Agent Core）
node tests/browser/functional.js
node tests/browser/stage35.js
node tests/browser/stage37.js
```
# 阶段四十实现审计：通用知识探索引擎

> 结论先行：阶段四十的主链路“搜索 → 逐篇分析 → 观点/缺口/证据 → 自适应补充 → 正式报告 → 工作台展示”是真实存在的；但“结论—证据—原文”的可信度尚未达到可靠研究系统的水平。核心风险不是功能缺失，而是**验证语义过于宽松**和**质量分解释不清**。

## 1. 审计范围与方法

- 代码：`agent-core/agent`、`agent-core/research`、`agent-core/exploration`、`agent-core/knowledge`、`agent-core/kb`、`agent-core/zhihu`、`agent-core/web`、`js/knowledge-workspace.js`。
- 文档：7 份 `STAGE40_*`、`docs/AI_ARCHITECTURE.md`、阶段 38 DAG/Agent 文档、阶段 39 版本/迁移文档。
- 测试：本轮重跑后端 `npm test`；浏览器与真实 UI 采用已有记录，未在本轮重跑。
- 状态定义：PASS=有代码+实际测试证据；PARTIAL=部分实现/部分验证；FAIL=有证据失败；NOT TESTED=未执行；BLOCKED=环境/权限/数据限制。

## 2. 功能证据表

| # | 功能 | 实际实现位置 | 测试/运行证据 | 状态 | 问题 |
| ---: | --- | --- | --- | --- | --- |
| 1 | Agent Runtime | `agent-core/agent/runtime.js` | `test-agent-runtime` 14/14；stage38 3/3；真实研究/Agent 任务 | PASS | 复杂任务的 12 步/10 工具/180s 上限仍可能截断 |
| 2 | Planner | `runtime.js` 的 `makePlan/ensureCriticalSteps`；`intent.js` | `test-agent-runtime` 含计划/DAG | PARTIAL | 复杂语义仍依赖关键词分类；无槽位置信度/多轮澄清 |
| 3 | Task Scheduler | `task-store.js`、`runtime.js` 并发闸门 | lifecycle 4/4；刷新/重启验证记录 | PASS | 默认并发 1；长队列没有公平性/优先级策略 |
| 4 | DAG 调度 | `agent-core/agent/dag.js`；`runtime.js` while ready 循环 | `test-agent-dag` 9/9；runtime 14/14；真实任务 `agent_5d0...` 依赖字段 | PASS | 真实进程重启恢复为 PARTIAL；不可达节点自动 skipped 未实现 |
| 5 | Tool Registry | `agent-core/agent/tools.js`、`config.js` | `test-agent-tools` 8/8；31 工具 | PASS | 缺少每个工具的统一输出 Schema/能力版本 |
| 6 | Tool Executor | `runtime.js` + `tools.js` | 工具单测、真实知乎/Web/学习调用 | PASS | 失败分类/重试策略仍以步骤级为主 |
| 7 | 知乎搜索 | `agent-core/zhihu/cli.js`、`service.js` | 真实 3 条搜索 PARTIAL_TEXT；Demo 6 来源全 PARTIAL | PARTIAL | 官方搜索只有部分正文；CLI 无 URL 全文端点 |
| 8 | 全网搜索/抓取 | `agent-core/web/search.js`、`fetch.js` | Bing 3 条实测；SSRF/重定向防护代码 | PARTIAL | 没有搜索引擎质量评测；抓取受页面限制；未在本轮重新实测 |
| 9 | 多观点分析 | `exploration/viewpoints.js`、`relations.js`、`schema.js` | 8/8 单测；真实 4 观点/6 关系；UI 展示 | PARTIAL | 关系是 scope/premise/bigram 规则，不是逻辑蕴含；观点由单次模型分析生成 |
| 10 | 自适应探索 | `exploration/adaptive.js`、`research/executor.js` | 单测 8/8、executor 12/12；真实 2 轮 | PARTIAL | 补充搜索只用 `zhihu_search`，不跨 Web；规则化 gap；真实模型失败会降低覆盖 |
| 11 | 证据链/来源追踪 | `exploration/evidence.js`、`executor.validateReportCitations` | 真实 4 证据/6 引用“verified”，但 6 条 excerpt 实为空 | PARTIAL | 空 excerpt 被当作 verified；KB 未存 source/evidence 节点 |
| 12 | 研究质量评估 | `executor.qualityOf`；UI quality | 真实任务 score 66、fullTextRate 0、citationRate 100 | PARTIAL | 分数是启发式，不是校准概率；0 全文仍 66；完成度/可信度混在一起 |
| 13 | 知识图谱 | `kb/schema.js`、`kb/service.js`、UI 图谱 | KB 7/7；关系/图谱测试；真实沉淀 | PARTIAL | 12 类资产/12 类关系存在，但 claim→evidence→source 图不完整 |
| 14 | 研究报告生成 | `knowledge/research-report.js`、`engine.generateResearchReport`、`executor.executeReport` | knowledge 7/7；真实 13 节报告；本地 fallback | PASS | 引用验证有“空摘录”漏洞；报告质量受来源正文限制 |
| 15 | Model Router | `agent-core/models/*`、`fallback.js` | `/chat` GLM→知乎→本地历史测试；Agent 默认只注册 GLM | PARTIAL | Agent 不使用知乎直答；不同入口的调度策略不统一 |
| 16 | Context Manager | `agent-core/context/*` | 阶段二十四 50 轮真实测试记录；后端测试 | PASS | token 为估算；本轮未重跑长对话 |
| 17 | 前端研究工作台 | `js/knowledge-workspace.js` | stage37 8/8；stage37-real 1/1；真实报告 UI | PASS | 研究缺口/轮次已显示，但信息密度高 |
| 18 | 任务状态/取消 | Runtime + 工作台 + content | stage38 3/3；lifecycle 4/4；刷新/重启记录 | PASS | 取消不回滚已完成写入；单节点重试未实现 |
| 19 | 预算/停止条件 | `config.js`、`ADAPTIVE_LIMITS`、executor 预算 | executor 12/12 | PASS | 复杂研究仍可能被总时长/步数截断 |
| 20 | 搜索结果真实性区分 | `contentStatus`、source availability、UI 徽章 | Demo 全 PARTIAL；真实 report 标注 | PARTIAL | 只区分全文/部分/摘要；没有“模型生成内容”的独立来源类型 |

## 3. 关键代码证据

### 3.1 DAG 是真调度，不只是“排序”

- `agent-core/agent/dag.js` 的 `validateDag` 检查空计划、重复 ID、缺 ID、自依赖、未知依赖和 DFS 循环。
- `computeDagStates` 按前置完成/失败计算 ready/blocked；`runtime.js` 的 while 循环每次调用 `computeDagStates`，只执行 ready 节点，失败后后继 blocked。
- 测试：`test-agent-dag.js` 9/9、`test-agent-runtime.js` 14/14、`test-agent-lifecycle.js` 4/4。
- 结论：PASS。仍需补真实服务重启后的 DAG 恢复全链路，以及“不可达节点自动 skipped”。

### 3.2 多观点是规则增强，不是语义推理

- `exploration/viewpoints.js` 从 `sourceAnalyses` 提取 claim/premises/scope/arguments/sourceIds；同 claim 合并来源。
- `exploration/relations.js` 按 scope 不同、premises 不同、同来源补充、矛盾词、同主题 bigram 等规则给出关系；没有调用模型做蕴含判定，也没有人工标注集。
- 真实任务有 4 观点/6 关系，但关系可能是“规则看起来合理”，不是“逻辑上可证明”。
- 结论：PARTIAL；必须给关系加 confidence/证据，并在 UI 标“规则推断”。

### 3.3 自适应探索真实运行，但只在一个来源池里循环

- `research/executor.js` 的 `adaptiveExplore` 最多 3 轮、每轮 3 查询、总 6；每轮只调用 `zhihu_search`，新增来源最多分析 4 条。
- 停止条件：无新查询、无新来源、无新分析、预算/轮次、冲突已解决或不存在。
- 真实 Demo 第 1 轮有新增来源，第 2 轮无新来源，停止 `no_new_sources`。
- 结论：PARTIAL。缺口驱动的方向是对的，但“跨知乎/Web/商品数据”的多源探索尚未实现。

### 3.4 证据链有结构，但验证语义有漏洞

- `exploration/evidence.js` 生成 claim → evidence → source 的结构，并标记 multiple/single/contested/insufficient/unverified。
- `executor.validateReportCitations` 对 reference 的 sourceId/URL/excerpt 做检查；但 `executor.js:550-556` 对空 excerpt 直接视为 verified。
- 已核对 live task `research_a9ffc02e11734f4781e185c4`：6 条 references 的 `excerpt` 实际为空，但全部为 `verificationStatus:"verified"`，`report.citationChecks={checked:6,verified:6,unverified:0,missing_source:0}`。这不是“可能误判”，而是已经发生的假阳性。
- 因此“6 引用全部 verified”并不意味着 6 条结论都有原文摘录支撑。
- KB 的 `depositResearch` 只生成报告/卡片/观点，不生成 source/evidence 节点，因此 KB 图谱无法沿“结论→证据→原文”导航。
- 结论：PARTIAL，且是 P0 级可信度缺陷。

### 3.5 质量分是启发式，不是可信度

- `qualityOf` 计算 full/partial/summary/failed、全文率、分析率、引用率、证据数；没有全文时封顶 79 分。
- 真实 Demo：fullTextRate=0、analysisRate=83、citationRate=100、score=66、partial=true。
- 0 全文仍 66 分会让用户误以为“大部分可靠”；分数没有区分“完成度”和“可信度”。
- 结论：PARTIAL，需要在 UI 与算法层拆开解释。

### 3.6 通用主题是规则模板，不是通用语义研究

- `research-types.js` 用关键词识别 topic/product/commodity/technology/learning/knowledge_map，并给商品维度（品牌/型号/结构/适合人群/价格）。
- 真实只验证了乒乓球拍商品 1 例；技术路线、学习材料、知识地图没有真实样例。
- 价格没有官方电商 API；报告只能把讨论价标为“待核验/BLOCKED”。
- 结论：PARTIAL。

## 4. 阶段四十文档一致性

| 文档 | 声明 | 审计发现 |
| --- | --- | --- |
| `STAGE40_AUDIT_REPORT.md` | 项目版本 0.39.0 | 当前 0.40.0；版本头过期 |
| `STAGE40_TEST_REPORT.md` | 518/518；stage18 6/6；安装器 NOT TESTED | 与本轮后端 518 一致；安装器仍是 NOT TESTED |
| `STAGE40_IMPLEMENTATION_REPORT.md` | 整体 PASS，外部限制 PARTIAL/BLOCKED | 与功能表大体一致，但“证据链 PASS”表述过强 |
| `tests/stage40-pingpong.json` | 输出 0 观点/0 轮 | 与 live task 的 4 观点/2 轮不一致，是过期测试工件 |
| `README.md` / `docs/AI_ARCHITECTURE.md` | 0.40.0、探索引擎 | 与代码一致 |

## 5. 当前最重要的五个问题

1. **空摘录自动 verified**：引用“已验证”已经出现假阳性（6/6 excerpt 为空仍 verified）。
2. **质量分与真实可信度脱节**：0 全文仍 66 分。
3. **自适应只搜知乎**：知识缺口无法真正跨 Web/商品数据填补。
4. **观点关系是规则推断**：没有语义验证/人工标注，冲突与前提不同可能误判。
5. **KB 不是证据图**：claim→evidence→source 不能从知识库导航；测试工件与文档版本也不一致。

## 6. 总体结论

| 结论 | 状态 |
| --- | --- |
| 研究主链路真实可运行 | PASS |
| 通用知识探索的产品形态 | PARTIAL |
| 证据链可信度 | PARTIAL，存在 P0 缺陷 |
| 质量分可信度 | PARTIAL |
| 作为比赛 Demo 可演示 | PASS（需标注限制） |
| 作为生产级研究系统 | FAIL（当前证据不足） |

阶段四十适合作为“可演示、可继续迭代的原型”；不应宣传为“已验证的通用研究系统”。升级前应先修 P0 可信度，而不是继续堆 UI/来源数量。

## P0-1 引用与证据真实性修复（2026-11-25）

- 状态：后端代码与 12 项专项测试 PASS；历史报告 UI 降级 PASS；新真实模型报告端到端 **NOT TESTED**。
- `validateReportCitations` 现在要求 sourceId 存在、URL 匹配、摘录非空、contentRef 正文包含摘录；空摘录返回 `unverified + missing_excerpt`，不会再默认 verified。
- 每条引用保存 `excerptLength/verificationReason/verifiedAgainst`；证据行要求有效 sourceIds、非空摘录且正文匹配，新增 `missing_evidence`、`source_missing`、`content_unavailable`、`excerpt_mismatch`。
- 历史报告空摘录在 UI/Markdown 显示“无摘录”，即使数据库旧状态是 verified，也不显示绿色。
- 未解决：真实源全文覆盖率仍受知乎 CLI 限制；新真实任务未重跑，标 NOT TESTED。

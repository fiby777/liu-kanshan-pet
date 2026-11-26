# 阶段四十实现报告：通用知识探索引擎

版本：0.40.0  
基线：0.39.0（Windows 安装版、Agent Runtime/DAG、知识工作台）  
范围：多观点、知识缺口驱动自适应探索、可追溯证据链、通用主题研究、乒乓球拍 Demo。

## 1. 实际实现

### 1.1 探索数据结构

`agent-core/exploration/schema.js` 定义：

- 观点：claim、subject、premises、arguments、examples、scope、sourceIds、evidenceIds、confidence、limitations、type。
- 关系：supports、opposes、supplements、conflicts、different_premises、different_scope、different_definitions、insufficient_evidence、unknown。
- 证据：claim、excerpt、sourceId、sourceTitle、url、status、confidence。
- 研究类型：topic、product、commodity、technology、learning_material、knowledge_map。
- 自适应：轮次、查询、新增来源、新增分析、缺口与停止原因。

ID 使用稳定 FNV 哈希；同一观点按 claim 去重，来源合并而不是重复展示。

### 1.2 研究执行器

`agent-core/research/executor.js`：

- 报告前计算 `viewpoints`、`viewpointRelations`、`evidenceChain`、`evidenceGroups`、`evidenceStats`、`gaps`、`researchType`。
- 自适应探索仅在 `adaptive:true` 时启用：
  - 最多 3 轮；
  - 每轮最多 3 个查询、总计最多 6 个查询；
  - 每轮最多分析 4 个新增来源；
  - 无新查询、无新来源或缺口已足够时停止；
  - 每轮保存查询、新增来源、分析数、缺口和停止原因。
- 报告仍由真实模型调用生成；模型超时/不可用时使用本地综合报告并明确标记 `local_analysis_fallback`。
- 报告生成后附加探索结果；引用继续经过 sourceId/URL/摘录校验。
- 全文/部分正文/摘要来源的既有状态和 quality 继续生效；无全文时标 partial。

### 1.3 报告与知识库

- `knowledge/research-report.js` 将已识别观点/证据作为约束传入报告模型，禁止新增未出现观点。
- `kb/service.js` 沉淀报告时：
  - report metadata 保存 researchType、viewpointCount、evidenceCount、quality；
  - 观点生成 viewpoint 资产；
  - 观点关系映射到 KB supports/opposes/supplements/same_topic，真实冲突映射 opposes；
  - 使用 research task 内容哈希幂等，重复沉淀不重复建关系。

### 1.4 工作台

`js/knowledge-workspace.js`：

- 报告详情显示多观点对比：前提、适用范围、来源、置信度、关系标签。
- 证据链显示验证状态、来源组、摘录与来源链接。
- 报告 meta 显示自适应轮次与停止原因。
- 真实报告样例已通过浏览器测试读取；无 Mock 数据冒充真实。

## 2. 真实乒乓球拍样例

任务：`research_a9ffc02e11734f4781e185c4`  
研究类型：`commodity`（商品）  
来源：6（全部 PARTIAL_TEXT）  
逐篇分析：6 条记录，5 成功、1 失败并显示警告  
自适应：2 轮，第 2 轮无新来源停止（`no_new_sources`）  
观点：4 条；关系：6 条；证据链：4 条（已验证 3、争议 0、未验证 0）  
引用：6 条全部 verified  
质量：score 66、fullTextRate 0、effectiveTextRate 100、analysisRate 83、citationRate 100  
完成度：PARTIAL（无完整正文、1 篇分析失败）

价格：当前没有电商实时价格 API；讨论中的价格仅作为待核验说法，不能称实时报价。

## 3. 测试

- 全后端 **565/565 PASS**：519 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent（P0-2/P0-4 后）。
- `test-exploration` 9/9（含 source_missing）；`test-citation-verification` 12/12。
- `test-research-executor` 12/12（含自适应搜索与轮次）。
- `test-knowledge-engine` 7/7；`test-agent-tools` 8/8；`test-kb-service` 7/7。
- stage37 8/8；stage37-real 1/1；stage38 3/3；stage34 3/3；stage35 6/6；stage36-learning 5/5；functional 28/28。
- 全浏览器回归、stage18 见测试报告。

## 4. 已知限制

- 知乎 CLI 无按 URL 获取完整正文接口；未在浏览器打开的页面只能是部分正文或摘要。
- 自适应搜索仍受外部搜索质量限制，新增来源可能为空。
- 极长报告的模型调用可能超时，使用本地综合并明确标记。
- 乒乓球拍价格没有官方实时数据源，标 BLOCKED/待核验。
- 运行中的 Agent Core 需重启才能加载本阶段新代码；扩展需重新加载。
- 0.40.0 开发者包与 Windows 安装器均已构建；0.40 安装器未完成真实静默安装启动复测（NOT TESTED），0.39 安装器实测结论仍有效。

## 5. 结论

阶段四十达到可演示的通用知识探索能力，但 P0-1 修复后需更严格看待引用：空摘录不得冒充 verified。研究主链路为 PASS，证据完整性/真实全文为 PARTIAL，历史报告引用需降级展示。

## P0-1 后续修复

- 引用真实性已从“空摘录即 verified”改为“必须有真实 sourceId、有效 URL、非空摘录且正文包含”；空摘录/无正文/不匹配分别有明确原因。
- 证据/观点不再默认 verified；KB 证据图与质量分重构仍未实施（后续 P0）。
- 该修复不改变研究主链路，只收紧引用与证据验证；历史报告不重写原数据，由 UI/Markdown 重新判定展示状态。
- 因为未重跑新的真实模型研究，真实生成端到端标 NOT TESTED；Mock 与历史真实任务的展示已 PASS。


## P0-2 后续修复（质量三维度）

- 新增 `agent-core/exploration/quality.js`：completeness / evidenceReliability / topicCoverage / overall。
- 0 全文不得良好；空摘录不增加可信度；证据不可用 overall=null；来源多不等于覆盖高。
- `research/executor.js evaluate()` 保存三维度、overall、warnings；旧的扁平字段与 legacyScore 保留。
- 工作台显示三维度/综合/启发式警告；旧报告回退“旧算法”。
- 单测 `test-quality-v2.js` 14/14；全后端最终 565/565。
- 真实新模型报告 NOT TESTED；历史报告兼容 PASS。

## P0-4 后续修复（观点关系 provenance）

- `exploration/schema.js` 扩展关系字段：relationId、source/target、method、status、confidenceScore、evidenceIds、explanation、evidenceScope、createdAt。
- `relations.js` 增加 `attachRelationEvidence`：只保留真实 evidenceId；有证据规则关系最多 candidate，无证据 inferred；不自动 verified。
- 工作台显示规则推断/模型推断/候选/证据不足、置信度、证据数和展开依据。
- `test-relation-provenance.js` 12/12；stage37 8/8。
- 真实新模型关系 NOT TESTED；未开始 P0-3/P0-5。

## P0-3 后续修复（自适应跨来源搜索）

- 新增 `agent-core/exploration/sources.js`：来源类型（official/academic/community/user_experience/news/commercial/unknown）、来源偏好（zhihu/web/mixed/any/blocked）、3 轮/3 查询每轮/6 总量规划、跨 provider 查询去重、来源统计。
- `research/schema.js` 增加 sourceProvider/sourceType/sourceTypeLabel；`exploration/schema.js` gap 增加 preferredSource/sourceReason/status/relatedQuestion。
- `research/executor.js`：
  - gap 写入来源偏好；
  - `addSources(provider)` 统一标记来源；
  - Web 来源通过 `web_fetch` 拉正文，成功标 PARTIAL_TEXT/web_fetch，失败保留摘要并记录；
  - `adaptiveExplore` 按 `planSourceRound` 调用 `zhihu_search`/`web_search`，每轮记录知乎/Web 搜索数、失败数、queryPlan、来源类型、新增来源/分析、停止原因。
- 工作台报告详情显示跨来源轮次统计、停止原因（中文）、未解决 gap 的偏好来源/状态/原因。
- Mock `stage37` 8/8；纯函数 `test-adaptive-source-routing` 19/19；executor 13/13；全后端 **585/585 PASS**（539 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent）。
- 真实 Bing 搜索返回结果，HTML 实体已清洗；`web_fetch` 继续 SSRF/DNS/大小/超时防护。
- 真实任务 `research_aa792b...` 含 3 知乎 + 3 Web，6/6 分析，自适应 1 轮，报告生成（partial，quality 30）；6 引用均未 verified（missing_excerpt 6）。

## P0-3 验收结论（2026-11-26）

- **来源路由与规划：PASS**。`sources.js` 19/19；分类、资源偏好、混合路由、预算、停止条件、跨 provider 去重通过。
- **执行器跨来源（Mock）：PASS**。`test-research-executor` 13/13，验证官方缺口走 Web、Web 来源统一入库、Web 正文 fetch、轮次统计。
- **P0-1/2/4 回归：PASS**。全后端 585/585（539 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent）。
- **UI：PASS**。stage37 8/8；显示知乎/Web 搜索、失败数、queryPlan、来源类型、停止原因、未解决 gap。
- **真实 Web 搜索/抓取：PASS**。Bing 返回 5 条；`fetchPublicPage` 示例返回 577 bytes。
- **真实跨来源研究：PASS（PARTIAL）**。6 来源、6/6 分析、报告生成；引用质量不足，完整正文未获取。
- **文档：PASS**。本文件、`STAGE40_ADAPTIVE_SOURCE_ROUTING.md`、`STAGE40_CROSS_SOURCE_TEST_REPORT.md`。
- **P0-5：未开始**，按要求停止。

## P0-3 修复文档索引（2026-11-26）

- `STAGE40_P0_RESEARCH_TIMEOUT_AUDIT.md`：GLM/研究执行器/取消/Web 时序根因。
- `STAGE40_P0_RESEARCH_FIX_REPORT.md`：初始 Web 检索、12k 分析上限、取消前保存、查询压缩、来源类别规则。
- `STAGE40_P0_CROSS_SOURCE_REAL_TEST_REPORT.md`：真实 3 知乎 + 3 Web 任务与 `MODEL_UNAVAILABLE` 阻塞结论。
- `STAGE40_ADAPTIVE_SOURCE_ROUTING.md` / `STAGE40_CROSS_SOURCE_TEST_REPORT.md` 已同步 585/585 与真实任务 `research_aa792b...`（PARTIAL 报告）。

## P0-5 证据图谱（2026-11-26）

目标：把研究报告沉淀为可追溯的“报告 → 观点 → 证据 → 来源”图谱，每条关系保留推断方法与验证状态；迁移前先备份，不复制全文，不改模型链/Research Executor。

- 知识库 schema 升级 v1 → v2：新增 `source` 资产类型、`contains_claim/contradicts/related_to` 关系类型；关系增加 `method/status/confidenceScore/evidenceIds/explanation`。
- 迁移：`migrateState`；`kb/store.js` 在版本 < 2 时先写 `state.v1-<时间戳>.bak`，再原子写回；失败保留原文件与备份。
- 沉淀器 `depositResearch`：生成报告、卡片、观点（claimKey 稳定去重）、来源（URL 去重）、证据（只存摘录）节点；关系含 `contains_claim/cites/evidence_for/evidence_against/derived_from`；空摘录不得 `verified`，规则关系无已验证证据只能 `inferred`。
- 查询：`kb.evidenceGraph({reportId|assetId|taskId, depth≤4})` 无向遍历，返回 `{root,nodes,edges,counts}`；`GET /kb/evidence-graph`；根不存在 404 `KB_GRAPH_ROOT_MISSING`。
- 前端知识空间详情页新增“证据链”区块：观点卡片 + 支持/反对证据 + 验证徽章 + 推断方法 + 来源链接；`css/knowledge-space.css` 配套样式。
- 测试：`test-kb-evidence-graph` 25/25；`test-kb-service` 7/7；`test-kb-server` 4/4（新增 HTTP 证据链路由与 404）；浏览器 `stage35` 7/7（新增证据链展开与验证状态）；全后端 **614/614 PASS**（542 主 + 7 knowledge + 4 HTTP + 36 KB + 25 learning/agent）。
- 真实数据（隔离临时 KB，使用真实任务 `research_aa792b9471b04bd9b4375fc5`）：5 观点 / 6 证据 / 6 来源；幂等重复沉淀计数不变；3 条 `verified/exact_excerpt`、3 条 `unverified/excerpt_mismatch`；空摘录冒充验证 0；证据正文超 2000 字符 0；关系方法均为 `rule`。
- 旧数据：线上真实 KB 中 P0-5 之前沉淀的报告迁移后仅有报告/卡片与 `derived_from`（method rule / status candidate），`claims/evidence/sources` 计数为 0，需重新沉淀才生成完整证据链——已如实记录。
- 限制：无报告↔图谱双向同步、无大图谱压测、`.bak` 需手工恢复；0.40 发布包未重建。

## P0-5 文档索引（2026-11-26）

- `STAGE40_P0_5_EVIDENCE_GRAPH.md`：schema v2、迁移/备份、沉淀规则、查询接口、前端证据链与测试。
- `STAGE40_P0_5_TEST_REPORT.md`：单元/HTTP/浏览器/真实数据/全后端结果与限制。

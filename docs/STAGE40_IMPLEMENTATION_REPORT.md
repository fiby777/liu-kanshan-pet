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

## P1-1 跨来源质量增强（2026-11-26）

目标：为跨来源研究提供可解释、可复现的来源质量评估，修复作者元数据、独立性、覆盖度与探索缺口，不改变 P0 验证标准与 KB Schema。

- 新增 `agent-core/exploration/source-quality.js`（`source-quality-1.0`）：URL/作者/时间规范化，7 维评分（relevance .20 / authority .15 / completeness .20 / verifiability .20 / attribution .10 / recency .10 / originality .05，缺失维度剔除重归一，可用维度 <3 为 unavailable），独立性（duplicate/derived/uncertain/independent，uncertain 不合并），覆盖度（子问题 50% / 类型多样性 25% / 可核验 25%）与缺口。
- `exploration/sources.js` 新增 `primary/documentation/personal` 来源类型与域名规则；`exploration/research-types.js` 新增 `sourcePlanFor` 必需来源类型。
- `research/executor.js`：`addSources` 写规范化 `author/publishedAt`，`executeAnalysis` 与自适应每轮写入 `task.sourceAssessment`，`buildExploration` 合并评估缺口。
- `research/schema.js`：新增 `normalizeSourceAssessment` 并在任务规范化中保留（修复真实任务评估未持久化）。
- 前端报告详情新增“来源评估”区块：统计、类型分布、覆盖度与原因、不确定对、逐条来源（含“作者未知/发布时间未知/无法评估”）；历史任务显示“历史数据无来源评估”。
- 测试：`test-source-quality` 27/27；全后端 **661/661 PASS**（559 主 + 7 knowledge + 4 HTTP + 66 KB + 25 learning/agent）；`stage37` 8/8、`stage35` 7/7、`stage37-real` 1/1。
- 真实任务 `research_994b2b7db94e44bb9dbc4fad`：3 来源（community×2、user_experience×1）、作者规范化无 `[object Object]`、assessment 已持久化、平均分 60、独立 3、覆盖度 48、必需缺失 documentation/official。
- 限制：真实混合来源（知乎+Web）未发生；知乎无发布时间；未重建 0.40 发布包；未进入 P1-2。

## P1-1 文档索引（2026-11-26）

- `STAGE40_P1_1_DESIGN.md`：模块签名、评分/独立性/覆盖度规则、数据结构、接入点与 26 条用例。
- `STAGE40_P1_1_REPORT.md`：实现范围、文件清单、真实任务结果、兼容与限制。
- `STAGE40_P1_1_TEST_REPORT.md`：单元/后端/浏览器/真实任务结果、逐项验收、未测项、复现命令。

## P1-2 多观点分析增强（2026-11-26）

- 稳定观点标识：`exploration/schema.js` 新增 `contentHash12`，观点带 `claimId = clm_<12 位>`，跨来源同一主张保持一致；`normalizeViewpoint.premises` 不再把论据当前提。
- 论据与论证风险：新增 `exploration/arguments.js`（`extractArguments`/`evaluateArguments`/`evidenceStrength`/`explainConflict`/`buildArgumentAnalysis`），风险类型 irrelevant/missing_premise/hasty_generalization/causal/cherry_picking/counterexample，状态仅 confirmed/suspected/unknown，均带依据与证据 ID。
- 关系细化：`exploration/relations.js` 增加 `nuance`（partially_supports/qualifies/extends/depends_on/unrelated）与前提/范围差异；`attachRelationEvidence` 在双方都绑定证据时把误判的 `insufficient_evidence` 重判为 `unrelated`。
- 持久化与报告：`research/executor.js` 写入 `report.argumentAnalysis` / `task.argumentAnalysis`，并向 `research_generate_report` 传 `claims`/`conflicts`；`research/schema.js` 新增 `normalizeArgumentAnalysis`；`knowledge/research-report.js` prompt 增加“结构化论据与论证风险”“冲突解释”两段。
- 修复真实缺陷：`agent/tools.js` 的 `normalizeArgs` 此前丢弃 `viewpoints/evidence`，导致报告 prompt 拿不到观点与证据。
- 前端：观点卡显示 claimId、论据数/证据数/证据强度、风险 badge 与 nuance chip；新增“冲突解释”区块；历史报告不显示该区块。
- 测试：`test-arguments` 34/34；全后端 **695/695 PASS**（559 主 + 7 knowledge + 4 knowledge-server + 100 KB + 25 learning/agent）；`stage37` 8/8、`stage35` 7/7、`stage37-real` 1/1。
- 真实研究：两次真实任务均落盘 claimId 与 argumentAnalysis；因分析模型 `supportingArguments` 为空、知乎来源仅摘要（`PARTIAL_TEXT`、`content` 为空），论据/风险/冲突均为 0；只读重放确认关系重判为 `unrelated` 生效。整体 **PARTIAL**。
- 限制：未重建 0.40 发布包；未验证真实模型返回非空论据的风险链路；未进入 P1-3。

## P1-2 全文来源补充验证（2026-11-26）

- 修复真实缺陷：`research/executor.js` 的 Web 正文分支此前把状态写死为 `PARTIAL_TEXT`，即使 `web_fetch` 取到整页文本也无法得到 `FULL_TEXT`；现按是否截断（60,000 字符上限 / 2MB / 工具标记）判定，并记录 `textScope=page`、`extractionMethod=html_to_text`，`research/schema.js` 保留 `textScope`。
- 真实任务 `research_6fcf2102310241d38e3408b4`（真实知乎 + 真实 Web + 真实 GLM，`maxSources=6`）：6 来源中 3 个 Web 为 `FULL_TEXT`（3,474 / 883 / 1,676 字，正文已落盘、未截断），3 个知乎为 `PARTIAL_TEXT`；6/6 分析成功、7 观点全部带 `claimId`；证据强度 70/50/70/70/30/70/78；21 条关系全部绑定证据；引用 checked 2 / verified 1 / `excerpt_mismatch` 1。
- 结论：**全文来源验证 PASS；端到端论据链路 FAIL**——真实 GLM 的 `supporting_arguments`/`original_evidence` 为空，`source.excerpt` 为改写文本（与正文最长公共前缀 7/65、11/40），`extractArguments` 只认 premises/arguments 故论据为 0；冲突 0 属无对立主张，`explainConflict` NOT TESTED。
- 测试：`test-research-executor` 14/14（新增截断用例）；全后端 **696/696 PASS**；`stage37` 8/8、`stage35` 7/7。
- 未实施：最小修复方案 A（提示要求逐字引文 + 逐字校验闸门）/ B（确定性句子检索兜底）等待确认；未进入 P1-3、未重建发布包。

## P1-2 文档索引（2026-11-26）

- `STAGE40_P1_2_REPORT.md`：实现范围、claimId/论据/风险/关系规则、真实缺陷修复、真实数据与限制。
- `STAGE40_P1_2_TEST_REPORT.md`：单元/后端/浏览器/两次真实研究/只读重放、未测项与复现命令。
- `STAGE40_P1_2_FULLTEXT_VALIDATION_REPORT.md`：全文来源补充验证的来源清单、正文长度、端到端 10 项结果、失败根因与最小修复方案。
- `STAGE40_P1_2_FULLTEXT_TEST_REPORT.md`：14/14、34/34、696/696、stage37/35、真实任务指标、逐字校验抽样、未测项与复现命令。

### P1-2 方案 A：逐字引文闸门（2026-11-26）

- `knowledge/prompts.js` 新增 `QUOTE_RULES`，分析提示要求 `supporting_arguments` 必须是正文逐字原句（≥20 字），找不到留空。
- `research/executor.js` 新增 `sanitizeAnalysisQuotes`：逐字校验后保留，未命中的论据/摘录清空并计入 `verbatimCheck`；模型只给了 `source.excerpt` 且逐字命中时提升为论据（`argumentOrigin="verbatim_excerpt"`）。
- 测试：`test-research-executor.js` 18/18；全后端 **700/700**（`tests/backend-p1-2-quote2.log`）；`stage37` 8/8、`stage35` 7/7。
- 真实任务 `research_10e2a87c87734623b3487cde`：论据由 0 → 4（3 条带可定位摘录），风险 0 → 2（suspected），冲突仍 0（无对立主张）。
- 限制：论据覆盖率 4/17；报告层 `references[].excerpt` 仍为空（P1-3 范围）；方案 B（确定性检索候选句）未执行，等确认。

## P1-3 研究报告质量提升（2026-11-27）

- 新增 `agent-core/research/claim-trace.js`（`claim-trace-1.0`）：把报告结论/主要发现/证据条目统一为 `claimId`，按规范化文本包含关系连接证据，五态 `supported/partial/insufficient/countered/unverifiable`；文本相近但不直接对应的只进 `candidateEvidenceIds`，`links` 区分 `evidence` 与 `model_inference`。
- 新增 `agent-core/research/report-sections.js`：固定 14 章节完整性检查（`present/insufficient/unavailable`，空章节标“资料不足”），`buildPartialReasons` 汇总 9 类部分完成原因（high/medium/low）。
- `agent-core/exploration/quality.js` 新增 `buildQualityV3`（`quality-v3.0`）：完整度 0.30 / 证据可信度 0.40 / 分析深度 0.15 / 来源覆盖度 0.15，子指标带计算依据，无法计算返回 `unavailable` 并跳过归一；等级 high/moderate/low/insufficient，`verifiedCitationRatio=0` 强制 low；V2 分数保留不覆盖。
- `agent-core/research/executor.js`：`executeReport` 接入追溯 → V3 → 章节 → partial 原因 → 用真实章节重算 V3 → 再用最终 V3 重建章节（修复“质量评价”章节显示旧 V2 等级）。
- 前端：`js/knowledge-workspace.js` 新增追溯/章节完整性/质量 V3/部分完成原因四个区块；`css/knowledge-workspace.css` 增加样式。
- 修复：`buildClaimTraces` 对同一 `claimId` 去重合并（真实报告中重复 1 条）。
- 测试：`test-report-trace` 22/22（含去重用例 W）；全后端 **724/724 PASS**（`tests/backend-p1-3-final.log`）；`stage37` 8/8、`stage35` 7/7、`stage37-real` 1/1。
- 真实任务 `research_a795915571044eb3a5939fd1`（真实知乎+Web+GLM，约 758 秒，completed/partial）：5 来源（3 PARTIAL、2 FULL）、5 分析 1 失败、引用 5 checked/2 verified；追溯 4 条（partial 2、unverifiable 2、supported 0）；章节 14/14；质量 V3 56 分 moderate（完整度 46/证据 47/深度 92/覆盖 62）；partial 原因 source_partial + analysis_failed(high)。
- 限制：真实 `supported`/`countered`/`high` 未出现（证据逐字校验未通过），历史报告不回填；未重建 0.40 发布包；未进入 P1-4。
- 文档索引：`STAGE40_P1_3_DESIGN.md`、`STAGE40_P1_3_REPORT.md`、`STAGE40_P1_3_TEST_REPORT.md`。

## P1-4 自适应研究优化（2026-11-27）

- 缺口升级：`agent-core/exploration/schema.js` 的 `normalizeGap` 增加 `gapId/relatedClaimIds/requiredSourceTypes/confidence/provenance{detector,observed,observedAt,basis}`；`gaps.js` 重写为 10 类缺口（missing_evidence / single_source / missing_price / unresolved_conflict / missing_counterargument / missing_primary_source / missing_source / incomplete_coverage / insufficient_context / outdated_information），带置信度与“观测到/规则推测”，同类去重且 `missing_evidence`/`single_source` 各限 4 条；查询以研究主题为主，不再整句主张。
- 规划与停止：`adaptive.js` 新增 `STOP_REASONS`（11 类）、`querySimilarity`/`isNearDuplicateQuery`(0.75)、`planAdaptiveRound`、`evaluateRound`（新来源/独立来源/新证据/质量前后/消解缺口/边际收益）、`decideAfterRound`；旧接口保留兼容。
- 执行器：`createResearchExecutor` 增 `maxTaskMs`（`LKS_RESEARCH_MAX_MS`）；`adaptiveExplore` 记录每轮账本与 `decision`；`qualityScoreOf` 修复质量分恒 null；时间预算在步骤间与逐篇分析间强制生效；工具预算以 `!canCall(task)` 判定并写 `budget_exhausted`；超时写 `timeout`；两者均 `completion=partial`；取消写 `completion=partial`；主来源失败时同查询回退另一来源并记 `fallbackSearches`。
- 搜索质量：`agent-core/web/search.js` 增加 `queryTokens`/`isRelevant`/`filterRelevant`，全部结果不相关时抛 `WEB_NO_RELEVANT`，不再把无关页计入新增来源。
- 前端：`js/knowledge-workspace.js` 轮次行展示新增独立来源/新证据/质量前后/变化/边际收益/消解与剩余缺口/本轮失败；缺口行展示置信度与观测/推测依据；停止原因全量中文化。
- 测试：`test-adaptive-v2` 27/27、`test-research-executor` 23/23、`test-web-search-relevance` 4/4；全后端 **758/758 PASS**（`tests/backend-p1-4-final.log`）；`stage37` 8/8、`stage35` 7/7。
- 真实验证：完整研究 4 次（均 completed/partial，`no_new_value`，质量 45–64）；预算耗尽 `research_ae38f520c3a74489befcb0b2`（`budget_exhausted`，toolCalls 3）；超时 `research_c44229fea896424c96001152`（`timeout`，约 30s 停止）；取消 `research_8a83a43ebff14ef5868726f9`（cancelled/partial，第 1 篇分析后停止）。
- 限制：真实“新增来源→质量提升”轮次与冲突/缺反方驱动轮次未出现（Web 检索不稳定、知乎条数固定），标 NOT TESTED；`outdated_information` 因无 `publishedAt` 未触发；报告未生成时 `partialReasons` 为空，以 `stopReason` 为准；未重建 0.40 发布包；未进入 P1-5。
- 文档索引：`STAGE40_P1_4_DESIGN.md`、`STAGE40_P1_4_REPORT.md`、`STAGE40_P1_4_TEST_REPORT.md`。

## P1-5 知识图谱增强（2026-11-27）

- 新增 `agent-core/kb/graph-links.js`（`kb-links-1.0`）：URL 规范化与去重分级（exact/near/topic/distinct）、`computeFreshness`（18/36 个月阈值，`superseded` 保留）、`buildCrossReportLink`（共同证据 verified 0.9 / 仅共同来源 inferred 0.7 / 观点对立 contradicts / 概念重叠 candidate 0.3–0.5 / 无依据 null）、`findCrossReportLinks` 只读枚举。
- `agent-core/kb/service.js`：`decorate` 返回只读 `freshness`；`depositResearch` 仅为新沉淀报告写 `metadata.freshness`，并与既有报告逐对建立幂等跨报告关系；新增 `findCrossReportLinks`、`linkReports`（无依据 409 `KB_LINK_NOT_FOUND`），导出 `classifyDuplicate`/`crossReportVersion`。
- `agent-core/server.js`：`GET /kb/cross-report-links`、`POST /kb/reports/link`。
- 前端 `js/knowledge-space.js`：时效徽章（信息较新/可能过时/已被取代/未标记）、关系筛选（全部/仅跨报告）、关系详情（方法/状态/置信度/证据数/依据）、报告详情“计算跨报告关联”区块；`css/knowledge-space.css` 增加样式。
- 测试：`test-kb-cross-report` 19/19；全后端 **777/777 PASS**（`tests/backend-p1-5.log`）；`stage35` 8/8（新增跨报告用例）、`stage37` 8/8。
- 真实数据冒烟（线上 KB 副本）：2 份报告、1 条 `related_to/candidate`（关键词重叠 0.59、无共同证据）；`linkReports` 关系数 2→3→3 幂等；证据验证状态与历史 freshness 均未改变；线上文件未写入。
- 线上 HTTP：`GET /kb/cross-report-links` 200；无依据 `POST /kb/reports/link` 409。
- 限制：真实“共同证据→verified”与“对立→contradicts”样本 NOT TESTED（线上只有 2 份报告）；真实页面点击“计算跨报告关联”未专项验证；未重建 0.40 发布包；未进入 P1-Z。
- 文档索引：`STAGE40_P1_5_REPORT.md`、`STAGE40_P1_5_TEST_REPORT.md`。

---

## P1 第七阶段：集成、回归与最终交付

P1-1 至 P1-5 完成后，第七阶段完成了三例真实研究、全量回归与最终文档：

- 真实研究：技术（`tests/p1-final-tech.json`）、争议性议题（`tests/p1-final-debate.json`）、产品（`tests/p1-final-product.json`），均 `completed/partial`。
- 由真实数据触发的最小修复：`capQualityGrade`——存在高严重度部分完成原因时质量等级 `high → moderate`（只降不升、不改子指标、不改历史文件）。
- 测试：后端 **778/778 PASS**；浏览器 functional + stage9–38 + edge-cases 全部 PASS；`test-report-trace` 23/23。
- 文档：
  - `docs/STAGE40_P1_TEST_REPORT.md`（分类统计、三例真实数据、P0 复验、Mock/真实分离、NOT TESTED）
  - `docs/STAGE40_P1_IMPLEMENTATION_REPORT.md`（架构接入、逐文件改动、决策与理由、兼容性）
  - `docs/STAGE40_P1_FINAL_REPORT.md`（完成情况、真实案例、成本、逐项结论、遗留问题）
- 结论：整体 **PARTIAL**——能力与测试完整，但真实 Web 一手来源、真实论据覆盖度、真实“自适应提升质量”仍不足。
- 未重建 0.40 安装包、未进入阶段四十一。

## P1.5 真实研究质量专项（2026-11-27）

在 P1 第七阶段之后，针对“Web 一手来源进不来、真实引用不可验证、自适应未证明正向提升”做了 A / A-2 / B / C 四个部分：

- **A**：`agent-core/research/executor.js` 修掉单一全局来源上限（`reserveWebSlots`）、满额静默丢弃（`rejectedByQuota`）、全局一次性 Web 判断、`web_search` 参数名错误；新增 `searchAttempts`/`sourceStats` 可观测字段；`agent-core/research/schema.js` 同步规范化。
- **A-2**：初始 Web 检索整形（`shapeInitialWebQuery`，>24 字整句改用“主题 + 官方 文档”）、首页识别（`isHomepageUrl`，站点首页只作摘要且不升级）、轮次预留两份 Web 槽位；同期修掉 `queryTokens` 丢弃两字母词、抓取只接受 `text/html`、provider 失败原因被吞三处真实检索缺陷。
- **B**：`agent-core/research/evidence-coverage.js` 提供 10 项覆盖指标；`evidence-verify.js` 允许引用复用同来源已验证摘录（`excerptOrigin:"verified_evidence"`，仍逐字复核）；报告 prompt 增加“可逐字引用的原文片段”。只读重放 `research_aa792b9471b04bd9b4375fc5`：引用 verified 0→3，6→3 missing_excerpt，原文件未改写。
- **C**：`agent-core/exploration/adaptive.js` 新增 `judgePositiveEffect`（六条判据）与停止原因 `source_quota_exhausted`；`executor.js` 写入轮次 `effect`/`quotaBlocked`；UI 显示增量判定与配额阻断。

测试与验证：全后端 **817/817**（`tests/backend-c.log`）；`test-source-acquisition` 17/17、`test-web-search-relevance` 5/5、`test-evidence-coverage` 12/12、`test-adaptive-effect` 8/8、`test-evidence-verify` 17/17；浏览器 `stage37` 8/8、`stage35` 8/8；13 个真实任务 + 1 次只读重放（含 `tech8` 拿到 `ibm.com` official 全文 29928 字、`primary` 拿到 `nodejs.org/zh-cn` documentation 全文 3474 字、三类缺口任务全部 `positive:false`）。

结论：一手来源进入与引用可验证摘录借用已真实成立；自适应“正向提升”仍未被真实数据证明，中文相关性闸门偏松等问题在最终报告中如实列出。未重建 0.40 发布包，未进入阶段四十一。

文档索引：`docs/STAGE40_P1_5_AUDIT_REPORT.md`、`STAGE40_P1_5_IMPLEMENTATION_PLAN.md`、`STAGE40_P1_5_QUALITY_TEST_REPORT.md`、`STAGE40_P1_5_FINAL_REPORT.md`。

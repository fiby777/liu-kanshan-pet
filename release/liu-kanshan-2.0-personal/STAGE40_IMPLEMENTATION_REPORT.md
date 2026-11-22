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

- 全后端 **518/518 PASS**：472 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent。
- `test-exploration` 8/8。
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

阶段四十达到可演示的通用知识探索能力：能识别研究类型、抽取多观点、区分前提/范围/冲突、发现缺口并有限轮次补充、生成带证据链和引用校验的报告、沉淀到 KB，并在工作台展示真实数据。整体为 PASS（受外部全文和价格限制的部分明确标 PARTIAL/BLOCKED）。

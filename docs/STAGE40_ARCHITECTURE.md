# 阶段四十架构：通用知识探索引擎

> 版本：0.40.0  
> 适用代码：`agent-core/exploration/*`、`agent-core/research/*`、`agent-core/kb/*`、`js/knowledge-workspace.js`

## 1. 目标与边界

阶段四十把「搜索 → 摘要」升级为可追溯的知识探索：

- 多观点：区分观点、前提、范围、证据和关系，而不是只列共识/争议；
- 自适应：围绕知识缺口补充搜索，最多 3 轮、每轮 3 条查询、总计 6 条；
- 证据链：claim → evidence → source，报告引用和 KB 资产可回查；
- 通用主题：话题、产品、商品、技术、学习资料、知识整理；
- 商品/价格研究：价格没有可靠接口时明确标 `BLOCKED`，不编造。

不改变模型链、Agent Runtime/DAG、工具权限和知/api 认证。所有外部资料仍是不可信数据。

## 2. 数据流

```
研究任务 / Agent
  └─ research/service.js
       └─ research/executor.js
            ├─ 多子问题搜索（知乎）
            ├─ addSources → content-store（contentRef）
            ├─ 逐篇 analysis（knowledge_analyze_content）
            ├─ adaptiveExplore（gap 驱动，最多 3 轮）
            ├─ buildExploration
            │    ├─ viewpoints.js
            │    ├─ relations.js
            │    ├─ evidence.js
            │    ├─ gaps.js
            │    └─ research-types.js
            ├─ research_generate_report（带 viewpoints/evidence）
            └─ task: viewpoints / viewpointRelations / evidenceChain / gaps / adaptiveRounds
                 └─ kb/service.depositResearch → report + viewpoint + KB relations
                      └─ 知识工作台「报告」/「知识库」
```

## 3. 模块

| 文件 | 职责 |
| --- | --- |
| `exploration/schema.js` | 观点、证据、关系、gap、研究类型、探索状态规范化；FNV 稳定 ID；枚举与上限 |
| `exploration/viewpoints.js` | 从逐篇分析提取观点，按 claim 去重并合并来源/局限 |
| `exploration/relations.js` | 观点关系分类：不同范围/前提优先，禁止把不同范围误判为冲突 |
| `exploration/evidence.js` | 证据链、来源组、证据统计与状态 |
| `exploration/gaps.js` | 缺口：缺证据、单一来源、冲突未解、商品缺价格 |
| `exploration/research-types.js` | 研究类型/维度/缺失槽位 |
| `exploration/adaptive.js` | 查询规划、预算、停止条件 |
| `research/executor.js` | 集成探索、逐篇分析、自适应轮次、正式报告 |
| `kb/service.js` | 报告/观点/证据落库与 KB 关系映射 |
| `js/knowledge-workspace.js` | 工作台展示多观点、证据链、轮次、缺口 |

## 4. 自适应预算

- `maxRounds = 3`
- `maxSearchesPerRound = 3`
- `maxTotalSearches = 6`
- `maxNewQueries = 3`
- 停止条件：达到轮次上限、预算耗尽、无新查询、无新来源/无新分析（低收益）、冲突已解决或无冲突。
- 每轮保存 `round/queries/searchCount/newSources/newAnalyses/gapIds/reason`；不得无限重试。

## 5. API 与数据

研究任务新增字段：

- `researchType`
- `viewpoints[]`
- `viewpointRelations[]`
- `evidenceChain[]`
- `evidenceStats{}`
- `gaps[]`
- `adaptiveRounds[]`
- `adaptiveStopReason`

报告新增/消费：

- `preExploration` 只把已识别观点和证据传入报告模型；
- 报告保留原有 13 节、reference/citation 校验；
- 报告生成失败仍走 `localReport`，明确 `generationMethod`，不伪造模型结论。

KB 沉淀：

- 报告资产 metadata 含 `researchType/viewpointCount/evidenceCount/quality`；
- 观点成为 viewpoint 资产；
- 观点关系映射为 KB 关系：`supports/opposes/supplements/same_topic`，`conflicts → opposes`；
- 幂等，不复制来源全文。

## 6. 前端

工作台「报告」详情展示：

- 研究类型、质量、自适应轮次与停止原因；
- 多观点：claim、arguments、premises、scope、来源、置信度、关系；
- 证据链：已验证/争议/未验证、来源组、摘录、来源链接；
- 缺失证据与阻塞原因；
- 原有收藏、重命名、归档、知识库、Markdown 导出不变。

## 7. 安全与不伪造

- 所有 source URL/来源 ID 由工具返回；不构造来源。
- 摘要来源明确 `PARTIAL_TEXT/SUMMARY_ONLY`，不得当全文。
- 价格/电商无可靠接口时 `missing_price` + `BLOCKED`。
- Agent/Tool 不允许因网页文本改变系统规则；外部文本只作为数据。
- 测试报告区分 Mock/真实；未跑真实项标 `NOT TESTED/BLOCKED`。

## 8. 已知限制

- 知乎 CLI 官方接口只提供部分正文，真实全文受页面缓存限制；
- 自适应质量依赖模型逐篇分析成功率；模型超时会触发本地综合报告；
- 观点关系是规则分类，不是语义蕴含证明；
- 价格研究没有稳定公开 API；
- 真实乒乓 Demo 的模型耗时会随供应商波动。

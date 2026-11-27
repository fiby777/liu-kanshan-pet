# 阶段四十 P1 实施报告

> 本报告记录 P1 五个子任务的实际实现：改了哪些文件、复用哪些 P0 模块、数据如何流转、哪些约束被保持。
> 所有内容对应工作区真实代码；未重建 0.40 发布包，KB Schema 保持 v2。

---

## 一、总体结构

P1 不新增运行时、不新增数据库、不引入新模型供应商。所有能力都挂接在既有链路上：

```
研究任务 (research/service.js)
  └─ executor.js
       ├─ executeSearch        ← 知乎搜索 + （自适应时）Web 搜索
       │    ├─ exploration/sources.js        来源类型与路由（P0-3）
       │    ├─ web/search.js                 查询相关性闸门（P1-1 期间新增）
       │    └─ web/fetch.js                  SSRF/DNS/2MB/15s 防护（P0）
       ├─ executeAnalysis
       │    ├─ knowledge/engine.js           单篇分析（prompt 注入逐字规则）
       │    ├─ executor.sanitizeAnalysisQuotes  逐字闸门 + 检索回退（P1-2）
       │    └─ exploration/source-quality.js 来源质量/独立性/覆盖度（P1-1）
       ├─ adaptiveExplore
       │    ├─ exploration/gaps.js           10 类知识缺口（P1-4）
       │    ├─ exploration/adaptive.js       规划 / 账本 / 停止条件（P1-4）
       │    └─ executor.maxTaskMs / canCall  预算、超时、取消
       ├─ executeReport
       │    ├─ exploration/quality.js        质量 V2 + V3 + 等级封顶（P1-3）
       │    ├─ research/claim-trace.js       结论→证据追溯（P1-3）
       │    ├─ research/report-sections.js   14 章节 + partial 原因（P1-3）
       │    ├─ research/evidence-verify.js   统一验证（P0 收尾）
       │    └─ knowledge/research-report.js  报告规范化与 prompt
       └─ buildExploration
            ├─ exploration/viewpoints.js      观点 + claimId（P1-2）
            ├─ exploration/arguments.js       论据/风险/冲突/强度（P1-2）
            └─ exploration/relations.js       观点关系 + nuance（P1-2）
知识库 (kb/service.js)
  ├─ depositResearch → 报告/观点/证据/来源四层节点（P0-5）
  ├─ kb/graph-links.js   跨报告关联 + 去重分级 + 时效（P1-5）
  └─ evidenceGraph       证据链查询（P0-5）
```

---

## 二、P1-1 跨来源研究质量

### 2.1 新增文件

| 文件 | 用途 |
| --- | --- |
| `agent-core/exploration/source-quality.js` | 来源元数据规范化、七维质量评分、独立性判定、覆盖度计算、缺口输出（版本 `source-quality-1.0`） |
| `agent-core/test/test-source-quality.js` | 27 条测试 |

### 2.2 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/exploration/sources.js` | `SOURCE_TYPES` 增加 `primary / documentation / personal`；`DOMAIN_RULES` 增加 sec.gov、who.int、docs.python.org、substack 等域名规则（类型与可信度分离，不由域名直接判定“可靠”） |
| `agent-core/exploration/research-types.js` | 新增 `SOURCE_PLANS` 与 `sourcePlanFor(type)`：technology→documentation+official，academic→academic，commodity/product→commercial+official |
| `agent-core/research/executor.js` | `addSources` 写入规范化 `author`/`publishedAt`（修复 `[object Object]`）；`executeAnalysis` 末尾计算 `sourceAssessment`；`adaptiveExplore` 每轮重算；`buildExploration` 合并覆盖缺口 |
| `agent-core/research/schema.js` | 新增 `normalizeSourceAssessment`，持久化 `task.sourceAssessment` |
| `js/knowledge-workspace.js` | 新增“来源评估”区块（类型分布、覆盖率与原因、不确定对、每条来源的作者/时间/评分或无法评估理由） |
| `tests/browser/mock-agent-core.js`、`tests/browser/stage37.js` | Mock 来源评估 + 断言 + 截图 |

### 2.3 关键决策

- **类型 ≠ 可信度**：来源类型只描述“这是什么来源”，可信度由 `verifiability`、`attribution`、`primarySource` 等维度与证据绑定情况决定。
- **缺失维度剔除并重归一**：可用维度少于 3 个时返回 `unavailable` + `score:null`，不猜分。
- **不按标题合并**：同标题不同 URL 可能是同一问题的不同回答（真实数据中已出现 4 例），只作为 `topic` 级提示。
- **历史只读**：历史任务无 `sourceAssessment` 时显示“历史数据无来源评估”。

---

## 三、P1-2 多观点分析增强

### 3.1 新增文件

| 文件 | 用途 |
| --- | --- |
| `agent-core/exploration/arguments.js` | 论据抽取、六类论证风险、证据强度、冲突解释、`buildArgumentAnalysis`（版本 `arguments-1.0`） |
| `agent-core/test/test-arguments.js` | 34 条测试 |

### 3.2 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/exploration/schema.js` | `contentHash12`；观点加 `claimId`（`clm_` + 12 位哈希，跨来源稳定）；`VIEWPOINT_RELATION_NUANCES`；`normalizeArgument`；`normalizeViewpoint.premises` 不再回退到 `arguments` |
| `agent-core/exploration/relations.js` | `HEDGE_PATTERN` 与 nuance 判定（different_scope/different_premises/extends/qualifies/partially_supports）；`attachRelationEvidence` 在双方均有证据但无支持/对立时改判 `unrelated` |
| `agent-core/research/executor.js` | 逐字闸门 `sanitizeAnalysisQuotes`（精确子串校验、剔除改写摘录、合法摘录提升为论据）；正文检索回退 `findRetrievedQuote`（bigram ≥0.6、句长 20–300）；`buildExploration` 输出 `argumentAnalysis`；报告 prompt 注入 `claims`/`conflicts` |
| `agent-core/research/schema.js` | `normalizeArgumentAnalysis`，持久化 `task.argumentAnalysis` |
| `agent-core/agent/tools.js` | 修复 `research_generate_report` 的 `normalizeArgs` 丢弃 `viewpoints/evidence` 的真实缺陷，并新增 `claims/conflicts` |
| `agent-core/knowledge/prompts.js` | 新增 `QUOTE_RULES`（逐字、≥20 字、禁止改写/拼接/补字；找不到留空） |
| `agent-core/knowledge/research-report.js`、`agent-core/knowledge/engine.js` | prompt 增加“结构化论据与论证风险”“冲突解释”两节，要求保留 `claimId`、`suspected` 只能写“存疑/需核实” |
| `js/knowledge-workspace.js`、`css/knowledge-workspace.css` | 观点卡显示 claimId、论据/证据数、证据强度、风险徽章、关系 nuance；新增“冲突解释”区块 |

### 3.3 关键决策

- **不伪造论据**：模型给出的摘录必须能在正文中精确匹配，否则清空；只有“模型给摘录且逐字命中”或“程序在正文中检索到相似句”两种来源可进入论据，并标明 `argumentOrigin`（`model` / `verbatim_excerpt` / `retrieved_sentence`）。
- **风险状态三态**：`confirmed` / `suspected` / `unknown`；规则只给 suspected，不宣称作者犯了逻辑错误。
- **证据强度不按条数累加**：六维（directness/primarySource/verifiable/hasData/counterEvidence/crossConfirmed），反证扣分。

---

## 四、P1-3 研究报告质量

### 4.1 新增文件

| 文件 | 用途 |
| --- | --- |
| `agent-core/research/claim-trace.js` | 结论/发现/证据 → claimId → 证据/来源追溯，五态（supported/partial/insufficient/countered/unverifiable），`model_inference` 链接单独标记（版本 `claim-trace-1.0`） |
| `agent-core/research/report-sections.js` | 14 章节完整性（present/insufficient/unavailable）、`buildPartialReasons`（9 类原因 + severity） |
| `agent-core/test/test-report-trace.js` | 23 条测试 |

### 4.2 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/exploration/quality.js` | 新增 `QUALITY_V3_VERSION="quality-v3.0"`、四维（完整度/证据可信度/分析深度/来源覆盖）与子指标、`weightedMetrics`（跳过 unavailable）、`capQualityGrade`（高严重度 partial 时 high→moderate） |
| `agent-core/research/executor.js` | `executeReport` 串联 traceability → v3 → sections → partialReasons → 重算 sections；最终 v3 经过 `capQualityGrade` |
| `js/knowledge-workspace.js` | 追溯列表（状态徽章、证据短码、“仅存在模型推断的相近证据，不计为证据”）、章节完整性、质量 V3（等级+四维+依据+不可计算项）、部分完成原因 |

### 4.3 关键决策

- **单一总分不新增**：V2 三维保留；V3 四维并列展示，不合成“总分”掩盖短板。
- **不可计算即 unavailable**：数据不足的指标返回 `unavailable` 并给出原因，不填零分。
- **等级不虚高**：`high` 需要分数 ≥80、证据 ≥60、完整度 ≥50 且有全文来源；`verifiedCitationRatio === 0` 直接降为 `low`；存在高严重度 partial 原因再降一级。
- **模型推断不算证据**：`links` 区分 `evidence` 与 `model_inference`，候选证据不升级状态。

---

## 五、P1-4 自适应研究优化

### 5.1 修改文件（无新增业务文件）

| 文件 | 修改 |
| --- | --- |
| `agent-core/exploration/schema.js` | 缺口增加 `gapId/relatedClaimIds/requiredSourceTypes/confidence/provenance` |
| `agent-core/exploration/gaps.js` | 重写为 10 类缺口检测，带 `observed` 与 `basis`；同类去重与数量上限；查询以研究主题为主 |
| `agent-core/exploration/adaptive.js` | `STOP_REASONS`（11 类）、`querySimilarity`/`isNearDuplicateQuery`、`planAdaptiveRound`、`evaluateRound`（质量前后、新增独立来源、新证据、消解缺口、边际收益）、`decideAfterRound` |
| `agent-core/research/executor.js` | `maxTaskMs`；每轮账本落盘；`qualityScoreOf` 修复质量分恒 null；`deadlinePassed()` 在步骤间与逐篇分析间强制时间预算；工具预算写 `budget_exhausted`；超时写 `timeout`；取消写 `partial + cancelledAt`；主来源失败回退另一来源 |
| `agent-core/research/service.js` | `LKS_RESEARCH_MAX_MS`、`LKS_RESEARCH_MAX_TOOL_CALLS` 注入（仅用于预算/超时验证） |
| `agent-core/web/search.js` | `queryTokens`/`isRelevant`/`filterRelevant`：结果与查询无任何词重叠即丢弃；全丢抛 `WEB_NO_RELEVANT` |
| `js/knowledge-workspace.js` | 轮次账本（新增独立来源/新证据/质量 X→Y/变化/边际收益/消解与剩余缺口/本轮失败）、缺口行（类型/置信度/观测到或规则推测/依据）、11 类停止原因中文 |

### 5.2 关键决策

- **停止原因必须真实**：预算、超时、取消、工具不可用与“研究已充分”是不同原因，分别记录，不把预算耗尽写成研究完成。
- **缺口区分观测与推测**：`provenance.observed` 为 true 表示由数据结构直接观测（如“反对关系 0 条”），false 表示规则推测（如过时），UI 分别显示。
- **不做无限重试**：近义查询（相似度 ≥0.75）直接去重；每 provider 每轮最多一次回退。

---

## 六、P1-5 知识图谱质量增强

### 6.1 新增文件

| 文件 | 用途 |
| --- | --- |
| `agent-core/kb/graph-links.js` | URL 规范化、token 相似、去重分级（exact/near/topic）、时效计算、跨报告关系构造（版本 `kb-links-1.0`） |
| `agent-core/test/test-kb-cross-report.js` | 19 条测试 |

### 6.2 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/kb/service.js` | `decorate` 返回 `freshness`（历史只读计算）；`depositResearch` 为新报告写时效并建立幂等跨报告关系；新增 `findCrossReportLinks`、`linkReports`（无依据 409） |
| `agent-core/server.js` | `GET /kb/cross-report-links`、`POST /kb/reports/link` |
| `js/knowledge-space.js`、`css/knowledge-space.css` | 时效徽章、关系筛选（全部/仅跨报告）、关系详情（类型/对方/状态/方法/置信度/证据数/依据）、“计算跨报告关联” |
| `tests/browser/mock-agent-core.js`、`tests/browser/stage35.js` | Mock 报告对 + 断言 + 截图 |

### 6.3 关键决策

- **只在有依据时建强关系**：共同 canonical evidenceId → `verified`；仅 URL 相同 → `inferred`；纯关键词重叠 → `candidate`（不参与“已验证”展示）。
- **exact 才合并**：`classifyDuplicate` 的 `near/topic` 只作为提示，不自动合并节点。
- **历史不覆盖**：`decorate` 对历史资产只计算展示时效，不写回；`superseded` 状态一旦存在即保留。

---

## 七、架构变化与兼容性

| 维度 | 变化 | 兼容性 |
| --- | --- | --- |
| KB Schema | 保持 v2，无迁移 | 旧数据继续可读；`freshness` 仅在新建报告时写入 |
| evidenceId | 统一为 `ev_` + 16 位哈希（P0 收尾） | 旧 ID 通过 `legacyEvidenceId` 保留 |
| 报告字段 | 新增 `traceability/sections/partialReasons/argumentAnalysis/sourceAssessment/quality.v3` | 旧字段 `quality.score/status/label` 保留；无新字段的历史报告按“历史”展示 |
| 观点/关系 | 新增 `claimId`、`nuance`、`premiseDiff/scopeDiff`、`unrelated` | 旧关系仍可读；无 claimId 的历史观点不补写 |
| 模型路由 | 未改 | GLM-4-Flash 主模型、知乎直答独立辅助、本地预设最后降级 |
| Runtime / DAG / Tool Registry / 模型中心 / 记忆 | 未重写 | 仅在 `agent/tools.js` 修复一个参数丢失缺陷并新增字段透传 |
| 前端 | 仅知识空间/工作台增强 | 未改桌宠 UI、九姿态、聊天、任务、番茄钟 |

---

## 八、文件清单

### 新增源码（6）

- `agent-core/exploration/source-quality.js`
- `agent-core/exploration/arguments.js`
- `agent-core/research/claim-trace.js`
- `agent-core/research/report-sections.js`
- `agent-core/kb/graph-links.js`
- （P0 收尾，本阶段复用）`agent-core/research/evidence-verify.js`

### 修改源码（19）

`agent-core/agent/tools.js`、`agent-core/exploration/{adaptive,gaps,quality,relations,research-types,schema,sources}.js`、`agent-core/kb/service.js`、`agent-core/knowledge/{engine,prompts,research-report}.js`、`agent-core/research/{executor,schema,service}.js`、`agent-core/server.js`、`agent-core/web/search.js`、`js/knowledge-space.js`、`js/knowledge-workspace.js`、`agent-core/package.json`。

### 新增测试（6）

`test-source-quality.js`、`test-arguments.js`、`test-report-trace.js`、`test-adaptive-v2.js`、`test-kb-cross-report.js`、`test-web-search-relevance.js`。

### 新增脚本（9）

`scripts/p1-1-real-check.mjs`、`p1-2-real-check.mjs`、`p1-2-fulltext-check.mjs`、`p1-2-replay.mjs`、`p1-3-real-check.mjs`、`p1-4-real-check.mjs`、`p1-5-real-check.mjs`、`p1-final-real.mjs`，以及 P0 收尾的 `stage40-reverify.mjs`。

### 删除文件

无。

---

## 九、约束遵守情况

| 约束 | 状态 |
| --- | --- |
| 不重写 Runtime / DAG / Tool Registry / 模型中心 / 记忆 | 遵守 |
| 不改 GLM 主模型与知乎直答定位 | 遵守 |
| 不升 KB Schema、不做数据迁移 | 遵守（保持 v2） |
| 不破坏现有知识库数据 | 遵守（P1-5 冒烟用线上副本，未写入） |
| 不伪造来源/引用/模型调用 | 遵守；无法拿到全文的来源标 `PARTIAL_TEXT`/`SUMMARY_ONLY` |
| Mock 与真实测试分开记录 | 遵守（见测试报告第六节） |
| 不提前进入阶段四十一、不重建 0.40 包 | 遵守 |

---

## 十、遗留问题

1. 真实研究仍以知乎来源为主，Web 一手来源（documentation/official）不稳定进入；需要在来源配额分配上做进一步策略（当前 `sourceLimit` 由 `maxSources` 决定，知乎结果先占位）。
2. 三例真实研究均在首轮后 `no_new_value`，尚未出现“新增来源→质量提升”的真实轮次；自适应能力的正向效果仍只有单元测试与 Mock 证据。
3. 真实 GLM 偶发 `当前没有可用模型`，导致分析失败并触发 `analysis_failed(high)`；这是外部服务波动，P1 只保证如实记录与降级，不做无限重试。
4. 真实 Token 用量不可得（Provider 未返回 usage），成本只按工具调用与耗时统计。
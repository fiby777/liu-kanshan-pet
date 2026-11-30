# Stage 41 第四阶段：引用许可与逐字证据分层

## 1. 目的

Stage 40 的验证链已经能区分「逐字一致 / 概述 / 摘要冒充」，但相关性与可引用性仍混在一起：来源可能“足够相关”却没有正文，也可能“正文完整”但与问题无关。第四阶段把这两件事拆开，并让报告层拿到可执行的许可标记。

## 2. 三层语义

| 层次 | 字段 | 判定依据 | 用途 |
| --- | --- | --- | --- |
| 来源相关性 | `relevanceVerdict` / `relevanceScore` | 查询词与标题摘要匹配（Stage 40 P1.5） | 是否值得分析 |
| 逐字可引用 | `quoteEligible` / `quoteReason` | 正文完整（FULL_TEXT）+ 形态可引用 + 正文 ≥200 字 | 能否承载逐字摘录 |
| 报告引用许可 | `citationAllowed` / `citationReason` | `quoteEligible` 且相关性 verdict ∈ {accept, degrade} | 能否作为 references / evidence 的来源 |

旧字段 `evidenceEligible` 语义完全未改（低相关仍为 false），历史闸门、KB 与报告验证继续使用它，避免历史行为漂移。

### 受限原因（`citationReason`）

`summary_only`、`content_failed`、`content_unavailable`、`content_kind_homepage`、`content_kind_navigation`、`content_kind_index`、`relevance_uncertain`、`low_relevance`、`irrelevant`、`ok`。

## 3. 实现位置

- `agent-core/exploration/source-insight.js`
  - 新增 `evaluateQuoteEligibility({ contentStatus, contentKind, contentLength })`；
  - `analyzeSource()` 追加 `quoteEligible / citationAllowed / citationReason / relevanceVerdict`。
- `agent-core/research/executor.js`
  - `applySourceInsight()` 持久化三个新字段；
  - `executeReport()` 的 `reportSources` 增加 `evidenceEligible / quoteEligible / citationAllowed / citationReason`。
- `agent-core/research/schema.js`
  - `normalizeSourceItem` 允许保存 `quoteEligible / citationAllowed / citationReason`（reason 截断 40 字）。
- `agent-core/knowledge/research-report.js`
  - 提示词新增硬约束：只能对 `citation_allowed=true` 的来源写 references 摘录与 evidence 引用；`citation_allowed=false` 的来源只能作为背景，不得声称其支持结论；
  - 每个来源行附带「逐字引用：允许/禁止（原因）；正文状态：…」。
- `js/knowledge-workspace.js`
  - 来源评估行显示 `可逐字引用` 或 `仅作背景：<中文原因>`，与相关性、身份、深链并列展示。

## 4. 测试

`agent-core/test/test-citation-layers.js` — 8/8 PASS：

- L1 低相关全文：`quoteEligible=true`、`citationAllowed=false`（`low_relevance`）；
- L2 仅摘要：`summary_only`，禁止引用；
- L3 首页/导航：`content_kind_*`；
- L4 过短正文与无正文：`too_short` / `content_unavailable`；
- L5 全文 + 高相关：三层结论一致（`ok`）；
- L6 degrade 相关：允许引用但带 `low_relevance` 标注；
- L7 旧 `evidenceEligible` 语义保持（reject 时理由 `irrelevant`）；
- L8 报告提示词明确区分 `citation_allowed` 与背景来源。

浏览器：`tests/browser/stage37.js` 新增断言，来源评估必须出现「可逐字引用」与「仅作背景：仅搜索摘要」，截图 `tests/browser/shots/37-workspace-citation-policy.png`。

## 5. 没有解决的问题

- 200 字阈值是经验值，未用真实任务做敏感性分析（PARTIAL）。
- 报告模型是否严格遵守「背景来源不得声称支持结论」只能靠逐字闸门兜底，未做真实模型抽检（NOT TESTED）。
- 摘要来源在 `citationAllowed=false` 下仍可参与观点分析，这是有意保留，但会拉低证据可验证率（已有 Part 3 指标口径）。
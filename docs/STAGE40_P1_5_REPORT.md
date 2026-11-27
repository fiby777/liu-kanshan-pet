# 阶段四十 P1-5：知识图谱增强实施报告

版本：0.40.0-dev
日期：2026-11-27
范围：跨报告关联、关系来源追踪（method/status/confidence/evidenceIds/explanation）、关系详情 UI、时效标记。不升级 KB Schema（仍为 v2），不改模型链、Runtime、DAG、Tool Registry、模型中心。

## 1. 目标与结论

| 要求 | 结果 |
| --- | --- |
| 跨报告关联 `linkReports` / `findCrossReportLinks` | PASS |
| 关联依据可区分：共同证据 / 共同来源 / 共同观点 / 仅概念重叠 | PASS |
| 纯关键词无证据只能是 `candidate` | PASS（真实数据 0.5 / candidate） |
| 关系保留 method、status、confidence、evidenceIds、explanation | PASS |
| 去重分级 exact / near / topic，只有 exact 合并 | PASS（本阶段只实现分级判定，未改沉淀合并策略） |
| 时效标记 freshness（current / possibly_outdated / superseded） | PASS（新沉淀写入；历史只读计算） |
| 不修改历史证据验证状态 | PASS（真实数据前后一致） |
| 知识空间关系筛选与详情 | PASS（全部关系 / 仅跨报告；方法、状态、置信度、证据数、依据） |
| Schema 版本 | 保持 v2，未迁移 |

结论：**PASS（结构性验证通过）**。真实知识库只有 2 份研究报告，跨报告关系只产生了 1 条 `candidate`（无共同证据），因此“共同证据 → verified”的真实样本仍为 NOT TESTED。

## 2. 实现

### 2.1 新增 `agent-core/kb/graph-links.js`

- `CROSS_REPORT_VERSION = "kb-links-1.0"`。
- `normalizeUrlKey(url)`：去 hash、去跟踪参数（utm_/spm/from/ref/share）、去尾斜杠、host 小写。
- `tokensOf(text)` / `jaccard(a,b)`：拉丁词（≥3，去停用词）+ 中文二元组。
- `classifyDuplicate(a,b)` → `exact | near | topic | distinct`：
  - 同规范化 URL → exact（0.95）
  - 同 canonical `metadata.evidenceId` → exact（0.95）
  - 正文相似 ≥ 0.85 → near
  - 相似 ≥ 0.3 或标题相似 ≥ 0.5 → topic
  - 否则 distinct
- `computeFreshness(asset)`：
  - 参考时间：`metadata.retrievedAt` → `publishedAt` → `source.retrievedAt` → `createdAt`
  - 阈值：technology / commodity / product / commerce 18 个月，academic / topic 36 个月
  - 已有 `superseded` 原样保留；超阈值 → `possibly_outdated`；缺少可解析时间 → `current` 并注明原因
- `buildCrossReportLink(state, { reportIdA, reportIdB })`：
  - 端点按 id 排序，保证正反序结果一致
  - 有共同 canonical 证据 → `related_to` / `verified` / 0.9，`evidenceIds` 填真实证据
  - 仅共同来源 URL → `related_to` / `inferred` / 0.7
  - 报告间存在 opposes/contradicts 观点关系 → `contradicts`（有共同证据 0.8 verified，否则 0.6 inferred）
  - 共同观点或概念重叠 ≥ 0.35 → `candidate`（0.3–0.5，`evidenceIds` 为空）
  - 无依据 → `null`（不建关系）
- `findCrossReportLinks(state, { limit })`：只读枚举全部报告对，不写库。

### 2.2 `agent-core/kb/service.js`

- 导入 `buildCrossReportLink / classifyDuplicate / computeFreshness / findCrossReportLinks / CROSS_REPORT_VERSION`。
- `decorate(asset, state)` 返回 `freshness`：优先 `metadata.freshness`，历史资产按只读方式即时计算，不写回。
- `depositResearch`：
  - 仅**新沉淀**报告写入 `metadata.freshness`；历史报告不写。
  - 沉淀完成后与既有 `research_report` 逐对计算 `buildCrossReportLink`，命中即以 `graphRelation` 写入（同 from/to/type 幂等合并 `evidenceIds`）。
- 新增 `findCrossReportLinks({ limit })`（只读）、`linkReports({ reportIdA, reportIdB })`（写关系；无依据抛 `KB_LINK_NOT_FOUND` 409）。
- 导出 `findCrossReportLinks / linkReports / classifyDuplicate / crossReportVersion`。

### 2.3 `agent-core/server.js`

- `GET /kb/cross-report-links?limit=50`：返回 `{ version, links }`，`kbFailure` 统一错误。
- `POST /kb/reports/link`：body `{ reportIdA, reportIdB }`，无依据返回 409。

### 2.4 前端 `js/knowledge-space.js` + `css/knowledge-space.css`

- 新增 `RELATION_TYPE_LABELS` / `RELATION_STATUS_LABELS` / `FRESHNESS_LABELS`。
- 详情头部显示时效徽章（信息较新 / 可能过时 / 已被取代）；历史无标记显示“未标记时效”。
- 知识关系区：
  - 筛选“全部关系（N）” / “仅跨报告（M）”
  - 每行显示关系类型、方向、对方标题（可点击跳转）、状态徽章、推断方法、置信度、证据数量、描述、依据
- 研究报告详情新增“跨报告关联”：
  - 按钮“计算跨报告关联”调用 `GET /kb/cross-report-links`
  - 列出与本报告相关的条目：类型、对方报告、状态、方法、置信度百分比、共同证据数、依据
  - 无结果时明确说明“需要共享证据、来源或观点”

## 3. 兼容与限制

- KB Schema 仍为 v2，无迁移、无版本升级、无历史数据改写。
- 历史报告 `freshness` 只在读取时计算，不写回（真实数据验证 `freshnessUnchanged=true`）。
- 历史证据 `verificationStatus` 不被跨报告关联改写（真实数据验证 `evidenceUnchanged=true`）。
- 相关性只在**报告对**之间建立；不自动合并报告、不自动删除节点。
- 概念重叠仅作 `candidate` 依据，不单独升级为 verified。
- 本次真实库只有 2 份报告，`related_to/verified`（共同证据）与 `contradicts` 的真实样本未出现。
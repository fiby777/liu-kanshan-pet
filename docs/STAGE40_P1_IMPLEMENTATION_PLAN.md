# 阶段四十 P1 实施计划

日期：2026-11-26
依据：`docs/STAGE40_P1_AUDIT_REPORT.md`
原则：只扩展现有模块，不重写 Runtime / DAG / Tool Registry / 模型中心 / 记忆 / 前端框架；不升级 KB Schema；不重建 0.40 发布包；不进入阶段四十一。

---

## 0. 总体策略

1. **审计先行**（已完成），每个子任务再出一次“模块级审计 + 设计”，然后测试先行、实现、验证、汇报。
2. **新能力以“评估层/结构层”形式插入**，不改变既有数据主流程：
   - P1-1 在 `addSources` 之后增加来源评估；
   - P1-2 在 `extractViewpoints` 之后增加 claim/argument/关系增强；
   - P1-3 在报告生成后增加追溯与质量扩展；
   - P1-4 在 `adaptiveExplore` 内增加缺口再评估与收益账本；
   - P1-5 在 `depositResearch` 后增加跨报告关联与过时标记。
3. **不伪造**：任何无法核验的结论必须落 `unverified / unavailable / suspected`，不得为了分数升级。
4. **预算不变**：12 步 / 10 工具调用 / 180s / 3 轮自适应 / 每轮 3 查询 / 总 6 查询。
5. **历史兼容**：只对新任务写入新字段；历史任务读取时降级显示，不迁移、不回写。

---

## 1. 实施顺序与交付物

| 阶段 | 内容 | 交付物 | 停止点 |
| --- | --- | --- | --- |
| P1-A | 总体审计 + 计划 | 本文件 + 审计报告 | 汇报，等确认 |
| P1-1 | 跨来源质量 | `docs/STAGE40_P1_1_REPORT.md` + `docs/STAGE40_P1_1_TEST_REPORT.md` | 汇报 |
| P1-2 | 多观点增强 | `docs/STAGE40_P1_2_REPORT.md` + `docs/STAGE40_P1_2_TEST_REPORT.md` | 汇报 |
| P1-3 | 报告质量 | `docs/STAGE40_P1_3_REPORT.md` + `docs/STAGE40_P1_3_TEST_REPORT.md` | 汇报 |
| P1-4 | 自适应优化 | `docs/STAGE40_P1_4_REPORT.md` + `docs/STAGE40_P1_4_TEST_REPORT.md` | 汇报 |
| P1-5 | 图谱增强 | `docs/STAGE40_P1_5_REPORT.md` + `docs/STAGE40_P1_5_TEST_REPORT.md` | 汇报 |
| P1-Z | 集成与回归 | `docs/STAGE40_P1_TEST_REPORT.md`、`STAGE40_P1_IMPLEMENTATION_REPORT.md`、`STAGE40_P1_FINAL_REPORT.md` | 停止 |

---

## 2. P1-1 跨来源研究质量

### 2.1 设计

新增 `agent-core/exploration/source-quality.js`，纯函数、无网络、无模型（模型仅在需要时由既有分析复用）：

```js
evaluateSource(source, { topic, researchType, now })
// → { score, reasons[], dimensions:{relevance, authority, completeness, verifiability, attribution, recency, originality}, unavailable[] }

checkIndependence(sources)
// → { pairs:[{a,b,relation:'duplicate'|'derived'|'cites'|'independent'|'uncertain', confidence, basis[]}], clusters, independentCount }

evaluateCoverage({ subQuestions, sources, viewpoints, gaps })
// → { score, reasons[], missing:[{type,detail}], typeDistribution, singleSourceShare }
```

- 相似度：URL 规范化 + 正文 3-gram Jaccard（本地计算，阈值 ≥0.85 才判 `duplicate`，0.6–0.85 判 `uncertain`，<0.6 不合并）。
- 标题**不参与**合并判定（审计已证明同标题可为不同回答）。
- 类型扩展：新增 `primary / documentation / personal / news`，保留旧枚举；`classifySourceType` 向后兼容。
- 元数据修复：`author` 归一为字符串（对象取 `name`），新增 `publishedAt`、`retrievedAt`；仅写入新任务。
- 主题策略：`research-types.js` 增加 `sourcePlanFor(type)`，返回优先类型数组与“必需类型”；`planSourceRound` 读取它，不改预算。

### 2.2 接入点

`research/executor.js`：`addSources` 后写 `task.sourceAssessment = { sources: {...}, independence, coverage }`；`executeReport` 前将 coverage 缺口并入 `gaps`（P1-4 复用）。

### 2.3 测试（预计 26）

`test-source-quality.js`：
类型识别 4（新枚举兼容、官方不代表可信、URL 不看标题）、质量评分 5（可解释、维度缺失→unavailable）、独立性 6（同 URL、转载正文相同、同问题不同回答不合并、标题相同不合并、uncertain、cites）、覆盖度 4（子问题缺来源、类型单一、单来源占比、无缺口）、主题策略 3、真实数据回归 4（用 `aa792b94` / `e42b76c4` 的 source 快照，离线）。

### 2.4 验收对应

来源类型识别 / 独立性 / 重复转载 / 质量评价 / 可解释理由 / 覆盖缺口 —— 全部有测试。

---

## 3. P1-2 多观点分析增强

### 3.1 设计

- `exploration/viewpoints.js`：观点内生成稳定 `claimId`（`clm_` + 内容哈希前 12 位，同内容跨来源同 ID）；保留现有字段。
- 新增 `exploration/arguments.js`：
  ```js
  extractArguments(analysis)
  // → [{argumentId, claimId, type:'premise'|'data'|'example'|'counterexample', text, sourceId, excerpt}]

  evaluateArguments({ viewpoint, arguments, evidence, analyses })
  // → { risks:[{kind:'irrelevant'|'causal'|'hasty_generalization'|'cherry_picking'|'missing_premise'|'counterexample', status:'confirmed'|'suspected'|'unknown', basis, evidenceIds}], score, unavailable? }
  ```
  规则先行（相关性/前提缺失/有反例），语义判断复用逐篇分析已产出的文本，不额外增加每篇一次大调用；必要时在报告生成阶段合并一次。
- `exploration/relations.js`：关系判定加入 `evidenceIds` 与前提/范围差异；支持 `partially_supports / qualifies / extends / depends_on / unrelated`（映射到 KB 已允许类型，避免改 schema 校验）。
- 冲突解释：`explainConflict(a, b)` → `{sameQuestion, definitionDiff, timeRangeDiff, metricDiff, evidenceDiff, factualConflict}`，每项 `confirmed/suspected/unknown`。
- 证据强度：`evidenceStrength(evidence, { viewpoint })` → `{directness, primarySource, verifiable, hasData, counterEvidence, crossConfirmed, score, reasons[]}`，禁止以数量替代强度。

### 3.2 接入点

`executor.js` 的 `executeReport` 前：`viewpoints → claims`、`arguments`、`relations`（增强）、`conflictExplanations`、`evidenceStrength`，写入任务字段；报告生成 prompt 增加结构化输入。

### 3.3 测试（预计 24）

claim 稳定 ID 3、视图点提取 3、argument 提取 4、风险识别 5（confirmed/suspected/unknown 各断言）、关系 4、冲突解释 3、证据强度 2。

---

## 4. P1-3 研究报告质量

### 4.1 设计

- 新增 `exploration/traceability.js`：
  ```js
  traceClaims({ report, claims, viewpoints, evidence, sources })
  // → { items:[{conclusionId, claimId, viewpointIds, evidenceIds, sourceIds, excerptOk, status:'supported'|'partial'|'insufficient'|'contradicted'|'unverifiable'}] }
  ```
  只使用 P0 统一验证结论（`evidenceIndex`），不重算、不升级。
- `quality.js` 增加第四维 `analysisDepth`（权重调整需保持旧字段语义：`completeness 0.30 / evidenceReliability 0.40 / topicCoverage 0.15 / analysisDepth 0.15`，旧字段名不变），新增 `grade: 'high'|'moderate'|'low'|'insufficient'` 与 `gradeReason`；同时保留 `status/label` 旧值，新增映射 `good→high / partial→moderate / low→low / insufficient_evidence→insufficient`。
- 报告结构：`research-report.js` 增加 `scope / method / oneLineConclusion / dataGaps`，缺资料章节写“资料不足”，不得由模型补齐。
- `partial` 强制：来源失败、分析失败、引用不足、综合失败任一 → `completion='partial'`，不得 complete。

### 4.2 测试（预计 22）

追溯 6（supported/partial/insufficient/contradicted/unverifiable/空摘录拦截）、质量 6（四维、可解释、unavailable、等级映射、旧字段保留）、报告结构 4、partial 4、真实报告快照 2。

---

## 5. P1-4 自适应研究优化

### 5.1 设计

- `gaps.js` 新增 `missing_counterargument / outdated_information / missing_primary_source / incomplete_coverage`；每个缺口带 `confidence` 与 `basis`（避免臆测：必须引用不存在/不足的具体 ID）。
- `adaptive.js`：
  ```js
  planNextRound({ gaps, usedQueries, budget, sourceTypes })
  shouldStopAfterRound({ round, resolvedGaps, newIndependentSources, qualityDelta, budget })
  ```
  停止原因新增 `marginal_benefit_low`、`key_evidence_sufficient`、`budget_exhausted`、`timeout`、`cancelled`、`tool_unavailable`，并区分“预算耗尽”与“研究充分”。
- 轮次账本扩展：`qualityBefore/qualityAfter`、`newEvidence`、`resolvedGapIds`、`unresolvedGapIds`、`independentSources`、`elapsedMs`、`failureReasons`。

### 5.2 测试（预计 20）

缺口 6、规划 5、去重 3（同查询/近义查询/同 URL）、停止 6（含预算与超时、用户取消）。

---

## 6. P1-5 知识图谱质量增强

### 6.1 设计（Schema v2 内完成，不升级版本）

- 跨报告关联：`kb/service.js` 新增 `linkReports({ reportIdA, reportIdB, basis })` 与 `findCrossReportLinks(state)`：
  - 依据：共享 canonical evidenceId、共享来源 URL、观点 claim 哈希相同、概念词重叠 ≥ 阈值且**有共同证据**；
  - 关系类型复用 `related_to / supports / contradicts`，带 `method:'rule'`、`status`、`confidenceScore`、`evidenceIds`、`explanation`；
  - 纯关键词重叠且无证据 → `candidate`，不建 `verified`。
- 去重分级：`classifyDuplicate(a,b)` → `exact / near / topic`；只对 `exact`（同 URL 或同 canonical 证据）合并，`near` 标 `uncertain`，`topic` 不合并。
- 过时标记：资产 `metadata.freshness = {retrievedAt, publishedAt, status:'current'|'possibly_outdated'|'superseded', notedAt}`；由 `retrievedAt` 与主题时效阈值计算，不改历史状态。
- UI：知识空间增加“跨报告”筛选（关系类型/证据状态/来源类型）与关系详情；不复用大型可视化库。

### 6.2 测试（预计 18）

跨报告关联 5、无证据不建强关系 3、去重分级 4、历史证据状态保留 3、过时标记 2、幂等 1。

---

## 7. 集成与回归（P1-Z）

1. 全后端 `npm test`（预计 634 + 新增 ≈110 → 约 740）。
2. 浏览器：`stage37`、`stage35`、`functional`、`edge-cases`、`stage37-real`。
3. 真实研究 3 主题（技术 / 争议 / 产品），每主题记录：来源构成、独立性、观点数、有效证据、引用验证、质量四维、自适应轮次与停止原因、耗时与调用次数。
4. P0 回归专项：`evidence-verify`、`citation`、`kb-evidence-graph`、`quality-v2`。

真实研究若因网络/额度失败，标注 **BLOCKED / NOT TESTED**，不得以 Mock 代替。

---

## 8. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 新增评估增加耗时 | 纯本地计算优先；模型调用合并进既有逐篇分析与报告生成 |
| 历史任务无新字段 | 读取降级、不写回；UI 显示“历史数据无来源评估” |
| 关系类型与 KB 校验冲突 | 新增类型先映射到 v2 允许集合，扩展 `RELATION_TYPES` 需另提申请 |
| 质量权重调整影响旧对比 | 保留旧 `score/status/label`，新增 `grade` 与四维；文档标注版本 |
| 论证评估误判 | 一律 `confirmed/suspected/unknown` 三级，`suspected` 不得写成事实 |
| 跨报告误关联 | 必须有共同证据；否则 `candidate`，不建 verified |

---

## 9. 工作量与停止点

| 子任务 | 预计改动 | 预计测试 | 停止条件 |
| --- | --- | --- | --- |
| P1-1 | 新增 1 文件 + 改 3 | 26 | 测试通过 + 报告 + 汇报 |
| P1-2 | 新增 1 + 改 3 | 24 | 同上 |
| P1-3 | 新增 1 + 改 2 | 22 | 同上 |
| P1-4 | 改 2 + 新增 0 | 20 | 同上 |
| P1-5 | 改 2 + 改 UI 2 | 18 | 同上 |
| P1-Z | 全量回归 + 3 真实主题 | — | 最终报告 |

每个子任务完成即停止汇报，等待确认后再进入下一项；不自动进入阶段四十一，不重建 0.40 安装包。
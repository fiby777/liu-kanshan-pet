# P1-4 自适应研究优化 —— 设计与实现说明

版本：`0.40.0-dev`（未发布）
模式：不重写 Runtime / DAG / Tool Registry / 模型中心 / 记忆；不升级 KB Schema；不重建 0.40 安装包。
范围：缺口识别、缺口字段、自适应搜索规划、查询去重、预算复用、停止条件、轮次效果评价。

## 1. 审计：P1-3 之前的状态

| 关注点 | 改造前 | 问题 |
| --- | --- | --- |
| 缺口检测 | `exploration/gaps.js` 只有 `missing_evidence` / `single_source` / `missing_price` / `unresolved_conflict` / `incomplete_coverage`，全部按固定优先级输出 | 无法表达“缺少一手来源”“缺少反方”“缺必需来源类型”“只有摘要没有正文” |
| 缺口字段 | `id/type/description/relatedViewpointIds/queryCandidates/priority/blockedReason/preferredSource/sourceReason/status` | 没有置信度、没有“观测到还是规则推测”、没有依据、没有必需来源类型 |
| 轮次规划 | `planNextRound` 按缺口顺序取查询，最多 3 条 | 不检查历史查询，近义改写会重复搜索；不区分预算耗尽与“研究充分” |
| 停止条件 | `low_return` / `no_new_sources` / `max_rounds` / `search_budget` | 无法区分超时、取消、工具不可用、预算耗尽、边际收益过低 |
| 效果评价 | 只记录 `newSources` / `newAnalyses` | 没有独立来源增量、证据增量、质量变化、缺口消解数量 |

## 2. 缺口模型（`agent-core/exploration/schema.js`）

`normalizeGap` 新增字段（保留全部旧字段）：

```js
{
  id, gapId,                 // 同值，便于外部引用
  type, description,
  relatedViewpointIds, relatedClaimIds,
  queryCandidates: [],
  priority, blockedReason,
  preferredSource, sourceReason, status,
  requiredSourceTypes: [],   // ≤8 个，每个 ≤40 字符
  confidence: 0.5,           // 0–1
  provenance: {
    detector,                // 产生该缺口的检测器
    observed,                // true=观测到的事实；false=规则推测
    observedAt,
    basis: []                // ≤12 条可读依据
  }
}
```

## 3. 缺口检测（`agent-core/exploration/gaps.js`）

`detectGaps({ viewpoints, relations, evidence, researchType, sources, analyses, subQuestions, sourceAssessment, now })`，输出上限 24 条。

| 类型 | 触发条件 | confidence | observed | 依据示例 |
| --- | --- | --- | --- | --- |
| `missing_evidence` | 观点绑定证据 0 条 | 0.9 | true | `观点 vp_1 绑定证据 0 条` |
| `single_source` | 观点仅 1 个来源 | 0.8 | true | `观点 vp_1 仅来自 1 个来源` |
| `missing_price` | 商品/产品类，来源与证据均无价格文本 | 0.5 | true | `来源与证据中未出现价格文本`；`blockedReason` 说明无电商/价格接口，不可伪造 |
| `unresolved_conflict` | 关系含 `conflicts/opposes/contradicts` | 0.85 | true | `vp_1↔vp_2` |
| `missing_counterargument` | 有来源主张 ≥2 且反对关系 0 | 0.7 | true | `反对关系 0 条` |
| `missing_primary_source` | 有来源但无 `primary/official/documentation/academic` | 0.85 | true | 类型分布 |
| `missing_source` | 研究类型必需来源类型缺失 | 0.9 | true | `缺少必需来源类型：documentation、official` |
| `incomplete_coverage` | 覆盖度 <60 或有子问题无来源 | 0.75–0.8 | true | `coverage=48`、`仅 1/8 个子问题有可用来源` |
| `insufficient_context` | 有来源但无全文，存在摘要/部分正文 | 0.8 | true | 内容状态分布 |
| `outdated_information` | 最新来源超过 18（技术/商品）或 36 个月 | 0.5 | false（规则推测） | `最新来源发布于 2020-01` |

必需来源类型：`technology → documentation + official`、`academic → academic`、`commodity/product → commercial + official`、`topic/其他` 不强制。

## 4. 自适应规划（`agent-core/exploration/adaptive.js`）

- `ADAPTIVE_LIMITS`：最多 3 轮、每轮最多 3 次搜索、总计 6 次、每轮最多 3 个新查询。
- `querySimilarity(a, b)`：字符 bigram 集合的 Jaccard 相似度；`isNearDuplicateQuery(query, used, 0.75)` 判定近义。
- `planAdaptiveRound({ round, gaps, history, researchType, limits, budget, elapsedMs, maxElapsedMs, cancelled, toolUnavailable })`：
  1. 先短路：`cancelled` → `tool_unavailable` → `timeout` → `budget_exhausted` → `max_rounds`；
  2. 否则调用既有 `planSourceRound` 得到 provider/gapId 计划；
  3. 过滤掉与历史查询近义（≥0.75）的查询；
  4. 有候选但全被去重 → `no_new_queries`；完全无候选 → `only_blocked_gaps`。
- 旧 `planNextRound` / `shouldStopAfterRound` 保留，供旧测试与兼容调用。

## 5. 停止原因

`STOP_REASONS`：

```
question_covered        问题已覆盖
key_evidence_sufficient 关键证据已充分
no_new_value            新搜索无价值
marginal_benefit_low    边际收益过低
budget_exhausted        搜索预算耗尽
max_rounds              达到轮次上限
timeout                 研究超时
cancelled               用户取消
tool_unavailable        检索工具不可用
no_new_queries          没有新的检索问题
only_blocked_gaps       剩余缺口均受限
```

`decideAfterRound` 判定顺序：取消 → 工具不可用 → 超时 → 预算耗尽 → 轮次上限 → 新增独立来源与证据都为 0（`no_new_value`）→ 质量下降且无新证据（`marginal_benefit_low`）→ 无高优先级缺口且质量 ≥70（`key_evidence_sufficient`）→ 质量 ≥60 且有新证据（`question_covered`）→ 继续。

**预算耗尽与超时永远不会被描述为“研究充分”**：两者在排序上优先于 `key_evidence_sufficient`。

## 6. 轮次账本

`evaluateRound(...)` 输出并写入 `task.adaptiveRounds[i]`：

```js
{
  newSources, newIndependentSources, newEvidence,
  qualityBefore, qualityAfter, qualityDelta,
  resolvedGapIds, unresolvedGapIds,
  marginalBenefit,          // 归一后的边际收益（0–1）
  elapsedMs, failureReasons // 例如 web_search_failed: 超时
}
```

`marginalBenefit` 由新增独立来源、新增证据与质量变化归一得到；没有新增时为 0，不产生虚假提升。

## 7. 执行器接入（`agent-core/research/executor.js`）

- `createResearchExecutor` 新增 `maxTaskMs`（默认 0 = 不限）；服务层通过 `LKS_RESEARCH_MAX_MS`、`LKS_RESEARCH_MAX_TOOL_CALLS` 读取（默认 0 / 64），仅用于验证停止条件，不改变默认行为。
- `adaptiveExplore` 每轮：构建缺口 → `planAdaptiveRound` → 逐条搜索（知乎/Web）→ 新增来源分析 → `evaluateRound` → `decideAfterRound`。
- 失败检索与分析失败写入 `record.failureReasons`（`web_search_failed:`、`zhihu_search_failed:`、`analysis_failed:`），并在 UI 展示。
- `buildExploration` 的 `detectGaps` 现在接收 `sources / analyses / subQuestions / sourceAssessment`，缺口依据来自真实任务数据。

## 8. 前端（`js/knowledge-workspace.js`）

- `stopReasonLabel` 覆盖全部 P1-4 停止原因；`gapTypeLabel` 覆盖全部缺口类型。
- 轮次行显示：知乎/Web 搜索数、失败数、新增来源、新增独立来源、新证据、新分析、`质量 40→47 · 变化 +7 · 边际收益 62% · 消解缺口 1 · 剩余缺口 2 · 本轮失败：…`。
- 未解决缺口行显示：类型、置信度、`观测到/规则推测`、依据、偏好来源、状态、受限原因。
- `.lks-ws-round-label` 固定不换行，避免窄栏把“第 1 轮”拆行。

## 9. 测试

- `agent-core/test/test-adaptive-v2.js`：26 条（缺口 10 类断言、规划 8 类、停止原因覆盖、决策 5 条、账本 2 条、旧接口回归）。
- 回归：`test-research-executor.js`、`test-exploration.js` 29/29。
- 浏览器：`tests/browser/stage37.js` 8/8（含轮次账本与缺口依据断言），Mock 数据同步更新。
- 全后端：750/750（`tests/backend-p1-4.log`）。

## 10. 限制

- 缺口检测是规则实现，不调用模型；复杂语义冲突仍依赖 P1-2 的关系判定。
- 真实研究中 Web 搜索可能被路由忽略（取决于来源偏好与配额），此时 `missing_primary_source` 会持续存在并被如实报告。
- `outdated_information` 属规则推测（`observed=false`），不应作为唯一依据停止研究。
- 图谱/UI 大列表未压测；真实研究耗时受模型队列影响。
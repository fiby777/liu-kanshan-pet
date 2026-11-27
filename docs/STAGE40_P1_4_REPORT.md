# P1-4 自适应研究优化 —— 实施报告

版本：`0.40.0-dev`（未重建发布包）
范围：缺口识别、缺口字段、自适应搜索规划、查询去重、预算复用、停止条件、轮次效果评价、UI 账本。
约束遵守：未改 Runtime / DAG / Tool Registry / 模型中心 / 记忆；未升级 KB Schema；未重建 0.40 安装包；未进入 P1-5。

## 1. 为什么改（P1-3 之后暴露的问题）

P1-3 完成后真实研究仍出现三类“看起来像研究完成、实际没做到”的情况：

1. 同一批缺口（`single_source` / `missing_evidence`）一次能产生十几条，搜索词却是整句主张，Bing 返回“风筝与风”之类无关页，却被记为“新增来源 0 → 新搜索无价值”。
2. 停止原因只有 `low_return` / `no_new_sources` / `max_rounds` / `search_budget`，无法区分“研究已充分”“新搜索无价值”“预算耗尽”“超时”“用户取消”“工具不可用”。
3. 轮次只记录 `newSources` / `newAnalyses`，没有独立来源增量、证据增量、质量变化、缺口消解数量，无法判断这一轮到底有没有用。

P1-4 的目标是让自适应探索变成“缺口驱动 + 有预算 + 有停止理由 + 可评价”的闭环，并且所有判断都能在真实数据上被复核。

## 2. 缺口模型

`agent-core/exploration/schema.js` 的 `normalizeGap` 新增字段（旧字段全部保留）：

```js
{
  id, gapId,                    // 同值，便于外部引用
  type, description,
  relatedViewpointIds, relatedClaimIds,
  queryCandidates: [],
  priority, blockedReason,
  preferredSource, sourceReason, status,
  requiredSourceTypes: [],      // ≤8 项，每项 ≤40 字符
  confidence: 0.5,              // 0–1
  provenance: {
    detector: "rule",           // rule | model
    observed: true,             // true=观测到的缺口；false=规则推测
    observedAt: "ISO",
    basis: []                   // ≤12 条人可读依据
  }
}
```

`agent-core/exploration/gaps.js` 重写 `detectGaps`，上限 24 条：

| 类型 | 触发条件 | 置信度 | 观测/推测 |
| --- | --- | --- | --- |
| `missing_evidence` | 观点绑定证据 0 条 | 0.9 | 观测到 |
| `single_source` | 观点只有 1 个来源 | 0.8 | 观测到 |
| `missing_price` | 商品/产品任务中证据与来源都没有价格文本 | 0.5 | 观测到（受限缺口，`blockedReason` 说明没有价格 API，不可伪造） |
| `unresolved_conflict` | 关系含 `conflicts/opposes/contradicts` | 0.85 | 观测到 |
| `missing_counterargument` | 有来源主张 ≥2 且反对关系 0 | 0.7 | 观测到 |
| `missing_primary_source` | 有来源但无 primary/official/documentation/academic | 0.85 | 观测到 |
| `missing_source` | 缺少研究类型必需来源（technology→documentation+official；academic→academic；commodity/product→commercial+official） | 0.9 | 观测到 |
| `incomplete_coverage` | `sourceAssessment.coverage.score < 60` 或子问题无来源 | 0.75–0.8 | 观测到 |
| `insufficient_context` | 有来源但没有 FULL_TEXT，且存在 SUMMARY_ONLY/PARTIAL_TEXT | 0.8 | 观测到 |
| `outdated_information` | `publishedAt` 超过 18 个月（technology/commodity/product）或 36 个月 | 0.5 | 规则推测 |

降噪：返回前按 `类型|关联观点|描述` 去重；`missing_evidence` / `single_source` 各最多 4 条；executor 合并 `sourceAssessment.gaps` 时只补充 `baseGaps` 中不存在的类型，避免 0.5 的推测条目重复刷屏。

查询生成：`topicOf()` 从 `task.originalQuery` 提取 ≤24 字主题，`queryFor()` 以主题为主、主张前 14 字为辅，生成 `${topic} 案例 数据` / `${topic} 官方 文档` / `${topic} 不同观点` 等；不再把整句主张直接丢给搜索引擎。

## 3. 自适应规划与预算

`agent-core/exploration/adaptive.js`：

- `ADAPTIVE_LIMITS`：最多 3 轮、每轮 3 条、总计 6 条、每轮新查询 3 条（沿用）。
- `STOP_REASONS`：`question_covered` / `key_evidence_sufficient` / `no_new_value` / `marginal_benefit_low` / `budget_exhausted` / `max_rounds` / `timeout` / `cancelled` / `tool_unavailable` / `no_new_queries` / `only_blocked_gaps`。
- `querySimilarity()`（bigram Jaccard）与 `isNearDuplicateQuery()`（阈值 0.75）：与历史查询近义改写不再重复搜索；有候选但全被去重返回 `no_new_queries`，没有任何候选返回 `only_blocked_gaps`。
- `planAdaptiveRound({round, gaps, history, researchType, limits, budget, elapsedMs, maxElapsedMs, cancelled, toolUnavailable})`：先按取消 / 工具不可用 / 超时 / 预算耗尽 / 轮次上限短路，再规划查询。
- `evaluateRound()`：`newSources` / `newIndependentSources` / `newEvidence` / `qualityBefore` / `qualityAfter` / `qualityDelta` / `resolvedGapIds` / `unresolvedGapIds` / `marginalBenefit` / `elapsedMs` / `failureReasons`。
- `decideAfterRound()`：`cancelled → tool_unavailable → timeout → budget_exhausted → max_rounds → no_new_value → marginal_benefit_low → key_evidence_sufficient（质量 ≥70 且无高优缺口） → question_covered（质量 ≥60 且有新证据）`。
- 旧 `planNextRound` / `shouldStopAfterRound` 保留，`test-exploration.js` 9/9 回归通过。

预算复用：`budget.toolCalls` / `budget.maxToolCalls` 直接取任务真实的工具调用计数，不再单独维护一份“剩余预算”，避免两套计数漂移。

## 4. 执行器接入（`agent-core/research/executor.js`）

- `createResearchExecutor` 新增 `maxTaskMs`；`agent-core/research/service.js` 通过 `LKS_RESEARCH_MAX_MS`（默认 0 = 不限）与 `LKS_RESEARCH_MAX_TOOL_CALLS`（默认 64）注入，仅供验证停止条件使用。
- `adaptiveExplore` 改用 `planAdaptiveRound` / `evaluateRound` / `decideAfterRound`，每轮保存 `gapIdsBefore`、`sourcesBefore`、`evidenceBefore`、`independentBefore`、`qualityBefore`、`decision`、`failureReasons`，写入 `task.adaptiveRounds` 与 `task.adaptiveStopReason`。
- 质量分来源修正：`qualityScoreOf(task)` 优先 `buildQuality(task).overall.score`，为空时回落 `buildQualityV3(...).score`，并记录 `qualityBasis`；此前读 `qualityOf().overall` 得到 `null`，导致账本里质量变化恒为 0。
- 时间预算在**步骤之间**和**逐篇分析之间**都强制生效（`deadlineAt` / `deadlinePassed()`），不是等所有步骤跑完才贴标签。
- 工具预算耗尽改为**以任务状态为准**（`!canCall(task)`），因为工具层错误可能被包装成别的错误码；命中后记录 `stopReason:"研究工具调用达到本次预算"`、`adaptiveStopReason:"budget_exhausted"`、`completion:"partial"`。
- 超时命中后记录 `stopReason:"研究超出时间预算"`、`adaptiveStopReason:"timeout"`、`completion:"partial"`。
- 跨来源回退：一条查询在主来源失败/无新增时，向另一来源再试一次（每轮每 provider 最多一次），记录 `fallbackSearches`。
- 搜索相关性闸门：`agent-core/web/search.js` 的 `isRelevant()` 用英文词 + 中文二元组做关键词重叠判断；全部结果都不相关时抛 `WEB_NO_RELEVANT`，不再把“百度百科·风筝与风”这类页面当成新增来源。

## 5. 前端账本（`js/knowledge-workspace.js`）

- `stopReasonLabel` 覆盖 P1-4 全部停止原因（问题已覆盖 / 关键证据已充分 / 新搜索无价值 / 边际收益过低 / 搜索预算耗尽 / 达到探索轮次上限 / 研究超时 / 用户取消 / 检索工具不可用 / 无新增来源 / 没有新的检索问题 / 剩余缺口均受限）。
- `gapTypeLabel` 覆盖 10 类缺口中文名。
- 轮次行：新增来源、新增独立来源、新证据、`质量 X→Y`、变化、边际收益、消解缺口、剩余缺口、本轮失败原因。
- 缺口行：类型、置信度、`观测到` 或 `规则推测`、依据文本、偏好来源、状态；受限缺口也列出。

## 6. 真实运行结果

| 任务 | 目标 | 状态 | 停止原因 | 轮次 | 来源 | 缺口 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `research_65d446873255490fbd0e9ca9` | 中小企业 AI Agent 成本 | completed/partial | `no_new_value` | 1 | 6 | — | 搜索词是整句主张，返回无关页；触发质量分/查询修复 |
| `research_dde443692c1341049e93c4a0` | 同上 | completed/partial | `no_new_value` | 1 | 6 | 20 | 新增 3 条 `v.qq.com` 垃圾来源（509/22/482 字），仍判无价值 |
| `research_03ecae6aa93848edbef2f3a0` | Node.js vs Deno | completed/partial | `no_new_value` | 1 | 6 | 8 | 3 知乎 PARTIAL_TEXT + 3 Web（nodejs.org SUMMARY_ONLY 127 字） |
| `research_cb52d4e94b774cb7b82f37aa` | Node.js vs Deno | completed/partial | `no_new_value` | 1 | 6 | 10 | 6 来源全知乎 PARTIAL_TEXT；Web 1 次 + 知乎回退，0 新增 |
| `research_ae38f520c3a74489befcb0b2` | Node.js vs Deno（预算 3 次工具） | completed/partial | `budget_exhausted` | 0 | 6 | 0 | 工具调用 3 次即停；仍保留来源与警告 |
| `research_c44229fea896424c96001152` | Node.js vs Deno（时间预算 20s） | completed/partial | `timeout` | 0 | 6 | 0 | 30s 内停止，未继续跑完 12 个步骤 |
| `research_8a83a43ebff14ef5868726f9` | Node.js vs Deno（分析中取消） | cancelled/partial | 用户取消 | 0 | 6 | 0 | 192s 时在第 1 篇分析后取消，未启动新的分析 |

结论：

- 缺口驱动规划、查询去重、预算复用、8 类停止原因、轮次账本在真实数据上工作，并能在 UI 上看懂。
- **未达成的部分**：真实的“新增来源 → 质量提升”轮次没有出现。原因是 Web 检索在真实环境不稳定（Bing 偶发 `fetch failed`、返回无关页），知乎单次搜索条数固定，第二轮往往没有新来源可加，因此真实研究几乎都停在 `no_new_value`。这是检索侧问题，不是账本或缺口算法的问题，故 P1-4 整体判定 **PARTIAL**，不伪造“质量提升”样本。
- 观点冲突与缺反方的真实触发（`unresolved_conflict` / `missing_counterargument` 驱动轮次）本轮未出现，标记 NOT TESTED。

## 7. 限制与未做

- 未重建 0.40 发布包；未改模型路由、KB Schema、Runtime/DAG/Tool Registry。
- `outdated_information` 依赖真实 `publishedAt`，知乎工具不返回发布时间，真实样本中该项未触发。
- 真实“冲突驱动检索”与“反方补齐后质量提升”未验证。
- 预算耗尽/超时/取消时若报告尚未生成，`partialReasons` 为空（报告层原因只在有报告时产生），此时以 `stopReason` + `adaptiveStopReason` + `warnings` 为准。
- 取消任务时 `adaptiveStopReason` 为空（取消发生在分析阶段，不是轮次决策），文档与 UI 以 `status=cancelled`、`stopReason=用户取消` 表达。
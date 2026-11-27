# P1-1 跨来源质量增强：实施报告

- 阶段：阶段四十 P1-1（跨来源质量增强）
- 版本：0.40.0（未重建发布包）
- 状态：实现完成，真实任务验证通过；整体 PARTIAL（真实混合来源未发生，详见限制）
- 依赖：P0-1 引用验证、P0-2 质量、P0-3 来源路由、P0-4 关系溯源、P0-5 证据图谱

## 1. 背景

P1 审计（`docs/STAGE40_P1_AUDIT_REPORT.md`）基于真实任务数据发现四个问题：

1. 质量卡只有一个笼统分数，来源数量、来源类型、独立性与覆盖度没有进入评分。
2. 知乎来源作者字段出现 `"[object Object]"`，属于元数据未规范化。
3. 来源对象没有 `publishedAt` 字段，无法区分“没有发布时间”和“字段缺失”。
4. 同一问题下的不同回答可能标题相同、URL 不同，不能按标题合并；此前没有任何独立性判断，也没有“不确定就不合并”的通道。

P1-1 只解决这四点：给跨来源质量一个可解释、可复现、不夸大事实的评估，并把结果落到任务、UI 和探索缺口里。

## 2. 范围与不做的事

做：

- 新增来源质量评估模块与 7 个维度。
- 规范化来源作者、发布时间、URL。
- 独立性判定（重复、派生、不确定、独立）。
- 子问题覆盖度与必需来源类型检查。
- 评估结果进入 `task.sourceAssessment`，前端展示，缺口进入探索 gaps。
- 历史任务只读兼容。

不做：

- 不改 P0 引用/证据验证标准（`ev-verify-1.0` 保持唯一事实源）。
- 不升级 KB Schema（仍为 v2），不改知识库沉淀规则。
- 不改 Agent Runtime/DAG/Tool Registry/模型链/记忆。
- 不重建 0.40 安装包/发布 ZIP。
- 不进入 P1-2 至 P1-5。

## 3. 设计

设计文档：`docs/STAGE40_P1_1_DESIGN.md`。

### 3.1 来源评分（7 维）

| 维度 | 权重 | 判定依据 |
| --- | --- | --- |
| relevance 相关性 | 0.20 | 来源关联子问题数与查询词命中 |
| authority 权威性 | 0.15 | 来源类型（official/academic/documentation/primary 高；community/personal 低） |
| completeness 完整性 | 0.20 | 可用正文长度与摘录长度 |
| verifiability 可核验性 | 0.20 | 是否有 URL、是否有可核验正文/摘录 |
| attribution 归属清晰度 | 0.10 | 作者与发布时间都缺失则为 null |
| recency 时效性 | 0.10 | 发布时间距今；无发布时间则为 null |
| originality 原创性 | 0.05 | 有正文且非明显转载；无正文则为 null |

规则：

- 缺失维度从分母中剔除后重新归一，不按 0 分计算。
- 可用维度少于 3 个 → `status: "unavailable"`、`score: null`，并给出 `reasons`。
- 分数 0–100 四舍五入；`version = "source-quality-1.0"`。
- 评估异常不阻断研究流程，记录 `task.sourceAssessment.error`。

### 3.2 独立性判定

- 同规范化 URL → `duplicate`。
- 正文相似度（3-gram Jaccard）≥ 0.85 且作者相同或缺失 → `duplicate`。
- 相似度 0.6–0.85 且有转载声明 → `derived`。
- 相似度 0.6–0.85 但无任何依据 → `uncertain`，**不合并**，并在 UI 与 gaps 中暴露。
- 相似度 < 0.6 → `independent`。
- 来源正文/摘录少于 80 字符 → `uncertain`（信息不足，不推断）。

### 3.3 覆盖度

- 子问题覆盖 50%：有可用来源的子问题数 / 子问题总数。
- 来源类型多样性 25%：实际类型数 / 期望类型数。
- 可核验比例 25%：有 URL 且有正文或摘录的来源占比。
- 结合研究类型（`sourcePlanFor`）给出 `requiredMissing`：技术类要求 documentation + official，商品类要求 commercial，学术类要求 academic。

### 3.4 数据结构

`task.sourceAssessment`：

```js
{
  version: "source-quality-1.0",
  computedAt: ISO,
  researchType: "technology",
  summary: { total, assessed, partial, unavailable, averageScore, independentCount, typeDistribution },
  sources: { [sourceId]: { score, status, dimensions, available, unavailable, reasons, version } },
  independence: { pairs, clusters, uncertain, independentCount },
  coverage: { score, subQuestionCoverage, typeDiversity, verifiableRatio, distribution, requiredMissing, reasons, version },
  gaps: [{ type, description, preferredSource, ... }],
  error: ""
}
```

历史任务没有该字段 → `null`，UI 显示“历史数据无来源评估”，不推断、不回填。

### 3.5 来源类型扩展

`exploration/sources.js` 在原有 official/academic/community/user_experience/news/commercial/unknown 基础上新增：

- `primary`：一手来源（如 sec.gov、who.int）。
- `documentation`：官方文档（docs.python.org、nodejs.org、react.dev 等）。
- `personal`：个人博客/专栏（substack、medium、github.io 等）。

原有映射（learn.microsoft.com → official 等）保持不变，避免历史数据语义漂移。

## 4. 实现文件

| 文件 | 改动 |
| --- | --- |
| `agent-core/exploration/source-quality.js` | 新增：URL 规范化、作者/时间规范化、文本相似度、单来源评分、独立性、覆盖度、缺口、整体评估（`assessSources`） |
| `agent-core/exploration/sources.js` | 新增 primary/documentation/personal 类型与域名规则 |
| `agent-core/exploration/research-types.js` | 新增 `SOURCE_PLANS` 与 `sourcePlanFor(type)` |
| `agent-core/research/executor.js` | `addSources` 写规范化 `author/publishedAt`；`executeAnalysis` 末生成评估；`adaptiveExplore` 每轮重算；`buildExploration` 把评估缺口并入 gaps |
| `agent-core/research/schema.js` | 新增 `normalizeSourceAssessment`，任务规范化保留 `sourceAssessment` |
| `js/knowledge-workspace.js` | 报告详情新增“来源评估”区块（统计、类型分布、覆盖度、不确定对、逐条来源） |
| `css/knowledge-workspace.css` | 来源评估区块样式 |
| `tests/browser/mock-agent-core.js` | 报告 mock 增加 2 条来源与 `sourceAssessment`（含 uncertain 对） |
| `tests/browser/stage37.js` | 新增来源评估断言与截图 `37-workspace-source-assessment.png` |
| `agent-core/test/test-source-quality.js` | 新增 27 条测试 |

## 5. 兼容与历史数据

- 历史任务读取时不改写文件；`sourceAssessment` 缺失 → `null`。
- 前端对缺失字段显示“作者未知”“发布时间未知”“历史数据无来源评估”“类型未知”，不做默认值伪装。
- 新任务写入前经 `normalizeSourceMeta`，对象作者只取 `name/nick/username/id`，`"[object Object]"` 视为缺失。
- KB 沉淀不因评估变化而改变验证状态（仍以报告 `verificationStatus` 为唯一事实源）。

## 6. 真实任务验证

真实任务：`research_994b2b7db94e44bb9dbc4fad`（3 来源，212,755ms，completed / partial）。

| 项目 | 结果 |
| --- | --- |
| 来源数 / 分析数 | 3 / 3 |
| 来源类型 | community ×2、user_experience ×1 |
| 作者 | 吴怼怼、Leon、Fonda（`badAuthors=0`、`missingAuthors=0`） |
| 发布时间 | 3 条均为 null（知乎工具未提供） |
| 评估版本 | `source-quality-1.0` |
| 已评估 / 无法评估 | 3 / 0，平均分 60 |
| 独立来源数 | 3（不确定 0、聚类 0） |
| 覆盖度 | 48 分；子问题覆盖 0.13；可核验比例 1 |
| 必需类型缺失 | documentation、official |
| 评估缺口 | `missing_primary_source(web)`、`incomplete_coverage(mixed)` |

评估缺口已进入 `explorationGapTypes`，供自适应轮次使用。

## 7. 限制与未测项

- **真实混合来源未发生**：本轮真实路由只返回知乎来源，没有 Web 来源。因此“知乎 + Web 混合来源”的评分与独立性只在单元测试和 mock UI 中验证，真实混合为 NOT TESTED。
- **发布时间普遍缺失**：知乎 CLI 结果不含发布时间，recency 维度按“不可用”剔除；这是事实限制，不推断。
- 平均分只统计可评估来源，不等于全部来源质量。
- 大来源量（>12）性能未压测。
- 历史任务的 UI 展示由只读逻辑保证，未逐个历史任务人工截图复核。
- 未重建发布包，未进入 P1-2。

## 8. 结论

P1-1 通过：来源元数据规范化、7 维质量、独立性、覆盖度与缺口进入任务/UI/探索，真实任务数据可复现（`tests/p1-1-real.json`），且未降低 P0 验证标准、未改 KB Schema、未改模型链。

整体标记 **PARTIAL**（真实混合来源未发生），等待验收后再进入 P1-2。
# 阶段四十 P1 总体审计报告

日期：2026-11-26
范围：阶段四十 P0 收尾后的真实工作区（只读审计，未修改业务代码）
方法：源码阅读 + 已有测试重跑 + 真实研究任务数据核对

---

## 1. 审计方法与证据来源

| 类型 | 内容 |
| --- | --- |
| 源码 | `agent-core/research/*`、`agent-core/exploration/*`、`agent-core/kb/*`、`agent-core/web/*`、`agent-core/knowledge/research-report.js`、`js/knowledge-workspace.js`、`js/knowledge-space.js` |
| 测试重跑 | `test-evidence-verify` + `test-citation-verification` = **28/28 PASS**；`test-exploration` + `test-quality-v2` + `test-research-executor` + `test-adaptive-source-routing` = **56/56 PASS** |
| 全后端基线 | 上一轮 `npm test` = **634/634 PASS**（`tests/backend-final-evidence.log`） |
| 浏览器基线 | `stage37` 8/8、`stage35` 7/7、`stage37-real` 1/1（本轮已复跑） |
| 真实任务 | `.data/research-tasks/*.json` 最近 8 个已完成任务；重点 `research_aa792b9471b04bd9b4375fc5`、`research_e42b76c42aab4013a8080e1d`、`research_969ef0d3…`、`research_81e185c4…` |

未执行：真实模型批量重跑（P1 后续按需）、大规模抓取（受站点条款限制）。

---

## 2. P0 成果逐项核对

| 项 | 结论 | 证据 |
| --- | --- | --- |
| P0-1 引用与证据真实性 | **PASS** | 统一验证入口 `agent-core/research/evidence-verify.js`（`ev-verify-1.0`）为唯一判定；`test-evidence-verify` 16/16、`test-citation-verification` 12/12 复跑通过 |
| P0-2 质量指标拆分 | **PASS** | `exploration/quality.js` 输出 `completeness / evidenceReliability / topicCoverage` 三维 + `overall`，权重 0.35/0.45/0.2；`scoreVersion "2.0"` |
| P0-3 真实跨来源研究 | **PASS（质量不足）** | `research_aa792b94…`：3 知乎 + 3 Web，6/6 分析，1 轮自适应；但 quality 30、引用 verified 0/6 |
| P0-4 观点关系 Provenance | **PASS** | 关系含 `method/status/confidenceScore/evidenceIds/explanation/legacyEvidenceIds`；`test-relation-provenance`、`test-kb-evidence-graph` Z/AA 覆盖 |
| P0-5 知识图谱 v2 | **PASS** | `KB_SCHEMA_VERSION=2`、惰性迁移 + `.bak`、四层节点、`GET /kb/evidence-graph`、证据链 UI；`test-kb-evidence-graph` 28/28 |
| P0 收尾：引用/证据统一 | **PASS** | 同一 `evidenceId` 在引用层、证据层、知识库三处一致；`research_e42b76c4…` 3 条引用全部带 ID，2 verified / 1 mismatch 两层逐条相同 |

**P0 回归结论：未发现回归。** 统一验证仍是唯一入口，历史 `verified` 空摘录仍会被降级，`single_source` 不再被算作 verified。

---

## 3. 当前研究执行链路（真实代码）

`agent-core/research/executor.js`（966 行）流程：

```
executeSearch  (executor.js:265)
  └ 初始 zhihu_search；adaptive 且无 Web 来源时同步 web_search，provider=web
     └ addSources (executor.js:132) / sourceText (executor.js:293)
executeAnalysis (executor.js:557)
  └ analyzeOneSource (executor.js:351)，正文上限 12000 字，逐篇顺序，单篇超时不阻塞
executeReport (executor.js:707)
  └ validateReportCitations (executor.js:630) → unifyReportEvidence
  └ syncEvidenceChain / mapRelationEvidenceIds
supplement (executor.js:826)
adaptiveExplore (executor.js:417)
  └ planSourceRound → zhihu/web 搜索 → 新增来源进入下一轮分析
```

阶段进度：`searching → analyzing → generating_report → completed`，`partial` 由失败来源/分析/引用不足推导。

关键限制：

1. 初始检索仍以知乎为主，Web 只在 `sourcePreferenceForGap` 命中且 adaptive 时补充。
2. 逐篇分析串行，单篇 90s 级模型调用；真实任务常见 3–6 篇耗时 2–5 分钟。
3. 报告生成失败会退到 `local_analysis_fallback`，此时引用摘录来自证据同一段文本（已修复），但报告本身较薄。

---

## 4. 跨来源能力（P1-1 现状）

**已有**

- `exploration/sources.js`：`SOURCE_TYPES`、`classifySourceType`（按域名/URL，不看标题）、`sourcePreferenceForGap`、`planSourceRound`（3 轮/每轮 3/总 6，`usedQueries` 跨 provider 去重）、`summarizeSourceStats`。
- `web/search.js`：Bing HTML 主、DDG 备；`web/fetch.js`：SSRF/DNS/重定向/2MB/15s 防护。
- 来源去重：URL 唯一化（`uniqueByUrl`，`executor.js:22`），真实任务重复 URL = 0。

**缺口**

| 缺口 | 说明 |
| --- | --- |
| 无来源质量评估 | 只有类型标签，没有相关性/完整度/可核验/作者/时效的可解释评分 |
| 无独立性判断 | 只按 URL 去重；转载、同源改写、同一问题多回答都算独立来源 |
| 无覆盖度评估 | 不判断子问题是否都有来源、类型是否单一、是否缺反方 |
| 来源类型枚举不全 | 现为 official/academic/community/user_experience/news/commercial/unknown；缺 primary/documentation/personal |
| 动态信息无时间 | 来源对象**没有 `publishedAt` 字段**（证据链里有该字段但恒空）；价格/版本/规格无法判断时效 |
| 作者字段损坏 | 真实数据出现 `author: "[object Object]"`（`research_e42b76c4…` 全部知乎来源），涉及知乎回答映射未取值 |

**真实数据观察（重要）**

| 任务 | 来源 | 类型 | 质量 | 引用 verified |
| --- | --- | --- | --- | --- |
| `research_aa792b94…` | 6（3 知乎 + 3 Web） | community3 / commercial1 / official2 | 30 | 0/6 |
| `research_e42b76c4…` | 3（全知乎） | user_experience1 / community2 | 49 | 2/3 |
| `research_969ef0d3…` | 3（全知乎） | community3 | 19 | 0 条引用 |
| `research_81e185c4…` | 6（全知乎） | **无 sourceType（历史任务）** | 66（旧版算法） | 6/6（旧字段） |

关于“重复来源”的一个关键澄清：4 个任务存在**同标题不同 URL**（5–6 组），但逐条核对发现它们是**同一问题下的不同回答**（如 `zhihu.com/question/638375888/answer/…` 三个不同 answer）。因此：

- 按标题合并来源是**错误**做法，会误删独立回答；
- 独立性必须基于**正文相似度 + 作者 + 发布时间 + 原始来源声明**，不能基于标题。

---

## 5. 多观点能力（P1-2 现状）

**已有**：`exploration/viewpoints.js` 从逐篇分析提取观点并按 claim 去重合并；观点字段已含
`id / claim / subject / viewpointType / premises / arguments / examples / scope / limitations / confidence / evidenceIds / sourceIds / sourceTitle / sourceUrl / verified`。

`exploration/relations.js` 用规则判定关系（反义对 + bigram 重叠 + 前提/范围差异），输出 `relationId/sourceViewpointId/targetViewpointId/relationType/explanation/evidenceIds/provenance/confidenceScore/status`。

**缺口**

| 缺口 | 说明 |
| --- | --- |
| Claim 未独立建模 | claim 只是 viewpoint 内字符串，没有 claimId、没有 claim→evidence 的独立映射 |
| 无 Argument 评估 | 不判断论据相关性、因果错误、以偏概全、选择性引用、缺失前提、反例 |
| 关系判定纯规则 | 无证据参与，`partially_supports / qualifies / extends / depends_on` 未实现 |
| 冲突解释浅 | 只有 `rationale` 文本，不分解“同一问题/不同定义/不同时间/不同指标/不同证据” |
| 无证据强度比较 | 不比较直接性、一手性、可核验性、数据性、反向证据 |

---

## 6. 报告生成（P1-3 现状）

**已有**：`knowledge/research-report.js` 报告结构 `summary / keyPoints / comparison / conclusion / limitations / references / evidence / sections`；质量三维 + `overall`（`good/partial/low/insufficient_evidence`）+ `warnings` + 每维 `reasons`（可解释）。

**缺口**

| 缺口 | 说明 |
| --- | --- |
| 缺“研究范围/研究方法/一句话结论” | 报告字段里没有 scope / method / oneLineConclusion |
| 缺分析深度维度 | 质量只有 3 维；观点质量、论证质量、冲突解释、局限性识别未计分 |
| 等级名不一致 | 现为 `good/partial/low/insufficient_evidence`，P1 要求 `high/moderate/low/insufficient`（需兼容映射，不能改旧字段含义） |
| 无 claim→evidence 追溯器 | 只有引用校验，没有“结论→主张→观点→证据→来源→摘录”的逐层检查 |
| 章节无“资料不足”标记 | 空章节可能靠模型自由发挥 |

---

## 7. 自适应探索（P1-4 现状）

**已有**：`exploration/adaptive.js`（`ADAPTIVE_LIMITS`、`planNextRound`、`shouldStopAfterRound`）；任务字段 `adaptiveRounds`、`adaptiveStopReason`、`rounds[]`。

真实 `rounds[0]`（`research_aa792b94…`）：

```json
{"round":1,"queries":[...],"queryPlan":[{"query":"…","provider":"web","gapId":"gap_…","reason":"证据不足时需要扩展不同来源"}],
 "searchCount":3,"zhihuSearches":0,"webSearches":3,"failedSearches":2,
 "newSources":0,"newAnalyses":0,"sourceTypes":{},"gapIds":["gap_…"],"reason":"knowledge_gaps",
 "sourceStats":{"…":"…"}}
```

停止原因：`no_new_sources`。

**缺口**

| 缺口 | 说明 |
| --- | --- |
| 缺口类型少 | 只有 missing_evidence / single_source / unresolved_conflict / missing_price 等，缺 missing_counterargument、outdated_information、missing_primary_source、incomplete_coverage |
| 缺口无“置信度/臆测标记” | 无法区分真实缺口与模型猜测 |
| 无质量变化 | 每轮不记录 qualityBefore/qualityAfter、新增有效证据数、解决缺口数 |
| 停止条件少 | 无“边际收益过低”，无“关键证据已足够”；预算耗尽与“研究充分”未区分 |
| 无失败归因统计 | `failedSearches: 2` 存在，但无失败原因分布 |

---

## 8. 知识图谱（P1-5 现状）

**已有**：Schema v2、四层节点（research_report / viewpoint / evidence / source）、关系 provenance、幂等沉淀、`GET /kb/evidence-graph`、知识空间证据链 UI（观点/证据/来源统计、验证状态、方法、置信度、短码）。

**缺口**

| 缺口 | 说明 |
| --- | --- |
| 无跨报告关联 | `evidenceGraph` 只在单报告图内无向遍历；不同报告之间没有关系 |
| 无去重分级 | 只有幂等（同 task/同 URL/同摘录），没有“完全重复/高度相似/主题相关”分级 |
| 无过时标记 | 无 `retrievedAt` 对比、无“可能过时/已被取代”状态 |
| UI 无跨报告视图 | 知识空间只有单资产证据链，无跨报告关系、无按来源类型/证据状态筛选 |

**Schema 纪律**：当前 v2 结构足以承载跨报告关系（`related_to` 已存在）与过时标记（可放 `metadata`），**P1-5 不需要升级 Schema**。

---

## 9. 引用验证体系（P0 收尾）核对

| 检查项 | 结论 | 说明 |
| --- | --- | --- |
| 引用层与证据层同一权威结果 | **PASS** | `unifyReportEvidence` 先验证据，引用从 `evidenceIndex` 取结论 |
| 同一 evidenceId 唯一状态 | **PASS** | 16/16 单测；真实任务两层逐条一致 |
| 报告与图谱状态一致 | **PASS** | `test-kb-evidence-graph` Z；隔离 KB 对比一致 |
| 摘录真实存在 | **PASS** | 精确子串匹配，`exact_excerpt` 才 verified |
| `missing_excerpt` 不会变 verified | **PASS** | 引用无摘录 → `missing_excerpt` 且 `evidenceId=null` |
| `excerpt_mismatch` 不会变 verified | **PASS** | e42b 第 2 条保持 mismatch |
| 历史字段覆盖新状态 | **PASS** | 历史 `verified` 空摘录降级并标“历史” |

---

## 10. 当前测试基线

| 层 | 数量 | 状态 |
| --- | --- | --- |
| 后端全量 | 634 | PASS（上一轮） |
| 引用/证据专项 | 28 | PASS（本轮复跑） |
| 探索/质量/执行器/路由 | 56 | PASS（本轮复跑） |
| 浏览器 | stage37 8/8、stage35 7/7、stage37-real 1/1 | PASS（本轮复跑） |

---

## 11. 遗留问题清单（P1 输入）

| ID | 问题 | 影响 | 建议归属 |
| --- | --- | --- | --- |
| A1 | 无来源质量/独立性/覆盖度评估 | 来源数量≠质量；转载可能被当独立证据 | P1-1 |
| A2 | 来源无 `publishedAt` | 动态信息无法判断时效 | P1-1 / P1-5 |
| A3 | `author: "[object Object]"` | 元数据损坏，影响独立性与展示 | P1-1（顺带修） |
| A4 | 类型枚举缺 primary/documentation/personal | 主题策略粗 | P1-1 |
| B1 | 无 claim/argument 结构，无论证评估 | 观点分析停留在抽取 | P1-2 |
| B2 | 关系纯规则、无证据参与 | 冲突/支持判定可能误判 | P1-2 |
| C1 | 质量缺分析深度，等级名不符 | 报告可信度表达不足 | P1-3 |
| C2 | 无结论→证据追溯器 | 无法拦截无证据结论 | P1-3 |
| D1 | 缺口类型少、无质量变化、停止条件少 | 自适应可能“跑了但没提升” | P1-4 |
| E1 | 无跨报告关系 | 知识无法长期积累关联 | P1-5 |
| E2 | 无过时标记、无去重分级 | 动态信息与重复节点风险 | P1-5 |

---

## 12. 可复用模块（P1 直接使用）

- `research/evidence-verify.js`（唯一验证事实源，禁止旁路）
- `exploration/sources.js`（类型/路由/预算）
- `exploration/viewpoints.js`、`exploration/relations.js`（结构化观点与关系）
- `exploration/gaps.js`、`exploration/adaptive.js`（缺口与轮次）
- `exploration/quality.js`（三维质量，扩展不重写）
- `kb/schema.js` v2 + `kb/service.js`（图谱/幂等/迁移）
- `web/search.js`、`web/fetch.js`（安全获取）
- `js/knowledge-workspace.js`、`js/knowledge-space.js`（展示层）

## 13. 需要修改的模块（预计）

| 文件 | 改动性质 |
| --- | --- |
| `exploration/sources.js` | 扩展类型枚举、来源元数据规范化（author/publishedAt） |
| `exploration/source-quality.js`（新增） | 质量/独立性/覆盖度评估 |
| `exploration/viewpoints.js` | 增加 claim 独立 ID 与 arguments 结构 |
| `exploration/arguments.js`（新增） | 论证质量评估（confirmed/suspected/unknown） |
| `exploration/relations.js` | 证据参与的关系判定 + 冲突解释 |
| `exploration/quality.js` | 增加分析深度维度 + 等级映射（保留旧字段） |
| `exploration/traceability.js`（新增） | 结论→证据链检查 |
| `exploration/gaps.js` / `adaptive.js` | 缺口类型、轮次质量差、停止条件 |
| `kb/service.js` | 跨报告关系、去重分级、过时标记（schema 不变） |
| `js/knowledge-workspace.js` / `js/knowledge-space.js` | 来源质量、论证、追溯、跨报告筛选 |
| `research/executor.js` | 串联以上新模块（保持验证入口不变） |

## 14. 兼容性风险

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 历史任务字段缺失 | `81e185c4…` 无 sourceType、无 scoreVersion | 读取时按缺失处理，不回写、不迁移 |
| 质量等级改名 | `good/partial/low` → `high/moderate/low/insufficient` | 新字段 + 旧字段保留，映射表兼容 |
| 关系类型扩展 | 新增 partially_supports 等 | 先用现有类型映射，新增类型需同步 KB 校验 |
| 作者字段修复 | 修 `[object Object]` 会改变历史展示 | 只对**新任务**修正；历史任务读取时显示“作者未知”，不改文件 |
| 模型调用增加 | 论证评估会多调用 | 每篇分析内合并一次调用，遵守 12 步/10 工具/180s 预算 |

## 15. 审计结论

- P0 全部成果**保留且未回归**，引用/证据统一体系可继续作为唯一事实源。
- P1 的真实起点不是“能力缺失”，而是**质量不足**：来源可获取但不可评估，观点可抽取但不可论证，报告可生成但不可追溯，自适应可运行但不可解释收益，图谱可沉淀但跨报告断裂。
- 因此 P1 的五个子任务都应“扩展既有模块 + 新增强评估层”，而不是重写。

**总体状态：PARTIAL（P0 达标，P1 全部未实现）。**
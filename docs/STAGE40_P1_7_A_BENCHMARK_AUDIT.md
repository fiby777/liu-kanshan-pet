# Stage 40 · P1.7-A 研究质量基准集审计

> 性质：**只读审计**。本轮未修改产品代码、未修改历史任务/报告、未修改知识库、未修改评分权重、未调用真实模型、未联网执行研究。
> 数据来源：`.data/research-tasks/`（68 个任务）、`.data/research-content/`（170 个内容缓存）、`.data/knowledge-base/state.json`、`agent-core` 当前代码。
> 生成脚本：`agent-core/scripts/p1-7-a-benchmark.mjs` → `tests/p1-7-a-baseline.json`（日志 `tests/p1-7-a-baseline.log`）。
> 缺失指标一律记为 `unavailable`，**未用 0 代替未知**。

---

## 1. 审计范围与结论摘要

| 项 | 结果 |
| --- | --- |
| 任务文件 | 68（全部可解析，0 损坏） |
| 内容缓存 | 170 |
| 知识库 | version 1、11 资产、2 关系、0 source 节点、0 evidence 节点 |
| 任务完成率 | completed 58 / 68（85.3%），partial 55 / 66（83.3%） |
| 引用可验证率 | **39.4%**（76 / 193） |
| 证据可验证率 | **46.2%**（80 / 173） |
| 一手资料比例 | **5.8%**（24 / 414） |
| 自适应正向增益 | **0 / 33 可用轮次**（0%），2 轮质量下降，缺口解决 0 |
| 质量中位数 | V2 36 / V3 57；等级 moderate 20、low 15、high 1 |

**核心结论**：当前系统能稳定产出“有来源支撑的整理”，但**尚不具备经真实数据验证的高质量研究能力**：

1. 一手资料稀缺（5.8%），知乎社区内容占绝对多数（社区+用户经验 165 / 251 条有类型来源）。
2. 引用可验证率 39.4%，其中 `missing_excerpt` 占 85/193（44%），说明“引用没有原文”仍是主要失败形态。
3. 自适应探索在 33 个可度量轮次中**没有任何一次正向提升**，31 次零变化、2 次下降，0 个缺口被解决——P1.5 提出的“正向增益”在真实数据上**未被证实**。
4. 质量评分本身可用，但 V2 与 V3 中位数差异明显（36 vs 57），两者不可直接比较。

---

## 2. 历史研究任务

### 2.1 任务状态

| 状态 | 数量 |
| --- | --- |
| completed | 58 |
| cancelled | 6 |
| analyzing | 2 |
| paused | 1 |
| created | 1 |
| **合计** | **68** |

| completion | 数量 |
| --- | --- |
| partial | 55 |
| complete | 11 |
| 未记录（未完成/中断任务） | 2 |

`report.generationMethod = local_analysis_fallback` 的任务 **18 个**（模型报告解析失败或未产出时的本地兜底），占 34.6%（18/52 有报告任务）。

### 2.2 研究类型

| 类型 | 数量 |
| --- | --- |
| technology | 29 |
| topic | 19 |
| commodity | 1 |
| 未标记 | 19 |

### 2.3 规模

| 指标 | 值 |
| --- | --- |
| 有来源的任务 | 65 |
| 有证据的任务 | 52 |
| 有质量分 V2 的任务 | 52 |
| 有质量分 V3 的任务 | 36 |
| 每个任务来源数（中位数） | 5 |
| 每个任务来源数（均值） | 6.09 |
| 每个任务证据数（中位数） | 3 |
| 质量分 V2 中位数 | 36 |
| 质量分 V3 中位数 | 57 |
| 质量等级 | moderate 20 / low 15 / high 1 / 未评级 32 |

---

## 3. 来源数据（414 条）

### 3.1 来源提供方与类型

| 提供方 | 数量 |
| --- | --- |
| zhihu | 164 |
| web | 87 |
| 未记录（早期任务） | 163 |

| 来源类型 | 数量 |
| --- | --- |
| community（知乎社区） | 148 |
| user_experience（知乎回答/文章） | 17 |
| unknown | 58 |
| documentation | 16 |
| official | 8 |
| commercial | 4 |
| 未记录 | 163 |

一手资料（official + documentation + academic + primary）合计 **24 条，占 5.8%**。

### 3.2 内容完整度

| contentStatus | 数量 |
| --- | --- |
| PARTIAL_TEXT（仅摘要/截断） | 197 |
| SUMMARY_ONLY（只有搜索摘要） | 45 |
| FULL_TEXT（完整正文） | 39 |
| 未记录 | 133 |

正文长度中位数 **771 字符**（含摘要型来源），远低于一篇可核验文档的典型长度。

### 3.3 主题相关性（B2 上线后）

| relevance.verdict | 数量 |
| --- | --- |
| accept | 19 |
| degrade | 13 |
| reject | 6 |
| 未评估（B2 之前的历史来源） | 376 |

| evidenceEligible | 数量 |
| --- | --- |
| yes | 13 |
| no | 25 |
| 未评估 | 376 |

### 3.4 身份体系覆盖（E-C 之后）

| 指标 | 值 |
| --- | --- |
| 有 canonicalSourceId 的来源 | 0.7%（3 / 414） |
| 有 deepLinkUrl 的来源 | 0.5%（2 / 414） |

说明：身份体系刚上线，仅新任务具备；历史 411 条来源在只读核验中 100% 可解析身份，但没有写回历史文件（符合设计）。

---

## 4. 证据数据（173 条）

| verificationStatus | 数量 |
| --- | --- |
| verified | 80 |
| unverified | 87 |
| missing_source | 6 |

| verificationReason | 数量 |
| --- | --- |
| missing_excerpt（引用没有摘录） | 64 |
| exact_excerpt（逐字命中） | 62 |
| excerpt_mismatch（改写/概括） | 15 |
| source_missing | 6 |
| content_unavailable | 3 |
| missing_evidence | 2 |

| 指标 | 值 |
| --- | --- |
| 可验证率 | 46.2% |
| 摘录长度中位数 | 76 字符 |
| extractionStatus = verbatim | 4（其余历史证据未记录该字段） |

---

## 5. 引用校验（52 个任务有 citationChecks）

| 指标 | 值 |
| --- | --- |
| 引用总数 | 193 |
| verified | 76（39.4%） |
| missing_excerpt | 85（44.0%） |
| excerpt_mismatch | 28（14.5%） |
| content_unavailable | 3（1.6%） |
| 被报告层隐藏（D-B 闸门） | 0（D-B 之后仅 1 个新任务，其 citationChecks 记录在报告层，未累计到此口径） |

---

## 6. 多观点与关系

| 指标 | 值 |
| --- | --- |
| 观点总数 | 361 |
| 观点关系总数 | 1106 |

关系类型分布（全量 1106 条）由历史任务累计，包含 `supplements / opposes / same_topic / extends / unrelated / depends_on / evidence_for / evidence_against / contains_claim / cites / derived_from` 等。**注意**：P1-2 的 nuance、P0-4 的 provenance 仅新任务具备，历史关系缺失这些字段——统计时必须按“有字段/无字段”分组，不能混算。

---

## 7. 自适应探索（49 个任务、51 轮）

### 7.1 停止原因

| 停止原因 | 任务数 |
| --- | --- |
| no_new_value（新搜索无价值） | 19 |
| no_new_sources（无新增来源） | 14 |
| source_quota_exhausted（配额耗尽） | 14 |
| marginal_benefit_low（边际收益过低） | 2 |
| budget_exhausted | 1 |
| timeout | 1 |

### 7.2 轮次账本

| 指标 | 值 |
| --- | --- |
| 总轮次 | 51 |
| 带 P1-4 账本字段（qualityBefore/After/Delta） | 35 |
| 带 P1-5 `effect` 对象（六条件判定） | 17 |
| 质量变化为正 | **0** |
| 质量变化为零 | 31 |
| 质量变化为负 | 2 |
| 解决缺口（resolvedGapIds 非空） | **0** |
| 新增来源合计 | 6 |
| 新增独立来源合计 | 4 |
| 新增证据合计 | **0** |
| 质量变化中位数 | 0 |

### 7.3 结论

- 自适应确实执行了搜索（49 个任务触发，51 轮，新增 6 条来源），但**没有转化为可验证证据**（新增证据 0），也**没有解决任何知识缺口**，质量分在 31 轮中完全没有变化、2 轮下降。
- 这与 P1.5 的观察一致：**来源数量增加 ≠ 研究质量提高**；在本数据集上，自适应尚未带来正向增益。
- 需要注意的混杂因素：早期任务在配额修复前就已跑完（`source_quota_exhausted` 14 个任务），且 URL/深链能力当时还不存在。因此结论应表述为“**在当前历史数据上未观察到正向增益**”，而不是“自适应无效”。

---

## 8. 评分系统与证据闸门现状（代码事实）

| 模块 | 位置 | 现状 |
| --- | --- | --- |
| 质量 V2 | `agent-core/exploration/quality.js` | 三维：完整度 0.35 / 证据可信度 0.45 / 主题覆盖 0.20，`scoreVersion:"2.0"`，status good/partial/low/unavailable |
| 质量 V3 | 同文件 `buildQualityV3` | 四维：完整度 0.30 / 证据可信度 0.40 / 分析深度 0.15 / 来源覆盖 0.15；子指标见实现；`high` 需 ≥80 且证据 ≥60 且完整度 ≥50 且全文来源 >0；`verifiedCitationRatio===0` 强制降为 low |
| 等级封顶 | `capQualityGrade` | `partialReasons.highestSeverity==="high"` 时 high → moderate |
| 引用闸门 | `research/evidence-verify.js` | 逐字精确匹配 + 归一化匹配（`norm-2.0`），改写一律 `unverified/excerpt_mismatch` 并隐藏摘录 |
| 自适应决策 | `exploration/adaptive.js` | 取消→工具→超时→预算→轮次→no_new_value→marginal_benefit_low→key_evidence_sufficient→question_covered |
| 正向增益判定 | `judgePositiveEffect` | 六条件（执行新搜索、≥1 有效新来源或证据、增量明确、≥1 缺口改善、未降低来源质量、无重复制造增量） |

**关键缺口**：`judgePositiveEffect` 已在代码中存在，但 17 轮带 `effect` 的记录里 `positive` 均为 false；历史 34 轮无该字段——统计时必须区分“判定为 false”和“当年没有判定”。

---

## 9. 数据质量问题（影响基准可信度）

| 问题 | 影响 | 处理方式 |
| --- | --- | --- |
| 163 条来源无 `sourceProvider`、133 条无 `contentStatus` | 来源结构统计只能覆盖子集 | 分母标注为“有字段来源”，不按 0 计 |
| 376 条来源无 relevance 评估 | 主题相关性分母仅 38 | 报告中标 unavailable |
| 68 个任务 `usage` 全为 null | Token 成本无法统计 | 明确标 unavailable，不估算为 0 |
| 18 个任务为本地兜底报告 | 报告质量口径混杂 | 基准中单独分组 |
| 早期自适应轮次无账本字段 | 正向增益分母只有 33/35 | 分开统计，不混算 |

---

## 10. 审计结论（逐项）

| 审计项 | 结论 | 状态 |
| --- | --- | --- |
| 1. 历史研究任务统计 | 68 个任务、58 完成、55 partial | PASS |
| 2. 来源数量与类型 | 414 条，一手 5.8% | PASS |
| 3. 内容完整度 | FULL 39 / PARTIAL 197 / SUMMARY 45 | PASS |
| 4. 主题相关性 | 38 条有评估，accept 19 | PARTIAL（大面积 unavailable） |
| 5. 一手资料数量 | 24 条 | PASS |
| 6. citation verified / missing / mismatch | 76 / 85 / 28 | PASS |
| 7. 多观点关系分布 | 361 观点 / 1106 关系，新字段仅新任务 | PARTIAL |
| 8. 自适应轮次与增益 | 51 轮、6 新来源、0 新证据、0 缺口、0 正向 | PASS（数据可得），结论为“未证实增益” |
| 9. 搜索前后质量变化 | 33 轮可度量，正 0 / 零 31 / 负 2 | PASS |
| 10. 评分与闸门代码核对 | 权重、阈值、封顶规则已确认 | PASS |
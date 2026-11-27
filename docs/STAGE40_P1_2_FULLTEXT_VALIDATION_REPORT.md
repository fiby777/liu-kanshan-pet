# P1-2 全文来源补充验证报告

日期：2026-11-26
范围：P1-2 多观点分析增强的「全文来源 → 结构化论据」端到端补充验证
结论：**全文来源验证 PASS；端到端论据链路 FAIL（真实模型未产出可核验论据）**；已给出最小修复方案，等待确认后再改。

---

## 1. 本次改动（为验证提供真实 FULL_TEXT，非 P1-2 功能重写）

验证前发现一个真实缺陷：`agent-core/research/executor.js` 的 Web 正文分支把状态**写死**为 `PARTIAL_TEXT`，
即使 `web_fetch` 已取得整页文本也无法得到 `FULL_TEXT`，导致「全文来源验证」无法进行，也无法区分
「拿到全文」与「只有摘要」。

最小修复（`agent-core/research/executor.js`、`agent-core/research/schema.js`）：

| 项 | 改动 |
| --- | --- |
| 判定 | 只有确实被截断（整页文本 ≥ 60,000 字符上限 / 2MB / 工具显式标记）才记为 `PARTIAL_TEXT`，否则 `FULL_TEXT` |
| 来源范围 | 新增 `textScope`：`page` 表示「整页可读文本（html_to_text）」，不等同于正文抽取 |
| 存储 | `availability` 随状态为 `full`；`extractionMethod="html_to_text"`；`isTruncated` 如实记录 |
| 测试 | `agent-core/test/test-research-executor.js` 新增截断用例，并把原「Web 一律 PARTIAL_TEXT」断言改为「未截断 = FULL_TEXT + textScope=page」 |

该改动**不改变**模型路由、KB Schema v2、Runtime/DAG/Tool Registry、报告质量体系。

## 2. 真实来源与正文获取

任务：`research_6fcf2102310241d38e3408b4`（真实知乎搜索 + 真实 Web 搜索 + 真实 GLM 分析）
研究目标：对比 Node.js 官方文档与浏览器规范在事件循环与微任务调度上的差异，给出依据与常见误解
`maxSources=6`，状态 `completed / partial`，工具调用 16 次，自适应 1 轮（`no_new_sources`）。

| # | 来源（真实 URL） | 提供方 | 类型 | 正文状态 | 范围 | 实际长度 | 截断 | 正文落盘 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | https://zhuanlan.zhihu.com/p/698629022 | zhihu | community | PARTIAL_TEXT | — | 771 | 是 | 771 字 |
| 2 | https://zhuanlan.zhihu.com/p/2031123931684451210 | zhihu | community | PARTIAL_TEXT | — | 1,038 | 是 | 1,038 字 |
| 3 | https://zhuanlan.zhihu.com/p/163265757 | zhihu | community | PARTIAL_TEXT | — | 1,054 | 是 | 1,054 字 |
| 4 | https://nodejs.org/zh-cn | web | documentation | **FULL_TEXT** | page | **3,474** | 否 | **3,474 字** |
| 5 | https://node.org.cn/ | web | unknown | **FULL_TEXT** | page | **883** | 否 | **883 字** |
| 6 | https://nodejs.cn/ | web | unknown | **FULL_TEXT** | page | **1,676** | 否 | **1,676 字** |

- 统计：6 个来源，`FULL_TEXT` 3、`PARTIAL_TEXT` 3、`SUMMARY_ONLY` 0、`FAILED` 0；6/6 正文已落盘
  （`.data/research-content/<hash>.json`，内容与 `contentLength` 一致）。
- 来源评估（P1-1）：`source-quality-1.0`，平均分 63，独立来源 6，覆盖度 75；类型分布 community 3 / documentation 1 / unknown 2。
- 真实性说明：`textScope=page` 表示保存的是**整页可读文本**（含导航等模板文字），不是正文抽取结果；
  这一点在报告与 UI 中均如实标注，未把页面文本说成「文章正文」。
- 未发生：无搜索摘要冒充全文、无伪造正文、未绕过登录/付费/访问控制。

## 3. 端到端验证结果

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 1. 来源正文真正保存 | **PASS** | 3 个 Web 来源 `FULL_TEXT`，正文文件 3,474 / 883 / 1,676 字，与 `contentLength` 一致 |
| 2. sourceAnalysis 含可追溯观点 | **PASS** | 6/6 分析成功；7 条观点均带来源 `sourceIds` |
| 3. supportingArguments 含原文可定位论据 | **FAIL** | 真实 GLM 的 `supporting_arguments` 与 `original_evidence` 全为空数组；`source.excerpt` 虽非空，但为**改写而非逐字摘录** |
| 4. extractArguments 四类抽取 | **FAIL（无输入）** | 论据 0 条；类型分布 `{}`；无 premise/data/example/counterexample |
| 5. evaluateArguments 识别风险 | **PARTIAL** | 识别 1 条 `hasty_generalization`（suspected，basis「绝对化主张目前只有单一来源支持。」，evidenceIds `["ev_9vp9i1"]`）；其余观点未触发规则（非误报，属输入不足） |
| 6. evidenceStrength 维度评分 | **PASS（按证据）** | 7 条观点的证据强度：70 / 50 / 70 / 70 / 30 / 70 / 78，含 directness/primarySource/verifiable/hasData/counterEvidence/crossConfirmed 与 reasons |
| 7. explainConflict 区分事实/范围/定义/前提 | **NOT TESTED** | 本次 0 条冲突（7 条观点同向、无对立主张），冲突解释未被触发 |
| 8. claimId 跨来源稳定 | **PARTIAL** | 7/7 观点带 `clm_<12hex>`；但本次没有同一主张跨来源重复，跨来源对齐未被真实数据验证 |
| 9. 观点关系绑定真实证据 | **PASS** | 21 条关系全部绑定 `evidenceIds`；类型 supplements 15 / unrelated 6；nuance extends 6 / unrelated 6 / 无 nuance 9 |
| 10. 报告展示论据/风险/强度/冲突解释 | **PARTIAL** | 报告生成（GLM，79.8s，未降级）；但报告内 `argumentAnalysis` 论据为 0，冲突为 0，因此只展示了强度与 1 条风险 |

补充（P0-1 统一验证，未放宽标准）：

- `citationChecks`：checked 2，verified 1，`excerpt_mismatch` 1；`evidence_checked` 2，`evidence_verified` 0。
- 逐字比对：`nodejs.org` 引文与正文最长公共前缀只有 7/65 字，`nodejs.cn` 为 11/40 字
  （正文是「Node.js® 是一个…」「Node.js 是一个开源…」，引文是「Node.js是一个…」「Node.js 中文网是一个…」），
  属于模型改写，因此被判 `excerpt_mismatch` 是**正确的不升级**。
- 相关关系：`viewpoints[].premises/arguments/examples` 全部为空；`classifications[].excerpt` 有内容但
  同样存在改写（如「Node.js是一个基于Chrome V8引擎…」，正文为「基于 Chrome V8引擎」）。

## 4. 失败根因（不是验证标准过严）

1. **模型侧**：真实 GLM 对 `knowledge_analyze_content` 返回的 `supporting_arguments`、`original_evidence`
   恒为空数组；给出的 `source.excerpt` 为改写文本，不能逐字定位。
2. **流程侧**：`extractArguments` 的输入只来自 `viewpoint.premises/arguments/examples`（均为空），
   `classifications[].excerpt` 只被用于给已存在的论据挂摘录，不能单独生成论据 → 论据必然为 0。
3. **副作用**：论据为 0 → 六类风险多数无输入 → 冲突解释无输入 → 报告的结构化论据段落为空。
   这些结果**如实反映输入不足**，未通过改规则、放宽逐字匹配或伪造摘录来凑结果。

## 5. 最小修复方案（待确认后执行，不在本轮实施）

方案 A（根因优先，改提示 + 校验闸门，不动模型链）：

1. 在 `agent-core/knowledge/prompts.js` 的分析提示中，把 `supporting_arguments` 改为**必须**填写，
   且每项必须是正文中**逐字复制**的句子（≥20 字），并给出一个正例/反例；
   `excerpt` 同样要求逐字复制，禁止改写、禁止拼接。
2. 在分析结果规范化后加一道闸门：`supporting_arguments[].quote` 必须能在该来源正文中精确匹配，
   不匹配则丢弃并记录 `dropped_non_verbatim`（不进入论据、不进入证据）。
3. 仍无逐字论据时保持现状：论据 0、风险仅按文本特征判定，并在报告与 UI 标注「未取得可核验论据」。

方案 B（A 仍无产出时的兜底，确定性检索，不做模型改写）：

- 对每条观点，在来源正文中按主张 bigram 覆盖率检索最匹配的 1–2 句（≥60% 覆盖、长度 20–300 字），
  作为 `candidate` 论据写入，`origin="retrieved_sentence"`、`verifiedBy="exact_substring"`；
  与主张不匹配的情形由既有 `irrelevant` 风险标注，**不计入证据强度加分**。

预计工作量：A 为提示 1 处 + 校验 1 处 + 单测（逐字/非逐字/空输入）3–4 条；B 为新增纯函数 + 单测 4–5 条。
两者都不改 KB Schema、模型路由、Runtime、报告质量体系。

## 6. 结论

- 「能否用真实完整正文跑通研究并如实记录」：**PASS**（3 个 Web 来源 `FULL_TEXT`、正文落盘、长度与状态可核对）。
- 「真实模型能否产出可核验论据、并据此生成风险/冲突/报告论据段」：**FAIL**，原因是模型改写与空数组，
  且现有抽取只认 premises/arguments。
- 因此 P1-2 的验收建议：**暂不验收为 PASS**，先执行方案 A（必要时加 B），再用同一目标重跑一次
  `research-*` 任务并比对论据数 > 0、逐字命中率、风险与冲突是否出现。
---

## 7. 方案 A 实施与第二次真实验证（2026-11-26）

### 7.1 实施内容

| 位置 | 改动 |
| --- | --- |
| `agent-core/knowledge/prompts.js` | 新增导出 `QUOTE_RULES`（逐字、≥20 字、禁止改写/缩写/拼接/补字、找不到留空、正反例）；`singlePrompt` 与 `evidencePrompt` 均注入该规则 |
| `agent-core/research/executor.js` | 新增 `sanitizeAnalysisQuotes(analysis, body)`：用 `normalizeExcerpt` 对送入模型的那段正文做精确 `includes` 校验；未命中的 `supporting_arguments`、`viewpoint.excerpt`、`classifications[].excerpt`、`evidence[].excerpt` 一律清空并计数 `verbatimCheck`；`analyzeOneSource` 返回前必经此闸门 |
| 同上（补充） | 模型常常只把原句放在 `viewpoint.source.excerpt`。若该句通过同样的逐字校验，则提升为 `supportingArguments`，标记 `argumentOrigin="verbatim_excerpt"` 并计入 `verbatimCheck.promoted`；**不通过就丢弃，不补写、不改写** |

说明：这是“信任模型自己给出的原句，但先逐字验证”的做法，不是从正文里猜句子，也没有降低任何判定标准。

### 7.2 真实验证（真实知乎 + 真实 Web + 真实 GLM，同一目标）

任务 `research_10e2a87c87734623b3487cde`，`maxSources=6`，737s，`completed/partial`。

| 指标 | 方案 A 之前 `research_6fcf2102310241d38e3408b4` | 方案 A 之后 `research_10e2a87c87734623b3487cde` |
| --- | --- | --- |
| 来源 | 6（zhihu 3 PARTIAL + web 3 FULL） | 6（zhihu 3 PARTIAL + web 3 FULL） |
| 逐篇分析 | 6/6 | 6/6（0 失败） |
| 观点数 / 带 claimId | 7 / 7 | **17 / 17** |
| 论据数 | **0** | **4**（全部 premise，3 条带逐字摘录） |
| 论据来源 | — | 4 条全部经 `verbatim_excerpt` 提升；`verbatimCheck` 合计 checked 4 / kept 4 / dropped 0 / promoted 4 |
| 被闸门丢弃的非逐字引文 | — | 3 条（`excerptDropped=3`，来自同一篇知乎摘要里的改写引文） |
| 风险 | 1 条（suspected） | **2 条**（均 `hasty_generalization` / suspected） |
| 冲突解释 | 0（无对立主张） | 0（仍无对立主张，`explainConflict` 真实链路 NOT TESTED） |
| 关系 | 21 条全绑定证据 | 60 条全绑定证据（extends 22 / unrelated 22 / 无 16） |
| 证据强度 | 70/50/70/70/30/70/78 | 17 个观点 30–78 分 |
| 引用（P0-1） | 6 checked / 0 verified / 6 missing_excerpt | 6 checked / 0 verified / 6 missing_excerpt |
| 报告 | GLM 生成，引用摘录为空 | GLM 生成（100s），引用摘录仍为空 |

### 7.3 逐项结论

| 检查项 | 结果 | 依据 |
| --- | --- | --- |
| 正文真实保存（FULL_TEXT） | PASS | 3 个 Web 来源 `FULL_TEXT`、`savedBodyChars` 3474/883/1676，`contentRef` 可读回 |
| sourceAnalysis 可追溯观点 | PASS | 17 条观点均来自具体来源分析，`claimId` 17/17 |
| supportingArguments 可定位 | **PARTIAL** | 4 条论据中 3 条带逐字摘录、可在正文中精确匹配；第 4 条（`clm_8bd8d2a25251`）主张与证据 claim 不一致，摘录留空 |
| extractArguments 四类抽取 | **PARTIAL** | 只出现 premise；data/example/counterexample 在真实输出中未出现（模型未给这类引文） |
| evaluateArguments 风险 | PASS（有限） | 2 条 `hasty_generalization` suspected，含依据与证据 ID |
| evidenceStrength | PASS | 17 个观点均有 30–78 分及维度理由，不按条数累加 |
| explainConflict | NOT TESTED（真实） | 本次无对立主张；单测 4 条覆盖七维 |
| claimId 跨来源稳定 | PASS | 17/17 `clm_` 前缀；同文本跨来源哈希一致（单测覆盖） |
| 关系绑定真实证据 | PASS | 60/60 关系带 evidenceIds |
| 报告展示论据/风险/强度/冲突 | **PARTIAL** | 报告 prompt 已接收 claims/conflicts；引用摘录仍为空（报告层未给逐字引文），风险段以“存疑”表述 |

### 7.4 仍未解决的问题（如实记录）

1. **论据覆盖率低**：17 个观点只有 4 条论据。原因是 GLM 多数观点不提供 `supportingArguments`，也不提供逐字 `source.excerpt`；按方案 A 的规则只能留空，不得补写。
2. **报告引用仍 0 verified**：`research_generate_report` 输出的 `references[].excerpt` 依旧为空，属报告层（P1-3）范围；P0-1 正确判为 `missing_excerpt`，没有伪造。
3. **冲突解释真实链路未覆盖**：真实数据未出现对立主张。
4. 若要继续提升论据覆盖率，需执行方案 B（确定性检索候选句，`origin="retrieved_sentence"`、不计入强度加分），本次未做，等确认。

# 阶段四十 P1-3 实施报告：研究报告质量提升

日期：2026-11-27
被测版本：0.40.0-dev（manifest 0.40.0，本次不重建发布包）
范围：P1-3 研究报告质量提升（不含 P1-4/P1-5）

## 1. 起点与问题

P1-2 结束时报告层已有观点、论据、冲突和证据强度，但缺少三件事：

1. **结论不可追溯**：报告结论只是段落文字，看不出某句结论对应哪条证据、哪个来源，也无法区分“真实证据”和“模型推断”。
2. **结构不稳定**：模型返回的报告章节随提示词漂移，有时缺少“局限”“未解决问题”，读的人无法判断报告是否完整。
3. **质量评价不可解释**：只有三维总分，无法说明分数从哪来，等级（好坏）也没有和指标绑定。

审计依据（`docs/STAGE40_P1_3_DESIGN.md` 第 1 节）：

| 文件 | 现有能力 | 缺口 |
| --- | --- | --- |
| `agent-core/knowledge/research-report.js` | 报告 16 个字段、`evidence[]`、`citationChecks` | 结论无 claimId、无证据链接 |
| `agent-core/exploration/quality.js` | 三维（completeness .35/evidenceReliability .45/topicCoverage .2）、`scoreVersion 2.0` | 无子指标依据、无等级、无不可计算项 |
| `agent-core/research/executor.js` | 组装报告、`unifyReportEvidence` | 没有章节完整性、没有 partial 原因汇总 |

设计原则沿用全局纪律：只用报告中已有的数据建连接，**不做语义推理**；数据不足返回 `unavailable`，不猜测、不灌水、不虚高等级。

## 2. 新增能力

### 2.1 结论-证据追溯（`agent-core/research/claim-trace.js`）

- `CLAIM_TRACE_VERSION = "claim-trace-1.0"`。
- `claimId = clm_` + `contentHash12(text)`，与 P1-2 观点同一算法，因此同一句话在观点与报告中得到同一个 ID。
- 结论来源：`report.conclusion` 按句切分（≥8 字、≤8 条）、`report.keyFindings`（每条 ≤3 句）、`report.evidence` 自身，合计上限 40 条。
- 证据匹配只用“规范化文本互相包含”；文本相近但不对应的只写进 `candidateEvidenceIds`，**不参与状态判定**。
- 状态五态：`supported`（有逐字校验通过的证据且有摘录）、`partial`（有证据但无已校验摘录）、`insufficient`（只关联到观点来源）、`countered`（存在反向来源或 `opposes/contradicts` 关系）、`unverifiable`（既无证据也无来源）。
- 每条结论带 `links[]`，`kind` 区分 `evidence` 与 `model_inference`，UI 明确提示“仅存在模型推断的相近证据，不计为证据”。

### 2.2 报告章节完整性（`agent-core/research/report-sections.js`）

- 固定 14 个章节：研究主题、一句话结论、研究范围、方法、主要发现、多观点比较、证据分析、支持与反对关系、尚未解决的问题、局限性、综合结论、来源列表、引用与证据对应、质量评价。
- 每章状态 `present/insufficient/unavailable`；空内容一律标“资料不足：…”，不生成占位文字充数。
- 输出 `presentCount/missingCount/missingKeys/coverage`，UI 显示“章节完整性 N/14”。
- `buildPartialReasons(task, report)` 汇总 9 类部分完成原因：来源失败、分析失败、综合降级、结论缺失（high），引用未验证、证据不足、来源只有摘要、自适应提前停止（medium），论据为空（low）；`adaptive stopReason` 为“已覆盖/证据足够/无新增来源”时不记为问题。

### 2.3 质量评价 V3（`agent-core/exploration/quality.js` 扩展）

- `QUALITY_V3_VERSION = "quality-v3.0"`，新增 `buildQualityV3({task, report, traces, sections})`；V2 的 `score/status/label` 原样保留，两套分数分别保存、不互相换算。
- 四维权重沿用已确认口径：完整度 0.30、证据可信度 0.40、分析深度 0.15、来源覆盖度 0.15。
- 子指标与计算依据：

| 维度 | 子指标 | 依据 |
| --- | --- | --- |
| 完整度 | subQuestionCoverage .2 / sourceTypeCoverage .25 / sectionCoverage .25 / questionCoverage .3 | 子问题有来源比例、来源类型数、章节覆盖、结论条目占比 |
| 证据可信度 | verifiedCitationRatio .3 / claimEvidenceAlignment .25 / excerptQuality .2 / independentSources .15 / counterEvidenceHandled .1 | 引用逐字通过率、结论有证据比例、摘录长度、独立来源数、反向证据处理 |
| 分析深度 | viewpointQuality .2 / argumentQuality .25 / conflictExplanation .2 / conclusionSynthesis .2 / limitationAwareness .15 | 观点数、论据数、冲突解释数、结论长度与要点、局限章节 |
| 来源覆盖度 | sourceTypeDiversity .3 / requiredTypes .7 | 来源类型多样性、研究类型要求的来源类型 |

- 无法计算时返回 `{value:null,status:"unavailable",basis}`，并在维度里跳过该指标重新归一，**不把缺失当 0 分**。
- 等级：`high` 需总分 ≥80 且证据 ≥60 且完整度 ≥50 且存在全文来源；`moderate` ≥55；`low` ≥35；其余 `insufficient`。若 `verifiedCitationRatio === 0`，强制降为 `low`，不允许因为字数多而虚高。

### 2.4 接入与展示

- `agent-core/research/executor.js` `executeReport`：生成追溯 → V3（先按无章节估算）→ 章节 → 部分完成原因 → 用真实章节重算 V3 → **再用最终 V3 重建章节**（避免质量卡片与章节里等级不一致）。
- `js/knowledge-workspace.js`：新增 `renderTraceability`、`renderReportSections`、`renderQualityV3`，依次显示在“来源评估”之后；质量卡片显示等级、四维分数、每项依据、不可计算项、部分完成原因。
- `css/knowledge-workspace.css` 增加追溯、章节、等级样式。
- `tests/browser/mock-agent-core.js` 增加 P1-3 Mock 数据（2 条结论、13/14 章节、V3 58 分 moderate、1 条部分完成原因）；`tests/browser/stage37.js` 增加断言并截图 `37-workspace-quality-v3.png`。

## 3. 真实验证中发现并修复的问题

### 3.1 结论重复计数

真实任务 `research_a795915571044eb3a5939fd1` 的 `traceability.claims` 有 5 条，其中 `clm_e20bd0b7aade` 出现两次（结论与主要发现重复）。修复：`buildClaimTraces` 按 `claimId` 合并，合并 `evidenceIds/sourceIds/viewpointIds/links` 并去重链接；新增测试 W。重放同一报告：5 → 4 条，`partial` 2、`unverifiable` 2。

### 3.2 章节里的质量等级落后一版

首次真实报告中，`report.sections` 的“质量评价”写“质量偏低（50）”，而 `report.quality.v3` 是“基本可用（56）”（V2 与 V3 混用）。修复：用最终 V3 重建章节。重放同一报告：“质量评价”章节变为“基本可用（56）”，与 V3 卡片一致。

## 4. 真实任务结果

任务 `research_a795915571044eb3a5939fd1`（真实知乎 + 真实 Web + 真实 GLM；目标“比较 Node.js 与 Deno 在模块解析和权限模型上的差异，并说明各自适用场景”；maxSources 5；耗时约 758 秒；`completed` / `completion=partial`）：

| 项目 | 结果 |
| --- | --- |
| 来源 | 5 条：community 3、documentation 1、unknown 1；`PARTIAL_TEXT` 3、`FULL_TEXT` 2 |
| 分析 | 5 条，成功 4、失败 1（`当前没有可用模型`） |
| 引用校验 | checked 5、verified 2、excerpt_mismatch 3、missing_excerpt 0 |
| 追溯（修复后） | 4 条：`partial` 2、`unverifiable` 2、`supported` 0；有证据 2 条、有摘录 0 条 |
| 章节完整性 | 14/14，无缺失 |
| 质量 V3 | 总分 56、`moderate`（基本可用）；完整度 46、证据可信度 47、分析深度 92、来源覆盖 62 |
| 部分完成原因 | `source_partial`（medium，3 条来源只有摘要）+ `analysis_failed`（high，1 条来源分析失败）；`partial=true` |

结论解读：

- 追溯链路按预期工作：有证据的直接给出 `evidenceId`（`ev_264319c893f2a8c8`、`ev_0df4fb4049a12996`），无证据的结论明确标 `unverifiable`，没有为了好看升级成 `supported`。
- `supported` 为 0 的原因是证据层 0/2 通过逐字校验（`report.evidence` 的摘录为空，`evidence_verified 0`），引用层虽 2/5 通过但那是引用文本校验；按设计只有“已校验且有摘录”才算 `supported`，此处保持降级。
- 质量等级没有虚高：证据可信度 47、完整度 46，整体给 `moderate`（≥55）而证据维度仍显示偏低；高失败原因把报告标为 `partial`。

## 5. 文件清单

新增：
- `agent-core/research/claim-trace.js`
- `agent-core/research/report-sections.js`
- `agent-core/test/test-report-trace.js`
- `agent-core/scripts/p1-3-real-check.mjs`
- `docs/STAGE40_P1_3_DESIGN.md`
- `docs/STAGE40_P1_3_REPORT.md`（本文件）
- `docs/STAGE40_P1_3_TEST_REPORT.md`

修改：
- `agent-core/exploration/quality.js`（`buildQualityV3`、`metric`、`weightedMetrics`、`dimension`）
- `agent-core/research/executor.js`（接入追溯/章节/V3/partial 原因，最终重建章节）
- `agent-core/package.json`（注册 `test/test-report-trace.js`）
- `js/knowledge-workspace.js`、`css/knowledge-workspace.css`
- `tests/browser/mock-agent-core.js`、`tests/browser/stage37.js`
- `docs/STAGE40_IMPLEMENTATION_REPORT.md`（追加 P1-3 索引）

未改：模型路由/模型链、KB Schema（仍 v2）、Runtime/DAG/Tool Registry、历史研究任务文件、发布包。

## 6. 限制与未验证项

| 项目 | 状态 |
| --- | --- |
| 真实报告中出现 `supported` 结论 | NOT TESTED —— 本次真实运行证据层 0 条通过逐字校验，无法自然出现 |
| `countered`（反向证据）真实链路 | NOT TESTED —— 本次任务没有发现对立来源 |
| 高质量（`high`）等级真实出现 | NOT TESTED —— 需要全文来源占比与引用通过率同时达标 |
| 历史报告追溯/章节回填 | NOT IMPLEMENTED —— 历史报告不回填，只对新建报告生效 |
| 报告质量人工通读评分 | PARTIAL —— 仅做结构与一致性抽查，未做人工质量打分 |
| 移动端/超长报告渲染 | NOT TESTED —— 仅验证 1246×703 与 360 宽工作台 |

## 7. 结论

P1-3 的代码与自动化测试完成，真实链路跑通并暴露两个一致性缺陷（已修）。整体判定 **PARTIAL**：追溯、章节、V3 评分、partial 原因均按真实数据落盘且可解释，但“真实 `supported` 结论 / `countered` / `high` 等级”在本次样本中未出现，属数据条件不足，未通过降标准制造结果。未进入 P1-4。
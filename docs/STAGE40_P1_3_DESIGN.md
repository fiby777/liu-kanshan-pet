# P1-3 研究报告质量提升：设计与审计（先审计，后实现）

版本：0.40.0-dev　范围：P1-3（不进入 P1-4/P1-5，不改模型链、不升 KB Schema、不重建发布包）

## 1. 现状审计（只读）

| 现有能力 | 位置 | 结论 |
| --- | --- | --- |
| 报告结构 | `agent-core/knowledge/research-report.js:50 normalizeResearchReport` | 已有 title/abstract/background/method/sourceOverview/keyFindings/comparison/evidence/discussion/conclusion/limitations/futureResearch/references，但无“范围”“未解决问题”“结论-证据对应”“质量评价”独立字段；空章节无“资料不足”标记 |
| 质量评价 | `agent-core/exploration/quality.js buildQuality` | v2 三维（完整度 .35/证据可信度 .45/来源覆盖 .2）+ overall(status good/partial/low) + label；无“分析深度”维度、无子指标依据、无 high/moderate/low/insufficient 四档 |
| 引用验证 | `agent-core/research/evidence-verify.js`（P0 收尾） | 引用与证据已统一 canonical evidenceId；报告 `references[].excerpt` 仍常为空（模型未给逐字），P0-1 已正确降级为 unverified |
| 结论 | 报告 `conclusion`/`keyFindings` | 纯文本，无结论→主张→观点→证据→来源→摘录的机器可读链路 |
| partial | `report.partial`、`task.completion` | 只有布尔值，无原因清单 |
| 本地兜底报告 | `research/executor.js:809 localReport` | references 摘录取 `source.snippet`（≤300），evidence 同源，无逐字校验依赖 |

## 2. 设计

### 2.1 新增 `agent-core/research/claim-trace.js`

```js
export const CLAIM_TRACE_VERSION = "claim-trace-1.0";
export const TRACE_STATUSES = ["supported", "partial", "insufficient", "countered", "unverifiable"];
export function buildClaimTraces({ report, task })   // -> { version, claims: [...], counts }
export function summarizeTraces(claims)
```

每条 `claim`：
- `claimId`：`clm_` + `contentHash12(claimText)`（与 P1-2 观点 claimId 同算法，便于跨层对齐）；
- `text`、`kind`（conclusion/keyFinding/evidence）；
- `status`：supported（≥1 条 `verificationStatus==="verified"` 证据且摘录非空）/ partial（有证据但未验证或有摘录缺失）/ countered（存在 opposing 证据或 opposing 观点）/ insufficient（无证据关联）/ unverifiable（无任何可解析来源）；
- `evidenceIds`、`sourceIds`、`viewpointIds`、`excerpt`（≤300，取证据或来源摘录）；
- `links[]`：`{from: "claim"|"viewpoint"|"evidence"|"source", to, kind: "evidence"|"model_inference"}`；
- 规则：只从 `report.evidence`、`task.viewpoints`、`task.sourceAnalyses`、`report.references` 里已存在的数据建立连接；模型文本里的连接一律 `model_inference`，并在 `warnings` 里注明“不作为证据”；无来源链接不得升级为 supported。

### 2.2 新增 `agent-core/research/report-sections.js`

```js
export const REPORT_SECTIONS = [ {key,title,source} ... 14 项 ]
export function buildReportSections(report, context) // -> { sections:[{key,title,status:"present"|"insufficient"|"unavailable",reason}], missingCount }
export function buildPartialReasons(task, report)    // -> [{code,reason}]
```

- 章节来自现有字段映射：topic=title/background；conclusionOneLine=conclusion 首句；scope=background；method；findings=keyFindings；viewpoints=comparison；evidence=evidence；supportOppose=comparison+evidence；unsolved=unresolved gaps/futureResearch；limitations；conclusion；sources=references；citationMap=result of claim-trace；quality=quality。
- 空数组/空字符串 → `insufficient`，reason“资料不足：……”；数据缺失不可计算 → `unavailable`。
- partial 原因来源：`task.sources` 失败/部分正文、`task.sourceAnalyses` 失败、`task.adaptive` 提前停止、`citationChecks.verified===0`、`task.argumentAnalysis.counts.claims===0`、`modelInfo.degraded`。

### 2.3 质量 v3：`agent-core/exploration/quality.js` 追加 `buildQualityV3(task, traces, sections)`

```js
export const QUALITY_V3_VERSION = "quality-v3.0";
export function buildQualityV3({ task, report, traces, sections })
```

- 维度与权重：完整度 .30 / 证据可信度 .40 / 分析深度 .15 / 来源覆盖 .15；每维给 `{score, status, metrics, reasons}`；
- 子指标（每项 `{value, status:"available"|"unavailable", basis}`）：
  - 完整度：questionCoverage、sourceTypeCoverage、subQuestionCoverage、sectionCoverage；
  - 证据可信度：verifiedCitationRatio、excerptQuality、independentSources、counterEvidenceHandled、claimEvidenceAlignment；
  - 分析深度：viewpointQuality、argumentQuality、conflictExplanation、conclusionSynthesis、limitationAwareness；
- 缺失数据 → `status:"unavailable"` 且该指标不参与加权；
- `overall`：加权分 + `grade`：`high`(≥80 且证据≥60 且无强制降级)/`moderate`(≥60)/`low`(≥40)/`insufficient`(<40 或无 verified 证据且无全文)；`status` 与 `grade` 一致；
- 保留 v2 字段（`scoreVersion:"2.0"` 的 `score/status/label/overall`），v3 写入 `quality.v3`，新报告用 v3 展示，历史报告按 `scoreVersion` 显示。

### 2.4 接入点

- `agent-core/research/executor.js`：`executeReport` 生成/规范化报告后：
  1. `report.traceability = buildClaimTraces({report, task})`；
  2. `report.sections = buildReportSections(...)`；
  3. `report.partialReasons = buildPartialReasons(task, report)`；
  4. `report.quality = { ...quality, v3: buildQualityV3(...) }`；
  5. 保持 `report.partial`，`task.completion` 不变。
- `agent-core/research/schema.js`：`normalizeResearchTask` 保留 `report.traceability/sections/partialReasons/quality.v3`（白名单），历史报告缺失时不补写。
- `agent-core/knowledge/research-report.js`：prompt 增“范围/未解决问题”两段输出要求（可选字段，缺失按资料不足处理），不改变既有 JSON 契约。
- UI `js/knowledge-workspace.js`：报告详情新增：
  - “结论与证据”区块：每条结论显示状态徽章（有证据/部分/证据不足/反向证据/无法验证）、evidenceId 短码、来源、摘录、“模型推断（不计证据）”字样；
  - “章节完整性”：14 项状态列表，insufficient 显示原因；
  - “质量评价 V3”：四维分数 + 子指标依据 + grade；历史报告显示 v2/legacy；
  - “部分完成原因”列表。

### 2.5 测试（新增 `agent-core/test/test-report-trace.js`）

A. 结论有已验证逐字证据 → supported；B. 证据未验证 → partial；C. 无证据 → insufficient；D. 有 opposing → countered；E. 无来源 → unverifiable；F. 模型推断连接不得升级为 evidence；G. 章节空 → insufficient + 原因；H. 14 节映射齐全；I. partial 原因覆盖来源失败/引用 0/自适应停止/降级；J. grade 四档边界；K. 指标 unavailable 不参与加权；L. quality v2 字段保留；M. trace claimId 与观点 claimId 同算法一致；N. 不改入参；O. 历史报告缺字段不补写；P. 空报告不崩溃；Q. 本地兜底报告可生成 trace；R. 结论文本相同 → claimId 稳定；S. 来源摘录空 → 不得 supported；T. buildReportSections 不读网络/模型。

## 3. 实施顺序

1. `claim-trace.js` + 测试；2. `report-sections.js` + 测试；3. `quality.js` 增 `buildQualityV3` + 测试；4. executor/schema 接入；5. UI；6. 全后端与浏览器回归；7. 真实报告人工抽查；8. 文档 `STAGE40_P1_3_REPORT.md`、`STAGE40_P1_3_TEST_REPORT.md`；停止汇报。

## 4. 风险

- 报告由模型生成，`conclusion` 为长文本：按句子切分生成结论条目，可能与用户预期粒度不同 → 保留原文展示，追溯条目单独区块。
- v3 指标依赖 P1-2 论据与 P0 引用结果；缺失时显示 unavailable，不虚构。
- 历史报告无 traceability：只读展示“历史报告未生成追溯”。
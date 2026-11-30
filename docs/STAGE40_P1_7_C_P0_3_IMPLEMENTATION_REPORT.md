# Stage 40 · P1.7-C · P0-3 实施报告：报告 References 与章节完整性

- 批次：P1.7-C P0-3（只做本批，不含 P1-4 / P1-5）
- 分支 / HEAD：`main` / `2c6ed6b`
- 实施时间：2026-11-29
- 结论：**PASS**（References 确定性生成、章节内容校验、统一 partialReasons 全部落地；历史任务与 KB 未被改写）

---

## 1. 实施前基线

| 项目 | 数值 |
| --- | --- |
| Git 分支 | `main` |
| HEAD | `2c6ed6b`（阶段 40 P1.7-B：受控 A/B 研究质量实验） |
| 未提交改动 | 55 项（P0-1 / P0-2 全部保留，未 reset / clean / 回滚） |
| P0-1 测试 | `test/test-query-dedup.js` 12/12 PASS |
| P0-2 测试 | `test/test-evidence-binding.js` 15/15 PASS |
| 后端基线 | 1016/1016 PASS |
| 历史任务哈希 | `ecc41916e59cddcd5def3bced89a7d02`（68 个任务） |
| KB 哈希 | `a62038dea2f42fb95c1d7445512e98cb`（version 1 / 11 资产 / 2 关系） |

---

## 2. References 生成规则（P0-3-A）

新增模块 `agent-core/research/report-references.js`，版本 `report-references-1.0`。

| 规则 | 行为 |
| --- | --- |
| 来源真实性 | 只从 `task.sources` 生成；不存在的 sourceId 一律不进入 references |
| URL 要求 | 仅接受 `http(s)` 绝对地址；缺失/非法（`javascript:`、空串）记 `dropped: missing_url` |
| 标题/平台 | 标题取来源 `title`，缺失回落 host；平台取 host（去 `www.`）；不采信模型给的标题/作者/平台 |
| 去重 | 按规范化 URL（去 hash、去尾斜杠、host 小写）去重，重复项记 `duplicates[].duplicateOf` |
| 身份兼容 | 透传 `canonicalSourceId`；不改 `source.id` / `canonicalSourceId` / `evidenceId` / `canonicalEvidenceId` |
| 模型引用 | 只保留指向真实来源的记录；URL 与真实来源不一致 → `modelRefs.dropped: url_mismatch`；未知来源 → `unknown_source` |
| 摘录 | 只用该来源**已验证**（`verificationStatus === "verified"` 且摘录非空）的证据链摘录，标 `excerptOrigin: "verified_evidence"`；没有则 `excerpt: ""` + `missing_excerpt`，**不伪造** |
| 不跨来源借用 | 只匹配 `evidence.sourceId === source.id` 的证据 |
| 引用与证据分离 | references 不携带 `supportsViewpoints`；观点级关联只来自 evidence / evidenceBinding |

> 模型提取的摘录若作为候选进入 references，标记为 `excerptOrigin: "model"`、`pending_verification`，随后仍由既有 `evidence-verify` 逐字校验决定是否成立，本批不放宽任何验证规则。

已接入 `agent-core/research/executor.js` 的 `executeReport`：在 `validateReportCitations` 之前用确定性 references 覆盖模型输出，并把丢弃原因写入 `report.referenceDiagnostics` 与任务 warning。

---

## 3. 章节完整性规则（P0-3-B）

改造 `agent-core/research/report-sections.js`：

| 检查 | 实现 |
| --- | --- |
| 标题有效 | 14 个章节 key/title 固定，顺序稳定（`orderOk`） |
| summary 有效 | 空串 / 仅占位词（`暂无`、`无`、`待补充`、`n/a`、`略` 等）→ `empty_section_summary` |
| 最小内容 | 正文 ≥20 字，或含数字，或存在一条 ≥8 字完整短句，或列表型章节正文 ≥6 字 → present |
| 短而真实不误杀 | 单条短句（≥6 字）即视为有内容；主题/来源两个元数据章节只要求非空 |
| 过短且无信息 | 不满足上述 → `insufficient_section_content` |
| 顺序/重复 | 章节按 `REPORT_SECTIONS` 顺序输出，重复 key 记 `duplicateKeys` |
| 原文结构 | `context.sourceSections` 非空且报告有缺失 → `sourceSectionsNotCovered = true`；原文无章节不伪造 |

输出新增：`coreMissingKeys`（核心章节）、`optionalMissingKeys`（其余章节）、`reasonCode`、`minChars`。

核心章节（缺失才判 partial）：`topic`、`oneLineConclusion`、`scope`、`method`、`findings`、`evidenceAnalysis`、`conclusion`、`sources`。

---

## 4. partialReasons 变化（P0-3-C）

| 原因码 | 级别 | 触发条件 |
| --- | --- | --- |
| `references_missing` | high | 有可用 URL 来源但 references 为空 |
| `references_invalid` | medium | references 指向不存在的 sourceId |
| `sections_missing` | medium | 核心章节内容缺失 |
| `sections_insufficient` | medium | 核心章节内容为空/不足 |
| `sections_optional_insufficient` | low | 仅可选章节（立场/局限/追溯等）不足，**不**单独判 partial |
| `source_sections_not_covered` | medium | 原文有章节结构而报告覆盖不足 |
| `evidence_incomplete` | medium | 证据状态不完整 |

判定规则修正：

- `partial` 现在只由 **high / medium** 严重度触发；可选章节缺失只作为降级提示，避免“本主题没有对立观点”被误判为报告不完整。
- `degraded: false` / JSON 可解析 / 本地兜底都不再视为“报告完整”——完整性只看上述真实校验结果。

---

## 5. 新增与修改文件

新增：

- `agent-core/research/report-references.js`（确定性 references + `summarizeReferences`）
- `agent-core/test/test-report-integrity.js`（24 条）
- `agent-core/scripts/p1-7-c-p03-replay.mjs`（14 条离线只读回放）
- `docs/STAGE40_P1_7_C_P0_3_IMPLEMENTATION_REPORT.md`（本文件）

修改：

| 文件 | 改动 |
| --- | --- |
| `agent-core/research/executor.js` | 在引用校验前接入确定性 references，记录 `referenceDiagnostics` 与 warning |
| `agent-core/research/report-sections.js` | 章节内容校验、核心/可选章节划分、`reasonCode`、partial 判定改为按严重度 |
| `agent-core/package.json` | test 串注册 `test/test-report-integrity.js` |
| `agent-core/test/test-research-executor.js` | 本地兜底用例改为断言“references 来源真实、URL 合法、无伪造摘录” |

**未修改**：`source.id`、`canonicalSourceId`、`evidenceId`、`canonicalEvidenceId`、KB Schema v2、证据验证规则、V2/V3 评分公式、模型路由。

---

## 6. 测试与回归

新增 `agent-core/test/test-report-integrity.js` **24/24 PASS**：

- References 1–10：多来源生成、去重、非法 URL 拦截、未知 sourceId、URL 不一致丢弃、候选摘录待验证、无已验证摘录不伪造、摘录与来源一致、不跨来源借用、引用与观点证据独立。
- 章节 11–18：正常通过、空章节、占位文字、短而有意义不误杀、过短无信息、原文无章节不伪造、原文有章节未覆盖告警、顺序稳定。
- 完整性 19–24：缺 references、无效 references、JSON 可解析但章节缺失仍 partial、完整报告不误判、不修改入参、P0-1/P0-2 关系保持。

完整回归：

| 套件 | 结果 |
| --- | --- |
| 完整后端 | **1040/1040 PASS**（822 主 + 7 knowledge + 4 knowledge-server + 182 KB + 25 learning/agent），日志 `tests/backend-p17c-p03.log`，EXIT=0 |
| `test-query-dedup`（P0-1） | 12/12 |
| `test-evidence-binding`（P0-2） | 15/15 |
| `stage37` | 8/8 PASS |
| `stage35` | 8/8 PASS |
| `stage38` | 3/3 PASS |

---

## 7. P1.7-B 14 条离线回放

脚本 `agent-core/scripts/p1-7-c-p03-replay.mjs`（只读任务快照，不调模型、不联网、不写任务）→ `tests/p1-7-c-p03-replay.json`。

| 指标 | 回放前 | 回放后 |
| --- | --- | --- |
| references 总数 | 59 | **66** |
| 带摘录的 references | 9 | 9 |
| 被判 partial | 14 | 14 |
| 核心章节缺失的运行 | — | **0** |
| 被丢弃来源 | — | 0 |

逐条差异：

- `p17b-B-B2-r1-0b8f8d`：模型报告 references 为空（原 0 条）→ 确定性生成 **6** 条。
- `p17b-B-B7-r1-bd00d2`：3 → 4 条（补齐被模型漏掉的真实来源）。
- 其余 12 条 references 数量不变；9 条既有验证摘录保持不变，新增条目全部 `excerpt: ""`、`missing_excerpt`（不伪造）。
- 新增 `sections_optional_insufficient` 14 条（可选章节内容不足的降级提示），未改变 partial 判定。

---

## 8. 报告完整性变化

- 之前：模型不返回 references 时，报告 `citationChecks.checked = 0`，引用层“看起来没问题”但实际没有来源可追溯（B2-B 即此情形）。
- 现在：references 由真实来源确定性生成，该运行从 0 条变为 6 条；`checked` 随之上升，未验证的会如实计入 `missing_excerpt`，不会被伪装成完整。
- 之前：章节“有字段即 present”，空数组也算通过；现在空/占位/过短会被标 `insufficient` 并带 `reasonCode`。
- 现在：核心章节缺失会进入 `partialReasons`（medium），可选章节不足只降级提示（low），避免误判。

---

## 9. 误判与漏判

| 项 | 说明 | 状态 |
| --- | --- | --- |
| 短而有意义的章节 | 已通过“单条 ≥6 字短句”规则避免误杀（如“补充官方基准测试”） | 已验证（案例 14） |
| 只有标题没有正文的章节 | 主题章节只要求非空标题，不按字数判定 | 已验证（案例 11、24） |
| 真实存在的文献型短引用 | 仍可能因来源无正文而判 `missing_excerpt`（符合既有验证标准） | 已知限制 |
| 原文章节结构识别 | 依赖调用方传入 `context.sourceSections`；当前主链路未传，`source_sections_not_covered` 实际不触发 | 未接入，NOT TESTED |
| references 顺序 | 按来源顺序输出，不按模型引用顺序 | 设计选择 |
| 模型引用候选摘录 | 进入 references 时是 `pending_verification`，最终由验证层裁决 | 已验证（案例 6） |

---

## 10. 历史任务与 KB

| 项 | 实施前 | 实施后 |
| --- | --- | --- |
| 历史任务（68 个） | `ecc41916e59cddcd5def3bced89a7d02` | `ecc41916e59cddcd5def3bced89a7d02`（未变） |
| KB `state.json` | `a62038dea2f42fb95c1d7445512e98cb` | `a62038dea2f42fb95c1d7445512e98cb`（未变，version 1 / 11 资产 / 2 关系） |

未改写历史任务、未自动回填旧报告、未修改历史 KB、未执行迁移。

---

## 11. Git 工作区状态

- 分支 `main`，HEAD `2c6ed6b`；未提交改动 61 项（P0-1 / P0-2 / P0-3 全部保留）。
- 未提交、未 reset、未 clean、未提交 Git。
- 未重建 0.40 发布包，未进入阶段 41。

---

## 12. 遗留问题与回滚

遗留：

1. `context.sourceSections` 尚未由主链路填充，原文结构覆盖检查处于“已实现但未启用”状态。
2. 章节最小内容阈值是启发式（20 字 / 6 字短句），对极短语言的误判仍需真实样本校准。
3. references 上限 30 条；来源更多的任务会截断（当前不告警）。
4. 真实模型复核未做（本批禁止真实调用），真实报告表现标 NOT TESTED。

回滚：

```bash
git checkout -- agent-core/research/report-sections.js agent-core/package.json \
  agent-core/test/test-research-executor.js
git checkout -- agent-core/research/executor.js   # 会同时回滚 P0-1/P0-2 的接入，需按需处理
rm -f agent-core/research/report-references.js agent-core/test/test-report-integrity.js \
  agent-core/scripts/p1-7-c-p03-replay.mjs
```

（`executor.js` 同时承载 P0-1/P0-2 改动，回滚需逐段撤销 P0-3 的两处接入，不要整文件回滚。）
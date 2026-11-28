# Stage 40 P1.6-D-B 实施报告：证据真实性与报告层逐字引用治理

- 版本：0.40.0-dev（未重建发布包）
- 基线提交：`773e6f2 阶段40 P1.6-B中文相关性闸门与搜索准入修复`
- 依据审计：`docs/STAGE40_P1_6_D_A_CITATION_FAILURE_AUDIT.md`
- 执行日期：2026-11-28
- 结论摘要：P0-1 PASS、P0-2 PASS、P1-ID PASS、P1-规范化 PARTIAL（比较层扩展、ID 算法保持兼容）、前端展示 PASS、回归 PASS、真实网络 PASS、真实模型 PASS

---

## 1. 修改前 Git 状态

```
HEAD  773e6f2 阶段40 P1.6-B中文相关性闸门与搜索准入修复
工作区（未提交，属 P1.6-C 实现）：
 M agent-core/agent/tools.js
 M agent-core/package.json
 M agent-core/research/executor.js
 M agent-core/research/schema.js
 M agent-core/research/source-stats.js
 M agent-core/web/fetch.js
 M js/knowledge-workspace.js
?? agent-core/web/deep-link-discovery.js
?? agent-core/test/test-deep-link.js
?? docs/STAGE40_P1_6_C_A_DEEP_LINK_AUDIT.md
?? docs/STAGE40_P1_6_C_IMPLEMENTATION_REPORT.md
```

本轮在 P1.6-C 未提交改动之上增量修改，未回滚、未覆盖、未提交。

## 2. 实际修改文件

| 文件 | 类型 | 作用 |
| --- | --- | --- |
| `agent-core/research/evidence-verify.js` | 修改 | P0-1 报告层闸门、P1 双轨规范化、来源 ID 校验 |
| `agent-core/research/executor.js` | 修改 | P0-2 localReport 摘录定位、`locateSnippetInBody`、`bestBodySentence` |
| `agent-core/knowledge/research-report.js` | 修改 | P1 来源 ID 白名单 `sanitizeEvidenceSourceIds` |
| `js/knowledge-workspace.js` | 修改 | 前端隐藏非法摘录、新失败原因文案 |
| `agent-core/test/test-citation-gate.js` | 新增 | 34 条闸门/定位/白名单/规范化测试 |
| `agent-core/test/test-research-executor.js` | 修改 | 本地报告用例改为断言“无正文不得有摘录” |
| `agent-core/package.json` | 修改 | 注册 `test/test-citation-gate.js` |
| `agent-core/scripts/p1-6-db-real-check.mjs` | 新增 | 真实网络闸门验证脚本 |
| `agent-core/scripts/p1-6-db-model-check.mjs` | 新增 | 真实模型端到端验证脚本 |
| `agent-core/scripts/p1-6-db-replay.mjs` | 新增 | 真实任务只读重放（不写回任务文件） |
| `docs/STAGE40_P1_6_D_B_IMPLEMENTATION_REPORT.md` | 新增 | 本报告 |

未修改：GLM Provider、知乎直答、模型主备路由、Context Manager、Token Budget、Stage 38 DAG、KB Schema v2 历史结构、历史任务文件、历史 evidence ID 与 canonicalEvidenceId。

## 3. P0-1 报告层最终逐字引用闸门

### 3.1 闸门位置

唯一出口为 `agent-core/research/executor.js` 的 `executeReport`：

```js
const checked = await validateReportCitations(current, report);
report = checked.report;
...
current.report = report;
```

覆盖路径：

1. 模型生成的正式报告（含 `research_generate_report` 结构化输出）；
2. `localReport` 本地兜底报告（模型失败/超时/解析失败）；
3. `report.evidence` 为空时由 `sourceAnalyses` 派生的兜底证据；
4. 报告规范化后再进入 KB 沉淀、UI 展示、导出。

`validateReportCitations` 内部统一调用 `unifyReportEvidence`，没有第二套校验器。

### 3.2 校验规则（逐条）

| 规则 | 实现 |
| --- | --- |
| 来源 ID 是否存在 | `sourcesById` 判定，缺失 → `missing_source/source_id_missing` |
| 来源是否属于本报告 | 只允许本报告 `sources` 中的 ID |
| 摘录是否为字符串且非空 | 非字符串/空 → `missing_excerpt` |
| 摘录是否在绑定来源正文中 | 先精确 `includes`，再 `normalizeForCompare` 比较；两条路径都记录 `matchMode` |
| 摘录是否来自搜索摘要 | 不再把 `source.snippet` 当正文；摘要只作候选，必须能在正文中定位 |
| 来源正文是否可用 | 无 `contentRef`/缓存缺失 → `content_unavailable` |
| 来源形态是否允许作证据 | `source.evidenceEligible === false` → `unsupported_content_type` |
| 来源与摘录是否错绑 | 校验只在绑定来源正文内进行，不跨来源、不跨页面 |
| 历史旧格式 | `legacyVerificationStatus` 记录原状态，历史空摘录不会升级为 verified |

不允许仅凭模型声明 `verified` 通过：`unifyReportEvidence` 忽略模型给出的 `verificationStatus`，一律重算。

### 3.3 非法摘录处理

- 原摘录写入 `excerptRaw`（≤400 字），正式 `excerpt` 置空；
- `extractionStatus = "paraphrased"`，`verificationStatus = "unverified"`，`verificationReason = "excerpt_mismatch"`；
- `checks.excerpt_hidden` 累加；
- 同一报告内其他已通过验证的引用不受影响（逐条独立判定）；
- 不删除证据条目，只降级展示。

新增/沿用的原因枚举：`missing_excerpt`、`excerpt_mismatch`、`source_missing`、`content_unavailable`、`invalid_source_id`、`summary_only_source`、`unsupported_content_type`、`historical_legacy`；`content_unavailable` 且来源 `SUMMARY_ONLY` 时改判 `summary_only_source`。

## 4. P0-2 localReport 搜索摘要冒充原文修复

### 4.1 改动

`executor.js` 三处 `excerpt: source.snippet.slice(0, 300)` 全部移除：

- 证据条目（`localReport` evidence）；
- 引用条目（`localReport` references）；
- `report.evidence` 为空时从 `sourceAnalyses` 派生的兜底证据。

改为统一调用 `excerptFromSource(source, claim)`：

1. `contentStore` 无正文 → `{excerpt:"", excerptOrigin:"content_unavailable"}`；
2. `source.verifiedExcerpt`（分析阶段已逐字校验）可定位 → `verified_excerpt`；
3. `source.snippet` 在正文中定位成功 → `located_snippet`（返回**正文原文片段**）；
4. 用 `bestBodySentence(body, claim)` 从正文挑一句与主张最相关的真实句子（bigram 覆盖率 ≥0.35，20–600 字）→ `body_sentence`；
5. 都失败 → `{excerpt:"", excerptOrigin:"snippet_unlocated"}`。

字段职责明确区分：`source.content`（实际正文）、`source.snippet`（搜索摘要）、`source.title`、`excerpt`（通过验证的原文）、`excerptRaw`（未通过的候选原稿）。

### 4.2 本地兜底报告的可读性

`localReport` 仍保留研究主题、来源列表、来源标题与摘要、分析限制、未完成原因；但不再把搜索摘要写成“引用”。当只能拿到摘要/元数据时，报告结论与证据条目里明确标注“未获取完整全文”，并把 `excerpt` 留空。

## 5. P1 来源 ID 白名单校验

- `agent-core/knowledge/research-report.js` 新增 `sanitizeEvidenceSourceIds(ids, validIds)`：只保留存在于当前报告 `sources` 的 ID，返回 `{kept, dropped}`。
- `normalizeResearchReport` 对 `supporting_source_ids`、`opposing_source_ids` 执行白名单：
  - 丢弃项写入条目 `invalidSourceIds`；
  - 报告级写入 `invalidSourceIds` 与 `evidenceInvalidSourceCount`；
  - 不猜测、不按数组位置替换、不把 `single_source` 映射到唯一来源、不把 `source_id_1` 映射到第一个来源。
- `unifyReportEvidence` 的 evidence 分支二次校验：非法 ID 记 `invalid_source_id`，混合合法/非法时只用合法 ID 验证；纯非法保持 `missing_source`。
- 只作用于新写入路径；历史报告与历史 KB 不回写、不批量重算。

## 6. P1 逐字文本双轨规范化

| 轨道 | 字段 | 用途 |
| --- | --- | --- |
| 展示 | `excerpt` / `excerptRaw` | 原样展示，不改写 |
| 比较 | `normalizeForCompare(excerpt)` | 仅用于匹配判定 |
| 版本 | `normalizationVersion = "norm-2.0"` | 记录规范化版本 |

`normalizeForCompare` 顺序：HTML 实体解码 → NFKC → CRLF→LF → 去零宽（U+200B/200C/200D/FEFF）→ NBSP/全角空格折叠 → 连续空白折叠 → trim。

不做：删标点、删数字、同义词、跨语言、任意字符删除匹配、语义相似替代逐字匹配。

ID 兼容性：`canonicalEvidenceId` 仍使用旧的 `normalizeExcerpt`（CRLF+trim），因此 canonical ID 算法未变，历史证据 ID、KB 节点与跨报告关联不漂移；新规范化只作为额外验证元数据（`matchMode = "normalized"` 时标注）。

## 7. 前端非法引用显示

`js/knowledge-workspace.js`：

- `citationCheckOf` 返回 `hidden` 标记；
- 隐藏时引用行显示“模型概述（非原文，已隐藏）”，不渲染 `excerptRaw` 内容；
- 新原因文案：`summary_only_source` → “仅摘要来源”；`unsupported_content_type` → “来源形态不支持”；`invalid_source_id` → “来源 ID 无效”；
- 通过校验的引用保留原文摘录、来源链接、证据短码；
- 报告级显示“已忽略 N 个无效来源 ID”；
- 不通过返回字段控制任意 DOM（文本经 `textContent` 渲染）。

## 8. 历史数据兼容

- 不回写历史任务文件，不重跑历史校验；
- 历史空摘录 verified 保持原状态，UI 以“历史状态”展示，不升级为真实逐字 verified；
- 不伪造 `excerptRaw`；
- 历史任务缺统计字段仍显示“未记录”；
- 深链采纳后的稳定 ID 问题（`source.id` 仍对应首页）本轮未改 ID 生成方式，留作迁移方案（见 §14）。

## 9. 单元测试结果

| 套件 | 结果 |
| --- | --- |
| `test/test-citation-gate.js`（新增） | **34/34 PASS** |
| `test/test-evidence-verify.js` + `test/test-citation-verification.js` | 29/29 PASS |
| `test/test-research-executor.js` | 23/23 PASS |
| `test/test-report-trace.js` + `test/test-evidence-coverage.js` | 47/47 PASS |

`test-citation-gate.js` 覆盖：逐字保留、概述隐藏、搜索摘要被拦、跨来源错绑、非法 ID、空摘录、正文不可用、历史假 verified 降级、`summary_only_source`、`unsupported_content_type`、部分成功部分失败、幂等、**证据同样受来源形态约束（A13/A14）**；`locateSnippetInBody` 六例；白名单四例；规范化十例（换行、全半角、实体、NFKC、标点/数字/中英文差异不被吞、展示文本不变、状态枚举、缺失来源不虚构）。

## 10. 全量回归

| 项目 | 结果 | 日志 |
| --- | --- | --- |
| 全后端 | **936/936 PASS**（723 主 + 7 knowledge + 4 knowledge-server + 177 KB + 25 learning/agent） | `tests/backend-p16d-b3.log` |
| stage37 | 8/8 PASS | `tests/browser/result-stage37-p16d-b.log` |
| stage35 | 8/8 PASS | `tests/browser/result-stage35-p16d-b.log` |
| functional | 28/28 PASS | `tests/browser/result-functional-p16d-b.log` |

## 11. 真实网络测试（不调用模型）

脚本 `agent-core/scripts/p1-6-db-real-check.mjs`：真实 Bing 搜索 → 真实抓取 → 真实闸门，输出 `tests/p1-6-db-real.json`。

| 指标 | 数值 |
| --- | --- |
| 案例数 | 4（nodejs.org/zh-cn、node.org.cn、Python 官方文档、MDN） |
| 逐字摘录通过（verifiedLocated） | 3 |
| 搜索摘要被拦截（snippetHidden） | 4/4 |
| 模型概述式摘录被隐藏（gateHiddenParaphrase） | 4/4 |
| 检索失败 | 1（Bing `fetch failed`，provider 抖动） |

结论：真实 Bing 摘要几乎都不是正文子串，本轮 4/4 被判 `excerpt_mismatch` 并置空；正文句子路径可在真实页面产生可验证摘录（3/4）。搜索摘要不再能冒充原文。

## 12. 真实模型测试

脚本 `agent-core/scripts/p1-6-db-model-check.mjs`（真实知乎 + 真实 Bing + 真实 GLM）。

| 项目 | 结果 |
| --- | --- |
| 任务 | `research_cf5365256b8e4fb183e45247` |
| 目标 | Node.js 24 的官方发布说明与性能基准数据 |
| 状态 | completed / partial，336s |
| 报告来源 | `local_analysis_fallback`（GLM 报告阶段失败后走本地兜底，正好覆盖 P0-2 路径） |
| 来源 | 4 条：3 条 Web `FULL_TEXT`（`documentation` 1、`unknown` 2，形态 `official_doc`/`official_doc`/`article`，均 `eligible`）；1 条知乎 `PARTIAL_TEXT`（`evidenceEligible=false`） |
| 引用校验 | checked 4 / **verified 3** / `unsupported_content_type` 1 |
| 摘录 | 3 条 verified 均为 `located_snippet`、`extractionStatus="verbatim"`、`matchMode="exact"`、长度 297–300 字 |
| 被拦截引用 | 1 条（知乎）：`excerpt` 长度 0、`excerptRaw` 保留 300 字、`extractionStatus="summary_only"`，前端显示“仅摘要来源” |
| 证据 | 初次运行 4/4 verified（缺陷，见 §13-1）；修复后只读重放为 **3 verified + 1 hidden（`unsupported_content_type`，保留 `excerptRaw`）** |
| 无效来源 ID | 0（`invalidSourceIds=[]`，`evidenceInvalidSourceCount=null`；本轮模型未产生占位符） |

只读重放脚本 `agent-core/scripts/p1-6-db-replay.mjs research_cf5365256b8e4fb183e45247` 验证：任务文件 sha256 未变，引用于证据的判定与修复后代码一致，输出 `tests/p1-6-db-replay-b183e4.json`。

结论：P0-1/P0-2 在真实模型路径上生效——仅摘要来源的引用被隐藏且保留原稿，正文逐字摘录正常通过；evidence 层曾漏判来源形态，已由本次真实运行发现并修复（新增 A13/A14 测试）。

## 13. 失败案例

1. **evidence 层漏判来源形态（真实运行发现）**：首版闸门只对 references 检查 `evidenceEligible`，导致 1 条来自仅摘要知乎来源的证据仍被标 verified（摘录在“摘要正文”里命中）。已改为 evidence 同样受来源形态约束，并补 A13/A14 测试；修复后重放为 3 verified + 1 hidden。
2. **正文缓存缺失导致全空摘录**：真实 research 内容缓存按 `contentRef` 存储，重放历史任务时若缓存被清理，`excerptFromSource` 直接返回 `content_unavailable`，本地兜底报告没有任何摘录。这是正确行为（不伪造），但会降低历史回看的可读性。
3. **Bing 摘要不可定位**：4/4 摘要都不能在正文中定位，说明“摘要→原文”不是可靠路径，只能依赖正文句子。
4. **`bestBodySentence` 相关度阈值**：0.35 的 bigram 覆盖率下，短标题类 claim 可能挑到泛化句子；目前只影响本地兜底展示，不参与 verified 判定之外的语义判断。
5. **TDZ 缺陷**：首次接入时 `excerptBySource` 在 `analyses` 声明前使用，导致本地报告抛错、`report` 为 null；已改用 `analysisMap = task.sourceAnalyses || {}` 修复，并保留测试覆盖。

## 14. 遗留问题

1. **深链采纳后来源身份不一致**：`source.url` 变为深链、`source.id` 仍对应首页。改 ID 会影响 canonical evidenceId、KB 节点、跨报告关联与幂等性，需迁移方案，本轮不动。
2. **报告 prompt 仍未硬约束**：模型仍可能写概述式“引用”；本轮靠闸门拦截而非 prompt 约束（P3 建议）。
3. **规范化仅覆盖格式差异**：跨语言、改写、压缩类 mismatch 仍无法通过，这是设计选择（宁可 FAIL 不可假 PASS）。
4. **历史任务无法回溯验证**：无正文缓存的旧任务只能保持历史状态。
5. **`content_unavailable` 与 `summary_only_source` 的边界**：当来源既有摘要又被标记为 SUMMARY_ONLY 时，以 `summary_only_source` 呈现，避免误导为“抓取失败”。

## 15. 各子批次验收结论

| 批次 | 内容 | 结论 |
| --- | --- | --- |
| P0-1 | 报告层最终逐字闸门（覆盖全部报告出口、非法摘录隐藏、原因枚举） | **PASS** |
| P0-2 | localReport 不再使用搜索摘要、正文定位与句子回退 | **PASS**（真实模型路径 3/4 定位成功，无正文按设计留空） |
| P1-ID | 来源 ID 白名单（不猜测、不按位置映射、统计可见） | **PASS** |
| P1-规范化 | 双轨规范化、版本记录、ID 算法保持兼容 | **PARTIAL**（仅消除格式差异） |
| 前端 | 非法引用隐藏、原因文案、无效 ID 提示 | **PASS** |
| 单元测试 | 34 + 29 + 23 + 47 | **PASS** |
| 全量回归 | 936 后端 + stage37/35/functional | **PASS** |
| 真实网络 | 4 案例、摘要 4/4 拦截、摘录 3/4 通过 | **PASS** |
| 真实模型 | `research_cf5365256b8e4fb183e45247`：引用 3 verified / 1 hidden，证据 3 verified / 1 hidden | **PASS** |
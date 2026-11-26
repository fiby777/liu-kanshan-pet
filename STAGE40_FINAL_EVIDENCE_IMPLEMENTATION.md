# 阶段四十最终收尾：引用与证据验证统一 —— 实现报告

日期：2026-11-26
范围：只统一“同一条证据的可信度判断”，不新增功能、不改 GLM 主模型、不改 P0-1～P0-5 的对外行为、不重建发布包。

## 1. 设计

### 1.1 一个事实来源

新增 `agent-core/research/evidence-verify.js`（算法版本 `ev-verify-1.0`），是唯一产生验证结论的地方：

| 函数 | 职责 |
| --- | --- |
| `normalizeExcerpt` | 只做 `\r\n → \n` 与首尾空白裁剪；不做大小写/标点/Unicode 归一，避免模糊匹配假阳性 |
| `canonicalEvidenceId({sourceIds, excerpt, claim})` | `ev_` + sha256(排序来源 + `\0` + 规范化摘录) 前 16 位；摘录为空时用 claim 兜底，跨报告/跨任务稳定 |
| `verifyEvidence` | 精确子串匹配；状态 `verified / unverified / missing_source`，原因 `exact_excerpt / missing_excerpt / excerpt_mismatch / source_missing / source_id_missing / source_not_found / content_unavailable / url_mismatch / missing_evidence` |
| `buildEvidenceIndex` | 批量构建索引，不修改输入 |
| `unifyReportEvidence` | 先验证证据写入 `report.evidenceIndex`，再让引用只从索引读取结论 |
| `syncEvidenceChain` | 探索证据链对齐索引，保留 `legacyEvidenceId` |
| `mapRelationEvidenceIds` | P0-4 关系的 `evidenceIds` 映射为统一 ID，保留 `legacyEvidenceIds` |

记录结构：

```json
{
  "evidenceId": "ev_0123456789abcdef",
  "sourceIds": ["src_a"],
  "sourceId": "src_a",
  "excerpt": "原文逐字摘录",
  "excerptLength": 42,
  "verificationStatus": "verified",
  "verificationReason": "exact_excerpt",
  "verifiedAgainst": "PARTIAL_TEXT",
  "algorithmVersion": "ev-verify-1.0",
  "verifiedAt": "2026-11-26T08:00:00.000Z"
}
```

### 1.2 引用不再独立判定

- 引用没有摘录 → `missing_excerpt`，`evidenceId = null`；**不会**借用同来源证据的 verified。
- 引用摘录与某条证据完全一致（同来源、同规范化摘录）→ 直接复用该证据记录，`evidenceId` 相同、状态相同。
- 引用摘录不在索引中 → 单独验证一次并写入索引，保证“一个 evidenceId 一个结论”。

### 1.3 生成侧修复

`localReport` 原先写死 `references[].excerpt = ""`，导致本地兜底报告引用永远 0 verified。现在引用复用该来源证据的同一段真实摘录（来自 `source.snippet`，并会被统一层重新核验），因此：

- 摘录在正文中命中 → 引用与证据同时 verified；
- 未命中 → 同一条记录同时给出 `excerpt_mismatch`。

## 2. 修改文件

| 文件 | 改动 |
| --- | --- |
| `agent-core/research/evidence-verify.js` | 新增统一验证服务（算法版本、稳定 ID、精确匹配、索引、引用同步、链对齐、关系映射） |
| `agent-core/research/executor.js` | `validateReportCitations` 改调 `unifyReportEvidence`；`localReport` 引用复用真实摘录；`executeReport` 校验后同步证据链与观点关系 |
| `agent-core/kb/service.js` | 只用统一 `evidenceId`；非 canonical 的旧 ID 按同算法重算并保留 `legacyEvidenceId`；状态只读报告不复算，`verified` 无摘录降级；节点 metadata 记录 `algorithmVersion / verifiedAt / verificationSource / legacyEvidenceId`；报告资产记录 `verificationAlgorithm / evidenceIndex` |
| `agent-core/kb/schema.js` | 未改 `KB_SCHEMA_VERSION`（2 保持），仅新增可选 metadata 字段 |
| `agent-core/exploration/quality.js` | 证据可信度只认 `verificationStatus === "verified"`；历史行计入 `legacyEvidence/legacyReferences` 并按未验证，原因写“历史证据缺少统一验证记录” |
| `js/knowledge-workspace.js` | 引用行与证据链显示统一状态与 `证据 xxxxxxxx` 短码；历史重判提示；`evidenceCheckOf` 优先统一状态 |
| `js/knowledge-space.js` | 知识空间证据链显示统一短码与算法版本 |
| `css/knowledge-workspace.css` / `css/knowledge-space.css` | `.lks-ws-evidence-id`、`.lks-kb-badge-id` |
| `tests/browser/mock-agent-core.js` | 报告 mock 改为 canonical evidenceId + 引用绑定同一 ID + 历史 legacy 状态 |
| `tests/browser/stage37.js` | 新增断言：引用行显示 `证据 01234567`、历史 verified 提示重判、`已验证 1` |
| `agent-core/test/test-evidence-verify.js` | 新增 16 项测试 |
| `agent-core/test/test-kb-evidence-graph.js` | 新增 Z/AA/AB 三项跨层一致性测试（28 项） |
| `agent-core/test/test-research-executor.js` | 本地兜底断言改为“引用与证据同 ID 同结论” |
| `agent-core/test/test-quality-v2.js` | 新增历史 `single_source` 不再算 verified |
| `agent-core/scripts/stage40-reverify.mjs` | 真实任务只读重验脚本（不写线上数据） |

## 3. 兼容策略

| 场景 | 行为 |
| --- | --- |
| 历史报告 evidenceId 为 `ev_1…ev_n` 或 `ev_<sourceId>` | 重新计算稳定 ID，旧值存 `legacyEvidenceId`；状态按同一算法重判 |
| 历史证据标 verified 但无摘录 | 降级 `unverified/missing_excerpt`，旧值存 `legacyVerificationStatus` |
| 历史证据只有 `status: single_source/multiple_sources` | 不再视为已验证；UI 显示“…（历史）” |
| 旧关系 `evidenceIds: ev_<随机>` | 能对齐到索引的映射为统一 ID；无法对齐的保留 `legacyEvidenceIds`，不伪造 |
| 旧 KB 证据节点 | 沉淀时按 `legacyEvidenceId` 认领，不产生重复节点；不删除、不清空 |
| KB schema | 保持 v2，无破坏性迁移 |

## 4. 真实任务只读重验

任务：`research_aa792b9471b04bd9b4375fc5`
脚本：`agent-core/scripts/stage40-reverify.mjs`
输出：`tests/stage40-reverify-aa792b94.json`

| 项目 | before | after |
| --- | --- | --- |
| 引用 | 6 × `missing_excerpt` | 6 × `missing_excerpt`（不变，历史引用本身没有摘录，不能追溯补写） |
| 证据 | 3 verified / 3 excerpt_mismatch | 3 verified / 3 excerpt_mismatch（不变） |
| 一致性 | 多层各自解释 | `consistencyAllOk = true` |
| 知识库 | 6 个证据节点 | 6 个节点，ID 与状态全部与报告一致 |
| 原始任务文件 | — | sha256 前后一致（`originalUnchanged: true`） |

说明：历史任务不会因为“统一”而被提高 verified 数量；它的引用确实没有摘录，只能保持 `missing_excerpt`。新生成的报告（含本地兜底）才会把真实摘录写进引用。

### 4.1 新真实任务（统一后重新生成）

任务：`research_e42b76c42aab4013a8080e1d`（3 来源，真实 GLM 生成报告）
输出：`tests/stage40-reverify-e42b76c4.json`

| 项目 | 结果 |
| --- | --- |
| 引用 | 3 条，全部带 `evidenceId`，与证据层一一对应 |
| 验证 | 2 verified / 1 excerpt_mismatch，引用层与证据层逐条一致 |
| citationChecks | checked 3、verified 2、excerpt_mismatch 1、missing_excerpt 0 |
| evidenceIndex | 3 条记录，`ev-verify-1.0` |
| 知识库隔离对比 | 3 个证据节点，ID/状态全部一致 |

这条任务证明：统一之后新报告不再出现“引用 0 verified、证据 3 verified”的分裂；同一 `evidenceId` 在报告引用、报告证据、知识库三处结论相同。

## 5. 未做 / 限制

- 不重建 0.40 发布包（用户要求）。
- 不做历史数据批量补录：旧报告引用无法凭空补摘录；旧 KB 节点保留原状态。
- 引用与证据的“绑定”依赖摘录完全一致；模型引用若只给来源不给摘录，仍是 `missing_excerpt`，这是有意的严格策略。
- 未引入向量/模糊匹配，避免把相似文本误判为原文。
- 移动端、超大图谱、真实模型重新生成报告未在本专项复测。
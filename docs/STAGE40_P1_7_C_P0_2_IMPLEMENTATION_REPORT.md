# Stage 40 · P1.7-C · P0-2 实施报告：观点与证据绑定修复

- 实施日期：2026-11-29
- 基线提交：`2c6ed6b`（阶段 40 P1.7-B 受控 A/B 研究质量实验）
- 批次范围：仅 P0-2（未实施 P0-3 / P1-4 / P1-5）
- 未提交 Git、未重建 0.40、未进入阶段 41

---

## 1. 实施前基线

| 项目 | 状态 |
| --- | --- |
| 分支 / HEAD | `main` / `2c6ed6b` |
| 工作区 | 49 项未提交改动（P1.6-C、D-B、E-C、P1.7-C P0-1 遗留），全部保留 |
| P0-1 测试 | `node --test test/test-query-dedup.js` → 12/12 PASS |
| 全后端基线 | 1001/1001 PASS（P0-1 完成后） |
| 历史研究任务 | 68 个，聚合 SHA256 前缀 `ecc41916e59cddcd5def3bced89a7d02` |
| 知识库 | `version 1`，11 资产、2 关系，SHA256 前缀 `a62038dea2f42fb95c1d7445512e98cb` |

P1.7-B 的 14 条实验记录位于 `docs/stage40-p1-7-b/runs/`，隔离任务位于 `docs/stage40-p1-7-b/data/tasks/{A,B}/`（只读使用）。

---

## 2. 根因与修复方案

### 2.1 审计确认的根因

| 层 | 事实 | 影响 |
| --- | --- | --- |
| 证据侧 | `agent-core/exploration/evidence.js:55-76` 确实写入 `supportsViewpoints: [viewpoint.id]`，并持久化到 `task.evidenceChain` | 证据 → 观点方向存在 |
| 观点侧 | `agent-core/exploration/schema.js` 的 `normalizeViewpoint` 保留 `evidenceIds`，但**没有任何模块写入** | 观点 → 证据方向为空，P1.7-B 中 13/13、150/150 全空 |
| 报告侧 | `agent-core/knowledge/research-report.js` 的 evidence 白名单只有 `supportingSourceIds/opposingSourceIds` | `supportsViewpoints` 在报告层被丢弃 |
| 指标 | `agent-core/scripts/p1-7-b-run.mjs` 读 `vp.relationEvidenceIds`（从未存在）或 `evidenceIds.length`（恒 0） | `viewpointsWithEvidence` 结构性恒 0，不是“模型没建立关系” |

### 2.2 修复策略

1. 新增独立模块 `agent-core/exploration/evidence-binding.js`，只做一件事：把证据链里**明确指向**观点的证据回写到 `viewpoint.evidenceIds`。
2. 绑定与验证分离：默认绑定所有“记录有效、指向该观点、来源可追溯”的证据；验证状态单独统计，不混为一谈。
3. 报告层保留双向引用，并记录被过滤的非法观点/证据 ID。
4. 指标改为读真实绑定结果，缺失返回 `null`（unavailable）。

---

## 3. 新增与修改文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `agent-core/exploration/evidence-binding.js` | 新增 | `bindViewpointEvidence`、`classifyEvidenceLink`、`summarizeViewpointEvidence` |
| `agent-core/test/test-evidence-binding.js` | 新增 | 15 条单元测试（A1–A15） |
| `agent-core/scripts/p1-7-c-p02-replay.mjs` | 新增 | P1.7-B 14 条记录离线回放（只读） |
| `tests/p1-7-c-p02-replay.json` | 新增 | 回放结果 |
| `agent-core/research/executor.js` | 修改 | `buildExploration` 接入绑定；报告层补 `evidenceBinding`/`viewpointEvidence`/双向引用；`current.evidenceBinding` 落盘 |
| `agent-core/research/schema.js` | 修改 | 持久化 `evidenceBinding` 与 `evidenceBindingDiagnostics`（白名单 + 类型收口） |
| `agent-core/knowledge/research-report.js` | 修改 | evidence 保留 `supportsViewpoints/opposesViewpoints`；报告保留 `evidenceBinding`/`viewpointEvidence` |
| `agent-core/scripts/p1-7-b-run.mjs` | 修改 | `D_viewpointQuality` 改为读真实绑定统计 |
| `agent-core/package.json` | 修改 | 注册 `test/test-evidence-binding.js` |

---

## 4. 绑定规则（`bindViewpointEvidence`）

一条证据要成为某观点的“关联证据”，必须同时满足：

1. 证据记录真实存在（链内对象）；
2. 有非空 `evidenceId`（或 `id`）；
3. `supportsViewpoints` 明确包含该 `viewpoint.id`（**不做文本相似度推断**）；
4. 目标 `viewpoint` 真实存在；
5. 证据 `sourceId` 能追溯到真实来源（传入 `sources` 时校验）；
6. 不跨来源借用：观点声明了 `sourceIds` 时，证据来源必须在其中；
7. 证据未被标记不可用（`status` 为 `source_unavailable/source_missing`，或 `verificationReason` 为 `content_unavailable/missing_source/source_id_invalid`）。

通过后写入 `viewpoint.evidenceIds`：

- 去重、按证据链出现顺序稳定排列、上限 8 条；
- 不生成虚构 ID；
- 不修改入参（返回新数组）；
- 冲突/异常一律进入 `diagnostics`（`invalidViewpointIds`、`invalidEvidenceIds`、`rejectedLinks`），不静默改写。

**验证与关联分开统计**：

| 维度 | 字段 |
| --- | --- |
| 有关联证据 | `viewpointsWithEvidence` |
| 有关联且至少一条已验证 | `viewpointsWithVerifiedEvidence` |
| 关联证据总数 | `evidenceLinksTotal` |
| 其中已验证 | `verifiedEvidenceLinks` |
| 其中未验证 | `unverifiedEvidenceLinks` |
| 被拒关联（来源不可追溯/跨来源/不可用） | `invalidEvidenceLinks` |
| 仅因 `requireVerified: true` 被拒 | `rejectedUnverifiedLinks` |

`requireVerified` 默认 `false`（关联语义）；需要严格只绑定已验证证据时传 `true`，不放宽任何既有验证标准。

---

## 5. 指标字段修复

`D_viewpointQuality` 现在输出：

| 指标 | 来源 | 缺失时 |
| --- | --- | --- |
| `viewpointsTotal` | 绑定统计 | `null` |
| `viewpointsWithEvidence` | 绑定统计 | `null` |
| `viewpointsWithoutEvidence` | 绑定统计 | `null` |
| `viewpointsWithVerifiedEvidence` | 绑定统计 | `null` |
| `evidenceLinksTotal` | 绑定统计 | `null` |
| `verifiedEvidenceLinks` | 绑定统计 | `null` |
| `unverifiedEvidenceLinks` | 绑定统计 | `null` |
| `invalidEvidenceLinks` | 绑定统计 | `null` |
| `evidenceTraceabilityRate` | 绑定统计（= 有关联观点 / 观点总数） | `null` |

`viewpointsWithEvidenceRatio` 同样在无观点时返回 `null`，不再把“未知”写成 0。

---

## 6. P1.7-B 14 条记录离线回放（只读）

脚本：`node scripts/p1-7-c-p02-replay.mjs` → `tests/p1-7-c-p02-replay.json`（未写回任何任务文件）。

| 指标 | 旧 | 新 |
| --- | --- | --- |
| 观点总数 | 150 | 150 |
| 证据链条目 | 150 | 150 |
| 有关联证据的观点 | 0（结构性恒 0） | **150** |
| 其中至少一条已验证 | 0 | **2**（B1-B） |
| 关联证据总数 | 0 | 150 |
| 已验证关联 | 0 | 2 |
| 未验证关联 | 0 | 148 |
| 被拒关联（跨来源/未知来源/不可用） | — | 0 |
| 无证据观点 | 150 | 0 |

分布：A 组 7 条运行共 75 观点 → 75 有关联；B 组 7 条运行共 75 观点 → 75 有关联，其中 B1-B 的 13 个观点里有 2 个带已验证证据。

**必须同时看的限制**：`buildEvidenceChain` 会为每个观点生成至少一条同来源记录（分类匹配或摘要兜底），因此“关联率 100%”说明的是“引用关系不再丢失”，**不等于“证据充分”**——真正通过逐字验证的只有 2/150（1.3%），与 P1.7-B 报告的证据可验证率一致。指标里 `verifiedEvidenceLinks` 就是用来防止这种误读的。

---

## 7. 测试结果

### 7.1 单元测试

| 套件 | 结果 |
| --- | --- |
| `test/test-evidence-binding.js` | **15/15 PASS**（A1 单证据单观点、A2 单证据多观点、A3 无效观点、A4 未知 evidenceId、A5 去重与顺序、A6 未知来源、A7 不可用证据、A8 关联/验证分离、A9 仅提及不绑定、A10 跨来源借证据、A11 报告双向一致、A12 历史不改写、A13 缺失返回 null、A14 诊断、A15 入参不变） |
| `test-research-executor` / `test-adaptive-v2` / `test-report-trace` / `test-quality-v2` / `test-citation-gate` / `test-evidence-binding` | **137/137 PASS** |
| `test-query-dedup`（P0-1 回归） | **12/12 PASS** |

### 7.2 全后端

`npm test` → **1016/1016 PASS**（798 主 + 7 knowledge + 4 knowledge-server + 182 KB + 25 learning/agent），`tests/backend-p17c-p02.log`，EXIT=0，无跳过、无放宽断言。

### 7.3 浏览器回归

| 套件 | 结果 | 日志 |
| --- | --- | --- |
| `stage37`（工作台/报告） | **8/8 PASS** | `tests/browser/result-stage37-p17c02.log` |
| `stage35`（知识空间） | **8/8 PASS** | `tests/browser/result-stage35-p17c02.log` |
| `stage38`（Agent DAG） | **3/3 PASS** | `tests/browser/result-stage38-p17c02.log` |

跑浏览器前已释放 3210（`stop-process`），未占用真实服务。

---

## 8. 有效绑定与无效绑定数量

以 P1.7-B 14 条记录回放为准：

- 有效关联：**150** 条（每个观点 1 条，去重后 150 个 evidenceId）
- 已验证关联：**2** 条
- 未验证关联：**148** 条
- 无效关联：**0** 条（无跨来源借用、无未知来源、无不可用证据）
- 无效观点 ID：**0**
- 无效 evidenceId：**0**

单元测试覆盖了各类无效情形（未知来源、跨来源借用、不可用证据、重复 ID、悬空 ID），均被正确拒绝并留下诊断。

---

## 9. 历史任务与 KB 是否保持不变

| 对象 | 结果 |
| --- | --- |
| `.data/research-tasks/*.json`（68 个） | 聚合 SHA256 `ecc41916e59cddcd5def3bced89a7d02`，与 P0-1 基线一致，未写入 |
| `.data/knowledge-base/state.json` | SHA256 `a62038dea2f42fb95c1d7445512e98cb`，`version 1`、11 资产、2 关系，未变化 |
| `docs/stage40-p1-7-b/runs/*.json` | 只读，回放脚本不写回 |
| `docs/stage40-p1-7-b/data/tasks/{A,B}/*.json` | 只读，未修改 |

历史报告：`normalizeResearchReport` 对缺失 `evidenceBinding/viewpointEvidence` 的旧报告返回 `null`/空数组，不做自动回填（单元测试 A12）。

---

## 10. Git 工作区状态

- 分支 `main`，HEAD 仍为 `2c6ed6b`；本批**未提交**、未 reset、未 clean。
- 真实改动规模（`git diff --ignore-space-at-eol`，排除工作区 CRLF 造成的整文件差异）：`research/executor.js` +74/-2、`research/schema.js` +69、`research-report.js` +13、`p1-7-b-run.mjs` +26/-2、`package.json` +1/-1；新增 4 个文件（模块、测试、回放脚本、报告）+ 1 个结果 JSON。
- 本批新增/修改文件见第 3 节；其余 `M`/`??` 项为 P1.6-C、D-B、E-C、P0-1 的遗留改动。
- 未修改 P0-1 查询去重逻辑，未修改 V2/V3 公式、证据验证标准、`source.id`、`canonicalSourceId`、`evidenceId`/`canonicalEvidenceId`、KB Schema v2、模型路由。

---

## 11. 遗留问题与回滚方式

### 遗留问题

1. **关联率高不等于证据充分**：`buildEvidenceChain` 的兜底记录会让关联率达到 100%，已验证比例仍只有 1.3%，P0-3（references 生成）与 P1-6 系列才是提升验证率的关键。
2. **前端未展示** `viewpoint.evidenceIds`（证据行只显示关系绑定），本批前端展示为 **NOT TESTED**。
3. **P1.7-B 记录未被改写**，新旧指标对比只能通过离线回放得到，不能直接对比线上指标值。
4. `viewpointsWithEvidence` 只要求“至少一条关联证据”，不要求该证据在正文中被逐字验证——这是为了区分“关联”与“验证”，使用方必须同时看 `verifiedEvidenceLinks`。
5. 证据链上限 80、每观点绑定上限 8：超限时按证据链顺序截断，未按质量排序（未验证证据可能挤掉已验证证据，P1 可优化）。

### 回滚

```bash
git checkout -- agent-core/research/executor.js agent-core/research/schema.js \
  agent-core/knowledge/research-report.js agent-core/scripts/p1-7-b-run.mjs \
  agent-core/package.json
rm -f agent-core/exploration/evidence-binding.js agent-core/test/test-evidence-binding.js \
  agent-core/scripts/p1-7-c-p02-replay.mjs tests/p1-7-c-p02-replay.json
```

回滚后需重跑 `npm test` 确认 1001/1001；历史任务与 KB 未受本批写入影响，无需数据回滚。

---

## 结论

| 项目 | 状态 |
| --- | --- |
| 观点 → 证据绑定建立 | **PASS** |
| 报告层双向可追溯 | **PASS** |
| 指标读真实绑定结果、缺失返回 null | **PASS** |
| 单元测试（15 条） | **PASS** |
| 全后端 / 浏览器回归 | **PASS** |
| 历史任务与 KB 保持只读 | **PASS** |
| 真实模型端到端 | **NOT TESTED**（本批按约束不调用真实模型/不建真实任务） |
| 前端展示绑定 | **NOT TESTED** |
| 绑定率对“证据充分性”的表述 | **PARTIAL**（见第 6 节限制） |
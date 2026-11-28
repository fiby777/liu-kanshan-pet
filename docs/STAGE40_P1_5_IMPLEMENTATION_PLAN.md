# 阶段四十 P1.5 实施计划

> 对应审计：`docs/STAGE40_P1_5_AUDIT_REPORT.md`
> 原则：最小改动、先测试后实现、不放宽验证标准、不动 Schema/模型路由/Runtime/DAG、不修改历史任务文件。
> 执行方式：A → B → C，每个子阶段完成即测试、汇报、等待确认。

---

## 一、总体思路

审计确认 A 与 C 是**同一个结构性缺陷**（来源配额先到先得、满即静默丢弃），B 是**报告层缺少可引用原文**。因此计划只有三类改动，且都在既有模块内：

1. 让来源配额“按类型预留 + 记录丢弃原因 + 允许轮次内补充”。
2. 让报告层拿到“已验证的原文片段”，并在模型未提供摘录时复用同一来源的已验证摘录（标注来源，不放宽校验）。
3. 让自适应账本在“配额允许但没新增”与“配额已满”之间给出真实原因，避免把配额问题写成 `no_new_value`。

---

## 二、P1.5-A：一手来源获取（先做）

### A1. 配额预留（核心）

- 位置：`agent-core/research/executor.js` 的 `addSources`。
- 方案：
  - 计算 `reservedWeb = adaptive && maxSources >= 4 ? Math.min(2, Math.floor(maxSources / 3)) : 0`。
  - `addSources` 增加参数 `provider`，当 `provider === "zhihu"` 且 `next.length >= sourceLimit - reservedWeb` 时停止写入（但仍记录“因保留 Web 配额未入库”）。
  - Web 写入不受该保留限制，仍受 `sourceLimit` 总上限约束。
- 不改阈值、不增加总来源数上限。
- 兼容：非 adaptive 任务 `reservedWeb = 0`，行为与现在一致。

### A2. Web 优先策略

- 位置：`executeSearch`（`executor.js:275-300`）。
- 方案：当 `sourcePreferenceForGap(...).preferredSource === "web"` 时，**先**调 `web_search` 再调 `zhihu_search`；`mixed/any` 保持现有顺序并依赖 A1 的预留槽位。
- 现状缺陷：`!current.sources.some(provider==="web")` 是全局一次性判断，改为“本步骤内若仍无 Web 来源则尝试”。

### A3. 轮次内 Web 补救

- 位置：`adaptiveExplore`（`executor.js:650-700`）。
- 方案：主来源失败或 `newSources === 0` 时的回退逻辑保留；增加：若整轮结束仍无 Web 来源且未达轮次上限，向 `planAdaptiveRound` 传入 `forceProvider: "web"`，由 `planSourceRound` 生成最少 1 条 Web 查询。
- 限制：每轮最多 1 次强制 Web，避免放大搜索量。

### A4. 参数名修正

- 位置：`executor.js:665`（`web_search { query, count: 3 }`）。
- 方案：改为 `limit: 3`，与 `web/search.js:147` 的读取保持一致。

### A5. 获取可观测性（只记录，不改行为）

- 在 `addSources` 与 `executeSearch` 记录结构化统计到任务字段（不进入报告正文）：
  - `searchAttempts[]`：`{provider, query, returned, relevant, dropped, rejectedByQuota, failed}`
  - `sourceStats`：`{searchTotal, rawResults, relevantResults, droppedIrrelevant, rejectedByQuota, fetchedFullText, fetchedPartial, fetchFailed}`
- 用途：让“搜索没返回 / 被过滤 / 配额拒绝 / 抓取失败”可区分，供 A 阶段验收与后续报告。
- 不暴露敏感内容，只存计数与短查询词。

### A6. 测试（先写测试）

新增 `agent-core/test/test-source-acquisition.js`（预计 10–14 条）：

1. `maxSources=5` 且 adaptive 时，知乎最多写 3 条，Web 至少保留 1 个槽位。
2. Web 结果入库成功且被标记 `sourceProvider: "web"`。
3. 配额已满时 Web 结果被拒绝，并记录 `rejectedByQuota > 0`（不再是静默丢弃）。
4. `reservedWeb=0`（非 adaptive）时行为与旧版一致。
5. `preferredSource="web"` 时 Web 先于知乎调用（用调用顺序断言）。
6. Web 搜索失败时，同步骤仍执行知乎搜索并记录失败原因。
7. `limit` 参数被正确传入（`count` 不再被忽略）。
8. 非 adaptive 任务不预留配额。
9. 达到 `sourceLimit` 后不再新增来源（总上限不变）。
10. 同一 URL 重复出现不重复入库（回归）。

### A7. 真实验证（A 阶段结束时）

- 跑 3 个主题（技术/争议/产品），每个 `maxSources` 与 P1 相同（5/5/6）。
- 记录任务书要求的全部字段：搜索查询、结果总数、一手候选数、通过筛选数、正文成功数、FULL/PARTIAL/FAILED 分布、被过滤来源及原因、实际进入 Pipeline 数。
- 输出 `docs/STAGE40_P1_5_TEST_REPORT.md` 的 A 章节。

### A 阶段完成标准

- 技术/产品主题至少各出现 1 条 `documentation` 或 `official` 来源；争议主题至少出现 1 条 Web 来源（若 Bing 仍不可达，如实记录 BLOCKED，不用假数据填充）。
- 新增测试全绿；原有 778 后端测试不回归。

---

## 三、P1.5-B：论据与证据覆盖（A 完成后）

### B1. 报告 prompt 提供可引用原文

- 位置：`agent-core/knowledge/research-report.js:170-200`。
- 方案：在“可追溯证据”段落后新增“可逐字引用的原文片段（只能照抄，不得改写）”段落，列出最多 12 条，格式：
  ```
  - [ev_xxxxxxxx] 来源 <sourceId>｜<excerpt 原文，≤300 字>
  ```
  数据来源：`evidenceIndex` 中 `verificationStatus === "verified"` 且 `excerpt` 非空的条目。
  没有则整段省略（不生成占位）。
- 不降低验证标准：模型照抄后仍会重新走 `unifyReportEvidence` 校验。

### B2. 引用复用已验证摘录（带来源标注）

- 位置：`agent-core/research/executor.js` 的 `unifyReportEvidence`（`research/evidence-verify.js` 调用点）。
- 方案：报告返回后，若某条 `reference.excerpt` 为空，但同 `sourceId` 存在已验证证据（`verified` 且有摘录），则：
  - 填入该摘录；
  - `reference.excerptOrigin = "verified_evidence"`、`reference.excerptEvidenceId = ev_xxx`；
  - 仍执行一次 `verifyEvidence`，通过才标 `verified`，不通过保持 `unverified`。
- 约束：只在同一 `sourceId` 内复用；不跨来源；不补齐无来源的引用。

### B3. 指标采集

- 新增只读汇总函数 `summarizeEvidenceCoverage(task)`（放 `research/claim-trace.js` 或新文件），输出任务书要求的 10 个指标：
  `viewpointCount / argumentCount / evidenceCount / verifiedCount / mismatchCount / missingExcerptCount / unsupportedConclusionCount / partialTextSourceCount / fullTextSourceCount / conclusionTraceabilityStatus`。
- 供测试与最终报告使用，不写入报告正文。

### B4. 测试

新增 `agent-core/test/test-evidence-coverage.js`（预计 12 条）：

1. prompt 包含已验证摘录段落且不超过 12 条。
2. 无已验证摘录时不生成该段。
3. 引用为空且同来源有已验证证据 → 复用并标 `verified_evidence`。
4. 复用后重新校验失败 → 仍为 `unverified`（不得升级）。
5. 跨来源不复用。
6. 无来源引用不补摘录。
7. `summarizeEvidenceCoverage` 10 个字段齐全且数值正确。
8. 历史报告（无新字段）不报错。
9. `missing_excerpt` 不被计为 verified。
10. `mismatch` 保持 mismatch。
11. 结论追溯状态与引用状态一致。
12. 空任务返回全 0 / `unknown`。

### B5. 真实验证

- 用 A 阶段产出的真实任务复跑报告校验（只读重放，不改历史文件），对比：
  - 引用 verified 比例（预期从 0/5 提升，但不保证 100%）
  - `missingExcerptCount` 下降
- 若模型仍留空且无同来源已验证证据，如实记录 PARTIAL。

---

## 四、P1.5-C：自适应效果（B 完成后）

### C1. 让配额不再吞掉增量

- 依赖 A1 已完成：轮次内 Web 至少保留 1 槽。
- 位置：`adaptiveExplore`。
- 方案：`evaluateRound` 的 `before.sources` 与 `after.sources` 之间，若 `addSources` 因配额拒绝（`rejectedByQuota > 0`），在账本中记录 `quotaBlocked: true`，停止原因使用新枚举 `source_quota_exhausted`，而不是 `no_new_value`。
- 兼容：不影响既有 `STOP_REASONS` 消费者（UI 补文案）。

### C2. 正向效果判定

- 位置：`exploration/adaptive.js` 新增 `judgePositiveEffect(round)`，严格按任务书六条件：
  1. `searchCount > 0`
  2. `newSources + newEvidence > 0`
  3. 新来源与既有来源 URL 不同且非 duplicate
  4. `resolvedGapIds.length > 0`
  5. `sourceQualityDelta >= 0`
  6. 新观点不重复（`claimId` 集合无新增重复）
- 输出 `{ positive: boolean, unmet: [...] }`，写入账本 `effect` 字段。
- 只有 `positive === true` 才允许在报告中写“自适应带来提升”；否则如实写“执行了搜索但无有效增量”。

### C3. 构造有明确缺口的任务

- 使用真实公开主题，确保缺口可检验：
  1. **缺一手资料**：技术主题，初始只用知乎（人为 `maxSources` 小），第二轮强制 Web 找官方文档。
  2. **缺反方**：争议主题，第二轮定向找反例（查询由 `missing_counterargument` 缺口生成）。
  3. **新搜索无价值**：窄主题，验证第二轮确实无新增并正确停止。
- 每个任务记录真实 taskId、轮次、查询、新增来源、缺口消解、质量变化。

### C4. 测试

新增 `agent-core/test/test-adaptive-effect.js`（预计 8 条）：

1. `positive` 全条件满足时为 true。
2. 只有新来源但无缺口消解 → false 且 `unmet` 含 `gap_not_resolved`。
3. 新来源为重复 URL → false。
4. 引用为重复 claimId → false。
5. 质量下降 → false。
6. 配额阻止 → 停止原因 `source_quota_exhausted`。
7. 无搜索 → `unmet: ["no_search"]`。
8. 账本 `effect` 字段持久化。

---

## 五、回归与交付

| 阶段 | 必跑 |
| --- | --- |
| A 完成 | `test-source-acquisition`、`test-research-executor`、`test-adaptive-v2`、全后端、stage37、stage35 |
| B 完成 | `test-evidence-coverage`、`test-evidence-verify`、`test-report-trace`、全后端、stage37 |
| C 完成 | `test-adaptive-effect`、`test-adaptive-v2`、全后端、functional + stage9–38 + edge-cases |
| 最终 | 三例新真实任务（A/B/C 各一）+ 引用一致性只读复验 + 历史文件 sha256 校验 |

交付文档（每阶段更新）：
- `docs/STAGE40_P1_5_TEST_REPORT.md`（分 A/B/C 章节，Mock 与真实分开）
- `docs/STAGE40_P1_5_FINAL_REPORT.md`（十项验收逐条回答）

---

## 六、风险与不做的事

| 风险 | 处理 |
| --- | --- |
| 预留配额导致知乎来源减少、观点变少 | 只在 adaptive 且 `maxSources ≥ 4` 时预留 1–2 槽；技术/产品仍可全文 |
| Web 搜索不稳定（`fetch failed`） | 记录失败原因并回退知乎；不重试超过每轮 1 次 |
| 复用已验证摘录被误解为“放宽标准” | 只在同来源、且重新校验通过时使用，并标注 `excerptOrigin` |
| 新增停止原因影响 UI | 同步补 `stopReasonLabel` 文案 |
| 真实 Token 不可得 | 继续标 `unavailable` |

不做：
- 不修改 KB Schema、不做迁移；
- 不修改历史任务文件、不批量重算历史报告；
- 不改变模型路由、不新增供应商；
- 不提高任何验证阈值下限，不把 unverified 改 verified；
- 不重建 0.40 包、不进入阶段四十一。

---

## 七、验收映射（对应任务书第十一节）

| 验收问题 | 对应改动 | 判定方式 |
| --- | --- | --- |
| 1. Web 一手来源能否稳定进入 | A1–A3 | 三例真实任务中出现 documentation/official 且非配额拒绝 |
| 2. 正文获取是否可靠 | A5 统计 + 现有 fetch | FULL_TEXT 比例与 fetchFailed 计数 |
| 3. 论据能否追溯真实全文 | B1–B3 | 论证摘录命中率、`verified_evidence` 占比 |
| 4. 引用 verified 是否真实 | B2 重校验 | mismatch/missing 不被升级 |
| 5. 结论能否追溯证据来源 | 现有 claim-trace + B3 指标 | 五态计数与一致性 |
| 6. 自适应能否发现有效增量 | C1–C2 | 账本 newSources/newEvidence > 0 |
| 7. 是否改善至少一个缺口 | C2 | `resolvedGapIds.length > 0` |
| 8. P0/P1 成果保留 | 不改核心模块 | 778 后端 + 浏览器回归 |
| 9. KB Schema v2 | 不升级 | 版本断言 |
| 10. 历史数据不变 | 只读重放 | sha256 对比 |

---

## 八、等待确认

以上为只读审计与实施计划，**尚未修改任何业务代码**。

请确认后我再按 A → B → C 逐阶段实施；每阶段结束会给出测试结果、文件变更与影响范围，并停下等待下一步指令。
---

## 实施状态（2026-11-27）

- **A 阶段：已完成（PARTIAL）**。代码与测试落盘，结果见 `docs/STAGE40_P1_5_QUALITY_TEST_REPORT.md`。
  - 已完成 A1–A6，A7 三主题真实验证为 PARTIAL：Web 进入 3/3（争议主题首次进入，产品主题出现 apple.com 官方页），但技术与争议仍命中门户/聚合页。
  - 未实施 A-2 提案（初始检索整形、轮次 Web 使用预留槽位、首页识别），等待确认。
- **B 阶段：未开始**。
- **C 阶段：未开始**。

## 实施状态（B 阶段已完成，2026-11-27）

- B1 报告 prompt 白名单：`agent-core/knowledge/research-report.js` 的 `quotablePassages`（≤12 条、仅 verified、无摘录时显式要求留空）。
- B2 引用复用：`agent-core/research/evidence-verify.js` 的 `unifyReportEvidence` 按来源借用已验证摘录，标 `excerptOrigin:"verified_evidence"`，仍逐字复核；`checks.excerpt_borrowed` 计数。
- B3 指标：新增 `agent-core/research/evidence-coverage.js`（10 指标 + `compareEvidenceCoverage`）。
- B4 测试：`test-evidence-coverage.js` 12/12；`test-evidence-verify.js` 17/17；全后端 809/809。
- B5 只读重放：`agent-core/scripts/p1-5-b-replay.mjs`；`research_aa792b9471b04bd9b4375fc5` 引用 verified 0→3、missing_excerpt 6→3、借用 3 条，文件未改写；`research_38dc2bce3c1e41119cd191b5` 无变化。
- 浏览器 `stage37` 8/8、`stage35` 8/8。

## 实施状态（C 阶段已完成）

- C1：`STOP_REASONS` 增加 `source_quota_exhausted`，`decideAfterRound` 支持 `quotaBlocked`，优先于 `no_new_value`。
- C2：`judgePositiveEffect` 六条判据输出 `{positive, unmet}`，写入轮次账本；UI 显示“增量：正向/未满足 …”与配额阻断。
- C3：三类真实缺口任务已完成（`tests/p1-5-c-primary|counter|no-new-value.json`），结果均为 `positive:false`；“自适应带来正向提升”仍未被真实数据证明。
- 回归：全后端 817/817；`stage37` 8/8、`stage35` 8/8。


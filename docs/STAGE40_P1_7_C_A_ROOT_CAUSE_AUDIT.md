# Stage 40 · P1.7-C-A 研究质量缺陷根因审计

- 审计日期：2026-11-28
- 审计类型：只读（未修改任何产品代码、未写历史任务、未写知识库、未调用真实 GLM/知乎）
- 代码基线：`2c6ed6b`（`main`，`阶段 40 P1.7-B：受控 A/B 研究质量实验`），工作区仅 4 项未跟踪审计文件（P1.7-B 已被用户提交）
- 数据基线：P1.7-B 14 条有效运行（`docs/stage40-p1-7-b/runs/`）+ 2 条作废（`runs-invalid/`）
- 标注约定：`FACT` 有代码或数据直接证明；`INFERENCE` 由证据推断但未直接验证；`NOT TESTED` 未验证；`BLOCKED` 受环境限制

---

## 0. 结论摘要

| 编号 | 问题 | 结论 | 上游根因 |
| --- | --- | --- | --- |
| A | 自适应 0 增益 | **FAIL** | 自适应查询未与初始查询去重 → 重复搜索；配额同时已满 |
| B | 观点与证据未绑定 | **FAIL** | `evidence.supportsViewpoints` 已存在，但没有任何代码回写 `viewpoint.evidenceIds`；统计指标读死字段 |
| C | B5/B6 对立观点 0 | **FAIL** | 关系分类顺序把 `different_premises` 放在冲突判定之前 + 对立词表仅 9 对 + 指标统计错类型 |
| D | 报告缺 references/章节 | **PARTIAL** | 模型可返回可解析 JSON 却不给 references；章节只按“字段存在”判定；截断不可诊断 |
| E | 报告阶段失败 | **PARTIAL** | 3 次兜底是 `INVALID_RESPONSE`（非超时）；不重试且 `finishReason` 未落盘 |

**跨模块的单一上游**：`重复查询 → 0 新来源 → 0 新证据 → 质量不变 → 判定无增益`。A 不修，任何“自适应增益”实验都不会出现正向结果，与 B/C/D/E 无关。

---

## 1. 审计纪律与数据保护

执行前状态（FACT）：

- `git branch --show-current` → `main`
- `git rev-parse HEAD` → `2c6ed6b`
- `git status --short` → 4 项，全部为本轮新增（3 份文档 + 1 个只读脚本）；此前未提交的 P1.6-C/D-B/E-C 成果已随 `2c6ed6b` 提交，工作区干净
- P1.7-B 目录只读：`docs/stage40-p1-7-b/{runs,runs-invalid,gate-B*.json,data/}` 未写入
- 历史任务 `.data/research-tasks/` 68 文件哈希 `ecc41916…` 未变
- 知识库 `.data/knowledge-base/state.json` 哈希 `a62038de…` 未变

本轮只新增：

- `agent-core/scripts/p1-7-c-a-audit.mjs`（只读纯函数审计脚本）
- 本文件及 `STAGE40_P1_7_C_A_FIX_PLAN.md`、`STAGE40_P1_7_C_A_EXPERIMENT_REVISION.md`

未执行：`git reset` / `git clean` / `git checkout` / 提交。

---

## 2. 原始数据核对

### 2.1 14 条有效运行

| experimentId | 主题 | 组 | 时长(s) | 工具调用 | 报告来源 |
| --- | --- | --- | --- | --- | --- |
| p17b-A-B1-r1-584332 | B1 | A | 427 | 17 | 模型 |
| p17b-B-B1-r1-979e82 | B1 | B | 484 | 21 | 本地兜底 |
| p17b-A-B2-r1-3c707e | B2 | A | 629 | 32 | 模型 |
| p17b-B-B2-r1-0b8f8d | B2 | B | 497 | 32 | 模型 |
| p17b-A-B3-r1-70fdae | B3 | A | 325 | 21 | 模型 |
| p17b-B-B3-r1-4ce60b | B3 | B | 542 | 26 | 模型 |
| p17b-A-B4-r1-0629eb | B4 | A | 301 | 13 | 本地兜底 |
| p17b-B-B4-r1-f8984e | B4 | B | 409 | 17 | 本地兜底 |
| p17b-A-B5-r1-e0180f | B5 | A | 605 | 16 | 模型 |
| p17b-B-B5-r1-7cb3f2 | B5 | B | 572 | 18 | 模型 |
| p17b-A-B6-r1-85730d | B6 | A | 304 | 23 | 模型 |
| p17b-B-B6-r1-96780b | B6 | B | 334 | 26 | 模型 |
| p17b-A-B7-r1-ea428c | B7 | A | 460 | 11 | 模型 |
| p17b-B-B7-r1-bd00d2 | B7 | B | 340 | 12 | 模型 |

全部 `completed` / `completion=partial`；`G_cost.token` 全部 `unavailable`（供应商未返回 usage）。

### 2.2 与 P1.7-B 汇总报告的差异（需更正）

| 汇总报告表述 | 原始数据实际 | 性质 |
| --- | --- | --- |
| B 组停止原因写作 `knowledge_gaps` | `round.reason` 是**规划原因**；真实停止原因在 `task.adaptiveStopReason`（由 `decideAfterRound().reason` 写入），本批实际为 `no_new_value` | 字段误读（FACT） |
| “`qualityDelta` 恒 0 说明自适应无效” | `qualityBefore` 取 `buildQuality().overall.score`（B1-B=100、B5-B=87、B6-B=65），与报告 V3（90/66/43）不是同一把尺；无新来源时前后必然相同 | 口径差异（FACT） |
| “B 组多 3 次搜索” | 原始 `searchAttempts`：B1 12 次、B2 45 次、B3 42 次、B4 15 次、B5 10 次、B6 42 次、B7 6 次（两臂合计）；B 组轮次 `rejectedByQuota` 1–3 | 需按 attempts 而非轮次数描述（FACT） |

---

## 3. 根因审计 A：自适应阶段没有增益 — FAIL

### 3.1 证据链

1. 缺口查询生成：`agent-core/exploration/gaps.js` 的 `queryFor(viewpoint, suffix, topic)` 产出 `"<topic> <suffix>"`，例如 `Node js 的模块解析机制 不同观点`（FACT）。
2. 后缀被剥掉：`agent-core/exploration/sources.js:158-169` 的 `normalizeQuery()` 执行
   `.replace(/(不同观点|需要核实|证据不足|有待核实|主要原因|具体表现)$/g, "")`，
   结果只剩主题 `Node js 的模块解析机制`（FACT）。
3. 去重集合为空：`planSourceRound()` 的 `usedQueries` 只由 `history` 展开（`sources.js:192-194`）；
   `planAdaptiveRound()` 同样只用 `history`（`adaptive.js:110`）。
4. `history` 只含**已完成的自适应轮次**：`agent-core/research/executor.js:1086`
   `const history = Array.isArray(current.adaptiveRounds) ? [...current.adaptiveRounds] : []`。
   第 1 轮时 `history = []` → 初始检索用过的查询从未进入去重集合（FACT）。
5. 结果：第 1 轮把初始查询再发一次。

只读脚本 `agent-core/scripts/p1-7-c-a-audit.mjs` 输出（FACT）：

```json
{
  "roundQuery": "Node js 的模块解析机制",
  "similarityVsInitial": [1, 0.917, 0.917],
  "nearDuplicateOfInitial": true,
  "wouldBeBlockedIfInitialIncluded": "no_new_queries",
  "planAction": "search",
  "planReason": "knowledge_gaps"
}
```

即：若把初始查询纳入去重集合，该轮会返回 `no_new_queries` 而**不再重复搜索**。

### 3.2 配额是第二层原因，不是第一层

- 初始检索把 6 个槽位占满（`maxSources 6`，`reserveWebSlots` 给 Web 留 2 个），B 组轮次 `rejectedByQuota` 1–3（FACT）。
- 但即使配额空，重复查询也只会拿回同一批 URL；`addSources` 的 URL 去重会让 `newSources = 0`（INFERENCE，依据：B1/B3/B5 轮次 returned>0、added=0）。
- 因此顺序是：**重复查询 → 无新 URL → 无新增来源 → 配额是否满只是让它更早停止**。

### 3.3 需要回答的 9 个问题

| 问题 | 结论 |
| --- | --- |
| A 为什么初始就占满 6 槽 | 每步 `maxSearchCount=3` 且多个步骤连续入库，直到 `sourceLimit` 打满（FACT） |
| B 初始来源是否多为低质 | 6 条中 1 一手、3 全文（B1/B2）；B3–B7 全摘要、0 全文（FACT） |
| C `rejectedByQuota` 发生在哪层 | `addSources` 的 provider 限额判断处（FACT） |
| D 被拒候选是否有价值 | 无法判断：被拒候选未落盘 URL（NOT TESTED，需修复中补 `rejectedCandidates`） |
| E 是否搜索前就被配额挡住 | 否，先搜索后入库，配额在入库时拦截（FACT） |
| F 是否有“达到上限即停”逻辑 | 有：`providerCount >= providerLimit` 时 break/continue（FACT） |
| G 现有配额能否区分来源类型 | 不能，只按 provider 计数，不看内容形态/相关性/一手性（FACT） |
| H 能否不增加总预算替换低质来源 | 机制上可以，但当前无“替换”通道（代码里只有新增与升级） |
| I 替换是否影响身份/证据/门禁 | `source.id` 不变、`canonicalSourceId` 按 URL 重算，evidence 与引用按 evidenceId 关联，KB v2 不改 key → 影响可控（INFERENCE，需测试验证） |

### 3.4 三种方案比较（不选方案，只列证据与风险）

| 维度 | 方案 A 预留槽位 | 方案 B 替换低质来源 | 方案 C 独立配额 |
| --- | --- | --- | --- |
| 是否产生增益空间 | 有，但只在“还有新查询”时成立 | 有，且直接针对低质来源 | 有 |
| 是否导致来源遗漏 | 初始名额减少 1–2 | 不减少，仅替换 | 不减少 |
| 是否增加无效搜索 | 若查询仍重复则仍无效 | 依赖候选质量判断 | 同 A |
| 统计影响 | 初始/自适应计数需分开 | 需新增 replaced 计数 | 需新增双配额字段 |
| 历史兼容 | 兼容（只影响新任务） | 兼容，但 `source.id` 变更需保留 `originalUrl` | 兼容 |
| 是否改产品代码 | 需要（`addSources`/`reserveWebSlots`） | 需要（新增替换路径） | 需要（统计与配额两处） |

**关键前提**：三种方案都建立在“先修 A 的查询去重”之上；否则预留/替换只会让系统用同一句话多搜一次。

---

## 4. 根因审计 B：观点与证据没有绑定 — FAIL

### 4.1 逐层追踪（B1-B 真实数据）

| 层 | 字段 | 真实值 | 文件/函数 |
| --- | --- | --- | --- |
| 分析证据 | `evidenceChain[].supportsViewpoints` | **非空**，如 `["vp_4jkt9ru"]` | `agent-core/exploration/evidence.js:55-76` |
| 分析证据 ID | `evidenceChain[].evidenceId` | `ev_609440f3d01ba914` 等 | 同上 |
| 观点侧 | `viewpoints[].evidenceIds` | **13/13 全为 `[]`** | `agent-core/exploration/schema.js:95`（有字段，无写入方） |
| 关系侧 | `viewpointRelations[].evidenceIds` | 非空 | `agent-core/exploration/relations.js:134-178` |
| 报告证据 | `report.evidence[].supportsViewpoints` | **不存在**（归一白名单丢弃） | `agent-core/knowledge/research-report.js:97-112` |
| 指标 | `D_viewpointQuality.viewpointsWithEvidence` | 14/14 = 0 | `agent-core/scripts/p1-7-b-run.mjs:141-142` |

### 4.2 三种情况的判定

| 情况 | 结论 |
| --- | --- |
| 一：模型根本没生成关系 | **不成立**：`evidenceChain` 里 `supportsViewpoints` 指向真实 `vp_*`（FACT） |
| 二：生成但解析器丢弃 | **部分成立**：报告层 `normalizeResearchReport` 丢 `supportsViewpoints`（FACT） |
| 三：已保存但统计读错字段 | **成立且是主因**：`viewpoint.evidenceIds` 从未回写；指标读 `relationEvidenceIds`/`vp.evidenceIds`（FACT） |

**结论**：绑定数据已存在于 `evidenceChain`，缺的是“回写 + 指标口径”。修 A 之外，这是唯一能让 `viewpointsWithEvidence > 0` 的改动，且**不需要模型多输出一个字段**。

### 4.3 需要验证的 8 个问题

| 问题 | 结论 |
| --- | --- |
| 是否要求 claimId | 观点有 `claimId`，证据侧用 `viewpoint.id`（`vp_*`）绑定，二者不同（FACT，需在修复中明确用 `id`） |
| verified evidence 能否被多观点引用 | 数据中存在 `ev_aa1f56730d421dc9` 被 3 个观点引用（FACT）→ 允许 |
| 是否要求 evidence.sourceId 与 viewpoint 来源一致 | 当前不做校验；同来源绑定是自然结果（需在修复中显式限制为“同来源”） |
| `supportingEvidenceIds` 是否走白名单 | 不存在该字段；现有白名单只处理 `supportingSourceIds`（FACT） |
| 是否存在虚构 evidenceId | 本批 14 次未发现（evidenceIds 全空）；历史库曾出现 `source_id_N`（E-A 审计已记录） |
| 是否混用 evidenceId/canonicalEvidenceId | 分析层用 `evidenceId`；KB 用 canonical；本问题范围内未混用（FACT） |
| 本地兜底是否丢绑定 | 兜底报告不读 `evidenceChain`，必然丢（FACT，B1-B/B4 兜底时 `viewpointsWithEvidence=0`） |
| 历史观点是否缺字段 | 历史任务无 `evidenceIds` 内容，属“从未写入”而非字段缺失（FACT） |

---

## 5. 根因审计 C：B5/B6 对立观点识别失败 — FAIL

### 5.1 原始数据

| 运行 | 关系总数 | 类型分布 | 对立对 |
| --- | --- | --- | --- |
| B5-A | 60 | different_premises 36 / unrelated 19 / supplements 5 | 0 |
| B5-B | 60 | different_premises 33 / unrelated 24 / supplements 3 | 0 |
| B6-A | 36 | unrelated 19 / different_premises 15 / supplements 2 | 0 |
| B6-B | 60 | unrelated 24 / different_premises 18 / supplements 18 | 0 |
| 全部 14 次 | — | **`conflicts` 出现次数：0** | 0 |

### 5.2 三重缺陷

1. **顺序问题（主因）**：`agent-core/exploration/relations.js:63-95` 的 `classifyPair()` 先判 `scopeDifferent`、再判 `different_premises`，然后才到 `sameTopic && hasOpposite`。只要两个观点都有 `premises` 且措辞不重叠，就永远返回 `different_premises`（FACT：B5 列出 36 条）。
2. **词表过窄**：`OPPOSITE_PAIRS` 仅 9 对（适合/不适合、推荐/不推荐、值得/不值得、支持/反对、需要/不需要、高/低、好/差、有效/无效、安全/危险）。B5 的真实对立是“提升 vs 降低”（claims 中各出现 1 次），B6 是“取代 vs 创造”（各出现 4 次），都不在表内（FACT）。
3. **指标口径错误**：`agent-core/scripts/p1-7-b-run.mjs:144` 统计 `["opposes","contradicts","evidence_against"]`，而 `relations.js` 产出的是 `conflicts`。即使将来判出冲突，指标也仍为 0（FACT）。

### 5.3 三种可能必须区分

| 可能 | 结论 |
| --- | --- |
| 真实存在对立观点 | 存在：B5 claims 含“提升/降低”，B6 含“取代/创造”两侧表述（FACT，但未在观点层建立相反立场标签） |
| 只有不同主题观点 | 不成立：B5/B6 是同一争议主题下的不同主张 |
| 证据不足无法建关系 | 不成立：冲突判定在证据校验之前就被 premises 分支拦掉 |

**结论**：不是“模型没写对立”，而是“分类器顺序 + 词表 + 指标”三重结构性限制；修复后仍必须要求证据支持，不能仅凭词表制造冲突。

---

## 6. 根因审计 D：报告缺 references 与章节 — PARTIAL

### 6.1 B2-B 完整追踪

| 步骤 | 事实 |
| --- | --- |
| 模型调用 | `modelInfo.degraded=false`、`latency_ms=93433` → 模型返回了可解析 JSON（FACT） |
| 解析 | 未走兜底，说明 JSON 可解析（FACT） |
| references | `report.references=[]`、`citationChecks.checked=0`（FACT） |
| 白名单 | `invalidSourceIds=null` → 不是被来源白名单过滤掉（FACT） |
| prompt | `agent-core/knowledge/research-report.js:203` 给了 references schema、`:233` 明确要求“每个分析来源都应进入 references”（FACT） |
| 兜底 | `generationMethod` 非 `local_analysis_fallback` → 不是兜底丢字段（FACT） |
| 截断 | `maxTokens=6000`，`finishReason` 未落盘 → **无法判定是否被截断**（NOT TESTED） |

结论：模型“被要求了却未给”，属生成层服从性问题；但**不能只靠 prompt**。

### 6.2 章节完整性

- `report.sections` 由 `agent-core/research/buildReportSections` 生成，判据是“字段有内容”还是“字段存在”，取决于传入值；当前对空字符串只写“资料不足”提示，但仍计入 `present`（FACT：B2-B 缺 `unsolved/limitations/sources` 三项，13 个 present）。
- 缺失不阻止 `completion=partial` 之外的任何门禁，也不进入 `partialReasons`（FACT）。
- 13/14 次运行 references 的 `excerpt` 为空是 D-B 闸门的预期行为（非逐字 → 移入 `excerptRaw`），所以引用 verified 低不等于“引用错误”（FACT）。

### 6.3 建议门禁（详见修复计划）

识别：references 为空、引用 ID 无效、章节缺失/空内容、观点无证据、结论无来源、本地兜底；命中即进 `partialReasons` 并在 UI 明示，**不自动补写**。

---

## 7. 根因审计 E：报告阶段失败路径 — PARTIAL

| 问题 | 结论 |
| --- | --- |
| 超时发生在哪 | 本批 3 次兜底均为 `INVALID_RESPONSE`（“模型没有返回可解析的知识分析 JSON”），**不是 TIMEOUT**（FACT） |
| 是模型慢还是上下文长 | 无 `finishReason`、无 prompt 长度落盘 → 不可判定（NOT TESTED） |
| 是否重复提交 | 未见重复（`toolCalls` 与 `modelInfo` 无重复记录）（FACT 级推断） |
| 是否排队 | 报告走 `knowledgeEngine`，`timeoutMs=120000`；队列超时 12s，但失败原因非 queue（FACT） |
| 工具占用 | 报告阶段在分析之后，未见并发争用（INFERENCE） |
| 超时后是否继续等待 | 解析失败即抛，未等待（FACT） |
| 兜底耗时是否单列 | 未单列（FACT，`G_cost` 只有总时长） |
| 能否缩短等待 | 需先区分截断与格式错误，不能统一调短（结论） |
| 是否可能“完成但误判超时” | 无 `finishReason`，无法排除（NOT TESTED） |
| 调短是否伤长文 | 会，`maxTokens 6000` 已接近长报告上限（INFERENCE） |

**代码事实**：

- `agent-core/knowledge/engine.js:148` `runJson` 解析失败抛 `INVALID_RESPONSE`；
- `agent-core/research/executor.js:1674-1681` 重试正则 `/没有可用模型|timeout|超时|queue|限流/i` 不匹配 `INVALID_RESPONSE` → 直接兜底；
- `agent-core/model-manager.js:326` 返回 `finishReason`，但 `engine.js:128-141` 的 `call()` 只回传 `{text, provider, latencyMs}` → 诊断信息在链路中丢失（FACT）；
- `engine.js:23-36` 的 `parseJson` 只能剥围栏/截取首尾大括号，**不能修复截断 JSON**（FACT）。

---

## 8. 跨模块依赖图

```
[上游 A] 初始查询未进入去重集合
    └─ 自适应重复搜索 ─→ 无新 URL ─→ newSources=0 ─→ newEvidence=0
                                    └─→ qualityDelta=0 ─→ judgePositiveEffect=false
[配额] 6 槽位被初始占满 ─→ 候选被 rejectedByQuota 拦截（第二层，放大 A 的后果）

[上游 B] evidenceChain.supportsViewpoints 未回写
    └─ viewpoint.evidenceIds 恒空 ─→ 指标恒 0 ─→ gaps 不报 missing_evidence（被 single_source 掩盖）
    └─ 报告层丢 supportsViewpoints ─→ 追溯支撑率低

[上游 C] premises 前置 + 词表窄 + 指标错类型
    └─ conflicts 恒 0 ─→ 争议主题看不出对立 ─→ V3 分析深度虚高

[D] 模型不给 references + 章节按存在判定
    └─ citationChecks.checked=0 ─→ 追溯率 0 ─→ 报告“看起来完整”
[E] INVALID_RESPONSE 不重试 + finishReason 丢失
    └─ 静默兜底 ─→ 观点证据绑定/引用全部丢失（放大 B/D）
```

**优先处理上游**：A（查询去重）与 B（绑定回写）能同时改善 A/B/D 三个指标；C 与 D/E 可并行但收益较小。

---

## 9. 无法确认的部分（NOT TESTED）

1. 被配额拒绝的候选 URL 是否有价值（未落盘，需修复中补 `rejectedCandidates`）。
2. B2-B 的 references 缺失是否由 `maxTokens=6000` 截断导致（无 `finishReason`）。
3. 观点绑定后 `viewpointsWithEvidence` 的真实上限（需离线回放验证）。
4. 冲突判定顺序调整后是否引入假阳性（需以 B5/B6 真值人工抽检）。
5. 替换低质来源对 `source.id`/`canonicalSourceId`/KB 节点的连锁影响（需集成测试）。

---

## 10. 审计结论

- A：**FAIL**（可复现、有代码定位、有脚本证据）
- B：**FAIL**（绑定数据存在但从未回写；指标读死字段）
- C：**FAIL**（分类顺序 + 词表 + 指标三重）
- D：**PARTIAL**（references 生成不可靠已确认；截断不可诊断未确认）
- E：**PARTIAL**（失败形态是 INVALID_RESPONSE 已确认；根因是截断还是服从性未确认）

修复优先级与验收标准见 `STAGE40_P1_7_C_A_FIX_PLAN.md`；实验重跑条件见 `STAGE40_P1_7_C_A_EXPERIMENT_REVISION.md`。
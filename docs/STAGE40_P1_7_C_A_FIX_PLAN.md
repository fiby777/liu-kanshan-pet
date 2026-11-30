# Stage 40 · P1.7-C-A 最小修复方案

- 依据：`docs/STAGE40_P1_7_C_A_ROOT_CAUSE_AUDIT.md`
- 原则：最小改动、不重写、不降标准、不伪造；每批独立验收；修复前后实验不混算
- 状态：**设计稿**，未改一行产品代码

---

## 0. 批次总览

| 批次 | 内容 | 根因 | 影响指标 | 预计改动文件 |
| --- | --- | --- | --- | --- |
| P0-1 | 自适应查询去重 + 可观测候选 | A | 新增来源、newEvidence、qualityDelta | `exploration/adaptive.js`、`exploration/sources.js`、`research/executor.js` |
| P0-2 | 观点 ↔ verified evidence 回写 | B | viewpointsWithEvidence、追溯支撑率 | `research/executor.js`、`exploration/schema.js`、`knowledge/research-report.js` |
| P0-3 | references 确定性生成 + 章节内容门禁 | D | 引用 checked/verified、章节完整性、partialReasons | `knowledge/research-report.js`、`research/report-sections.js` |
| P1-4 | 对立关系顺序、词表与指标 | C | 对立对、分析深度分 | `exploration/relations.js`、`scripts/p1-7-b-run.mjs`（指标） |
| P1-5 | 报告失败路径可诊断 + 单次重试 | E | 兜底率、可诊断性 | `knowledge/engine.js`、`research/executor.js` |

实施顺序：**P0-1 → P0-2 →（离线回放）→ P0-3 → P1-4 → P1-5 → 完整回归 → 新实验**。

---

## P0-1 自适应查询去重（根因 A）

**根因证据**：`sources.js:158-169` 剥掉后缀；`adaptive.js:110` 与 `sources.js:192-194` 的 `usedQueries` 只来自 `history`；`executor.js:1086` 的 `history` 只含已完成轮次；脚本复现相似度 1.0/0.917。

**相关文件/函数**

- `agent-core/exploration/sources.js` — `planSourceRound()`
- `agent-core/exploration/adaptive.js` — `planAdaptiveRound()`
- `agent-core/research/executor.js` — `executeSearch()`、`adaptiveExplore()`

**当前行为**：初始查询从不进入去重集合；第 1 轮重复提交同一句话。

**目标行为**：初始检索用过的查询（含整形后的 Web 查询）进入去重集合；与初始查询相似度 ≥0.75 的轮次查询被过滤；全被过滤时返回 `no_new_queries`，不再产生一次无效搜索。

**最小修改**

1. `executor.js` 构造 `history` 时追加一条“初始检索”记录：
   ```js
   const initialQueries = (current.searchAttempts || []).map((item) => item.query).filter(Boolean);
   const history = [...(current.adaptiveRounds || [])];
   if (initialQueries.length) history.unshift({ queries: initialQueries, phase: "initial" });
   ```
2. `adaptive.js` 保持现有 `isNearDuplicateQuery` 逻辑（已支持阈值 0.75），无需改算法。
3. 缺口查询改为**前缀限定**，避免后缀被剥光：`gaps.js` 的 `queryFor()` 输出 `官方文档 <topic>` / `案例 数据 <topic>`，同时保留原后缀形式作为次选。
4. 观测：`sourceStats` 增加 `rejectedByDuplicateQuery`（命中近重复被过滤的次数），`searchAttempts` 记录被跳过原因。

**影响面**

- 历史数据：不改；旧任务无 `phase` 字段时按现有逻辑工作。
- Source Identity：无影响（不碰 id）。
- Evidence Verify / Citation Gate：无影响。
- KB Schema v2：无影响。
- 统计：`totalSearchCount` 会**下降**（少了重复搜索），需在报告里说明口径变化。

**测试**

- 单元：`test-adaptive-v2.js` 新增“初始查询进入去重集合后第 1 轮返回 no_new_queries”；“相似度 0.917 的查询被过滤”；“前缀式缺口查询不被剥空”。
- 集成：`test-research-executor.js` 新增“初始查询与轮次查询不重复”（断言两次 `web_search` 的 `query` 不同）。
- 回归：`test-source-acquisition.js`、全后端。

**验收标准**

1. B1 场景下第 1 轮不再发 `Node js 的模块解析机制`（与初始查询近似度 1.0）。
2. 若确无新查询，`adaptiveStopReason=no_new_queries`，`totalSearchCount` 不增加。
3. 原有 21 条 source-acquisition 测试全绿。

**副作用**：可能出现“自适应 0 轮就停止”的任务增多；这是正确行为，但会让“自适应作用”样本更少，需在实验设计里接受。

---

## P0-2 观点 ↔ verified evidence 回写（根因 B）

**根因证据**：`evidenceChain[].supportsViewpoints` 非空且指向真实 `vp_*`；`viewpoint.evidenceIds` 13/13 为空；`research-report.js:97-112` 丢弃 `supportsViewpoints`；`p1-7-b-run.mjs:141-142` 读不存在的字段。

**相关文件/函数**

- `agent-core/research/executor.js` — `buildEvidenceChain()` 之后
- `agent-core/exploration/schema.js` — `normalizeViewpoint()`
- `agent-core/knowledge/research-report.js` — evidence 归一
- `agent-core/scripts/p1-7-b-run.mjs` — 指标（属于实验工具，非产品）

**当前行为**：绑定只存在于关系层；观点层恒空；报告层丢失。

**目标行为**：每条观点带 `evidenceIds`（仅同来源、`supportsViewpoints` 命中、`verificationStatus` 为 `verified|partial`）；报告 evidence 保留 `supportsViewpoints`/`opposesViewpoints`；指标按真实字段统计。

**最小修改**

1. 新增纯函数（放 `exploration/evidence.js`）：
   ```js
   export function bindViewpointEvidence(viewpoints, evidenceChain) {
     return viewpoints.map((viewpoint) => {
       const ids = evidenceChain
         .filter((item) => (item.supportsViewpoints || []).includes(viewpoint.id))
         .filter((item) => item.sourceId && (viewpoint.sourceIds || []).includes(item.sourceId))
         .map((item) => item.evidenceId || item.id)
         .filter(Boolean);
       return { ...viewpoint, evidenceIds: [...new Set(ids)].slice(0, 8) };
     });
   }
   ```
2. `executor.js` 在 `buildEvidenceChain` 之后调用，替换 `current.viewpoints`。
3. `normalizeViewpoint` 保留 `evidenceIds`（已有字段，补长度上限 8）。
4. `research-report.js` evidence 归一带上 `supportsViewpoints/opposesViewpoints`（只留命中的 `vp_*`）。
5. 指标修正：`viewpointsWithEvidence` 改读 `vp.evidenceIds.length > 0`（并用 `evidenceChain` 复算作交叉校验）。

**明确不做**：不把“全部 verified 证据”塞给每个观点；不把关系层证据当观点证据；不为兜底报告编造绑定。

**影响面**：历史任务不回填（`evidenceIds` 保持空）；KB 无影响；`canonicalSourceId` 无影响；引用门禁不变（门禁看 evidence 不看 viewpoint）。

**测试**

- 单元：`test-evidence-binding.js` 新增 6 条（同来源绑定、跨来源不绑、未验证证据不绑、去重、上限 8、无证据保持空）。
- 离线回放：对 B1-B/B4/B5/B6 的任务文件跑绑定，断言 `viewpointsWithEvidence` 从 0 上升，且每个绑定都能在 `evidenceChain` 里找到对应 `supportsViewpoints`。
- 回归：`test-research-executor.js`、全后端。

**验收标准**

1. 离线回放 B1-B：`viewpointsWithEvidence ≥ 3`（B1-B 有 6 条证据覆盖 5 个观点）。
2. 所有绑定 100% 可回溯到 `evidenceChain.supportsViewpoints`，无跨来源错绑。
3. 兜底任务仍为 0（不得伪造）。

---

## P0-3 references 确定性生成 + 章节内容门禁（根因 D）

**根因证据**：B2-B 模型返回可解析 JSON 但 `references=[]`；prompt 已要求却未遵守；章节按“存在”计；13/14 次 `excerpt` 因非逐字被隐藏属预期。

**最小修改**

1. **references 兜底生成**（`knowledge/research-report.js`）：模型未给 references 或为空时，用“来源 + 已验证摘录”确定性构造，最多 12 条：
   - 只取 `verificationStatus === "verified"` 的 evidence；
   - `excerpt` 直接取 evidence 的逐字摘录（≤300 字），标 `excerptOrigin: "verified_evidence"`；
   - 无逐字摘录的来源**不生成引用条目**（不写空摘录）；
   - 生成结果仍走 `unifyReportEvidence` 再校验一次。
2. **章节内容门禁**（`research/report-sections.js`）：`present` 需满足“非空字符串且长度 ≥ 20 字”，否则 `insufficient`；`missingKeys` 进 `partialReasons`（`report_sections_missing`，medium）。
3. **references 缺失门禁**：`references.length === 0` 且来源数 > 0 → `partialReasons` 加 `references_missing`（high），报告标“资料不足：引用缺失”。
4. `partialReasons` 新增 code 需同步 UI `partialReasonLabel`。

**影响面**：历史报告不回填；`citationChecks` 口径不变（仍按逐字校验）；不影响 KB。

**测试**：`test-citation-gate.js` 新增 4 条（模型无 references → 生成；无 verified 摘录 → 不生成；章节空内容 → insufficient；references 为空 → partial）；`test-report-trace.js` 补 2 条。

**验收标准**

1. 对 B2-B 记录重放：references 由兜底生成 ≥1 条，且全部 `verified` 或明确 `missing_excerpt`。
2. 章节空内容不再计 present。
3. 不新增任何伪造摘录。

---

## P1-4 对立关系顺序、词表与指标（根因 C）

**最小修改**

1. `relations.js` 的 `classifyPair()` 把“冲突判定”提到 `different_premises` 之前：先看是否同主题 + 相反立场词/相反数值/相反结论，再看 premises 差异；若两者都成立，类型取 `conflicts` 且 `nuance="contradicts"`。
2. 扩展 `OPPOSITE_PAIRS`：新增“提升/降低、提高/下降、增加/减少、取代/创造、取代/增加、乐观/悲观、长期/短期（仅在同主题时）”等，并支持“立场标签”字段（`viewpoint.stance: pro|con|neutral`，由分析模型可选输出，缺失则中性）。
3. 指标修正：`opposingPairs` 统计 `conflicts` 与 `evidence_against` 两类。
4. 保底约束：冲突关系必须有证据才 `verified`，否则 `candidate`（沿用 P0-4 规则），不得仅凭词表升级。

**影响面**：历史关系不变；新任务关系数可能上升；KB 关系类型白名单已含 `contradicts`，无需升 Schema。

**测试**：`test-exploration.js`/`test-relations.js` 新增 6 条（提升/降低、取代/创造、premises 不重叠但立场相反、同立场不误判、无证据仅 candidate、指标统计 conflicts）。

**验收标准**：B5/B6 离线回放能产出 ≥1 条 `conflicts`（有证据支撑），且不出现“同立场被判冲突”的假阳性（人工抽检 10 对）。

---

## P1-5 报告失败路径可诊断 + 单次重试（根因 E）

**最小修改**

1. `knowledge/engine.js` 的 `call()` 透传 `finishReason`（`model-manager.js:326` 已有），写入 `modelInfo.finishReason`、`modelInfo.maxTokens`。
2. `executor.js` 报告阶段：`INVALID_RESPONSE` 允许**一次**重试，第二次使用更小请求（`maxTokens: 3000` + 提示“只输出 JSON，省略解释”）。
3. 兜底时把 `lastFailure`（code/message/finishReason）写入 `modelInfo.fallbackReason`，UI 显示。
4. 不调整 `timeoutMs` 默认值（120s）；仅在诊断中单列“报告阶段耗时”。

**影响面**：模型调用次数可能 +1（仅在解析失败时）；`G_cost` 增加 `modelCalls` 精确计数（现在只有 toolCalls）。

**测试**：`test-knowledge-engine.js` 新增“finishReason 透传”；`test-research-executor.js` 新增“INVALID_RESPONSE 重试一次后成功/仍失败走兜底且带 fallbackReason”。

**验收标准**：B1-B 类失败可在 `modelInfo.finishReason` 看到 `length` 或 `stop`；重试后兜底率下降，且不改变引用验证标准。

---

## 1. 兼容性与风险矩阵

| 变更 | 历史任务 | KB v2 | Source Identity | Evidence Verify | Citation Gate | 回滚难度 |
| --- | --- | --- | --- | --- | --- | --- |
| P0-1 查询去重 | 无影响 | 无 | 无 | 无 | 无 | 低 |
| P0-2 绑定回写 | 不回填 | 无 | 无 | 无（只读 evidence） | 无 | 低 |
| P0-3 references 兜底 | 不回填 | 无 | 无 | 复用现有校验 | 复用现有校验 | 低 |
| P1-4 关系顺序 | 不变 | 无（类型已存在） | 无 | 需证据约束 | 无 | 中 |
| P1-5 finishReason | 无 | 无 | 无 | 无 | 无 | 低 |

**共性风险**：P0-2 与 P1-4 会让“观点/冲突数”上升，可能推高 V3 分析深度分。必须用“证据校验后的真实绑定”约束，不能让指标单独变成“分数机器”。

---

## 2. 分批实施与验收顺序

1. **P0-1** → 单测 + 离线回放（B1/B3/B5）→ 报告“自适应仍在搜同一句话”是否消失。
2. **P0-2** → 单测 + 离线回放（B1-B/B4/B5/B6）→ 报告 `viewpointsWithEvidence` 真实值。
3. **P0-3** → 单测 + B2-B 重放 → 报告 references 与章节。
4. **P1-4** → 单测 + B5/B6 重放 → 报告 conflicts 与抽检。
5. **P1-5** → 单测 + 兜底任务重放 → 报告 finishReason 与重试结果。
6. 全后端 + 浏览器回归 + 新的 14 次小规模试运行（见实验修订）。

每批结束更新 `docs/STAGE40_P1_7_C_A_FIX_PLAN.md` 的“实施状态”表格，未做不勾。

---

## 3. 本方案不做的事

- 不新增模型、不改 GLM-4-Flash、不改知乎直答定位
- 不改证据验证标准、不放大 verified
- 不改 KB Schema、不迁移、不重写 Source Identity
- 不批量重算历史任务
- 不为了“分数好看”调整 V3 权重
- 不重建 0.40 发布包、不进入阶段四十一
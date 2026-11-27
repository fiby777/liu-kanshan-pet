# 阶段四十 P1-2：多观点分析增强报告

版本：0.40.0-dev（未重建发布包）
范围：只做 P1-2，不进入 P1-3；未改 Runtime / DAG / Tool Registry / 模型中心 / 记忆；未升级 KB Schema（仍为 v2）。

## 1. 背景与目标

P1 审计（`docs/STAGE40_P1_AUDIT_REPORT.md`）发现当前“多观点”只做到“同一主张去重 + 词重叠关系”：

- 观点 `id` 由 `hashId("view", sourceId|claim)` 生成，同一主张出现在两个来源时会得到两个不同 id，无法跨来源比较；
- 关系只有 `supports/opposes/supplements/conflicts/different_*`，没有“条件性分歧”这类细分；
- 没有论据（前提/数据/例子/反例）抽取，也没有论证风险评估；
- 报告 prompt 实际上拿不到观点与证据（见 §2 缺陷 1）。

P1-2 要做的是：给观点稳定标识、把论据结构化、给出可解释的论证风险与证据强度、把“冲突”拆成可区分的维度，并让报告 prompt 真正使用这些结构。

## 2. 实现前发现的真实缺陷

| 缺陷 | 位置 | 影响 | 处理 |
| --- | --- | --- | --- |
| 报告 prompt 收不到观点/证据 | `agent-core/agent/tools.js` 的 `normalizeArgs`（`research_generate_report` 分支） | executor 传入的 `viewpoints`、`evidence` 被丢弃，报告一直只能看到来源与逐篇分析 | 参数白名单补齐，并新增 `claims`、`conflicts` |
| 论据被当成前提 | `agent-core/exploration/schema.js` 的 `normalizeViewpoint.premises` | 原 `item.premises \|\| item.supportingArguments \|\| item.arguments` 把论据冒充前提，导致“前提缺失”永远不触发 | 只取 `premises`/`supportingArguments`，`arguments` 不再回退 |
| 证据不足与不相关混为一谈 | `agent-core/exploration/relations.js` | 双方其实都绑定了证据时仍写“至少一方缺少可追溯证据” | 见 §5 的关系重判 |

## 3. 稳定 claimId

`agent-core/exploration/schema.js`：

```js
contentHash12("...")        // 双 FNV，12 位十六进制
normalizeViewpoint(...).claimId = `clm_${contentHash12(claim)}`
```

- 同一主张文本 → 同一 `claimId`，与来源无关；跨来源重复出现时仍是同一个 `clm_`。
- 观点 `id` 保持不变（仍按来源生成），`claimId` 作为跨来源的稳定键：KB 证据链、关系证据映射、UI 展示都以它为准。
- 真实数据验证：第二、三次真实研究中 5/5 观点都带合规 `clm_`。

## 4. 论据抽取与论证风险（`agent-core/exploration/arguments.js`）

新增 `ARGUMENT_TYPES = ["premise","data","example","counterexample"]`，`argumentId = arg_<hash12(claimId|type|text)>`。

`extractArguments({viewpoints, analyses})` → `Map<claimId, args[]>`：

- 只从已保存的分析结果抽取，不重新抓网页；
- 类型判定按关键词：反例词（反例/不一定/例外/但也）→ `counterexample`，例子词 → `example`，含数字+量词（`%|元|万|小时|倍`）→ `data`，其余 `premise`；
- 摘录只从已保存的 `classifications/evidence` 中匹配 claim 后取原文，匹配不到就留空 —— 不伪造摘录。

`evaluateArguments({viewpoint,args,evidence})` → `{risks, score, averageStrength, unavailable?}`，风险类型：

| kind | 触发条件（规则） | status |
| --- | --- | --- |
| `hasty_generalization` | 绝对化词（都/所有/一定/必然/总是）且无证据 | confirmed；单来源 → suspected |
| `causal` | 因果词但无 `data` 类论据 | suspected |
| `cherry_picking` | 多条证据全部来自同一来源 | suspected |
| `missing_premise` | 有论据但没有任何前提 | confirmed |
| `counterexample` | 自身论据里已含反例 | suspected |
| `irrelevant` | 论据与主张主题词几乎不重叠 | suspected |

`status` 只允许 `confirmed/suspected/unknown`；每条风险都带 `basis`（中文依据）与 `evidenceIds`。没有任何可用输入时返回 `score: null` + `unavailable`，不猜分数。

`evidenceStrength(item,{viewpoint})` → `{directness, primarySource, verifiable, hasData, counterEvidence, crossConfirmed, score, reasons}`；不按证据条数累加，有反证会扣分。

`explainConflict(left,right)` → 7 个维度：`sameQuestion / scopeDiff / premiseDiff / definitionDiff / metricDiff / evidenceDiff / factualConflict`，每维给 `confirmed/suspected/unknown` 与依据；`resolution` 是中文处理建议。双方都没有可核验来源时，`factualConflict` 只能是 `unknown`，不能升级为事实冲突。

## 5. 关系细化（`agent-core/exploration/relations.js`）

- 新增 `nuance`：`partially_supports / qualifies / extends / depends_on / unrelated`，以及 `premiseDiff`、`scopeDiff` 标记。
- 判定顺序：范围不同 → `different_scope` + `qualifies`；前提不同 → `different_premises` + `depends_on`；同来源补充 → `extends`；同主题相反且带限定词/范围/前提 → `qualifies`，否则 `partially_supports`。
- **真实数据修正**：`attachRelationEvidence` 发现双方都已绑定可追溯证据、但分类阶段看不到关系级证据时，把 `insufficient_evidence` 重判为 `unrelated`（nuance `unrelated`），理由改为“两个主张讨论对象不同，未形成直接支持或对立”。只有一方有证据时仍保留 `insufficient_evidence`，不美化。

## 6. 持久化与报告接入

- `agent-core/research/executor.js`：`buildExploration` 返回 `argumentAnalysis`；`executeReport` 写入 `report.argumentAnalysis` 与 `task.argumentAnalysis`；调用 `research_generate_report` 时新增 `claims`（≤16）与 `conflicts`（≤8）。
- `agent-core/research/schema.js`：新增 `normalizeArgumentAnalysis`，白名单保留 claims/conflicts/counts，`risk.status` 只允许三态；`normalizeResearchTask` 保留 `task.argumentAnalysis`（P1-1 曾因漏字段导致数据不落盘，此处已回读验证）。
- `agent-core/knowledge/research-report.js` + `knowledge/engine.js`：prompt 新增“结构化论据与论证风险”“冲突解释”两段，要求引用保留 `claimId`，`suspected` 只能写“存疑/需核实”。

## 7. 前端（`js/knowledge-workspace.js`）

- 观点卡新增：`观点 clm_xxx`、`论据 N 条 · 已绑定证据 M 条 · 证据强度 XX/100`、风险 badge（确认=红、存疑=灰）、关系 nuance chip；
- 新增“冲突解释”区块：claim 对、非 unknown 维度及其状态、`factualConflict` 结论、处理建议；
- `relationLabel` 增加 `unrelated → 不相关`；`css/knowledge-workspace.css` 增加 `.lks-ws-claimid/.lks-ws-risk/.lks-ws-conflicts/.lks-ws-conflict`。
- 历史报告（无 `argumentAnalysis`）不显示该区块，不补造数据。

## 8. 测试与结果

| 测试 | 结果 |
| --- | --- |
| `agent-core/test/test-arguments.js` | **34/34 PASS**（claimId 稳定、论据抽取、风险、证据强度、冲突解释、关系细化、unrelated 重判、空输入） |
| `agent-core/test/test-exploration.js` | 通过 |
| 全后端 `npm test` | **695/695 PASS**（559 主 + 7 knowledge + 4 knowledge-server + 100 KB + 25 learning/agent），日志 `tests/backend-p1-2-final.log` |
| `tests/browser/stage37.js` | **8/8 PASS**（新增 claimId/论据/风险/冲突断言，截图 `37-workspace-arguments.png`） |
| `tests/browser/stage35.js` | **7/7 PASS** |
| `tests/browser/stage37-real.js` | 1/1 PASS（真实服务，报告列表与详情） |

真实研究（真实知乎 + 真实 GLM，脚本 `agent-core/scripts/p1-2-real-check.mjs`）：

- `research_000dcd3dd73f4fa789dce744`：3 来源、3/3 分析、5 观点、耗时 260.7s、completed/partial；
- 5/5 观点带稳定 `claimId`；`argumentAnalysis.version="arguments-1.0"`、5 claims；证据强度 `70/70/70/30/70`；
- **风险 0、冲突 0、论据 0**：真实分析返回的 `supportingArguments` 为空，知乎来源为 `PARTIAL_TEXT`（`content` 长度 0，仅 500 字摘要），因此没有可核验论据，规则不升级、不编造；
- 关系用 `scripts/p1-2-replay.mjs` 在只读任务文件上重算：10 条关系全部绑定证据，类型变为 9 条 `unrelated` + 1 条 `supplements`，不再是误导性的“证据不足”；`fileUnchanged=true`。

## 9. 局限（如实记录）

1. 论据完全依赖分析模型返回 `supportingArguments`；本轮真实模型全部返回空数组，所以 P1-2 的“风险/冲突”在真实知乎摘要数据上没有触发。这是数据可用性问题，不是规则放宽的理由。
2. 知乎官方接口只给摘要（`PARTIAL_TEXT`），没有正文 → 摘录无法通过 P0-1 精确校验 → 证据保持 `unverified`，论证强度上限受限。
3. `arguments.js` 的类型判定是关键词规则，不做语义模型；反例/数据类论据可能漏判（标注为规则推断，不给 verified）。
4. 观点合并仍按 claim 文本归一，措辞不同的同一主张不会合并（本轮 5 条观点主题彼此不相关，未触及）。
5. 大观点集（>24）关系仍按前 24 条截断，未压测。
6. 未重建 0.40 发布包；KB 证据图谱只消费 `claimId`/证据 ID，未改 Schema。

## 10. 文件清单

- 新增：`agent-core/exploration/arguments.js`、`agent-core/test/test-arguments.js`、`agent-core/scripts/p1-2-real-check.mjs`、`agent-core/scripts/p1-2-replay.mjs`、`docs/STAGE40_P1_2_REPORT.md`、`docs/STAGE40_P1_2_TEST_REPORT.md`
- 修改：`agent-core/exploration/schema.js`、`agent-core/exploration/relations.js`、`agent-core/research/executor.js`、`agent-core/research/schema.js`、`agent-core/agent/tools.js`、`agent-core/knowledge/research-report.js`、`agent-core/knowledge/engine.js`、`agent-core/package.json`、`js/knowledge-workspace.js`、`css/knowledge-workspace.css`、`tests/browser/mock-agent-core.js`、`tests/browser/stage37.js`
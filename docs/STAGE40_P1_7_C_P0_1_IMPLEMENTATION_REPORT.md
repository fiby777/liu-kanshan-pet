# Stage 40 · P1.7-C · P0-1 初始查询去重修复 — 实施报告

- 完成时间：2026-11-29
- 范围：**仅 P0-1**（未实施 P0-2 / P0-3 / P1-4 / P1-5）
- 代码基线：`2c6ed6b`（`main`，`阶段 40 P1.7-B：受控 A/B 研究质量实验`）
- 数据基线：P1.7-B 14 条有效记录（只读）；历史 68 个任务文件、KB `state.json` 未变

---

## 1. 修复前根因

**现象**：自适应轮次 7/7 新增来源 0、新增证据 0、消解缺口 0。

**根因链（逐行可查）**：

1. `agent-core/exploration/gaps.js:87-92` 的 `queryFor()` 生成 `"<topic> <后缀>"`，例如 `Node js 的模块解析机制 不同观点`。
2. `agent-core/exploration/sources.js` 的 `normalizeQuery()` 用 `/(不同观点|需要核实|证据不足|有待核实|主要原因|具体表现)$/` 把后缀剥掉 → 只剩 `Node js 的模块解析机制`。
3. `planSourceRound()` 的 `usedQueries` 只由 `history` 展开；`planAdaptiveRound()` 同样只用 `history`。
4. `agent-core/research/executor.js:1086` 的 `history` 只含**已完成的自适应轮次**，第 1 轮为空。
5. 结论：初始检索用过的查询从未进入去重集合 → 第 1 轮把同一句话再搜一次 → 结果集完全相同 → `newSources=0`。

只读脚本（审计阶段）复现：轮次查询与初始查询相似度 **1.0 / 0.917 / 0.917**，`isNearDuplicateQuery=true`。

---

## 2. 实际修改文件

| 文件 | 改动 |
| --- | --- |
| `agent-core/exploration/sources.js` | `planSourceRound()` 新增 `initialQueries` 参数；`usedQueries` 合并初始查询（归一化后小写），不计 `searchCount` |
| `agent-core/exploration/adaptive.js` | `planAdaptiveRound()` 新增 `initialQueries`；去重池 = 已完成轮次 + 初始查询；新增 `duplicates` 诊断（最多 10 条，含原始/归一化/重复对象）；规划期被拦时也产出诊断 |
| `agent-core/exploration/gaps.js` | `queryFor(prefix, topic, fallbackClaim)` 改为“前缀限定：主题”；6 类缺口查询全部改为前缀式 |
| `agent-core/research/executor.js` | `adaptiveExplore()` 从 `searchAttempts` 提取 `initialQueries` 传入规划器；停止时写 `adaptiveDuplicates` 与可读 warning |
| `agent-core/research/schema.js` | `normalizeResearchTask()` 持久化 `adaptiveDuplicates`（≤10 条，字段白名单） |
| `agent-core/test/test-query-dedup.js` | 新增 12 条测试 |
| `agent-core/test/test-adaptive-v2.js` | “缺口查询以研究主题为主”断言更新为“前缀 + 主题”契约 |
| `agent-core/test/test-research-executor.js` | 2 个自适应用例的初始查询补真实后缀，避免与缺口查询同义 |
| `agent-core/package.json` | test 串加入 `test/test-query-dedup.js` |
| `agent-core/scripts/p1-7-c-p01-replay.mjs` | 新增只读离线回放脚本 |

---

## 3. 修改前后去重流程

**修改前**

```
gaps.queryCandidates = "<topic> 不同观点"
        ↓ normalizeQuery() 剥尾缀
"<topic>"
        ↓ usedQueries = history.*.queries （第 1 轮为空）
未被去重 → 直接搜索 → 与初始查询重复
```

**修改后**

```
初始检索执行 → searchAttempts[].query（含整形后的 Web 查询）
        ↓ executor 提取去重（Set）
initialQueries = [...]
        ↓
usedQueries = history.*.queries ∪ initialQueries
        ↓
gaps.queryCandidates = "不同观点：<topic>"（前缀不会被剥掉）
        ↓
isNearDuplicateQuery(candidate, usedQueries, 0.75)
        ├─ 近似 → duplicates.push({query, normalized, reason, duplicateOf}) → 过滤
        └─ 不同 → 进入搜索
        ↓
全部被过滤 → stop / no_new_queries（写 adaptiveDuplicates + warning）
```

---

## 4. 初始查询进入去重集合的证据

- 代码：`agent-core/research/executor.js` 的 `adaptiveExplore()`：
  ```js
  const initialQueries = [...new Set((current.searchAttempts || [])
    .map((attempt) => String(attempt?.query || "").trim())
    .filter(Boolean))];
  const plan = planAdaptiveRound({ round, gaps, history, initialQueries, ... });
  ```
- 只取 `searchAttempts` 中**真实执行过**的 `query`；未执行的候选查询不会进入（对应的单测见 §7 第 8 条）。
- 不写入 `history`、不增加 `searchCount`，因此不影响轮次编号、账本统计与 `maxTotalSearches` 预算。

---

## 5. 缺口查询生成规则

| 缺口类型 | 生成的前缀查询 |
| --- | --- |
| `missing_evidence` | `案例数据：<topic>`、`直接证据：<topic>` |
| `single_source` | `不同观点：<topic>` |
| `unresolved_conflict` | `争议焦点：<topic>`、`争议前提：<topic>` |
| `missing_counterargument` | `反方观点：<topic>`、`反例质疑：<topic>` |
| `missing_primary_source` | `官方文档：<topic>`、`官方说明：<topic>` |
| `missing_source`（必需类型） | `官方文档：<topic>` / `官方说明：<topic>` / `论文研究：<topic>` / `评测数据：<topic>` |
| `missing_price` | `官方价格：<topic>`、`配置评测：<topic>` |
| `insufficient_context` | `全文：<topic>`、`原文：<topic>` |
| `outdated_information` | `最新进展：<topic>` |
| `incomplete_coverage`（必需类型缺失） | 同上必需类型前缀 |

不确定性说明：前缀式表达在**语义重复**判定上仍走同一相似度阈值（0.75），没有降低阈值，也没有靠换词绕过——见 §7 第 5 条与 §6 的 B6-B 结果。

---

## 6. B1 / 全量离线回放结果

脚本：`agent-core/scripts/p1-7-c-p01-replay.mjs` → 输出 `tests/p1-7-c-p01-replay.json`（只读，无网络、无模型）。

| 指标 | 结果 |
| --- | --- |
| 回放运行数 | 14（P1.7-B 全部） |
| 有自适应轮次的运行 | 7（B 组全部） |
| 旧逻辑第 1 轮实际查询数 | 7 |
| 其中在新逻辑下被判近重复 | **6**（相似度 1.0） |
| 新旧逻辑都判为“可搜索” | 1（B6-B，相似度 0.67） |
| 新逻辑下第 1 轮 `stop` | 12（含 A 组 7 条无缺口可搜） |
| 新逻辑下第 1 轮 `search` | 2（B6-A、B6-B） |

**B1 专项**（审计指定的验证点）：

- 旧轮次查询 `Node js 的模块解析机制` vs 初始 `Node js 的模块解析机制 官方 文档` → 相似度 **1.0**，新逻辑判为重复 → `stop / no_new_queries`；
- 未出现“改几个字就当成新搜索”的情况；
- B6-B 是反例对照：其查询与初始查询相似度 0.67（低于 0.75），新逻辑仍然放行 → 没有误杀真正不同的检索意图。

---

## 7. 单元测试与完整回归

| 项 | 结果 |
| --- | --- |
| `test-query-dedup.js`（新增） | **12/12 PASS** |
| `test-adaptive-v2.js` | **27/27 PASS** |
| `test-research-executor.js` | **23/23 PASS** |
| `test-source-acquisition.js` | **21/21 PASS** |
| `test-exploration.js` | PASS |
| 全后端 | **1001/1001 PASS**（主 783 + knowledge 7 + knowledge-server 4 + KB 182 + learning/agent 25），`tests/backend-p17c-p01.log`，EXIT=0 |
| `stage37` | **8/8 PASS**（`tests/browser/result-stage37-p17c01.log`） |
| `stage35` | **8/8 PASS**（`result-stage35-p17c01.log`） |
| `stage38` | **3/3 PASS**（`result-stage38-p17c01.log`） |

新增 12 条测试覆盖：完全相同、仅空格、仅尾缀、语义高相似、真正不同（放行）、多条初始查询、重复插入、未执行候选、`no_new_queries` + 诊断、缺口类型前缀、`planSourceRound` 直连、阈值未放宽。

Mock/离线说明：以上全部为**单元/离线**结果；本轮**未运行真实 GLM 或知乎**，也未创建真实研究任务，因此**没有任何“真实网络/真实模型”结论**。

---

## 8. 是否存在误拦截真实新查询

| 检查 | 结果 |
| --- | --- |
| 6/7 旧轮次查询被拦 | 是预期：它们与初始查询相似度 1.0，属于同一检索 |
| 真正不同的查询能否通过 | 能：B6-B（0.67）放行；单测中 `Python 3.13 free-threading 官方说明` 放行 |
| 阈值是否被改动 | 否，仍为 0.75 |
| 是否用前缀绕过语义重复 | 否：前缀查询与初始查询仍按同一池比较；B1 的 `不同观点：主题` 仍被判 1.0 拦截 |
| 潜在误杀 | 当“初始查询 == 主题”时，任何以该主题为中心的缺口查询（无论前缀）都会被判重复 → 该任务第 1 轮不再搜索。这是**有意选择**（搜索同一主题不会带来新来源），但会让“只搜过一次的窄任务”失去自适应机会；已记录为遗留问题 |

---

## 9. 是否影响历史任务与 KB

| 项 | 结果 |
| --- | --- |
| `.data/research-tasks/` | 68 个文件，最新 mtime `2026-11-28 13:57`（E-C 真实任务），本轮未写入 |
| KB `state.json` | SHA-256 前缀 `a62038dea2f42fb9`，version 1、11 资产、2 关系，未变 |
| 历史任务回填 | 无（旧任务无 `adaptiveDuplicates` 字段，读取时为空） |
| Schema 版本 | 未改；新增字段为可选透传 |
| 证据/引用门禁 | 未改（本批不触碰 `evidence-verify`、`citation-gate`） |
| `source.id` / `canonicalSourceId` / `evidenceId` | 未改 |

---

## 10. Git 工作区状态

- 分支 `main`，HEAD 仍为 `2c6ed6b`；**未提交**。
- 本轮修改（`M`）：`agent-core/exploration/{adaptive,gaps,sources}.js`、`agent-core/research/{executor,schema}.js`、`agent-core/package.json`、`agent-core/test/{test-adaptive-v2,test-research-executor}.js`；`tests/browser/` 下的结果 JSON 与截图由回归运行刷新。
- 新增（`??`）：`agent-core/test/test-query-dedup.js`、`agent-core/scripts/p1-7-c-p01-replay.mjs`、本报告、`tests/p1-7-c-p01-replay.json`。
- 未执行任何 `git reset/clean/checkout`，未删除既有改动。

---

## 11. 遗留问题

1. **窄任务失去自适应**：初始查询等于主题时，缺口查询必然被判重复，第一轮直接 `no_new_queries`。是否要“允许一次同主题但不同意图的搜索”属于产品决策，本批不做。
2. **相似度算法未变**：仍是 bigram 最小集合 Jaccard，对“包含关系”判 1.0；若要区分“主题 + 意图前缀”，需要新的意图 token 机制（P1 范围）。
3. **诊断信息不含真实搜索结果**：`adaptiveDuplicates` 只记录查询文本与重复对象，不记录“如果搜了会得到什么”。
4. **未验证真实场景**：本轮无真实模型/网络运行，真实任务下的 `newSources>0` 是否出现，需在修复 P0-2/P0-3 后的新实验中验证。
5. **A 组语义变化**：A 组（`adaptive=false`）本就不进循环，改动不影响其行为，但离线回放显示 A 组同样会 `stop`，属预期。

---

## 12. 回滚方式

本批改动集中且独立，回滚只需恢复以下文件（均为工作区未提交改动）：

```bash
git checkout -- \
  agent-core/exploration/adaptive.js \
  agent-core/exploration/gaps.js \
  agent-core/exploration/sources.js \
  agent-core/research/executor.js \
  agent-core/research/schema.js \
  agent-core/package.json \
  agent-core/test/test-adaptive-v2.js \
  agent-core/test/test-research-executor.js

rm -f agent-core/test/test-query-dedup.js \
      agent-core/scripts/p1-7-c-p01-replay.mjs
```

回滚后需重跑 `npm test`（应回到 989 基线）与 `stage37/stage35/stage38` 三套浏览器回归。

---

## 13. 结论

| 项 | 状态 |
| --- | --- |
| 初始查询进入去重集合 | PASS |
| 缺口查询改为前缀式（按类型区分） | PASS |
| 去重可诊断（`no_new_queries` + `adaptiveDuplicates`） | PASS |
| 新增单测 12 条 | PASS |
| 相关套件与全后端 1001 条 | PASS |
| 浏览器 stage35/37/38 | PASS |
| 真实网络/真实模型验证 | NOT TESTED（按任务书不得调用） |
| P0-2 / P0-3 / P1-4 / P1-5 | 未开始（未获批准） |

本批到此停止，等待审阅与下一批批准。
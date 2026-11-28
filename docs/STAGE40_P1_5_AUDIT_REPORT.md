# 阶段四十 P1.5 审计报告

> 阶段：四十 P1.5「真实研究质量专项验证与优化」第一阶段（只读审计）
> 范围：P1.5-A 一手来源获取、P1.5-B 论据与证据覆盖、P1.5-C 自适应研究效果
> 纪律：本阶段仅阅读代码与真实任务数据，**未修改任何业务代码、未写入任何历史任务文件**。

审计时间：2026-11-27
审计对象：`C:\Users\郑铄林\Desktop\liu-kanshan-pet`，版本 `0.40.0-dev`，KB Schema v2
真实样本：`research_a795915571044eb3a5939fd1`（技术，517s）、`research_7c2e6be7d25c4f6f8940fb28`（产品，1125s）、`research_80c…`（争议，808s；taskId 见 `tests/p1-final-debate.json`）

---

## 一、结论摘要（先给判断）

| 问题 | 判断 | 主因 |
| --- | --- | --- |
| Web 一手来源无法稳定进入 | **FAIL（有明确代码原因）** | 来源配额 `sourceLimit` 被知乎结果先占满；`addSources` 达到上限后直接 `break`，Web 结果被静默丢弃 |
| 争议主题 0 条 Web 来源 | **FAIL（双重原因）** | ① 配额已被 5 条知乎占满；② 初始 Web 检索使用 `fetch failed`（Bing 不可达），且该步骤只尝试一次 |
| 论据可追溯到真实全文 | **PARTIAL** | 逐字闸门有效，但知乎来源正文仅 500–1100 字摘要；模型 `supporting_arguments` 常为空，靠正文检索补齐 |
| 引用 verified 具有真实含义 | **PASS（机制正确）/ PARTIAL（覆盖率）** | 验证算法正确区分 exact/mismatch/missing；但报告 prompt 未提供可逐字复制的原文片段，模型只能留空 |
| 结论可追溯到证据与来源 | **PARTIAL** | `claim-trace` 五态正确；争议案例 5 条引用全 missing_excerpt，追溯只剩 partial |
| 自适应发现有效增量 | **FAIL（结构性）** | 配额饱和 → 第 2 轮 `newSources` 恒为 0 → 必然 `no_new_value` 停止 |
| 自适应改善至少一个缺口 | **NOT TESTED（无法发生）** | 同上；缺口从未获得新增来源 |

一句话：**A 与 C 的失败不是模型能力问题，也不是搜索工具不可用，而是“来源配额被单一平台先占满 + 增量来源无法入库”的结构性缺陷；B 的覆盖率问题来自“知乎只有摘要正文 + 报告 prompt 未提供可引用原文”。**

---

## 二、P1.5-A 一手来源获取审计

### 2.1 真实数据

| 案例 | sourceLimit | 实际来源 | 知乎 | Web | 内容状态 |
| --- | --- | --- | --- | --- | --- |
| 技术 tech | 5 | 5 | 4 | 1 | PARTIAL_TEXT 4 / SUMMARY_ONLY 1 |
| 争议 debate | 5 | 5 | 5 | 0 | PARTIAL_TEXT 5 |
| 产品 product | 6 | 6 | 4 | 2 | FULL_TEXT 2 / PARTIAL_TEXT 4 |

三例的 `sources.length` **恰好等于 `sourceLimit`**（5/5、5/5、6/6）。这不是巧合，而是配额被先用尽的直接证据。

### 2.2 代码链路与缺陷定位

| 位置 | 代码 | 问题 |
| --- | --- | --- |
| `agent-core/research/executor.js:142` | `const sourceLimit = Math.min(maxSources, Math.max(3, Number(task.sourceLimit) || 40));` | 全局限额只有一个，不区分来源类型或 provider；`maxSources=5` 时上限就是 5 |
| `agent-core/research/executor.js:143` | `if (next.length >= sourceLimit) break;` | 达上限后**直接 break**，Web 结果连“候选被拒”都不会记录，调用方无法区分“没搜到”与“没位置” |
| `agent-core/research/executor.js:278-283` | 先 `zhihu_search`（`count: maxSearchCount=3`） | 知乎先写满 3 条 |
| `agent-core/research/executor.js:286` | `if (adaptive && !current.sources.some(s => s.sourceProvider === "web"))` | **全局只判断一次**：第一个步骤尝试过 Web 后，后续步骤不再尝试；且只在“当前还没有任何 Web 来源”时进入 |
| `agent-core/research/executor.js:287-292` | 偏好为 `web/mixed/any` 才调用 `web_search`，失败仅写 warning | Web 失败一次后本步骤不再补救；不会在后续轮次重新尝试 |
| `agent-core/research/executor.js:665` | `web_search { query, count: 3 }` | 参数名错误：`webSearch` 读的是 `options.limit`（`web/search.js:147`），`count` 被忽略 → 实际取默认 5 条后由 `slice(0, limit)` 截断，行为与预期不一致 |

### 2.3 分项判定（按任务书要求区分原因）

| 可能原因 | 判定 | 依据 |
| --- | --- | --- |
| 搜索没有返回一手来源 | **部分成立** | 技术主题 Bing 返回过 nodejs.org/zh-cn（documentation 1 条）；争议主题返回 `fetch failed` |
| 搜索返回了但被过滤 | **PASS（不是主因）** | 相关性闸门只丢弃与查询无词重叠的结果；`nodejs.org`、`nodejs.cn` 均通过并入库 |
| URL 去重误删 | **NOT FOUND** | 去重按 `url` 全等；三例 Web 来源 URL 互不相同 |
| 网页无法获取 | **部分成立** | 争议案例 `Web 初始检索失败：fetch failed`（warnings 中出现 3 次） |
| 正文解析失败 | **NOT FOUND** | Web 来源 `contentLength` 883/1676/3474，`FULL_TEXT` + `textScope=page` 正常 |
| 来源质量评分过低 | **NOT FOUND** | 评分只影响展示与缺口，不参与入库决策 |
| **Executor 没有采用该来源** | **成立（主因）** | 配额饱和 + `break`，Web 结果被静默丢弃 |

### 2.4 一手来源识别

- `classifySourceType`（`exploration/sources.js:…`）按域名规则识别 official/documentation/primary/academic，**不看标题**，符合任务书“不能仅凭域名认定可靠性”的要求：类型与可信度分离（可信度由 `source-quality.js` 的七维评分与证据绑定决定）。
- 技术案例把 `nodejs.org/zh-cn` 判为 `documentation`，`node.org.cn`/`nodejs.cn` 判为 `unknown`——判定合理，未滥用官方域名规则。

**A 结论：FAIL（结构性）**。修复方向明确：配额预留 + Web 优先/重试 + 记录被丢弃原因。

---

## 三、P1.5-B 论据与证据覆盖审计

### 3.1 三例指标

| 指标 | tech | debate | product |
| --- | --- | --- | --- |
| viewpointCount | 11 | 9 | 28 |
| argumentCount | 8 | 5 | 15 |
| evidenceCount | 5 | 2 | 6 |
| verifiedCount | 4 | **0** | 4 |
| mismatchCount | 0 | 0 | 2 |
| missingExcerptCount | 1 | **5** | 0 |
| partialTextSourceCount | 4 | 5 | 4 |
| fullTextSourceCount | 1 | 0 | 2 |
| conclusionTraceability | 4 supported / 1 partial / 5 unverifiable | 2 partial | 4 supported / 2 partial / 7 unverifiable |

### 3.2 争议案例 verified 0/5 的具体原因

逐层核对 `research_80c…` 任务文件：

1. 来源：5 条全部 `PARTIAL_TEXT`，正文来自知乎官方摘要，`contentLength` 528–1057 字。
2. 分析：5 篇中 1 篇失败（`模型输出未能解析为结构化分析`），4 篇 `verbatimCheck` 显示 `checked 3/1/1/0`、`retrieved 3/1`——**逐字闸门在工作，检索补齐也在工作**。
3. 报告：`report.references` 5 条 `excerpt` 长度全为 **0**，全部 `missing_excerpt`。
4. 证据：2 条 `unverified/missing_excerpt`，长度 0。

→ 失败不是“验证算法过严”，而是**报告层没有拿到任何可写进 `excerpt` 的原文片段**。

### 3.3 根因定位

| 位置 | 事实 | 影响 |
| --- | --- | --- |
| `agent-core/knowledge/research-report.js:188` | “摘录不确定时 excerpt 留空” | 模型被允许留空；在没有原文可抄时必然留空 |
| `agent-core/knowledge/research-report.js:195-197` | 传给模型的“可追溯证据”只有 `claim（status；来源）` | **没有提供任何原文片段**，模型无法逐字引用 |
| `agent-core/knowledge/research-report.js:171-177` | 来源段落只给标题/链接/作者/长度/摘要 | 摘要不是原文，模型不能把它当逐字引文 |
| `agent-core/research/executor.js:484-508` | 知乎无正文时 `body = source.snippet`（约 500 字），`summaryOnly=true` | 可引用文本短；`sanitizeAnalysisQuotes` 只能在这段摘要内校验 |
| `agent-core/research/executor.js` 报告校验 | `unifyReportEvidence` 只验证报告带来的摘录，不补全 | 模型留空 → 引用全 missing_excerpt |
| `agent-core/knowledge/research-report.js:82` | 缺 id 时用 `ev_${index+1}` | P0 收尾已统一为 canonical ID，此处为兼容旧输入保留 |

对比产品案例：`report.references` 6 条中 4 条带 300 字摘录并通过 exact 校验——因为该次走了本地兜底/带摘录路径，说明**只要提供真实片段，验证链路本身是可靠的**。

### 3.4 判定

- 逐字闸门与检索补齐：**PASS**
- 引用验证算法：**PASS**（没有把 missing/mismatch 升级为 verified）
- 论据可追溯到真实全文：**PARTIAL**（知乎来源天然只有摘要；技术/产品有全文时论据质量明显更好）
- 引用覆盖率：**FAIL**（争议案例 0/5 源于报告层没有可引用原文）

**B 结论：PARTIAL**，可通过“给报告层提供已验证原文片段 + 允许引用复用已验证摘录并标注来源”来改善，不需要放宽验证标准。

---

## 四、P1.5-C 自适应研究效果审计

### 4.1 三例自适应记录

| 案例 | 轮次 | 搜索 | 新增来源 | 新证据 | 质量变化 | 停止原因 |
| --- | --- | --- | --- | --- | --- | --- |
| tech | 1 | 有（含 Web） | 0 | 0 | 74→74 | no_new_value |
| debate | 1 | 有（Web 均失败） | 0 | 0 | — | no_new_value |
| product | 1 | 有 | 0 | 0 | 84→84 | no_new_value |

### 4.2 代码层原因（与 A 同源）

| 位置 | 代码 | 后果 |
| --- | --- | --- |
| `executor.js:142` | `sourceLimit = min(maxSources, …)` | 初始检索已把来源写满 |
| `executor.js:667-670` | `knownUrls` 在 `addSources` 前后对比，`after = 新 URL` | `addSources` 因上限 `break` → `after` 为空 |
| `adaptive.js:199` | `if (!newIndependentSources && !newEvidence) return { stop: true, reason: "no_new_value" }` | 只要“没有新来源/新证据”就停止——在配额饱和下这是**必然**结果 |

即：**缺口检测、查询生成、provider 路由都在正常工作，但“新来源无法入库”使账本恒为 0，自适应必然在第一轮停止。** 三例 `no_new_value` 是配额问题的下游症状，不是自适应算法本身的失败。

### 4.3 部分真实有效的证据

- 争议案例 `plan.queryPlan` 生成了与缺口相关的查询（如“反方/独立来源”方向），但 Web 请求 `fetch failed`，知乎回退也未带来新 URL。
- 产品案例 `gaps` 出现 `missing_primary_source`、`incomplete_coverage`，`provider` 路由到 `web`，属正确决策；失败点仍在入库容量。

### 4.4 判定

- 缺口检测与分类：**PASS**
- 查询规划与去重：**PASS**
- 预算/超时/取消：**PASS**（P1-4 已验证 budget_exhausted / timeout / cancelled）
- 正向增量：**FAIL（结构性，未发生）**
- 缺口改善：**NOT TESTED**

---

## 五、P0 / P1 成果保留核对

| 项目 | 状态 | 证据 |
| --- | --- | --- |
| 统一引用验证（P0 收尾） | 保留 | `evidence-verify.js` 未被本阶段修改；`consistencyAllOk=true` |
| 多维度质量指标（P0-2 / P1-3） | 保留 | V2 与 V3 并存，`capQualityGrade` 生效 |
| 来源路由与评估（P0-3 / P1-1） | 保留 | `sources.js`、`source-quality.js` 未改 |
| 观点关系 provenance（P0-4 / P1-2） | 保留 | relations 带 method/status/evidenceIds |
| 知识图谱 v2（P0-5 / P1-5） | 保留 | `KB_SCHEMA_VERSION=2`，无迁移 |
| 历史任务文件 | 未改动 | 审计全程只读；文件 mtime/sha 未变 |

---

## 六、审计结论

1. **A（一手来源）：FAIL**，主因是来源配额的“先到先得 + 满即丢弃”，与搜索工具质量无关。
2. **B（论据/证据）：PARTIAL**，机制正确，覆盖不足来自“知乎只有摘要”与“报告 prompt 不提供可引用原文”两点。
3. **C（自适应）：FAIL（结构性）**，与 A 同源；缺口→查询→搜索链路本身可用，但新增来源无法入库导致账本恒 0。

审计未发现需要修改 Schema、模型路由、Runtime、DAG、Tool Registry 的理由。

---

## 七、附：本次审计读取的文件

- `agent-core/web/search.js`（163 行，全读）
- `agent-core/web/fetch.js`（149 行，接口确认）
- `agent-core/research/executor.js`（关键段落：130–240、270–340、483–520、550–570、600–720、1120–1140）
- `agent-core/exploration/sources.js`（120–270）
- `agent-core/knowledge/research-report.js`（29–120、160–215）
- `agent-core/exploration/adaptive.js`（决策段）
- 真实任务文件 3 份（只读）：`.data/research-tasks/<tech|debate|product>.json`
- `tests/p1-final-*.json` 3 份
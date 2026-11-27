# P1-1 模块级设计：跨来源研究质量

日期：2026-11-26
状态：设计 + 测试用例先行（实现紧随其后）
上游：`docs/STAGE40_P1_AUDIT_REPORT.md`、`docs/STAGE40_P1_IMPLEMENTATION_PLAN.md`

---

## 1. 范围

**做**：来源类型补全、来源元数据规范化、来源质量评估（可解释）、来源独立性判断、覆盖度评估、把覆盖缺口并入知识缺口。
**不做**（留给后续子任务）：观点/论证（P1-2）、报告结构与四维质量（P1-3）、自适应停止条件（P1-4）、跨报告图谱（P1-5）。
**不改**：KB Schema v2、引用验证、模型链、搜索预算、Runtime/DAG。

---

## 2. 新增模块：`agent-core/exploration/source-quality.js`

纯函数、无网络、默认无模型调用；所有输入来自已保存的 `sources` 与分析结果。

```js
export const SOURCE_ASSESSMENT_VERSION = "source-quality-1.0";

export function normalizeSourceMeta(item)        // 作者/时间/域名规范化
export function textSimilarity(a, b)             // 3-gram Jaccard，本地
export function evaluateSource(source, ctx)      // 单来源质量
export function checkIndependence(sources)       // 两两关系 + 独立簇
export function evaluateCoverage(input)          // 子问题/类型/单来源覆盖
export function assessSources(input)             // 汇总，返回 task.sourceAssessment
export function sourceAssessmentGaps(assessment) // 覆盖缺口 → 缺口草案
```

### 2.1 来源元数据规范化

| 字段 | 规则 |
| --- | --- |
| `author` | 字符串直接用；对象取 `name / nick / username / id`；`"[object Object]"` 视为缺失（空字符串）；截断 80 |
| `publishedAt` | ISO 日期优先；`YYYY-MM-DD` 补 `T00:00:00Z`；无法解析 → `""`；不改写来源其它字段 |
| `retrievedAt` | 已有则保留，否则用 `extractionTime` / 当前时间 |
| `domain` | URL host 小写，去 `www.` 前缀（仅用于展示与独立性比较） |

只对新任务写入；历史来源读取时由兼容层显示“作者未知 / 发布时间未知”。

### 2.2 单来源质量（`evaluateSource`）

维度与规则（每维 0–100 或 `null`）：

| 维度 | 计算依据 |
| --- | --- |
| `relevance` | 研究主题/问题与 `title + snippet` 的词重叠（含 bigram）；无标题无摘要 → `null` |
| `authority` | 类型映射：official/academic 90、documentation 85、primary 80、news 70、community 55、user_experience 50、commercial 40、unknown 35；**类型不等于可信**，只作一维 |
| `completeness` | `FULL_TEXT` 90、`PARTIAL_TEXT` 65、`SUMMARY_ONLY` 40、`FAILED/PENDING` 15；`isTruncated` 扣 10 |
| `verifiability` | 有 `contentStatus=FULL_TEXT/PARTIAL_TEXT` 且 `contentLength ≥ 400` → 80；仅摘要 → 40；无正文 → `null` |
| `attribution` | 有作者 +10、有发布时间 +10（基准 60，上限 80）；都缺 → 40 |
| `recency` | 有 `publishedAt`：≤180 天 90、≤365 天 70、≤730 天 50、更早 30；**无发布时间 → `null`（unavailable）** |
| `originality` | 无转载声明且无可疑转载标记 → 70；检测到“转载自/本文转自/来源：” → 40；无法判断 → 50 |

- `score` = 可用维度的加权平均（权重 relevance .2、authority .15、completeness .2、verifiability .2、attribution .1、recency .1、originality .05；缺失维度剔除并重新归一）。
- `status`：可用维度 ≥5 → `assessed`；3–4 → `partial`；<3 → `unavailable`（`score=null`）。
- 输出必须带 `reasons[]`（人类可读，如“仅获取摘要，正文不可核验”“缺少发布时间，无法判断时效”），禁止只给数字。

### 2.3 独立性（`checkIndependence`）

对来源两两比较，**不使用标题**：

| 判定 | 条件 | 结果 |
| --- | --- | --- |
| `duplicate` | 规范化 URL 相同，或正文相似度 ≥ 0.85 且（作者相同或作者缺失） | 合并为一个独立单元 |
| `derived` | 相似度 0.6–0.85 且有转载声明 / 原始链接指向同一文 | 合并，标 `derived` |
| `uncertain` | 相似度 0.6–0.85，证据不足 | **不合并**，标 `uncertain` |
| `independent` | 相似度 < 0.6，或同一问题下不同回答（URL 路径不同且正文相似度低） | 独立 |

- URL 规范化：小写 host、去 `www.`、去 `#fragment`、去 `utm_*`/`spm`/`from` 追踪参数、去尾斜杠。
- 正文来源：`snippet`；不足 80 字符时相似度不可靠 → 判 `uncertain`（除非 URL 相同）。
- 输出 `{pairs[], clusters[], independentCount, duplicatePairs, uncertainPairs}`；只对 `duplicate/derived` 计为同一来源。
- 明确原则：**同标题不同回答不合并**（审计已证实）。

### 2.4 覆盖度（`evaluateCoverage`）

| 指标 | 计算 |
| --- | --- |
| 子问题覆盖 | 每个 `subQuestionId` 是否存在 ≥1 个非失败来源 |
| 类型分布 | 各类型来源数与占比 |
| 单来源占比 | 仅被 1 个独立来源支持的观点比例（无观点时 `null`） |
| 必需类型缺口 | 依据 `sourcePlanFor(researchType)` 的 `required` 与实际类型比对 |
| 可核验比例 | `verifiability != null` 的来源占比 |

- `score` = 子问题覆盖 50% + 类型多样性 25% + 可核验比例 25%（缺数据项剔除并归一，全部缺失 → `null`）。
- `missing[]`：`incomplete_coverage / missing_primary_source / missing_counterargument_candidate / single_source`，每项带 `detail` 与 `basis`。

### 2.5 汇总数据结构（写入任务）

```json
"sourceAssessment": {
  "version": "source-quality-1.0",
  "computedAt": "2026-11-26T…",
  "summary": {"count": 6, "assessed": 5, "unavailable": 1, "independentCount": 4, "typeDistribution": {"community": 3}},
  "sources": {"<sourceId>": {"score": 62, "status": "assessed", "dimensions": {"…": 80}, "reasons": ["…"], "unavailable": ["recency"]}},
  "independence": {"pairs": [{"a": "...", "b": "...", "relation": "uncertain", "confidence": 0.62, "basis": ["snippet_similarity"]}], "clusters": [["a","b"]], "independentCount": 4, "uncertainPairs": 2},
  "coverage": {"score": 55, "reasons": ["…"], "missing": [{"type": "missing_primary_source", "detail": "…"}]}
}
```

历史任务无该字段 → 读取层显示“历史数据无来源评估”，不推测。

---

## 3. 现有文件改动

| 文件 | 改动 |
| --- | --- |
| `exploration/sources.js` | `SOURCE_TYPES` 增 `primary / documentation / personal`（保留旧枚举与 label）；`classifySourceType` 增加域名/URL 规则（docs.*、github.com 仓库读 README、arxiv、政府/机构 `.gov/.edu`、个人博客）；不改变“类型≠可信” |
| `exploration/research-types.js` | 新增 `sourcePlanFor(type)` → `{preferred[], required[], notes}`；`classifyResearchType` 不变 |
| `research/executor.js` | ① `addSources` 用 `normalizeSourceMeta` 写 author/publishedAt/retrievedAt，修 `[object Object]`；② `executeAnalysis` 结束后 `task.sourceAssessment = assessSources(...)`；③ `adaptiveExplore` 每轮分析后重算；④ `buildExploration` 把 `sourceAssessmentGaps` 并入 `gaps`（经 `normalizeGap`） |
| `exploration/gaps.js` | 新增 `withAssessmentGaps(gaps, assessment)`（去重合并，不改变已有缺口） |
| `js/knowledge-workspace.js` | 报告详情新增“来源评估”区块：类型、完整度、独立性、可核验、质量理由、缺失维度；历史任务显示“历史数据无来源评估” |
| `css/knowledge-workspace.css` | 该区块样式 |

**不改**：`evidence-verify.js`、`quality.js`（四维属 P1-3）、`kb/*`、模型与工具预算。

---

## 4. 评分版本与兼容

- 来源评估自带 `version: source-quality-1.0`，与报告质量 `2.0` 独立，不互相换算。
- 旧任务无 `sourceAssessment`：不计算“猜测分”，UI 显示历史提示。
- `author` 修复只影响新写入；历史 `[object Object]` 在读取层显示为“作者未知”。

---

## 5. 测试用例（先写测试）

`agent-core/test/test-source-quality.js`，共 **26** 条：

**A. 类型（4）**
A1 新枚举 primary/documentation/personal 可识别；A2 旧枚举仍返回原值；A3 官方域名不等于“内容可信”（authority 仅一维）；A4 仅凭标题不改变类型。

**B. 元数据（3）**
B1 `author` 对象取 name，数组取首个；B2 `"[object Object]"` 归一为空并标“作者未知”；B3 `publishedAt` 多种格式解析，非法→空。

**C. 单来源质量（5）**
C1 完整正文 + 作者 + 时间 → assessed，score>60；C2 仅摘要 → completeness 低、verifiability 低；C3 无发布时间 → `recency=null` 且在 `unavailable`；C4 少于 3 可用维度 → `unavailable` 且 score=null；C5 `reasons` 非空且能解释低分（含“仅获取摘要”）。

**D. 独立性（6）**
D1 同 URL 不同追踪参数 → duplicate；D2 正文相似度 0.9 + 同作者 → duplicate；D3 相似度 0.7 无转载声明 → uncertain 且不合并；D4 相似度 0.7 有“转载自” → derived 且合并；D5 同标题不同 URL、正文不同 → independent（关键回归）；D6 snippet < 80 字符且 URL 不同 → uncertain。

**E. 覆盖度（4）**
E1 两个子问题只有 1 个有来源 → incomplete_coverage；E2 全知乎无官方 → missing_primary_source（技术主题）；E3 单来源观点占比 → 计入 reasons；E4 全部来源失败 → coverage.score=null。

**F. 主题策略（2）**
F1 技术主题 required 含 documentation/official；F2 争议主题 required 含 community/news 且允许 official。

**G. 汇总与集成（2）**
G1 `assessSources` 输出 version/summary/coverage，且不修改入参；G2 `withAssessmentGaps` 去重合并且不覆盖已有缺口。

---

## 6. 验收方式

1. `node --test test/test-source-quality.js`（26/26）。
2. 相关回归：`test-exploration`、`test-research-executor`、`test-adaptive-source-routing`、`test-quality-v2`、`test-evidence-verify`、`test-kb-evidence-graph`。
3. 真实混合来源研究 1 次：验证 `sourceAssessment` 落盘、类型分布、独立性计数、覆盖缺口进入 `gaps`，并且引用验证结论与 P0 一致（不升级）。
4. 浏览器：`stage37`、`stage35` 不回归；新增来源评估区块截图。
5. 输出 `docs/STAGE40_P1_1_REPORT.md` 与 `docs/STAGE40_P1_1_TEST_REPORT.md`，停止等待验收。

---

## 7. 风险

| 风险 | 缓解 |
| --- | --- |
| 相似度误判导致错误合并 | 只有 duplicate/derived 合并；0.6–0.85 一律 uncertain 不合并 |
| snippet 太短导致相似度不可靠 | <80 字符直接 uncertain |
| 评估增加耗时 | 纯本地 O(n²)，n≤40；单任务 <50ms |
| 历史数据污染 | 只写新任务，读取层降级展示 |
| 覆盖缺口重复 | `withAssessmentGaps` 按 type+description 去重 |
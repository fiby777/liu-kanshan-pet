# 阶段四十三 · 研究质量报告（STAGE43_RESEARCH_QUALITY_REPORT）

## 一、本轮真实修改（唯一确认缺口）
`agent-core/exploration/relations.js` 的关系分类器存在 6 条基准失败：范围差异被判冲突、单侧条件句被判冲突、跨领域并列被判补充。修复方式为**增量规则**（未重写分类器）：

新增辅助：
- `leadingScopePhrase(value)`：识别句首“在X市场/行业/条件，”与“适合/适用于/针对X”作用域短语（先去尾部标点，修复 r06）。
- `isConditionalClaim(value)`：`如果/若/假如/假设/一旦/倘若` 开头视为单侧条件。
- `latinSubjects(value)` + `LATIN_STOP`：提取 Node.js/Python 等拉丁主体。
- `leadingVerbObject(value)`：提取“提升团队效率”中动词后的对象。
- `similarObjectHead(left, right)`：对象头相等/包含判定。

判定顺序（插在既有 `coreRatio` 之前，不改变其后逻辑）：
1. 双方拉丁主体非空且不重叠、且无立场/情态词 → `unrelated`（r13）。
2. 动词开头同向但对象头不同 → `unrelated`（r14）。
3. 单侧条件句 → `different_premises`（nuance `depends_on`）（r09）。
4. 句首/句末范围短语不同且存在同对象或对立倾向 → `different_scope`（nuance `qualifies`）（r05/r06/r07）。
5. 其余沿用：限定词 → 范围 → 同对象冲突 → 前提 → 补充 → 证据不足 → 无关。

## 二、基准对照（`agent-core/scripts/stage41-benchmark.mjs`）
| 指标 | pre（`71adba0`） | post（本轮） |
| --- | --- | --- |
| 来源分类 accuracy（20 条标注） | 15/20 = 0.75 | **20/20 = 1.00**（阶段四十一成果，本轮复核） |
| 来源 typed coverage | 0.85 | 0.90 |
| 一手 precision / recall | 1 / 0.923 | 1 / 1 |
| 引用校验 accuracy（20 条） | 20/20 | **20/20** |
| 关系分类 accuracy（15 条） | 9/15 = 0.60 | **15/15 = 1.00** |
| 生产快照：一手来源 | 24/414 = 0.058 | 24/414 = 0.058（历史数据只读，未变） |
| 生产快照：引用 verified | 76/193 = 0.394 | 76/193（未变） |
| 生产快照：自适应正向 | 0/51 | 0/51（未变） |

输出：`tests/stage41-benchmark-post.json`。

## 三、逐项结论
- 搜索相关性：阶段四十一已建立 `web/relevance.js` + 查询模板 + 深链；本轮未改，基准 sources 20/20、primary P/R 1/1。状态：**PASS（合成标注）/ NOT TESTED（新真实任务）**
- 来源质量依据：`classifySource` 返回 `sourceType + sourceTypeEvidence`（domain/content_kind/provider/none），可解释。状态：**PASS**
- 证据可追溯：`evidence-verify.js` 逐字校验、`excerptRaw` 隐藏非逐字、`canonicalSourceId` 双轨、引用白名单。状态：**PASS（历史数据复核）**
- 引用不伪造：报告层确定性 `references` + citation gate；历史 193 条引用 verified 76、mismatch 28（均降级为未验证，未伪造成通过）。状态：**PASS**
- 多方观点：分类器 15/15；冲突仅在同对象、同范围、证据充分时给出，范围/条件不同分别落 `different_scope`/`different_premises`。状态：**PASS（基准）/ PARTIAL（真实任务多样性）**
- 证据缺口识别：`gaps.js` 10 类缺口 + `missing_evidence`/`single_source`；本轮未改。状态：**PASS（机制）**
- 自适应停止：`adaptive.js` 缺口驱动 + 预算/配额/超时/取消；历史 51 轮 0 轮正向，原因在来源配额与查询重复（阶段四十 P0-1 已修查询去重）。状态：**PARTIAL（机制）/ NOT TESTED（本轮新真实任务增益）**
- 报告不确定性：`report-sections.js` 核心/可选章节 + `partialReasons` 严重度；缺失记 partial。状态：**PASS（合成）**
- 质量评分可信：v2/v3 分维度、缺失 unavailable、等级钳制；未修改权重。状态：**PASS（机制）/ PARTIAL（真实样本少）**
- 调用预算：`maxSources/maxSearchCount/maxToolCalls/maxTaskMs` + 冷却 + 半开；未新增无界调用。状态：**PASS（代码与既有测试）**
- 取消与失败：`signal` 传播、CANCELLED 不重试、冷却不写；lifecycle 测试通过。状态：**PASS**

## 四、没有改动的部分（避免“为完成阶段而强行修改”）
- `web/search.js`、`web/relevance.js`、`query-templates.js`：阶段四十一基准已达标。
- `evidence-verify.js`、`report-references.js`、`quality.js`：阶段四十/四十一已通过 1284+ 测试，本轮仅复跑。
- 自适应停止阈值：不为提高“正向轮次”放松条件；历史 0 正向如实保留。

## 五、限制
- 本轮未创建新的真实研究任务（成本与额度约束），因此“真实任务的一手来源比例、引用 verified 比例、自适应正向增益”均**未产生新数据**：**NOT TESTED**。
- 关系基准为 15 条人工标注（合成改写），只能证明规则覆盖，不等于真实语料全面能力；真实语料抽样复核：**NOT TESTED**。
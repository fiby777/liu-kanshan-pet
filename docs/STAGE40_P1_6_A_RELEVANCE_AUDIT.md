# 阶段四十 P1.6-A 相关性闸门专项审计

- 版本：0.40.0-dev（未重建发布包）
- 日期：2026-11-27
- 性质：**只读审计 + 方案设计**；未修改任何业务代码、历史任务、KB Schema、模型路由、上下文系统、DAG、发布包
- 证据分级：
  - **【事实】** 代码或已保存数据可直接验证；
  - **【推断】** 依据代码路径与数据得出的结论，未单独仪表验证；
  - **【假设】** 尚未验证，需要测试确认。

## 1. 审计范围

| 文件 | 关注点 |
| --- | --- |
| `agent-core/web/search.js` | `queryTokens`（46-65）、`isRelevant`（67-75）、`filterRelevant`（77-79）、`webSearch` 主循环与 `WEB_NO_RELEVANT`（149-152） |
| `agent-core/web/fetch.js` | `fetchPublicPage`：SSRF 防护、2MB/15s 上限、`htmlToText`、`content` 截断（默认 60,000） |
| `agent-core/research/executor.js` | `sourceText` Web 分支（约 460-500）、FULL_TEXT 判定（489）、A3 强制 Web（866-884）、`addSources` 配额（约 200-260）、`mergeAcquisitionStats`（200）、`sourceStats` 写入（441） |
| `agent-core/research/evidence-verify.js` | `verifyEvidence` 逐字匹配、`unifyReportEvidence` 引用借用 |
| `agent-core/exploration/sources.js` | `DOMAIN_RULES`、`classifySourceType`、默认 `unknown`（109） |
| `agent-core/exploration/source-quality.js` | `relevanceScore`（161-178）、七维权重（14） |
| `agent-core/exploration/gaps.js` | `queryFor`（44-50）、`incomplete_coverage` 占位查询（231） |
| `agent-core/test/test-web-search-relevance.js` | 现有 5 条相关性测试 |

## 2. Cambridge 词典页面准入的完整追踪

**任务**：`research_959711b8673d43b6b5177232`（缺一手资料专用例，`type=topic`，185s，completed/partial）
**结果**：`quality 38 → 20`（第二轮后），最终停止原因 `marginal_benefit_low`，`effect.unmet=["no_gap_resolved"]`。

### 2.1 时间线（每一步都有数据或代码依据）

| 步骤 | 事实 | 证据 |
| --- | --- | --- |
| ① 缺口生成占位查询 | `incomplete_coverage` 缺口在 `coverage.missingQueries` 为空时，`queryCandidates` 退化为 **`["补充 该子问题 资料"]`** | 【事实】`exploration/gaps.js:229-231` |
| ② 轮次规划把它分给知乎 | `adaptiveRounds[0].queryPlan` 含 `{provider:"zhihu", query:"补充 该子问题 资料", gapId:"gap_1471gnk"}` | 【事实】任务 JSON |
| ③ A3 强制 Web 又用了它 | `forcedQuery = (plan.gaps||[]).map(g=>(g.queryCandidates||[])[0]).find(Boolean) || ...` —— 取到同一个占位查询 | 【事实】`research/executor.js:870-871` |
| ④ Web 搜索返回 3 条并全部入库 | `searchAttempts` 记录 `web`、`returned 3`、`added 3`；该轮 `webSearches 2` | 【事实】任务 JSON |
| ⑤ 相关性闸门放行 | `isRelevant(query,item)` 把 `title+snippet+url` 拼成 haystack，**只要命中任意一个 token 就返回 true**；剑桥词典页标题是 **“补充 \| 简体中文-英语翻译——剑桥词典”**，直接命中 token `补充` | 【事实】`web/search.js:67-75` + 已保存页面 `title` |
| ⑥ 抓取成功、判定 FULL_TEXT | `web_fetch` 成功；正文 ≈20,438 字符 < 60,000，未被截断 → `status = "FULL_TEXT"` | 【事实】`research/executor.js:489`；已保存样本 19,928 字符 |
| ⑦ 来源类型 unknown | `classifySourceType` 无词典/百科规则，默认返回 `unknown` | 【事实】`exploration/sources.js:109` |
| ⑧ 进入分析并影响质量 | 该来源被纳入分析；`report.quality` 由 38 降至 20 | 【事实】任务 JSON |

### 2.2 关键结论

1. **不是抓取失败，也不是解析失败**：页面抓到了、解析出了 2 万字。问题在“准入判据”与“完整性判据”被混为一谈。
2. **闸门是 OR 逻辑**：`isRelevant` 对 queryTokens 做“任一命中”判断。占位查询含 `补充/该子/子问/问题/资料` 等泛词，任何含“补充”的页面都会通过。
3. **闸门只看标题/摘要/URL，不看正文**：正文只在抓取后用于长度与完整性判定，不参与主题校验。
4. **FULL_TEXT 仅表示“抓取成功且未截断”**，与“与研究主题相关”无关。

## 3. 十项重点检查逐条结论

| # | 检查项 | 结论 | 分级 |
| --- | --- | --- | --- |
| 1 | 查询关键词如何生成 | 缺口查询由 `queryFor(viewpoint, suffix, topic)` 拼装，`compact` 截 14 字、`topicOf` 截 24 字；`incomplete_coverage` 在缺 `missingQueries` 时用固定占位串；`shapeInitialWebQuery` 仅在“长问句 + 官方类主题”时替换为主题词 + “官方 文档” | 【事实】 |
| 2 | 中文关键词如何参与 | `queryTokens` 把中文按 **连续汉字串切二元组（bigram）**，不切词、无停用词过滤；`补充 该子问题 资料` 会产生 `补充/充该/该子/子问/问题/资料` | 【事实】`web/search.js:59-65` |
| 3 | 英文关键词是否丢失 | 已修复：英文正则由 `{2,}` 改为 `{1,}`，`AI/ML/UI` 不再被丢弃；`STOP_TOKENS` 只过滤 the/and 等虚词 | 【事实】`web/search.js:48-54` |
| 4 | 标题相关性与正文相关性是否混同 | **混同且被简化**：闸门只用标题/摘要/URL；正文完全不参与相关性判断 | 【事实】 |
| 5 | 页面正文长度是否影响相关性评分 | 不影响相关性；只影响 FULL_TEXT/PARTIAL_TEXT 判定（60k / 2MB 阈值） | 【事实】 |
| 6 | FULL_TEXT 判定是否错误依赖抓取成功 | **是**：`FULL_TEXT = !truncated`，与主题相关性无关 | 【事实】`executor.js:483-489` |
| 7 | 词典/百科/首页/机构是否被错误分类 | 首页有专门处理（`isHomepageUrl` → SUMMARY_ONLY + warning）；词典、百科、机构资料**没有**规则，默认 `unknown`，不会触发任何降级 | 【事实】 |
| 8 | 是否存在查询过宽导致误匹配 | 存在：占位查询 + OR 式 bigram 命中，是本例主因 | 【事实】 |
| 9 | 搜索结果摘要与正文是否可能不一致 | 可能，但未度量：闸门只看摘要，摘要相关而正文无关时无法发现 | 【假设】需样本验证 |
| 10 | 来源质量与主题相关性是否混为一个分数 | 部分分离但都有问题：`source-quality` 有独立 `relevance` 维度（权重 0.2），但 `relevanceScore = 35 + ratio*65`，**无关页面也有 ≥35 分**；`quality v2` 的三个维度里没有主题相关性 | 【事实】`source-quality.js:161-178` |

### 3.1 额外发现（观测口径缺陷）

- 【事实】`sourceStats` 只在 `executeSearch` 末尾写一次（`executor.js:441`），**自适应轮次的搜索不会更新 `sourceStats`**，只写 `record`/`adaptiveRounds`。因此 primary 任务 `sourceStats.webSearches = 1`，但实际 Web 检索 2 次、来源里 5 条全是 Web。这会让“配额/检索”类统计长期偏低，审计时容易误判。

## 4. 设计优化方案（本次不实施）

> 每项都给出**预期效果**与**潜在副作用**；所有新增字段建议带版本号（如 `relevanceVersion: "rel-1.0"`），保证历史任务只读兼容。

### 4.1 相关性判断的输入信息

- 输入改为四段并显式区分：`query`（主题 + 子问题）、`result.title`、`result.snippet`、`page.body`（抓取后前 4,000 字符）。
- 预期效果：可以在“摘要相关但正文无关”时拒收，直接覆盖 Cambridge 场景。
- 副作用：多一次正文取样；抓取失败的页面无法参与二次判定，需要保留“摘要级”判定路径。

### 4.2 标题与正文独立评分

- `titleScore`（关键词覆盖率 + 长度惩罚）、`bodyScore`（主题词覆盖率 + 段落密度），二者加权但**不合并成单值**；`bodyScore` 低而 `titleScore` 高 → 标记 `title_only_relevant`。
- 预期效果：识别“词典/百科标题命中词条但正文是释义”的页面。
- 副作用：英文正文 + 中文查询时 `bodyScore` 天然偏低，需要语言检测后降权，否则会误杀合法英文资料。

### 4.3 研究主题与具体研究问题分层匹配

- 主题（`topic`）必须命中 ≥1 个“内容词”；具体问题（`subQuestion`）只作加分，不作硬门槛。
- 预期效果：避免“子问题模板词”单独决定准入。
- 副作用：主题词过于宽泛（如“AI”）时仍会误匹配，需要主题词加权（见 4.5）。

### 4.4 中文/英文关键词处理

- 中文：bigram 保留，但加**泛词表**（补充、资料、内容、介绍、说明、情况、问题、如何、哪些、什么），并从 token 集合剔除；要求“至少 1 个非泛词命中”或“非泛词覆盖率 ≥ 阈值”。
- 英文：保留现有 `{1,}`；对 `AI/ML/UI` 这类两字母词要求**词边界**命中，避免 `said/claim` 之类子串误命中（当前 `includes` 是子串匹配）。
- 预期效果：占位查询直接判为“查询无效”，不再产生检索。
- 副作用：泛词表需要维护；过严会让长尾中文查询召回变低。

### 4.5 内容类型与来源类型分离

- 新增 `contentKind`：`article / docs / dictionary / encyclopedia / homepage / forum / product / paper / unknown`，由 URL 路径（`/dict/`、`/item/`）、页面结构（释义块、词条标题）、`<meta>` 判定；与 `sourceType`（official/community/…）**各自独立**。
- 预期效果：词典/百科不再以 `unknown + FULL_TEXT` 混入；`docs`/`paper` 可优先。
- 副作用：需要逐类维护规则；误判会改变既有来源类型分布（影响 P1-1 来源评估基线）。

### 4.6 完整性状态判定

- 明确语义：`FULL_TEXT` 只表示“页面文本完整抓取”，**不等于“相关”或“可作证据”**；新增 `topicalRelevance`（0–100）与 `evidenceEligible`（布尔）两个独立字段。
- 预期效果：质量公式与 UI 可以分别引用“完整”和“相关”，不再用完整性代替相关性。
- 副作用：报告/UI/质量公式需要读取新字段；旧任务没有 `topicalRelevance`，需按“unavailable”展示，不能回填猜测。

### 4.7 相关性不足时的拒收 / 降级策略

- 三级：`accept`（≥60）、`degrade`（35–59，仅作背景来源，`evidenceEligible=false`，`contentStatus=SUMMARY_ONLY`）、`reject`（<35，不进入 sources，计入 `droppedIrrelevant`）。
- 预期效果：Cambridge 这类页面要么不进来源，要么只作背景，不参与证据与质量加分。
- 副作用：会减少来源数，可能让 `maxSources` 更难填满；需要同步调整“来源不足”告警，否则会误报。

### 4.8 搜索预算与错误处理

- 占位/无效查询在**发起前**拦截（查询质量闸门），并计入 `queryRejected`；
- 自适应轮次的搜索也写入 `sourceStats`（合并 `record` 计数），修复 3.1 的观测缺口；
- 结构化错误码（`WEB_NO_RELEVANT` / `WEB_ALL_REJECTED` / `WEB_QUERY_INVALID`）进 `sourceStats.reasonCodes`，不只写 warning。
- 预期效果：预算不再被占位查询消耗（primary 任务 42 次配额拒绝中相当部分来自此类查询）。
- 副作用：统计字段变化需要更新前端展示与测试断言。

### 4.9 低相关页面的测试案例

见第 5 节样本矩阵；全部优先使用 `.data/research-content/` 中已保存的 160 份真实页面，离线重放，不需要新增外部访问。

### 4.10 兼容性风险

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 语义变更 | `FULL_TEXT` 含义变化会影响历史报告的质量分与 UI 文案 | 新增字段而非改旧字段；历史任务只读展示“旧口径” |
| 过度过滤 | 英文页面 + 中文查询、短摘要页面可能被误拒 | 分语言阈值；`degrade` 而非直接 `reject` |
| 统计口径 | `sourceStats` 合并轮次计数会改变既有任务的可比性 | 新字段 `statsVersion`，历史任务保留原值 |
| 测试基线 | 现有 5 条相关性测试基于“任一 token 命中” | 新阈值需同步改测试，且必须补充“不相关但含关键词”的反例 |
| 性能 | 正文取样增加一次读盘/截断 | 只取前 4,000 字符，复用已保存 `contentRef` |

## 5. 测试样本（优先使用已保存页面）

样本来源：`agent-core/.data/research-content/`（160 份真实抓取页面，含 `url/title/content/contentStatus`）。

| # | 场景 | 可用真实样本 | 当前状态 |
| --- | --- | --- | --- |
| 1 | 标题相关、正文相关 | `https://www.apple.com/iphone/`（iPhone，FULL 29,999） | 已有真实样本 |
| 2 | 标题相关、正文不相关 | 剑桥词典 `补充`（标题命中、正文为词条释义，FULL 19,928） | 已有真实样本（实际发生了误收） |
| 3 | 标题不相关、正文相关 | 需构造：取 `ibm.com` AI 正文 + 无关标题 | NOT TESTED（需离线夹具） |
| 4 | 关键词偶然匹配 | `补充 该子问题 资料` → 词典/百科页 | 已有真实样本 |
| 5 | 中文研究主题 | `ai-bot.cn`（AI 工具集，FULL 29,654）对 `AI Agent 架构` | 已有真实样本 |
| 6 | 中英混合研究主题 | `ibm.com/think/topics/artificial-intelligence`（英文正文，中文查询） | 已有真实样本 |
| 7 | 官方文档 | `nodejs.org/zh-cn`（documentation FULL 3,474）、`python.org/getit/`（FULL 27,858） | 已有真实样本 |
| 8 | 学术论文 | 无已保存论文页 | NOT TESTED |
| 9 | 词典页面 | `dictionary.cambridge.org/.../补充` | 已有真实样本 |
| 10 | 首页 | `python.org/`（SUMMARY_ONLY 123）、`ai.baidu.com/` | 已有真实样本 |
| 11 | 内容过短页面 | `baike.baidu.com/item/补充`（94）、`todesk.com`/`sunlogin.oray.com`（63/61） | 已有真实样本 |
| 12 | 抓取成功但无研究价值 | `ai-bot.cn` 工具导航页（FULL 29,654）、Apps 商店页（FULL 13,317） | 已有真实样本 |

> 说明：标注“已有真实样本”表示页面正文与元数据已落盘，可直接离线重放；标注 NOT TESTED 的不编造数据。

## 6. 建议的最小实施顺序（待批准）

1. **查询质量闸门**（4.4 + 4.8 前半）：占位/泛词查询在发起前拦截，直接消除 Cambridge 这类误收的源头，改动最小。
2. **正文级二次相关性 + 三级处置**（4.1 + 4.2 + 4.7）：抓取后用正文前 4,000 字复核，`degrade` 而非直接丢弃。
3. **contentKind 与 sourceType 分离**（4.5）：词典/百科/首页显式分类，供质量与 UI 使用。
4. **字段与统计口径**（4.6 + 4.8 后半）：`topicalRelevance`/`evidenceEligible`/`statsVersion`，修复轮次统计未合并的问题。
5. **样本回归**（第 5 节）：先跑离线重放，再跑一次真实任务对照。

## 7. 本次未做

- 未修改任何业务代码、历史任务、KB Schema、模型路由、上下文、DAG、发布包；
- 未新增外部网站访问（样本全部来自已保存页面）；
- 未验证 4.1–4.8 的实际效果（属设计，尚未实施）。
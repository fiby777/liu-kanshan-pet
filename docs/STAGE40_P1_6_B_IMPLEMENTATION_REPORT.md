# 阶段四十 P1.6-B 实施报告

- 日期：2026-11-27
- 版本：0.40.0-dev（未重建发布包，未进入阶段四十一）
- 分步策略：B1 → B2 → B3 → B4 → B5，每一步完成后停止等确认。

## B1 修复无效查询生成

### 1. 修改文件

| 文件 | 改动 |
| --- | --- |
| `agent-core/exploration/gaps.js` | 新增 `GENERIC_QUERY_TOKENS`、`isUsableQuery(query)`、`gapQueries(candidates)`；`detectGaps` 的 `add()` 统一过滤查询并写 `queryStatus`；`incomplete_coverage` 不再使用占位串，改为“真实主题 + 真实缺失类型”，两者都没有时返回空；`missing_price` 去掉 `|| "产品"` 的编造主题；返回前跨缺口去重，重复查询标 `duplicate` |
| `agent-core/exploration/schema.js` | `normalizeGap` 新增 `queryStatus`（`ready` / `query_unavailable` / `duplicate`），缺省按候选数量推导 |
| `agent-core/exploration/adaptive.js` | `planAdaptiveRound` 只接受 `isUsableQuery()` 通过的查询；只有泛词时停止原因改为新增的 `query_unavailable`；`STOP_REASONS` 增加该取值 |
| `agent-core/research/executor.js` | 初始检索前校验 `step.searchQuery`：不可用则不调用任何搜索工具、写 `queryUnavailable` 与明确的 warning、按 `reason: "query_unavailable"` 记录 attempt（`failed: false`）；A3 强制 Web 的兜底查询同样先校验，没有主题就不再拼“研究主题 官方 文档” |
| `js/knowledge-workspace.js` | `stopReasonLabel` 增加 `query_unavailable: "缺口缺少可检索的具体问题（查询不可用）"` |
| `agent-core/test/test-gap-queries.js` | 新增 10 条测试并注册进 `agent-core/package.json` |
| `agent-core/test/test-adaptive-v2.js` | 夹具 `"官方 文档"` 改为 `"AI Agent 官方 文档"`（旧夹具本身失去可执行性，断言意图不变） |

### 2. 修改原因

1. 占位串 `"补充 该子问题 资料"` 会经 A3 强制 Web 检索进入 `web_search`，命中词典/百科页面（P1.5 primary 任务质量 38→20 的直接来源之一）。
2. 空数组无法区分“没有生成查询”和“查询被过滤”，下游会把两者都当成 `no_new_queries`，掩盖真实原因。
3. `query_unavailable` 与“搜索失败（工具/网络）”是不同语义，必须分开记录，否则会污染失败率。

### 3. 实现要点

- **判据**：查询至少包含一个“内容词”。内容词 = 非停用词的英文词（含 `AI`/`JS` 这类两字母缩写）或非泛词的中文二元组。泛词集合包含 `补充/资料/内容/问题/该子/子问/官方/文档/研究/主题/观点/证据/案例/数据` 等。
  - `补充 该子问题 资料` → 0 个内容词 → 不可用。
  - `研究主题 官方 文档` → 0 个内容词 → 不可用（不再编造兜底主题）。
  - `AI Agent 案例 数据`、`Python 3.13 发布说明`、`Node.js 官方 文档` → 可用。
- **缺口状态**：`ready`（有可执行查询）、`query_unavailable`（没有可执行查询，例如只有覆盖率描述且主题为空）、`duplicate`（原本有候选，但已被前面的缺口用掉）。`duplicate` 与 `query_unavailable` 分开，避免把“重复”误报成“无法生成”。
- **缺口查询生成**：`incomplete_coverage` 有 `requiredMissing` 时用 `${researchTopic} 官方文档/论文 研究/评测 数据`；`coverage.missingQueries` 优先；都没有就不生成，不填充。
- **执行器**：不可用查询 → `toolCalls` 不增加、`queryUnavailable+1`、一次 attempt（`provider: "none"`, `reason: "query_unavailable"`, `failed: false`），任务状态不为 `failed`。
- **规划器**：`query_unavailable` 优先于 `no_new_queries` 只在“缺口存在但没有任何可执行查询”时给出；所有缺口受限仍为 `only_blocked_gaps`。

### 4. 测试结果

```bash
cd agent-core
node --test test/test-gap-queries.js
# tests 10 / pass 10 / fail 0

node --test test/test-gap-queries.js test/test-exploration.js test/test-adaptive-v2.js \
  test/test-research-executor.js test/test-source-acquisition.js
# tests 85 / pass 85 / fail 0

npm test   # 日志：tests/backend-p1-6-b1.log
# 614 主 + 7 knowledge + 4 knowledge-server + 177 KB + 25 learning/agent = 827/827 PASS，EXIT=0
```

覆盖的 10 条用例：

1. 只有泛词的查询被判为不可用（含空串、`资料`、`研究主题 官方 文档`）。
2. 主题词/技术缩写使查询可用（`AI Agent 案例 数据`、`Python 3.13`、`Node.js 官方 文档`、`iPhone 16 评测`）。
3. 有具体缺口时生成基于主题的有效查询（含主题词、不含占位串）。
4. 没有具体缺口时不生成占位查询（`queryCandidates=[]`、`queryStatus=query_unavailable`、整份缺口 JSON 不含“该子问题”）。
5. 缺失来源类型时用真实主题拼查询（有 `ready` 缺口、查询含 `Node`）。
6. 缺口描述为空时安全处理（不产生空缺口）。
7. 多个缺口生成不同且有针对性的查询（无重复）。
8. 跨缺口重复的查询标 `duplicate`（不是 `query_unavailable`）。
9. 只有不可用查询时，自适应规划返回 `query_unavailable` 而不是发起搜索。
10. 不可执行的初始查询不会调用任何搜索工具，也不记成失败：`toolCalls=0`、`queryUnavailable=1`、attempt `failed=false`、任务未 `failed`。

### 5. 真实数据离线复核（非网络测试）

用 P1.5 真实任务 `research_959711b8673d43b6b5177232`（primary，曾产生 Cambridge 误收）的磁盘数据重跑 `detectGaps`：

| 指标 | 结果 |
| --- | --- |
| 缺口总数 | 9 |
| `ready` | 2（`Node js 24 的官方发布说明与性能基准数 不同观点`、`… 反方 观点`、`… 质疑 反例`） |
| `query_unavailable` | 1（`incomplete_coverage`：无 `missingQueries` 且无 `requiredMissing`） |
| `duplicate` | 6（同一主题查询被多个 `single_source` 复用） |
| 是否仍有 `该子问题` 占位串 | **否** |

### 6. 失败案例

- 首轮测试 3 条失败，已逐个修正（非放宽断言）：
  1. `Node.js` 主题经 `compact()` 去标点后变成 `Node js`，断言改为按 `Node` 匹配。
  2. 跨缺口去重把重复查询全部标成 `query_unavailable`，语义不准 → 新增 `duplicate` 状态。
  3. 执行器测试用 `executor.executeStep()`（不存在该方法），改为 `executor.run()`，并按真实语义断言“任务不失败、工具调用为 0”。

### 7. 兼容性影响

- 缺口结构向后兼容：已有字段不变，只新增 `queryStatus`；旧任务文件没有该字段，读取时按候选数量推导。
- 未修改历史任务文件、KB Schema v2、模型路由、DAG、Tool Registry、发布包。
- `planAdaptiveRound` 新增一个停止原因取值，UI 已补中文标签；旧停止原因行为不变。
- 行为变化：`incomplete_coverage` 在“无具体缺失子问题”时不再发起搜索，会直接以 `query_unavailable` 停止补充检索。这是有意收紧，属于 B1 的目标行为。

### 8. 尚未验证

1. **真实网络搜索**：本轮没有发起真实 Web/知乎检索（B1 的判据是纯函数 + 执行器 Mock），真实搜索准入效果留到 B5。
2. **真实模型研究**：未跑完整 Research Pipeline。
3. **浏览器 UI**：仅 `node --check js/knowledge-workspace.js` 通过，未跑 stage37（该文件只新增一个停止原因文案；B5 统一回归）。
4. **历史任务批量重算**：未批量改写历史任务（按要求禁止），因此历史报告里的 `queryCandidates` 仍是旧值。

## B2 搜索相关性判断升级

### 1. 修改文件

| 文件 | 改动 |
| --- | --- |
| `agent-core/web/relevance.js`（新增） | 分层相关性判定：`tokenize`、`buildQueryTokens`、`evaluateRelevance`、`isRelevant`、`filterRelevant`、`RELEVANCE_VERSION="relevance-2.0"` |
| `agent-core/web/search.js` | 删除旧的「任一 token 命中即相关」；`webSearch` 对每条结果附 `relevance`，`reject` 丢弃、`degrade` 保留并标记；返回值增加 `rejectedByRelevance/degradedByRelevance/relevanceVersion` |
| `agent-core/test/test-relevance.js`（新增） | 15 条测试 |
| `agent-core/test/test-web-search-relevance.js` | 按新语义重写 6 条（旧的“标题沾 AI 就放行”用例改为必须被拦） |
| `agent-core/scripts/p1-6-b2-calibrate.mjs`（新增） | 只读校准脚本：160 份真实页面 × 6 组真实查询 |
| `agent-core/package.json` | test 串加入 `test-relevance.js` |

### 2. 修改原因

1. 旧判定 `haystack.includes(token)` 只要命中一个词就算相关：`title:补充` 让剑桥词典页进入管线，`title:ai` 让 App Store、`ai-bot.cn` 导航站、`ai.baidu.com` 首页进入管线。
2. 旧判定把 `AI`/`ML` 这类两字母词整类丢弃（已在前一阶段修）之后，又反过来让“只命中一个泛词”通过，两个极端都在污染来源。
3. 旧判定只有“丢弃/保留”两档，无法表达“内容沾边但证据价值低”，也没有“拿不准”的表达。

### 3. 实现要点（对应任务书 B2 的每条约束）

- **五层拆分**：`topic`（主题词，权重 1.0）／`question`（研究问题，0.8）／`title`／`snippet`／`body`。三个文本层各自独立计算覆盖率，判定时分别看是否命中，再用优先级规则组合。
- **不得单 token 命中即相关**：`layerHits` 要求“至少两个词命中”，查询只有 1 个内容词时才允许 1 个；且覆盖率必须 ≥ 0.2。
- **单 token 查询只在标题/摘要命中时才可能接受**：正文里顺带提到一个词判 `degrade`（`single_token_body_only`）。
- **中英文都处理**：英文按词边界匹配（`ai` 不再命中 `artificial`），中文用二元组；`Node .js` 这类排版空格会被规范化回 `node.js`。
- **保留缩写**：`AI/ML/API/RAG/LLM/…` 单独维护清单，按 2.5 权重计入，不会因长度被丢弃。
- **短词/泛词/占位词降权或丢弃**：泛词（补充/资料/官方/文档/评测/对比…）权重 0；`该子/子问` 这类占位片段权重 0；`架构/技术/模型` 等宽泛词权重 1；两字母普通词权重 0.5；中文虚词构成的二元组（及其/构及/的主）权重 0.5。
- **标题与正文独立**：标题无关、正文覆盖 ≥ 0.6 → `accept`（`body_relevant_title_mismatch`）；标题命中、正文 ≥ 600 字且覆盖 < 0.15 → `degrade`（`title_match_body_irrelevant`），不自动接受。
- **不按域名**：模块只接收文本字段，不接收也不使用域名；域名只留给 B3 的来源类型分类。
- **不确定用 uncertain**：中文查询配纯英文正文（≥400 字）且标题摘要都没命中 → `uncertain`（`cross_language_uncertain`），不判“相关”也不判“不相关”。
- **三级判定**：`accept`（分数 ≥ 50）／`degrade`（25–49 或受限规则）／`reject`（< 25 或零命中）／`uncertain`；每条都带 `reason` 与分层覆盖率，可解释。
- **保留来源与原始 URL**：`filterRelevant` 原样返回 `url`/`snippet`，只追加 `relevance` 字段。
- **不可用查询**：查询有文本但没有任何内容词（如 `补充 该子问题 资料`）→ 全部 `reject`，`reason: "query_unusable"`；真正空查询才 `uncertain`。

### 4. 阈值校准（160 份真实页面，6 组真实查询）

语料：`.data/research-content/*.json`（`PARTIAL_TEXT` 137 / `FULL_TEXT` 16 / `SUMMARY_ONLY` 7；`official_api` 134 / `web_fetch` 26）。

| 查询 | accept | degrade | reject | uncertain |
| --- | --- | --- | --- | --- |
| Q1 `补充 该子问题 资料` | 0 | 0 | **160** | 0 |
| Q2 `Node.js 官方 文档` | 6 | 11 | 143 | 0 |
| Q3 `手机 评测 对比` | 3 | 8 | 146 | 3 |
| Q4 `AI Agent 的主要技术架构及其局限性` | 4 | 65 | 88 | 3 |
| Q5 `Python 3.13 发布说明` | 5 | 10 | 145 | 0 |
| Q6 `远程办公 效率 争议` | 5 | 0 | 152 | 3 |

对照基线（旧实现，见 `docs/STAGE40_P1_6_B_BASELINE_REPORT.md`）：

| 查询 | 旧：命中数 | 新：accept | 变化 |
| --- | --- | --- | --- |
| Q1 | 3（Cambridge 等） | 0 | 剑桥词典页从“相关”变为 reject |
| Q2 | 4（含 Gartner 发布页） | 6（全是 Node.js 站点/文章） | Gartner 类“沾发布二字”不再算相关 |
| Q3 | 7（含 AI Agent 评测页） | 3（两条手机对比 + 1 条远程桌面） | AI Agent 评测页降为 degrade |
| Q4 | **116** | 4 | App Store / ai-bot×3 / ai.baidu×2 全部 reject 或 degrade |
| Q5 | 6 | 5（全 Python 相关） | 去掉了 nodejs 页面 |
| Q6 | 16 | 5 | 远程桌面产品页仍被 accept（见“已知误判”） |

已确认的具体案例：

- `dictionary.cambridge.org/zhs/词典`（Cambridge）：Q1 下 `reject / no_layer_match`（基线为“通过”，原因是标题含 `补充`）；在“中文 词典”查询下仍判 `accept`，说明不是按域名一刀切。
- `apps.apple.com/.../deepseek-ai...`：Q4 下 `degrade / partial_body_match`（基线判为相关）。
- `ai-bot.cn`：Q4 下 `degrade` 或 `reject`，不再 accepted。
- `python.org/getit/`：Q5 下 `uncertain / cross_language_uncertain`（纯英文下载页），未被误判为无关。

### 5. 测试结果

```bash
cd agent-core
node --test test/test-relevance.js test/test-web-search-relevance.js
# tests 21 / pass 21 / fail 0

npm test   # 日志：tests/backend-p1-6-b2.log
# 630 主 + 7 knowledge + 4 knowledge-server + 177 KB + 25 learning/agent = 843/843 PASS，EXIT=0
```

`test-relevance.js` 覆盖 15 条：单 token 正文命中降级、标题无关正文相关接受、标题命中正文无关不得接受、占位查询零接受、缩写参与判定、虚词二元组弱权重、英文词边界、中英混排 uncertain、等级与分数一致、同页不同查询判定不同（不按域名）、保留 URL、空查询 uncertain、版本与枚举、长问句接受、旧接口一致。

### 6. 失败案例（逐个修正，没有放宽断言）

1. **函数词二元组污染分母**：`及其/构及/的主` 被当成主题词，长问句覆盖率被拉到 0.3 以下；改为含虚词的二元组权重 0.5。
2. **`node.js` 被拆成 `node` + `js`**：语料标题写作 `Node .js`；在 `normText` 增加“字母间空格+点”还原。
3. **`ai` 命中 `artificial`**：改为拉丁词按词边界匹配。
4. **单 token 查询用正文命中就接受**：`Python` 查询把 nodejs 页面（正文提到 Python）判为相关；新增 `single_token_body_only` 规则。
5. **中英混排直接判不相关**：英文正文页面对中文查询必然零命中；改为 `cross_language_uncertain`，并在标题/摘要已命中时不触发。
6. **占位查询返回 uncertain 而非 reject**：`该子/子问` 加入泛词后查询词为空，导致 160 条全 uncertain；区分“空查询”（uncertain）与“有文本但无内容词”（reject / query_unusable）。

### 7. 兼容性影响

- `web_search` 返回结构只新增字段（`relevance`/`rejectedByRelevance`/`degradedByRelevance`/`relevanceVersion`）；`items` 仍是数组，顺序不变。
- `isRelevant`/`filterRelevant` 保持同名导出；空查询仍不拦截（避免“误伤”），非空查询改用新判定。
- 旧测试 `test-web-search-relevance.js` 已按新语义重写：旧用例“标题含 AI 就放行”现在必须被拦，这是有意的行为变更。
- 未改 KB Schema v2、模型路由、DAG、历史任务、发布包。

### 8. 尚未验证（NOT TESTED）

1. **真实 Bing/DDG 搜索**：本轮只用 160 份已抓取页面做离线判定，未发起真实网络搜索（相关性改进对搜索召回的影响待 B5 验证）。
2. **正文层在管线中的实际作用**：`web_search` 阶段只有标题/摘要，body 层要等抓取后才可用（B3 接入）。
3. **`uncertain` 的下游处置**：目前 search 层保留 uncertain 页面并带标记，具体“是否进入证据分析”由 B3 决定。
4. **已知误判**：Q3/Q6 中远程桌面产品页（ToDesk）仍被判 `accept`——它确实包含“远程/办公/手机”等词，词面无法区分“远程办公”与“远程桌面”；B3 的主题相关性/问题相关性两层会再收紧，本轮不靠域名黑名单解决。
5. **浏览器回归**：未跑 stage37/stage35（本轮无 UI 改动）。

## B3 内容完整度、来源类型与主题相关性分离

### 1. 修改文件

| 文件 | 改动 | 影响 |
| --- | --- | --- |
| `agent-core/exploration/source-insight.js` | 新增内容形态分类（11 类）、证据资格判定、`analyzeSource` 汇总 | 新模块，纯函数，不改入参 |
| `agent-core/research/executor.js` | 新增 `applySourceInsight()`；4 处正文返回点打标；分析阶段跳过不合格来源并计数 | 低相关/词典百科/导航首页/只有摘要的来源不再进入证据分析 |
| `agent-core/web/relevance.js` | 泛词覆盖掩码：泛词相邻处跨界的 bigram（“官方文档”里的“方文”）不再算主题词 | 修掉“真实官方页面被判不相关”的误判 |
| `js/knowledge-workspace.js` | 来源折叠行显示内容形态中文标签与“未进入证据分析：<原因>” | 历史任务缺字段时不显示，不补造 |
| `tests/browser/mock-agent-core.js` | Mock 报告新增内容形态/资格字段与被跳过来源 | 覆盖 UI 断言 |
| `tests/browser/stage37.js` | 新增 4 条断言 + 截图 `37-workspace-source-kind.png` | 浏览器回归 8/8 |
| `agent-core/test/test-source-insight.js` | 新增 14 条测试 | 14/14 |
| `agent-core/test/test-relevance.js` | 新增 1 条（泛词跨界 bigram） | 16/16 |

### 2. 三者的职责边界（本次拆开）

- **内容完整度**：`contentStatus` = `FULL_TEXT` / `PARTIAL_TEXT` / `SUMMARY_ONLY` / `FAILED`，只回答“我们拿到了多少正文”。
- **内容形态**：`contentKind` = 词典 / 百科 / 导航页 / 站点首页 / 官方文档 / 论文 / 商品页 / 视频 / 问答 / 文章 / 未知形态，只回答“这是什么页面”。
- **主题相关性**：`relevance.verdict` = accept / degrade / reject / uncertain，由 B2 五层判定给出。
- **证据资格**：`evidenceEligible` 由以上三者合成（`ok` / `irrelevant` / `relevance_uncertain` / `low_relevance` / `content_kind_*` / `summary_only` / `content_failed` / `too_short`），只回答“能否进入正常证据分析”。

一条 `SUMMARY_ONLY` 的官方公告可以是“相关且可用”，一条 `FULL_TEXT` 的剑桥词典页则是“全文但不相关”——完整度与相关性不再混为一谈。

### 3. 实现要点

- 分类只用标题、路径与正文结构（`/item/` 百科、`/docs` 文档、arXiv/doi 论文、`/watch` 视频、出链密度 > 0.12 判导航）；**没有域名白名单/黑名单**，同一域名不同形态会得到不同结论。
- 首页沿用 A-2 的 `isHomepageUrl` 与 `SUMMARY_ONLY` 处理，分类层再标 `homepage`。
- 正文为空（抓取失败）时保持原行为：仍尝试用摘要分析，只把 `ineligibilityReason` 记为 `content_unavailable`，不因此跳过。
- 跳过只发生在“有正文但资格不合格”时，并写入 `sourceAnalyses[id] = { status: "skipped", reason }`、`sourceStats.degradedSourceCount` 与一条汇总 warning；来源本身仍留在 `task.sources` 里。

### 4. 测试结果

```text
# agent-core
node --test test/test-source-insight.js   → tests 14 / pass 14 / fail 0
node --test test/test-relevance.js        → tests 16 / pass 16 / fail 0
node --test test/test-research-executor.js test/test-source-acquisition.js
                                          → tests 54 / pass 54 / fail 0（接入后）
npm test                                  → 645 主 + 7 knowledge + 4 knowledge-server + 177 KB + 25 learning/agent = 858/858 PASS，EXIT=0
                                         （日志 tests/backend-p1-6-b3-final.log）

# 浏览器（Mock）
node tests/browser/stage37.js             → 8/8 PASS
node tests/browser/stage35.js             → 8/8 PASS
```

### 5. 真实数据只读复核（`agent-core/scripts/p1-6-b3-real-check.mjs`，不发网络请求）

语料：`.data/research-content/` 160 份真实页面（PARTIAL_TEXT 137 / FULL_TEXT 16 / SUMMARY_ONLY 7）。输出 `tests/p1-6-b3-real.json`。

内容形态分布：article 99、forum_answer 22、homepage 14、navigation 8、unknown 6、official_doc 5、paper 4、dictionary 1、video 1。

已知样本判定：

| 页面 | 形态 | 相关性 | 资格 |
| --- | --- | --- | --- |
| 剑桥词典“补充”页（19928 字） | dictionary | reject 3 / no_layer_match | irrelevant |
| `baike.baidu.com` 词条 | encyclopedia | 按主题 | `content_kind_encyclopedia` |
| `nodejs.org/zh-cn` | article（首页已由 A-2 处理为 homepage 分支） | accept/degrade | 进入分析 |
| `apple.com.cn/iphone/` | article | reject（与“AI Agent 架构”无关） | irrelevant |

四组主题情景（同一批 160 页）：

| 主题 | 可作证据 | 降级 | 拒绝 | 不确定 |
| --- | --- | --- | --- | --- |
| AI Agent 的主要技术架构及其局限性 | 4 | 65 | 88 | 3 |
| Node.js 官方文档 | 2 | 11 | 147 | 0 |
| 手机 评测 对比 | 2 | 8 | 147 | 3 |
| 远程办公 效率 | 3 | 4 | 150 | 3 |

说明：这批页面来自多个不同主题，用单一主题去判定时大量页面必然“不相关”，因此这些数字用于验证“能否分层识别”，不是召回率指标；真实研究中的主题与被检索页面是同一条链路，覆盖率需要在 B5 的真实运行里测量。

### 6. 失败案例（本轮发现并修掉）

1. **真实官方页面被判不相关**：`Node.js 官方文档` 查询里“官方/文档”是泛词，但拆出的跨界 bigram「方文」被当成主题词（权重 3），把 `node.js` 的覆盖率稀释到 0.4，导致 `nodejs.org` 页面 `reject/no_layer_match`。修法：给泛词做字符覆盖掩码，跨界 bigram 不计入；新增回归测试。修后该主题 eligible 0 → 2。
2. **`classifyContentKind` 返回字段名不一致**：返回 `{kind, confidence, signals}`，脚本按 `contentKind` 读取得到空值。已按真实字段修正脚本（不改模块签名）。
3. **词典页只靠域名无法识别**：`dictionary.cambridge.org/zhs/词典` 若标题不含“词典”，分类会是 `unknown`——这是“不按域名一刀切”的代价，真实页面标题含“剑桥词典”时分类正确。已在限制中记录。

### 7. 兼容性影响

- 只新增字段：`contentKind/contentKindLabel/contentKindConfidence/relevance/evidenceEligible/ineligibilityReason`；旧任务缺这些字段时 UI 显示“未评估”，分析阶段不跳过（`evidenceEligible` 为 `undefined`）。
- 未改 KB Schema v2、模型路由、DAG、历史任务文件、发布包、API Key。
- 行为收紧：有正文但被判低相关/词典百科/导航首页/只有摘要的来源不再进入正常证据分析，改在来源列表标注原因——这会让部分历史流程的“分析篇数”下降，但下降的是不该当证据的页面。

### 8. 尚未验证（NOT TESTED）

1. **真实搜索 + 真实模型完整研究**：本轮只做离线判定与 Mock UI，未跑真实管线观察“跳过来源”对最终报告覆盖度的影响。
2. **degrade 来源的下游使用**：目前 degrade 保留但进入分析时被判 `low_relevance` → 跳过；是否需要“只用于背景、不用于证据”的中间态，待 B5 真实验证后决定。
3. **学术论文/PDF 页面**：语料中 paper 4 份均为 HTML 摘要页，PDF 正文未测。
4. **摘要与正文不一致的页面**：语料无法构造该情形，标 NOT TESTED。

## B4 检索统计统一（已完成）

### 1. 修改的文件与原因

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `agent-core/research/source-stats.js` | 新增 | 统一 15 个统计字段、旧字段映射、失败/拒绝原因归类 |
| `agent-core/research/executor.js` | 改写统计写入路径 | 初始搜索、自适应轮次、强制 Web 都按事件累加，不再整对象覆盖 |
| `agent-core/research/schema.js` | `sourceStats` 走 `normalizeSourceStats` | 旧任务读回时补齐可推导值，缺失保留 `null` |
| `js/knowledge-workspace.js` | 报告详情新增“检索统计” | 用户可看到搜索次数与三类拒绝/接受去向 |
| `css/knowledge-workspace.css` | `.lks-ws-stats/.lks-ws-stat` | 统计以紧凑胶囊展示，不挤压报告正文 |
| `tests/browser/mock-agent-core.js`、`stage37.js` | Mock 统计 + 9 条断言 | 覆盖 UI 展示与历史缺字段文案 |
| `agent-core/test/test-source-stats.js` | 新增 10 条 | 覆盖统计口径与兼容性 |

### 2. 统一口径

- `initialSearchCount` / `adaptiveSearchCount`：初始检索与自适应轮次分开计数，`totalSearchCount` 恒等于两者之和。
- `zhihuSearchCount` / `webSearchCount`：按实际发起的检索计数（失败也计一次），`successfulSearchCount` / `failedSearchCount` 按返回是否抛错区分。
- `rejectedByRelevance`：被相关性闸门拒绝的结果数；`rejectedByQuota`：因来源配额没位置的结果数；两者分别计数，不合并成“失败”。
- `queryUnavailableCount`：查询不可用（缺口没有可检索问题）次数，单独一列，不计入失败、不计入搜索总数。
- `acceptedSourceCount` / `degradedSourceCount` / `rejectedSourceCount`：来源去向互斥且覆盖全部来源；`content_unavailable`（正文抓不到）不计入任何去向，保持“仍尝试用摘要分析”的原行为。
- 历史任务：旧字段（`searchTotal`/`webSearches`/`zhihuSearches`/`webFailed`）按映射补齐；无法推导的字段保持 `null`，报告展示为“未记录（历史任务不做补算）”。

### 3. 测试

- `agent-core/test/test-source-stats.js` **10/10 PASS**（空统计、初始/自适应分离、成功/失败推导、查询不可用单列、三类去向、原因映射、旧任务补齐、真实执行写入、去向互斥、失败不重复计数）。
- 相关后端套件 **50/50 PASS**（`test-research-executor`、`test-source-acquisition`、`test-source-stats`）；`test-source-acquisition.js` 旧字段断言改为新字段名，并新增 `totalSearchCount === initialSearchCount + adaptiveSearchCount`。
- 全后端 **868/868 PASS**（`tests/backend-p1-6-b4.log`，5 个测试组 fail 均为 0）。
- 浏览器 `stage37` **8/8**、`stage35` **8/8**；截图 `37-workspace-search-stats.png`。

### 4. 真实数据只读复核

`agent-core/scripts/p1-6-b4-legacy-check.mjs`（只读，不写回任务文件，输出 `tests/p1-6-b4-legacy.json`）：

- 55 个历史任务：15 个带旧格式 `sourceStats`、40 个完全没有统计。
- 15 个旧格式任务全部可推导 `totalSearchCount`；例如 `research_10ff5f72…` → 总 9（Web 4 / 知乎 5 / 失败 4），`research_38dc2bce…` → 总 6（Web 1 / 知乎 5 / 失败 0）。
- 无法从旧数据推导的 7 项（初始/自适应拆分、相关性拒绝、查询不可用、三类去向）保持 `null`，UI 显示“未记录”，没有回填成 0。
- 40 个无统计任务在 UI 显示“该任务没有检索统计记录（历史任务不做补算）”。

### 5. 失败案例

1. **`searchTotal` 断言先失败**：旧测试断言旧字段名，统一后 `undefined >= 1` 为 false；改为新字段名，并新增“总数=初始+自适应”的不变量断言。
2. **配额拦截重复计数**：轮次里同时读 `metrics.rejectedByQuota` 与 `record.rejectedByQuota`，导致同一批被拦结果计两次；改为轮内增量 `roundMetrics.rejectedByQuota - quotaBefore`。
3. **中文检索失败被吞成“没搜到”**：`runZhihu` 抛错时没有落盘 attempt；改为先记录失败尝试、累计统计并保存，再抛出。
4. **UI 统计胶囊被拉伸成大方块**：`grid` + `align-items: baseline` 让每格撑高；改为 `flex-wrap` + `inline-flex`，保持一行多枚的紧凑样式。

### 6. 兼容性

- 只新增字段与展示，未改 KB Schema v2、模型路由、DAG、历史任务、发布包。
- 旧任务读取时按需推导，不写回；`task.sourceStats` 仍需通过 `normalizeSourceStats` 才保证 15 字段齐全。
- `content_unavailable` 行为不变：正文抓不到仍进入分析，只是标记原因。

### 7. 尚未验证（NOT TESTED）

1. 真实搜索 + 真实模型完整研究下，统计与“跳过来源”联动的最终报告质量（留待 B5）。
2. 自适应 3 轮全跑满时的统计累计（Mock 只覆盖 2 轮）。
3. 历史任务在浏览器里的人工核对（本轮只做脚本只读复核）。

## 后续步骤（未开始）

- B5：真实搜索 + 真实模型验证，三份文档与最终回归。

## B5 真实研究验证与收尾修复（已完成）

### 改动
- `agent-core/research/executor.js`
  - `addSources` 的 provider 上限改为按该 provider 自身来源数计算（此前用总数，Web 先入库会把知乎整体挡掉）。
  - `applySourceInsight` 在四个正文返回点写入 `contentKind/relevance/evidenceEligible/ineligibilityReason`。
  - `executeAnalysis` 对同一来源只分析一次、只计一次去向；不合格来源写 `status:"skipped"` 并计入 `degradedSourceCount`。
- `agent-core/research/schema.js`：`normalizeSourceItem` 补齐 `pageKind/contentKind/contentKindLabel/contentKindConfidence/relevance/evidenceEligible/ineligibilityReason/contentUnavailable`。
- `agent-core/web/relevance.js`
  - `layerHits`：命中 ≥2 词且权重合计 ≥4 即可（长问句下覆盖率不可单独作准）。
  - `scoreOf`：强词命中给 55 分下限。
  - `buildQueryTokens`：拉丁复合名（`Node.js`/`vue-router`）拆出组成词，权重 1.5。
- `agent-core/web/search.js`：`bingSearch` 导出供真实校准脚本调用。
- 测试：`test-source-acquisition.js` 增至 19 条（含“Web 先入库时知乎仍能用自己的槽位”），`test-relevance.js` 16 条、`test-source-insight.js` 16 条、`test-source-stats.js` 10 条。

### 真实结果
- `nodejs.org/zh-cn` 由 `reject 7` 变 `accept 55`；占位查询仍 0 命中。
- 真实案例一（Node.js 24）：5 来源（Web 3 首页 + 知乎 2），引用 0/4 verified。
- 真实案例二（AI Agent 架构）：3 来源（全知乎），Web 6 次失败，引用 0/3 verified。

### 结论
结构性问题（配额、顺序、参数、首页、误杀、重复计数、统计口径）已修复并可复现验证；真实可逐字引用证据仍不足，根因是来源正文本身是改写摘要或首页导航，需在后续阶段做深链发现与原件解析。详见 `docs/STAGE40_P1_6_B_FINAL_REPORT.md` 与 `docs/STAGE40_P1_6_B_TEST_REPORT.md`。

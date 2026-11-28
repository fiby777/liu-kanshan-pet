# 阶段四十 P1.5-A：真实来源获取测试报告

版本：0.40.0-dev
日期：2026-11-27
范围：P1.5 第二阶段 A（Web 一手来源能否稳定进入研究流程）。Mock 与真实分别标注；不改 KB Schema、模型路由、历史任务文件，不重建 0.40 包。

> 命名说明：本专项是「P1.5 真实研究质量」，与阶段四十 P1-5「知识图谱增强」不同。为避免覆盖既有 `STAGE40_P1_5_TEST_REPORT.md` / `STAGE40_P1_5_REPORT.md`（知识图谱），本专项测试与最终报告使用 `STAGE40_P1_5_QUALITY_*` 前缀。

## 1. 汇总

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| 新增 `test-source-acquisition.js` | **13/13 PASS** | 配额预留、Web 标记、配额拒绝计数、Web 优先、Web 失败回退、`limit` 参数、同 URL 去重、可观测性、轮次重试、检索词整形 |
| 全后端 `npm test` | **791/791 PASS** | 585 主 + 7 knowledge + 4 knowledge-server + 170 KB + 25 learning/agent，`tests/backend-a-final.log`，EXIT=0 |
| 浏览器 `stage37` / `stage35` | **8/8 / 8/8 PASS** | Mock 路径，确认工作台与知识空间无回归 |
| 真实获取（3 主题） | **Web 进入 3/3** | 技术、争议、产品均出现 ≥1 条 Web 来源；产品案例出现官方一手页面 |
| 真实一手来源 | **PARTIAL** | 产品案例 `apple.com` 官方页 FULL_TEXT；技术/争议仍为门户/聚合页 |

## 2. 根因回顾（审计结论）

审计见 `docs/STAGE40_P1_5_AUDIT_REPORT.md`，主因是 **executor 未采用 Web 结果**，而不是搜索或解析失败：

- 单一全局限额先被知乎占满（三例真实来源数恰等于 `sourceLimit`）；
- 满额 `break` 静默丢弃，无法区分“没搜到”与“没位置”；
- Web 检索是全局一次性判断，试过就不再试；
- `web_search` 传了 `count`，而 `web/search.js` 读 `limit`，参数被忽略。

## 3. 实现（最小修复）

| 文件 | 改动 |
| --- | --- |
| `agent-core/research/executor.js` | `reserveWebSlots()`（自适应且 `limit≥4` 时为 Web 预留 `min(2, floor(limit/3))`）；`sourceLimitOf()`；`addSources(..., provider, metrics)` 按 provider 限额并在超限时计数 `rejectedByQuota`；`executeSearch` 重写为 web-first / zhihu-first / after-zhihu 三种顺序，Web 用 `limit`，失败记 warning；恢复暂停/取消检查；新增 `shapeAdaptiveQuery()` |
| `agent-core/research/schema.js` | `normalizeResearchTask` 保留 `searchAttempts[]`（provider/query/returned/added/failed/error/reason，≤50）与 `sourceStats`（7 项计数） |
| `agent-core/exploration/gaps.js` | 新增 `cutAtBoundary()`：长主题按词边界截断，避免出现 `iPhone 16 与华为 Mate 70 的官` 这类半个词的检索词 |
| `agent-core/test/test-source-acquisition.js` | 新增 13 条测试并注册进 `package.json` |
| `agent-core/test/test-p0-research-timeout.js` | 取消用例改为“第一次单篇分析返回后取消”，与来源顺序无关（Web 优先后分析顺序改变），断言意图不变 |

不改：KB Schema、模型路由、Runtime/DAG/Tool Registry、历史任务文件、`web/search.js` 的相关性闸门。

## 4. 单元与回归测试

```bash
cd agent-core && node --test test/test-source-acquisition.js
cd agent-core && npm test
```

- 新增 13/13：自适应预留（知乎 ≤4、Web ≥1）、Web 标记与正文状态、配额拒绝计数、非自适应不预留、Web 优先顺序、混合偏好仍获 Web、Web 失败仍搜知乎并记录、`limit` 生效且无 `count`、`maxSources=3` 上限不变、同 URL 去重、`searchAttempts`/`sourceStats` 回读、初始 Web 失败后轮次内重试入库、缺一手来源时长检索词改用缺口短词。
- 全后端 791/791 PASS（EXIT=0）；`test-research-executor` 23/23、`test-adaptive-v2` 27/27。
- 浏览器：`stage37` 8/8、`stage35` 8/8。

## 5. 真实获取验证（真实知乎 + 真实 Web + 真实 GLM）

统一记录字段：搜索查询、结果数、新增、配额拒绝、Web 搜索/失败、正文状态与长度、FULL/PARTIAL、实际进入主分析数。原始数据：`tests/p1-5-a-tech.json`、`p1-5-a-debate.json`、`p1-5-a-product.json`、`p1-5-a-tech2.json`。

### 5.1 技术主题 `AI Agent 的主要技术架构及其局限性`（maxSources 5，461s）

任务 `research_a8283b22d6a14c249fdbf791`，completed/partial。

| 来源 | provider | 类型 | 正文 |
| --- | --- | --- | --- |
| zhuanlan.zhihu.com ×4 | zhihu | community | PARTIAL_TEXT 1014/1098/1102/1153 字 |
| ai-bot.cn | web | commercial | FULL_TEXT 29998 字 |

- `searchTotal 7 / rawResults 17 / addedSources 5 / rejectedByQuota 6 / webSearches 2 / webFailed 1`。
- 分析 4/5 完成，1 条 `当前没有可用模型`；自适应 1 轮 `no_new_value`；V3 52（low）。
- 引用 5 条 0 verified、5 `missing_excerpt`（B 专项范围）。

### 5.2 争议主题 `AI 会取代人类工作，还是创造新的工作机会？`（maxSources 5，632s）

任务 `research_56e86ee361324ca0a3827186`，completed/partial。

| 来源 | provider | 类型 | 正文 |
| --- | --- | --- | --- |
| zhihu.com / zhuanlan.zhihu.com ×4 | zhihu | user_experience×3、community×1 | PARTIAL_TEXT 869/1038/612/1057 字 |
| ai.baidu.com | web | unknown | FULL_TEXT 10713 字 |

- `searchTotal 17 / rawResults 43 / addedSources 5 / rejectedByQuota 18 / webSearches 3 / webFailed 2`。
- 分析 5/5 完成；1 轮 `no_new_value`；V3 56（moderate）。
- 引用 5 条 0 verified，原因变为 `missing_source`（来源映射问题，B 专项范围）。

### 5.3 产品主题 `比较 iPhone 16 与华为 Mate 70 的官方参数、独立评测与用户体验差异`（maxSources 6，406s）

任务 `research_dcf23dabe41c47ac9a969de5`，completed/partial。

| 来源 | provider | 类型 | 正文 |
| --- | --- | --- | --- |
| apple.com.cn/iphone/ | web | unknown | FULL_TEXT 11763 字（分析失败） |
| apple.com/iphone/ | web | **official** | FULL_TEXT 29999 字 |
| baike.baidu.com | web | unknown | SUMMARY_ONLY 73 字 |
| zhihu.com 回答 | zhihu | user_experience | PARTIAL_TEXT 622 字 |

- `searchTotal 3 / rawResults 9 / addedSources 4 / rejectedByQuota 4 / webSearches 1 / webFailed 0`。
- Web 优先顺序生效：3 条 Web（含 apple.com 官方页）+ 1 条知乎；分析 3/4 完成；V3 64（moderate）。
- 本轮即“一手来源成功进入主分析”的真实样本（`apple.com` 判为 official 且被 60k 正文截断标记为未截断的 29999 字）。

### 5.4 检索词整形复跑（技术主题，607s）

任务 `research_3a4612a69a4e422193f2722c`：4 来源（3 知乎 + 1 Web `ai.baidu.com`）。整形仅在**自适应轮次**内生效；初始检索仍使用整句问题，Bing 返回门户首页，因此一手来源未改善。

## 6. A/B 对比（与 P1 第七阶段三例真实数据）

| 主题 | A 之前 | A 之后 | 变化 |
| --- | --- | --- | --- |
| 技术 | zhihu 4 + web 1 | zhihu 4 + web 1 | Web 数量不变；新增配额拒绝计数 6 |
| 争议 | zhihu 5 + web 0 | zhihu 4 + web 1 | **Web 首次进入** |
| 产品 | zhihu 4 + web 2 | web 3（含 official）+ zhihu 1 | Web 优先，**官方一手页进入** |

- 配额拒绝不再静默：三例分别记录 6/18/4 条被配额拒绝的结果。
- Web 搜索失败可见：`webFailed` 1/2/0，warning 保留原因。

## 7. 判定

| 项 | 结论 |
| --- | --- |
| A1 配额预留 | **PASS**（知乎不再独占全部来源槽位） |
| A2 Web 优先/每步判断 | **PASS**（产品案例 3 Web、官方页进入） |
| A3 轮次内 Web 补救 | **PASS**（单测覆盖；真实轮次受配额限制仍可能 0 新增） |
| A4 `count`→`limit` | **PASS**（单测断言无 `count`） |
| A5 可观测性 | **PASS**（`searchAttempts`/`sourceStats` 真实落盘） |
| A6 单测 | **PASS**（13/13） |
| A7 三主题真实获取 | **PARTIAL**：Web 进入 3/3；一手来源仅产品主题达成 |

**A 整体判定：PARTIAL（结构性缺陷已修复，一手来源稳定性未达成）。**

## 8. A-2 修复（初始检索整形 / 轮次槽位 / 首页识别）

三项提案已按最小改动实施，Schema、模型链、历史任务文件、证据验证规则均未改动。

### 8.1 改动

| 项 | 文件 | 改动 |
| --- | --- | --- |
| 轮次槽位 | `agent-core/research/executor.js` | `reserveWebSlots(limit)` 由 `min(2, floor(limit/3))` 改为 `min(2, max(1, floor(limit/2)))`，`maxSources≥4` 时给 Web 预留至少 1 个槽位（limit 5/6 预留 2） |
| 查询整形 | `agent-core/research/executor.js` | 新增导出 `shapeInitialWebQuery(query, task)`：Web 检索不再使用长问句，`length>24` 时改为 `主题 + 官方 文档`（academic 为 `主题 + 论文 原文`），主题取 `topicOf()` |
| 短词来源 | `agent-core/exploration/gaps.js` | `topicOf` 改为导出，供执行器复用，避免重复实现 |
| 首页识别 | `agent-core/research/executor.js` | 新增导出 `isHomepageUrl()`；Web 来源若为站点首页（`/`、`/index.html` 等），正文改用摘要并记 `SUMMARY_ONLY`、`textScope:"homepage"`、`pageKind:"homepage"`，追加警告「部分 Web 来源指向站点首页，已按摘要处理，不作为全文证据。」 |
| 升级守卫 | `agent-core/research/executor.js` | `existing.pageKind === "homepage"` 的来源不再被后续检索结果“升级”为 `FULL_TEXT`（轮次搜索会带 `FULL_TEXT` 标记） |

### 8.2 测试

- `agent-core/test/test-source-acquisition.js` 追加 4 条，共 **17/17 PASS**：轮次预留两份槽位、技术类型长问句整形、类型缺失但缺口偏好 Web 时同样整形、站点首页按摘要处理（含 `pageKind`、`contentStatus`、`textScope`、正文 < 200 字、警告文案）。
- 全后端 **795/795 PASS**（`tests/backend-a2b.log`，EXIT=0）。
- 浏览器 `stage37` 8/8、`stage35` 8/8 未受影响的既有回归。

### 8.3 真实运行

| 任务 | 主题 | 耗时 | 来源构成 | 关键观察 |
| --- | --- | --- | --- | --- |
| `research_6011e55009f44fb88eb1c2b4`（tech3） | AI Agent 技术架构 | 491s | 3 知乎 PARTIAL_TEXT + 1 Web | Web 命中 `ai.baidu.com` 首页，正文 62 字 `SUMMARY_ONLY`、`textScope=homepage`、警告已写入 —— 首页识别生效 |
| `research_3a2007c179db4f0db1704ca9`（product2） | iPhone 16 vs Mate 70 | 321s | 3 Web + 1 知乎 | Web 优先：`apple.com.cn/iphone/` 11763 字 FULL_TEXT、`apple.com/iphone/` 29999 字 official FULL_TEXT、`baike.baidu.com` 73 字 SUMMARY_ONLY；V3 66 moderate |
| `research_38dc2bce3c1e41119cd191b5` / `research_9bcf8aebfd5f43328a7c3b35` / `research_10ff5f727952461daf95a2ee` / `research_b3109ebac7624ceb86db0e9c` | AI Agent 技术架构 | 427s ×4 | 3 知乎 PARTIAL_TEXT | 检索词整形已生效（attempt 记录为「AI Agent 的主要技术架构及其局限性 官方 文档」），但 4 次 Web 检索全部 `fetch failed`（Bing 不可达），Web 来源 0 |

**整形是否生效的可核对证据**：`tests/p1-5-a-tech5.json`、`tests/p1-5-a-tech6.json`、`tests/p1-5-a-tech7.json` 的 `searchAttempts` 中，`provider:"web"` 的 `query` 已由 40 字长问句变为 25 字「主题 + 官方 文档」。

### 8.4 判定

| 项 | 结果 |
| --- | --- |
| A-2.1 轮次预留槽位 | **PASS**（单测 + 真实 product2 出现 3 条 Web 来源） |
| A-2.2 初始检索整形 | **PASS**（代码与单测；真实 attempt 记录已整形） |
| A-2.3 首页识别 | **PASS**（真实 tech3 首页按摘要处理并告警） |
| A-2.4 检索可用性 | **PASS（修复后）**：两字母词相关性 + 浏览器 UA；tech8 Web 2/2 成功、含 official 全文 |
| 一手来源真实稳定性 | **PARTIAL**：product2 拿到 official 全文；tech 系列 4 次复跑因 Bing `fetch failed` 未拿到 Web 来源 |

### 8.5 A-2 期间发现的检索缺陷（已修）

复跑 tech5/tech6/tech7 时 Web 检索连续 4/4 `fetch failed`，定位到三个叠加问题，均属代码缺陷而非“Bing 不可用”：

| 问题 | 事实 | 修复 |
| --- | --- | --- |
| 相关性闸门丢弃两字母技术词 | `agent-core/web/search.js` 的 `queryTokens` 只收 `[a-z][a-z0-9.+#-]{2,}`（≥3 字符），`AI` 被整类丢弃；Bing 对「AI Agent 官方 文档」返回的 9 条结果全部被 `isRelevant` 判为不相关 → 抛 `WEB_NO_RELEVANT` | 允许两字母词（`{1,}`），保留停用词表 |
| 搜索页 UA 被 Bing 拒绝 | `agent-core/web/fetch.js` 固定 `Mozilla/5.0 (compatible; LiuKanshan/1.0; +local)`，Bing 返回 302 或长时间不响应 | `fetchPublicPage` 新增 `userAgent` 选项；Bing 检索传浏览器 UA；同时允许 `application/xml`、`application/rss+xml` 文本类型 |
| 真实错误被 DuckDuckGo 回退掩盖 | Bing 抛 `WEB_NO_RELEVANT` 后回退 DDG，DDG 连接 10s 超时，最终抛出的 `fetch failed` 与 Bing 无关，排障被误导 | 保留回退，但新增 `LKS_SEARCH_DEBUG=1` 日志（provider + code + message），不改变对外错误语义 |

修复后单次检索：`bing_html` 649ms / 260ms 返回 3 条，`ai-bot.cn`、`ibm.com` 等正常入库。

### 8.6 修复后的真实验证（tech8）

| 项 | 结果 |
| --- | --- |
| 任务 | `research_c7309865e840431a9710ac46`，687s，completed/partial |
| 来源 | 3 知乎 `community` PARTIAL_TEXT（1014/1098/1102 字）+ 2 Web |
| Web 来源 | `ai-bot.cn` 首页 SUMMARY_ONLY 69 字（首页规则生效）；**`ibm.com/think/topics/artificial-intelligence` official FULL_TEXT 29928 字** |
| 检索词 | Web attempt 为「AI Agent 的主要技术架构及其局限性 官方 文档」（整形生效） |
| 统计 | searchTotal 6、raw 18、added 5、rejectedByQuota 5、webSearches 1、webFailed 0 |
| 质量 | V3 52 low；引用 5 checked / 0 verified / 5 excerpt_mismatch（知乎摘要与报告改写不一致，P0-1 正确降级） |

**技术主题首次拿到 official 一手来源全文**，A-2 三项验收均达成。

**外部依赖说明（不计为代码缺陷）**：同一时段 `webSearch` 直连存在明显波峰——`curl` 与 Node 直连 `bing.com` 可 1s 内返回 200/107KB，而检索路径在多个时段连续 11.2s 后 `fetch failed`，随后又恢复（单次 285–613ms 成功）。属 Bing 侧限流/网络抖动，记录于 NOT TESTED，不做自动重试掩盖。

## 9. 残余缺陷与后续提案（A-2 后）

1. **初始检索仍用整句问题**：`executeSearch` 的 Web 查询直接取 `step.searchQuery`（常 30–60 字），Bing 返回门户/聚合页（`ai-bot.cn`、`ai.baidu.com`）。整形目前只作用于自适应轮次。
   - 最小修复：初始化阶段当研究类型要求一手来源（technology/product/academic）且查询长度 > 24 时，使用 `主题 + 官方 文档` 检索词。
2. **配额仍偏紧**：`rejectedByQuota` 6/18/4 说明大量相关结果被丢弃；轮次内弥补因此常 0 新增。
   - 最小修复：自适应轮次的 Web 检索使用“预留槽位”而非总上限（当前被总上限拦住）。
3. **Web 正文可能是站点首页**：`ai.baidu.com`、`ai-bot.cn` 首页被判 FULL_TEXT；建议加“首页/目录页”识别，避免把导航页当正文。

以上均未实施，避免超出 A 阶段范围。

## 10. B 阶段：证据覆盖与引用可追溯

### 10.1 改动

| 项 | 文件 | 改动 |
| --- | --- | --- |
| B1 可逐字引用白名单 | `agent-core/knowledge/research-report.js` | 新增 `quotablePassages(evidence)`，只列 `status==="verified"` 且摘录非空的证据（最多 12 条，`[evidenceId] 来源 sourceId｜摘录`），无可用摘录时明确输出“references 的 excerpt 必须留空” |
| B2 复用同来源已验证摘录 | `agent-core/research/evidence-verify.js` | `unifyReportEvidence` 在建索引后按来源建立 verified 摘录表；引用摘录为空且同来源存在已验证摘录时填入，标 `excerptOrigin:"verified_evidence"`、`excerptEvidenceId`，`checks.excerpt_borrowed++`，随后仍按原算法逐字校验；不跨来源、不无证据补写 |
| B3 覆盖指标 | `agent-core/research/evidence-coverage.js`（新增） | `summarizeEvidenceCoverage({task,report})` 输出 10 指标：viewpointCount/argumentCount/evidenceCount/verifiedCount/mismatchCount/missingExcerptCount/unsupportedConclusionCount/partialTextSourceCount/fullTextSourceCount/conclusionTraceabilityStatus；缺数据返回 `null` 或 `unavailable`，不用 0 冒充；`compareEvidenceCoverage` 只给数值差 |
| B4 测试 | `agent-core/test/test-evidence-coverage.js`（新增） | 12 条：指标齐备、观点/论据计数、证据与 verified 计数、无校验状态回退 citationChecks、mismatch 按 countered、无 traceability 回退 excerpt_mismatch、unsupported 只统计 unverifiable、全文/部分正文计数、追溯状态三态、空输入、不改入参、差值为 null；已注册进 `agent-core/package.json` |

### 10.2 测试

- `test-evidence-verify.js` **17/17**（原“空摘录保持 missing_excerpt”用例改写为“复用同来源已验证摘录并重新校验”，新增“没有同来源已验证摘录时仍为 missing_excerpt”）。
- `test-evidence-coverage.js` **12/12**。
- 全后端 `npm test` → **809/809 PASS**（`tests/backend-b.log`，EXIT=0）。
- 浏览器 `stage37` **8/8**、`stage35` **8/8**。

### 10.3 只读重放（B5）

脚本 `agent-core/scripts/p1-5-b-replay.mjs`，读取 `.data/research-tasks` 中的历史任务、使用线上正文库重算，**不写回任何任务文件**（`fileUnchanged: true`）。

| 任务 | 引用前 | 引用后 | 借用摘录 | 结论 |
| --- | --- | --- | --- | --- |
| `research_aa792b9471b04bd9b4375fc5` | 6 checked / 0 verified / 6 missing_excerpt | 6 checked / **3 verified** / 3 missing_excerpt，`excerpt_borrowed: 3` | 3 | 有已验证摘录的引用被正确补齐并逐字复核；另外 3 条仍为 missing_excerpt，未被放宽 |
| `research_38dc2bce3c1e41119cd191b5` | 4 checked / 4 verified | 4 checked / 4 verified | 0 | 已全部可核验，无变化 |

覆盖指标示例（aa792）：`evidenceCount 6 / verifiedCount 3 / missingExcerptCount 3 / partialTextSourceCount 6 / fullTextSourceCount 0 / conclusionTraceabilityStatus unavailable`（该任务无 traceability 字段，如实标 unavailable）。

## 11. NOT TESTED

- 真实 Bing 不稳定（`fetch failed` 1–2 次/轮）下的自动重试策略未做专项。
- 真实一手来源成功率的大样本统计（仅 3 主题 + 1 次复跑）。
- 取消/预算/超时在新的 `executeSearch` 顺序下的真实回归（仅单测覆盖暂停语义）。
- 发布包未重建（0.40 仍为 dev）。
## 12. C 阶段：自适应正向收益与配额阻断

### 12.1 改动

| 文件 | 改动 |
| --- | --- |
| `agent-core/exploration/adaptive.js` | `STOP_REASONS` 新增 `source_quota_exhausted`；`decideAfterRound` 新增 `quotaBlocked` 入参，在 `no_new_value` 之前判定；新增导出 `judgePositiveEffect(round)` 按任务书六条判据输出 `{positive, unmet}`（`no_search` / `no_new_source_or_evidence` / `no_clear_increment` / `no_gap_resolved` / `source_quality_dropped` / `duplicate_only`） |
| `agent-core/research/executor.js` | 轮末计算 `quotaBlocked = rejectedByQuota > 0 && newSources === 0 && newEvidence === 0` 并传入决策；记录 `record.quotaBlocked`、`record.searchCount`、`record.effect`，随 `adaptiveRounds` 落盘 |
| `js/knowledge-workspace.js` | `stopReasonLabel` 增加“来源配额耗尽”；新增 `EFFECT_UNMET_LABEL`；轮次行显示“增量：正向（六条判据全部满足）”或“增量：未满足 …”，配额阻断时显示“配额：有相关结果被来源上限拦下” |
| `tests/browser/mock-agent-core.js` | 两轮 Mock 分别带 `effect`（正向）与 `quotaBlocked + effect.unmet` |
| `tests/browser/stage37.js` | 新增三条断言：正向判定、未满足项文案、配额阻断文案 |

### 12.2 测试

- 新增 `agent-core/test/test-adaptive-effect.js` **8/8 PASS**：六条全满足判正向、`no_search`、只有重复来源、缺口未改善、来源质量下降、配额优先于 `no_new_value`、无配额仍 `no_new_value`、预算优先于配额。
- 已注册进 `agent-core/package.json`（紧随 `test/test-adaptive-v2.js`）。
- 全后端 **817/817 PASS**（`tests/backend-c.log`，EXIT=0）。
- 浏览器 `stage37` **8/8**、`stage35` **8/8**。

### 12.3 三类真实缺口任务

脚本 `agent-core/scripts/p1-5-c-real.mjs <label> "@<goal 文件>" 5`（目标经 UTF-8 文件传入，避免 Windows 命令行编码问题），全部为真实知乎 + 真实 Web + 真实 GLM，结果落在 `tests/p1-5-c-<label>.json`。

| 场景 | 任务 | 分类 | 来源（类型 / 内容状态） | 搜索统计 | 缺口 | 轮次增量 | 停止原因 | 质量 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 缺一手资料 | `research_959711b8673d43b6b5177232`（185s） | topic | 5：`nodejs.org/zh-cn` documentation FULL 3474；`node.org.cn` / `nodejs.cn` / `baike.baidu.com` SUMMARY_ONLY 78/91/94；`dictionary.cambridge.org` unknown FULL 20438 | 15 次（知乎 14、Web 1），新增 3，被配额拦截 42 | 9：single_source×7、missing_counterargument、incomplete_coverage | 新增来源 2、独立 2、新证据 0、消解缺口 0、质量 38→20（−18） | `marginal_benefit_low` | V2 20 / V3 null |
| 缺反方观点 | `research_6a1796d2bdad4fc3a5f4f542`（316s） | topic | 5：知乎 community PARTIAL 1028/937/1040；`todesk.com`、`sunlogin.oray.com` unknown SUMMARY_ONLY 63/61 | 4 次（任务级 `sourceStats`：知乎 3、Web 1、失败 0；轮次级：知乎 1、Web 2、失败 1），新增 0，被配额拦截 3 | 16：single_source×12、missing_counterargument、missing_primary_source、incomplete_coverage、insufficient_context | 新增来源 0、新证据 0、消解缺口 0、质量 65→65 | **`source_quota_exhausted`**，`quotaBlocked=true` | V2 65 |
| 新搜索无价值 | `research_3e52b02388a949df9ace6f7c`（150s） | topic | 3：`python.org` unknown SUMMARY_ONLY 123（首页识别生效）；`python.org/getit/` FULL 27928；`runoob.com` FULL 7091 | 15 次（知乎 14、Web 1），新增 3，被配额拦截 42 | 10：single_source×7、missing_counterargument、missing_primary_source、incomplete_coverage | 新增来源 0、新证据 0、消解缺口 0、质量 43→43 | **`source_quota_exhausted`**，`quotaBlocked=true` | V2 43 |

判定要点：

- `judgePositiveEffect` 在三个真实任务中全部输出 `positive: false`，`unmet` 与账本一致（缺一手/缺反方两例为 `no_new_source_or_evidence` + `no_clear_increment` + `no_gap_resolved`，缺一手例为 `no_gap_resolved`）；没有把“没有提升”写成“提升”。
- 新增的 `source_quota_exhausted` 在两类任务里被真实触发：**有相关结果但被来源上限拦下**（`rejectedByQuota` 3 / 42）与“搜不到”被正确区分，不再一律报 `no_new_value`。
- 缺一手资料例虽检出了 `documentation` 来源（`nodejs.org/zh-cn` FULL_TEXT 3474），但该例分类为 `topic`，未产生 `missing_source` 缺口；同时知乎侧 14 次搜索 0 命中，把无关的剑桥词典页面当作 FULL_TEXT 收下，直接导致质量从 38 掉到 20。这是**真实的检索质量问题**（相关性闸门对中文长词仍偏松），本轮未放宽也未掩盖。
- 缺反方例的 `missing_counterargument` 被检出，但 Web 侧只拿到两款远程桌面产品的首页摘要（与“生产力证据”无关），没有真实反方来源，因此缺口未消解，也没有伪造反方观点。

### 12.4 C 阶段判定

| 项 | 结果 | 依据 |
| --- | --- | --- |
| C1 配额停止原因 | PASS | 单测 8/8；两例真实任务 `source_quota_exhausted` 且 `quotaBlocked=true` |
| C2 正向收益判定 | PASS | 六条判据逐条单测；三例真实任务均 `positive:false`，`unmet` 可解释 |
| C3 三类真实缺口任务 | PARTIAL | 任务均真实完成并落盘；缺一手/缺反方/无价值的**正向样本仍未出现**，且暴露中文相关性闸门偏松 |
| UI 展示 | PASS | 轮次行显示增量判定与配额阻断；`stage37` 8/8 |
| 回归 | PASS | 全后端 817/817；`stage37` 8/8、`stage35` 8/8 |

结论：C 阶段的“如实记录”能力已具备，**“自适应带来正向提升”仍然没有被真实数据证明**——这与任务书的预期一致，不以放宽标准换取 PASS。

### 12.5 UI 布局修正

轮次行原来复用 `.lks-ws-evidence-row`（横向 flex），信息一多就被挤成竖排窄列；已改为独立类 `.lks-ws-round`（`flex-direction: column`，每段一行），并补 `css/knowledge-workspace.css` 样式。修正后 `stage37` 8/8，截图 `tests/browser/shots/37-workspace-rounds-p1-4.png` 显示“第 1 轮 / 第 2 轮”逐段可读。

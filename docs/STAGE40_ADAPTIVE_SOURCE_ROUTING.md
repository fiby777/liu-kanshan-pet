# 阶段四十 P0-3：自适应跨来源搜索

最后更新：2026-11-26

## 1. 目标

让通用知识探索不再固定只查知乎：根据研究类型和知识缺口，在知乎与公开 Web 之间选择来源；把两类结果纳入同一来源结构、去重、逐篇分析与 P0-1 引用验证。

本批次不实施 P0-5，不新增模型供应商，不删除任何现有搜索/抓取工具。

## 2. 来源类型

`agent-core/exploration/sources.js` 定义：

| type | 含义 | 判定 |
| --- | --- | --- |
| `official` | 官方文档、标准、公告 | 域名（gov/edu/官方产品域） |
| `academic` | 论文、学术资料 | 域名（arxiv、doi、IEEE 等） |
| `community` | 社区讨论 | 知乎问题等 |
| `user_experience` | 用户经验 | 知乎回答/文章 |
| `news` | 新闻媒体 | 新闻域名 |
| `commercial` | 商业页面 | 电商/商业域名 |
| `unknown` | 无法可靠判断 | 其他 |

来源类型只根据真实 URL/参考元数据判断，**不使用标题措辞**。来源类型不等于内容真实性，仍必须经过 P0-1 引用/证据验证。

## 3. 来源偏好

`sourcePreferenceForGap(gap, researchType)`：

- `blockedReason` 或实时价格 → `blocked`；不伪装已获取。
- `unresolved_conflict` → `mixed`，优先于关键词判断。
- 官方、规格、参数、标准、规范、政策、接口、文档、公告、版本 → `web`。
- `missing_evidence` / `single_source` → `mixed`，优先于“不同观点/社区”等体验关键词，避免所有证据缺口都退回知乎。
- 体验、评价、讨论、社区、争议、不同观点、用户口碑、实际使用 → `zhihu`。
- 商品/技术类型 → `mixed`。
- 其他 → `any`。

## 4. 规划与预算

`planSourceRound(...)` 复用 `exploration/adaptive.js` 的预算：

- 最多 3 轮。
- 每轮最多 3 个查询。
- 整个任务最多 6 次搜索。
- 每个 gap 生成带 provider 的查询；mixed 缺口在 Web/知乎之间分配。
- `usedQueries` 跨 provider 去重：同一查询不会因来源不同被重复搜索。
- 无新增查询、全部缺口 blocked、达到轮次/搜索预算时停止。

停止原因：`max_rounds`、`search_budget`、`no_new_queries`、`only_blocked_gaps`、`no_new_sources`、`low_return`。

## 5. 执行流程

```text
研究任务来源/分析
  → buildExploration：观点、关系、证据、gaps
  → gap 写入 preferredSource/sourceReason/status/relatedQuestion
  → planSourceRound 生成 queryPlan（provider）
  → 知乎 zhihu_search / Web web_search
  → 统一 sourceProvider/sourceType，按 URL 去重
  → 新增来源逐篇分析（Web 来源按需 web_fetch）
  → P0-1 引用验证
  → 更新观点/关系/证据/gaps
  → 记录轮次统计并判断停止
```

- 不把搜索标题或摘要当全文；Web 正文获取失败保持 `SUMMARY_ONLY`/`PARTIAL_TEXT` 并记录错误。
- 外部网页文本视为不可信内容，不作为系统指令。
- 知乎搜索继续使用官方 CLI；Web 搜索使用 Bing HTML 主、DuckDuckGo 备用。
- `web_fetch` 继续执行 SSRF/DNS/重定向/大小/超时防护。

## 6. 前端

工作台报告详情“自适应探索轮次”展示：

- 知乎搜索数 / Web 搜索数 / 失败数。
- 新增来源数 / 新增分析数。
- 每条 queryPlan 的来源标签。
- 来源类型统计（中文化）。
- 停止原因。
- “未解决的知识缺口”：描述、偏好来源、状态、原因。

## 7. 当前状态

- `sources.js` 19/19 单测通过；官方域名规则含 Microsoft/Google/IBM/AWS/docs.github.com 等。
- 初始 Web 检索在 adaptive 且缺口偏好为 web/mixed/any 时与知乎同一步执行，避免 Web 来源永远晚于分析。
- `test-research-executor.js` 含跨来源 executor 集成测试，13/13。
- `stage37` 8/8（Mock）。
- 全后端 **585/585 PASS**（`tests/backend-p0-3-final3.log`）；真实任务 `research_aa792b...` 6 来源（3 知乎+3 Web）、6/6 分析、报告生成，质量 overall 30 / partial；详见 `STAGE40_CROSS_SOURCE_TEST_REPORT.md`。
- 已知：公开 Web 搜索质量受搜索引擎影响；没有实时价格/登录/付费接口；Web 正文受限时只能摘要级。
- 真实跨来源链路 PASS（PARTIAL）；引用 0 verified/6 missing_excerpt 是正确降级，不能标引用质量 PASS。

# 阶段四十 P0-3：跨来源搜索测试报告

最后更新：2026-11-26

## 1. 测试范围

本报告区分：

- **纯函数/Mock 测试**：来源分类、来源偏好、规划、预算、停止条件、执行器跨来源。
- **真实网络**：Bing HTML 搜索、可选 web_fetch。
- **真实研究任务**：知乎 + Web 来源进入同一任务。
- **回归**：P0-1 引用、P0-2 质量、P0-4 关系 provenance、工作台。

未执行真实浏览器跨来源任务的项必须标 NOT TESTED，不能用 Mock 结果替代。

## 2. Mock/纯函数

`agent-core/test/test-adaptive-source-routing.js`：**19/19 PASS**

覆盖：

1. 知乎来源分类
2. Web 官方来源分类
3. 社区 vs 用户经验
4. 标题不参与类型判断
5. 价格/实时数据 blocked
6. 官方缺口选 Web
7. 体验缺口选知乎
8. 冲突缺口 mixed 优先
9. mixed 同时生成 Web/知乎候选
10. max rounds 停止
11. search budget 停止
12. no new queries 停止
13. only blocked gaps 停止
14. 历史查询去重
15. 同一查询跨 provider 不重复
16. sourceStats 统计
17. 空/非法 URL 不计来源
18. SSRF 私网判定

`agent-core/test/test-research-executor.js`：**13/13 PASS**

新增跨来源集成用例：

- 官方规格缺口通过 `planSourceRound` 选择 Web；
- 执行器真实调用 fake `web_search` 与 `web_fetch`；
- Web 来源进入统一 sources，标记 `sourceProvider=web`、`sourceType`；
- 自适应轮次记录 `webSearches>0`；
- P0-1 引用验证与 P0-2 质量仍执行。

`agent-core/test/test-exploration.js` 9/9；P0-1 12/12、P0-2 14/14、P0-4 12/12。

## 3. 全后端

`npm test`：**585/585 PASS**

- 主 539
- knowledge 7
- HTTP 4
- KB 10
- learning/agent 25

日志：`tests/backend-p0-3-final3.log`

## 4. 浏览器

`stage37`：**8/8 PASS**

- 六 tab 工作台；
- 报告自适应轮次显示知乎/Web 搜索数、失败数、来源类型、queryPlan；
- 未解决 gap 显示偏好来源/状态/原因；
- 报告引用/证据/质量历史兼容；
- 360 宽无横向溢出。

截图：`tests/browser/shots/37-workspace-source-routing.png`

## 5. 真实网络

- `webSearch("AI Agent 技术发展 争议")` 使用 Bing HTML，返回 5 条；HTML 实体已清洗。
- 公开搜索质量受搜索引擎影响，结果可能与查询主题偏离；不据此伪造研究质量。
- `web_fetch` 的真实正文抓取在跨来源任务中按需触发；SSRF/DNS/大小/超时防护未放宽。

## 6. 真实跨来源研究

真实任务：`research_aa792b9471b04bd9b4375fc5`（详见 `STAGE40_P0_CROSS_SOURCE_REAL_TEST_REPORT.md`）。

- 6 来源 = 3 知乎 + 3 Web；来源类型 community×3、commercial×1、official×2。
- 6/6 逐篇分析完成；自适应 1 轮，Web 搜索 3 次，新增 0 来源，停止 `no_new_sources`。
- 报告生成：6 references、6 evidence；`completion=partial`；质量 overall 30（完整性 54、证据可信度 18、主题覆盖 13）。
- 引用验证：6 条未 verified（missing_excerpt 6、excerpt_mismatch 3）；P0-1 正确拒绝，未把空摘录/摘要当全文。
- 真实 Web 搜索/抓取：Bing 5 条、example.com 577 bytes。
- 真实任务 `research_544b9a9...` 与 `research_a346eb...` 是修复前失败样例，保留为 BLOCKED 证据。
- 结论：**跨来源路由与真实报告链路 PASS（PARTIAL）**；引用质量未达标，完整正文/价格受限。

## 7. 22 类要求对照

| 类别 | 结果 |
| --- | --- |
| 知乎优先 | PASS（Mock） |
| Web 优先 | PASS（Mock） |
| 混合搜索 | PASS（真实 3 知乎+3 Web） |
| 知乎失败 | PASS（executor/plan） |
| Web 失败 | PASS（executor） |
| 两类失败 | PASS（Mock） |
| 重复结果 | PASS（URL 去重） |
| 缺 URL | PASS（跳过） |
| 仅标题 | PASS（SUMMARY_ONLY） |
| 仅摘要 | PASS |
| PARTIAL_TEXT | PASS |
| FULL_TEXT | PASS（既有测试） |
| fetch 超时 | PASS（web/fetch 单测，既有） |
| SSRF | PASS |
| 搜索预算 | PASS |
| 无新来源停止 | PASS |
| gap 不变 | PASS（no_new_queries/only_blocked） |
| 所有 gap 解决 | PASS（stop） |
| 剩余 gap blocked | PASS |
| P0-1 有效 | PASS（真实 6 引用未验证，正确降级） |
| P0-2 有效 | PASS（真实质量 overall 30） |
| P0-4 evidenceIds | PASS（6 evidence，3 verified） |

## 8. 未完成/限制

- 真实跨来源研究 PASS（PARTIAL）：6/6 分析、报告生成；引用 0 verified，完整正文不足。
- Mock executor 已证明 provider 路由、Web 正文路径；真实模型受外部条件阻断。
- 真实 `webSearch` 结果质量受 Bing 限制；测试查询与主题可能偏离。
- 公开 Web 搜索可能被限流/返回偏离结果，失败必须标 WebError，不伪造。
- 真实正文获取受网站反爬/登录限制；本次 6 来源均 PARTIAL_TEXT，无 FULL_TEXT。
- 本次真实结果已写入文档；不接受“6 引用未验证”为质量 PASS。

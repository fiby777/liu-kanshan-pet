# 阶段四十 P0-3：跨来源真实测试报告

最后更新：2026-11-26

## 1. 测试结论

- 适配器真实网络：**PASS**。
- 跨来源初始 Search → 主分析链路：**PASS（真实任务中 3 知乎 + 3 Web 进入 sources）**。
- 完整知乎 + Web 研究及最终报告：**PASS（PARTIAL 报告）**。真实任务完成 6/6 分析并生成报告，但引用摘录缺失、质量为“证据不足”。
- Mock / 纯函数：**PASS**。
- 不能把 Mock executor 结果当作真实跨来源研究 PASS。

## 2. 真实网络冒烟

- `webSearch("AI Agent 技术发展 争议")`：Bing HTML 返回 5 条真实 URL；HTML 实体/“阅读更多”已清洗。
- `fetchPublicPage("https://example.com")`：返回 577 bytes 正文；SSRF/DNS/重定向/大小/超时防护未放宽。
- 真实搜索查询质量仍受搜索引擎影响；不得据结果数量宣称研究质量。

## 3. 真实混合来源任务

任务：`research_aa792b9471b04bd9b4375fc5`（2026-11-26）

- 查询：“AI Agent 技术路线的主要争议与官方技术规格对比”
- 模型：GLM；任务状态 `completed`，`completion=partial`，用时约 7 分钟。
- 来源：6 条 = 3 知乎 + 3 Web。
  - 3 条知乎均为 `community`、`PARTIAL_TEXT`；
  - Web 为 `commercial`×1、`official`×2、`PARTIAL_TEXT`。
- 6/6 逐篇分析成功；自适应探索 1 轮：Web 搜索 3 次、新增 0 来源，停止原因 `no_new_sources`。
- 报告：生成 6 条 references、6 条 evidence；报告标题“AI Agent 技术路线的主要争议与官方技术规格对比：本地综合报告”。
- 质量：`overall=30`、`completeness=54`、`evidenceReliability=18`、`topicCoverage=13`；无完整正文，标 PARTIAL。
- 引用验证：6 条均未 verified（`missing_excerpt=6`；其中 `excerpt_mismatch=3`）；P0-1 正确拒绝空/不匹配摘录。
- 结论：跨来源路由、Web 来源进入分析、6/6 分析、报告生成均真实跑通；报告引用质量仍不足，不能称为完整研究质量 PASS。

补充任务：

- `research_544b9a9...`：6 来源（3 知乎+3 Web），0/6 分析，GLM 长时间无返回后取消；说明修复前模型稳定性限制。
- `research_a346eb...`：6 知乎，3 分析后取消。

## 4. 测试计数

- `test-adaptive-source-routing.js`：19/19 PASS。
- `test-research-executor.js`：13/13 PASS（含跨来源 Web 搜索/抓取）。
- `test-p0-research-timeout.js`：3/3 PASS。
- `stage37`：8/8 PASS（Mock UI）。
- 全后端：**585/585 PASS**（539 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent，`tests/backend-p0-3-final3.log`）。

## 5. 逐项状态

| 项目 | 状态 |
| --- | --- |
| 知乎优先 | PASS（Mock + 真实来源） |
| Web 优先 | PASS（Mock） |
| 混合搜索 | PASS（真实 3 知乎+3 Web 进入来源/分析） |
| 知乎失败 | PASS（Mock） |
| Web 失败 | PASS（Mock） |
| 缺 URL/重复/标题/摘要状态 | PASS（Mock） |
| SSRF/超时/大小 | PASS（单测） |
| 预算/停止原因 | PASS（Mock） |
| P0-1/P0-2/P0-4 回归 | PASS（真实报告引用正确降级） |
| 真实完整跨来源报告 | PASS（PARTIAL；6 引用未验证、质量 30） |

## 6. 遗留

- 真实模型单篇分析仍慢（约每篇 30–60s）；本次 6/6 成功，但失败时应保留 PARTIAL，不伪造。
- 6 条引用均未 verified：Web/知乎正文摘录不足；这是 P0-1 的正确降级，不是引用 PASS。
- 完整 FULL_TEXT 页面（非 PARTIAL）仍 NOT TESTED；价格/付费内容 BLOCKED。
- 未进入 P0-5/P1。

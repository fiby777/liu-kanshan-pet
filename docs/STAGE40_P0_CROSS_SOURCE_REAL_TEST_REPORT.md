# 阶段四十 P0-3：跨来源真实测试报告

最后更新：2026-11-26

## 1. 测试结论

- 适配器真实网络：**PASS**。
- 跨来源初始 Search → 主分析链路：**PASS（真实任务中 3 知乎 + 3 Web 进入 sources）**。
- 完整知乎 + Web 研究及最终报告：**BLOCKED / PARTIAL**（GLM `MODEL_UNAVAILABLE`，未完成 6 篇分析）。
- Mock / 纯函数：**PASS**。
- 不能把 Mock executor 结果当作真实跨来源研究 PASS。

## 2. 真实网络冒烟

- `webSearch("AI Agent 技术发展 争议")`：Bing HTML 返回 5 条真实 URL；HTML 实体/“阅读更多”已清洗。
- `fetchPublicPage("https://example.com")`：返回 577 bytes 正文；SSRF/DNS/重定向/大小/超时防护未放宽。
- 真实搜索查询质量仍受搜索引擎影响；不得据结果数量宣称研究质量。

## 3. 真实混合来源任务

任务：`research_5d47054dd4734d659e3f0ada`

- 查询：“AI Agent 技术路线的主要争议与官方技术规格对比”
- 结果：6 个来源
  - 知乎 3 条，`PARTIAL_TEXT`，类型 `community`（Zhihu 专栏/问题非回答）；
  - Web 3 条：ai-bot.cn、IBM、Google Developers，`SUMMARY_ONLY`。
- 前 3 篇分析完成后，`/models/glm/test` 返回 `MODEL_UNAVAILABLE`（12s timeout），继续无结果，任务被取消。
- 无最终报告；quality/report 为 null。
- 该任务证明 **Web 来源在分析前进入统一来源列表**；未证明完整跨来源报告。

补充任务：

- `research_a346eb...`：6 个知乎来源，3 分析后取消。
- `research_9501...`：3 个知乎来源，0 分析，GLM TIMEOUT。
- 均未产生 Web 自适应轮次或最终报告。

## 4. 测试计数

- `test-adaptive-source-routing.js`：19/19 PASS。
- `test-research-executor.js`：13/13 PASS（含跨来源 Web 搜索/抓取）。
- `test-p0-research-timeout.js`：3/3 PASS。
- `stage37`：8/8 PASS（Mock UI）。
- 全后端：**588/588 PASS**（542 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent，`tests/backend-p0-3-final3.log`）。

## 5. 逐项状态

| 项目 | 状态 |
| --- | --- |
| 知乎优先 | PASS（Mock + 真实来源） |
| Web 优先 | PASS（Mock） |
| 混合搜索 | PASS（真实初始来源 3 知乎+3 Web；完整任务 BLOCKED） |
| 知乎失败 | PASS（Mock） |
| Web 失败 | PASS（Mock） |
| 缺 URL/重复/标题/摘要状态 | PASS（Mock） |
| SSRF/超时/大小 | PASS（单测） |
| 预算/停止原因 | PASS（Mock） |
| P0-1/P0-2/P0-4 回归 | PASS（Mock/历史） |
| 真实完整跨来源报告 | BLOCKED（GLM MODEL_UNAVAILABLE） |

## 6. 遗留

- 模型服务不稳定时，真实研究无法完成；需外部条件恢复后重跑。
- 完整报告、真实 Web 正文证据、真实引用验证仍 NOT TESTED。
- 未进入 P0-5/P1。

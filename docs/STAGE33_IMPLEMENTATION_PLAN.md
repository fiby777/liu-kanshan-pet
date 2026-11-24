# 阶段三十三实施计划

## 模块
- `agent-core/knowledge/schema.js`：观点、比较、共识、争议、证据、报告规范化。
- `agent-core/knowledge/prompts.js`：统一系统边界与 33.1–33.6 JSON 结构。
- `agent-core/knowledge/engine.js`：单篇分析、多篇比较、报告生成；长文分段/预算/partial。
- `agent-core/server.js`：`/knowledge/*` 路由。
- `agent-core/agent/tools.js`：只读知识分析工具。
- `js/knowledge.js`：分析入口/结果视图/保存报告。
- `js/agent-api.js`、`background.js`、`manifest.json`。

## 数据
- 复用 `ZhihuContent`；报告存 `chrome.storage.local` 的 `knowledgeReports`（≤50，默认不存全文）。
- 来源引用保留 `sourceContentId/sourceUrl/author/paragraphIndex/excerpt/sourceMethod`；无法定位 `located:false`。

## 分批
33.1 单篇结构/观点/概念/问题 → 测试。
33.2 观点提取/原文定位 → 测试。
33.3 多回答比较表/差异。
33.4 共识/争议。
33.5 事实/观点/经验/推测/证据状态。
33.6 结构化报告/来源。
33.7 工具/HTTP/UI/报告保存。

## 测试
单元：schema、观点去重、比较、共识/争议、证据、报告、解析失败。
Mock：3 回答同/异/表面冲突、缺失证据、注入内容、长文。
真实：GLM 单篇/多篇（若可用），真实知乎缓存内容。
回归：stage9/20/21/23/26/27/28/30/31/32、后端全量。

## 非目标
自主搜索/自动补资料/多轮研究（阶段三十四）；不新增模型/框架/数据库。

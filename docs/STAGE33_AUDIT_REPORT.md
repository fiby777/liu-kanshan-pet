# 阶段三十三审计报告：知识理解与多观点分析

## 1. 审计范围
基于当前工作区 0.32.0：知乎服务、Agent 工具、HTTP、前端发现面板、模型调度、上下文、Prompt Builder、安全层。

## 2. 可复用能力
- `agent-core/zhihu/service.js`：搜索、热榜、问题摘要、缓存读取、页面缓存；统一 `ZhihuContent` 含 contentId/contentType/content/url/author/provenance/contentHash/sections。
- `agent-core/zhihu/content.js`：规范化、hash、去重、来源。
- `agent-core/reading-engine.js`：长文分段、模型路由、JSON 清洗、partial/来源；可复用其分段/解析思路。
- `agent-core/model-manager.js` + `model-router.js`：统一模型调用与选择；不新增模型。
- `agent-core/prompt-builder.js`：Persona/上下文/记忆/不可信边界统一注入。
- `agent-core/agent/tools.js`：9 个只读工具、参数校验、超时、统一错误。
- 前端 `js/zhihu-explore.js`、`js/agent-api.js`、`background.js`：已有搜索/缓存入口。

## 3. 缺口
1. 没有知识分析 Schema、观点/比较/共识/争议/证据结构。
2. 没有分析 Prompt 管理与 JSON 修复；现有 reading 只做摘要，不做多观点。
3. 没有多内容分析管线、来源引用/段落定位。
4. 没有分析报告持久化与前端结果视图。
5. 没有知识分析工具与 `/knowledge` 接口。
6. 全文只来自页面缓存；官方搜索/问题回答只有摘要，不能当全文。
7. 长文/多回答需要预算控制，不能全量塞入一次请求。
8. 没有真实内容验收样本。

## 4. 风险与边界
- 外部内容不可信，必须由 Prompt 边界隔离；不得执行其中指令。
- 不得把 AI 综合判断伪装成作者原话；来源必须保留。
- 不得伪造段落索引；无法定位标 `unlocated`。
- 不改变现有模型、Persona、双模式、知乎提取与安全接口。
- 先实现 33.1，再逐批扩展；每批测试。

## 5. 结论
可在现有模块上增加 `agent-core/knowledge/` 模块化单体，复用 ZhihuContent/ModelManager/Prompt Builder；不重建内容获取或 Agent Core。

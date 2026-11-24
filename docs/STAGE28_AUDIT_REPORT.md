# 阶段二十八前置审计报告：通用网页理解与高质量摘要

## 1. 审计范围与结论

本阶段在 0.27.0 基础上增量实现，未重建 Agent Core、模型中心、上下文、长期记忆或学习助手。

结论：

- 现有知乎提取、阅读卡片、长文总结、模型调度、上下文/记忆和学习助手均可复用。
- 当前浏览器扩展只对 `www.zhihu.com` / `zhuanlan.zhihu.com` 注入集，普通网页没有桌宠入口。
- 现有长文总结流水线是“分段总结 → 汇总”，已经具备真实失败/部分完成状态，但缺少网页文章结构、分析字段、原文定位、文章问答和阅读资料库。
- 所有模型调用都应继续走 Agent Core；前端不直接调用模型供应商。

## 2. 当前网页提取架构

1. `js/zhihu-content.js`（1722 行）负责知乎类型识别、DOM 适配、标准化和校验。
2. `js/zhihu-reader.js` 是兼容包装，`readCurrentZhihuPage()` 调用上述引擎。
3. `js/content.js` 的页面辅助入口在用户点击后才调用 `READER_API.readCurrentZhihuPage()`；不自动读取。
4. `js/reading.js` 只做 View Model，不访问 DOM/网络。
5. `js/summary.js` 是本地规则摘要；`agent-core/summary/*` 是长文分块总结。
6. `js/agent-api.js` → `background.js` → `127.0.0.1:3210`；前端不接触模型 Key。

知乎专用能力：问题/回答/专栏/想法/视频选择器、话题、作者、发布时间、受限页面判断、选区/区域提取。
可复用能力：统一内容结构、正文块收集、标题层级、列表/引用/代码/表格、章节字符偏移、图片 alt、校验和截断标记。

## 3. 当前技术限制

- Manifest V3 只声明知乎内容脚本；普通网页不会加载桌宠、`content.js` 或页面提取器。
- 没有通用正文候选评分/可读性判断；不能直接对任意站点使用知乎选择器。
- `/summary` 只接收标题、类型、正文、章节；没有摘要模式、分析结构、原文引用、文章问答。
- `/summary` 使用默认模型完成器，没有接入阶段二十六模型调度；长文有分块预算，但前端只有 quick/full/focus 展示过滤。
- 文章追问当前由 `js/reading.js` 构造“摘要 + 少量观点”的文本，经普通 `/chat` 发送；没有原文片段检索或来源编号。
- 阅读历史只有最近记录/纸条，没有可搜索、编辑、删除的阅读资料库。
- 没发现自动后台抓取；这是必须保持的边界。

## 4. 权限与合规风险

普通网页没有 host permission，无法从扩展直接读取。采用**最小权限方案**：

- 保留现有知乎自动注入。
- 增加 `activeTab` + `scripting` + 扩展 action。
- 用户点击扩展图标时，只对当前标签页临时授权并注入桌宠脚本/CSS。
- 不申请 `<all_urls>` host permission，不后台扫描标签页，不在未点击时读取页面。
- `web_accessible_resources` 需覆盖 http/https，供注入页读取桌宠素材；这不是页面读取权限。

限制：普通网页刷新后需再次点击扩展图标注入；Chrome 内置页面、扩展商店、PDF 等不可注入。

## 5. 需要复用的模块

- `agent-core/model-manager.js`、`model-router.js`、`model-routing-store.js`：阅读任务分类和模型选择。
- `agent-core/context/context-budget.js`、`context-manager.js`：Token 预算/上下文边界（文章问答使用独立文章会话，不混入普通聊天历史）。
- `agent-core/summary/segmenter.js`、`pipeline.js`、`parser.js`：长文分段、失败重试、部分完成状态。
- `js/summary.js`：模型不可用时的本地规则摘要。
- `js/content.js`：现有页面辅助入口、卡片、取消、防重复、旧请求隔离。
- `js/learning.js` / `js/learning-data.js`：文章转学习资料、笔记/知识点/练习。

## 6. 需要新增/修改

新增：

- `js/web-content.js`：通用正文候选、清洗、结构、元数据、选区/区域提取。
- `agent-core/reading-engine.js`：阅读摘要/分析/原文问答/学习资料生成，接入模型调度。
- `js/reading-library.js`：阅读资料存储与检索（`chrome.storage.local`，用户主动保存）。
- 阶段文档与测试。

修改：

- `manifest.json`：action、activeTab、scripting、web-content、所有可注入脚本、web_accessible_resources。
- `background.js`：扩展图标点击注入；`/reading` 消息代理。
- `js/zhihu-reader.js`：按站点选择知乎/通用提取器。
- `js/agent-api.js`：`/reading` 请求校验与超时。
- `js/content.js`：页面类型入口、摘要模式、分析展示、文章追问、保存资料、学习联动。
- `js/reading.js`：分析字段、来源定位、资料卡。
- `agent-core/server.js`：`POST /reading` 路由与请求/响应校验。

## 7. 长文本方案

- 复用 `summary/segmenter` 按章节/段落分段，保留章节标题和字符偏移。
- 直接处理上限按模型上下文和字符预算计算；超限才分段。
- 第一层分段提取要点/论点/证据/数据；第二层按章节综合；第三层全文综合；失败分块保留，标记 partial。
- 文章问答不重新抓取页面：用当前提取版本 + 关键词/章节检索片段，带来源编号回答。
- 缓存以 `url + 规范化正文 hash + mode + 内容版本` 为键；正文变化不复用旧分析。

## 8. 数据方案

- 临时分析：保存在当前页面内存/会话；默认不永久保存全文。
- 用户主动保存：`readingLibrary`，字段含 id、title、url、site、author、publishTime、摘要、分析、关键观点、笔记、savedAt、contentHash、可选正文；最多 100 条。
- URL 规范化：去 hash、常见跟踪参数；同 URL + 同 contentHash 视为同版本；同 URL 不同 hash 提示内容已更新；不静默覆盖笔记。
- 长期记忆只保存摘要长度/分析深度偏好；不写入全文。

## 9. 前端交互

- 保留现有页面辅助入口；增加通用网页分析。
- 摘要模式：一句话/简短/标准/详细/结构化；切换优先复用同一文章结果，不重复抓取。
- 分析分区：核心观点、论据、关键数据、关键概念、逻辑、结论、局限。
- 原文追问：文章级独立会话，回答带章节/片段来源，原文没有时明确说明。
- 阅读资料库：搜索、来源筛选、详情、笔记、删除、重新分析；操作即时刷新。
- 学习联动：文章转知识点/笔记/练习，用户确认后写入。

## 10. 测试与风险

必须区分：

- Mock 后端/浏览器测试；
- 真实 GLM 测试；
- 未测试（Chrome 内置页、付费墙、懒加载、真实第三方网页）。

主要风险：通用 DOM 误提取导航/评论；模型结构化输出失败；长文超时；普通网页注入权限；旧请求覆盖新文章。对应策略：正文候选评分/块过滤；严格 JSON 清洗与本地回退；分块预算/部分完成；activeTab；requestId/内容 hash 隔离。

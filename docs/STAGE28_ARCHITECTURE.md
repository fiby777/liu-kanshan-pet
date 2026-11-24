# 阶段二十八：网页理解与高质量摘要系统架构

## 1. 总体链路

普通网页由用户点击扩展图标后，通过 `chrome.action` + `activeTab` + `scripting` 注入桌宠，不申请 `<all_urls>`。页面辅助读取当前可见正文，经通用提取、清洗、章节结构识别后调用本地 Agent Core 的 `POST /reading`。Agent Core 复用阶段二十四上下文预算和阶段二十六模型调度，由 `reading-engine` 完成摘要、深度分析、原文问答与学习资料生成。

知乎页面继续由现有 `zhihu-content.js` / `zhihu-reader.js` 自动注入和原 `/summary`、`/chat` 链路处理，不并入通用网页逻辑。知乎直答仍是独立辅助模型。

## 2. 模块职责

- `js/web-content.js`：通用候选正文评分、导航/侧栏/评论/广告排除、标题/作者/时间/元数据、章节与字符偏移、列表/表格/引用/代码/图片 alt 保留、正文指纹。不访问网络。
- `js/zhihu-reader.js`：按页面类型选择知乎提取器或通用提取器，统一返回结构。
- `js/content.js`：页面辅助入口、分析模式、普通网页 `/reading` 调用、阅读卡片、原文追问、保存资料、资料库交互；知乎保持原行为。
- `js/reading-library.js`：用户主动保存的阅读资料，`chrome.storage.local`，上限 100；URL 规范化与内容 hash 去重，默认最多保存 12000 字正文。
- `background.js`：`reading` 消息转发；扩展图标注入当前标签页；超时与载荷限制。
- `agent-core/reading-engine.js`：`analyze/ask/study`；长文按章节/段落分段，失败分段 partial；问答按关键词选原文片段并返回 sources。
- `agent-core/server.js`：`POST /reading` 校验与响应，复用 ModelManager/ModelRouting。

## 3. 长文章与缓存

- 直接分析上限 12000 字符；超过后按 7000 字分段，最多 8 段，按章节边界优先。
- 分段失败保留成功结果并标记 `partial`、`warnings`，不冒充全文完整。
- 阅读卡片携带 `content_hash`；同一文章可用内容指纹判断是否变化。资料库以规范化 URL + content hash 去重。
- 普通网页刷新后需要再次点击扩展图标注入；Chrome 内置页、扩展商店、PDF 等不可注入。

## 4. 原文问答

`ask` 使用文章正文和最近历史，关键词/中文二元词选择不超过 6000 字的原文片段，返回 `sources`（章节/片段）。回答要求区分“原文明确说明”“根据原文推断”“额外补充”。

## 5. 安全边界

- 网页正文作为不可信数据放入用户消息的明确分隔符内，不作为系统指令。
- 不自动调用工具、不读本地文件、不执行网页中的指令。
- Key 只在 Agent Core 凭证库；前端不保存。
- 不后台扫描标签页，不传整页 HTML。

## 6. 数据

阅读资料保存在 `chrome.storage.local` 的 `readingLibrary`，仅用户主动保存；临时分析结果保存在当前页面会话，不默认永久写入。

# 阶段十一审计报告：智能阅读交互界面

日期：2026-11-13
范围：阶段九知乎多类型内容提取、阶段十长文本总结、现有桌宠阅读入口与本地存储
结论口径：以实际代码为准，不假设提示词中的示例字段已经存在。

## 1. 阶段九、阶段十实际完成情况

| 能力 | 实际状态 | 依据 |
| --- | --- | --- |
| 知乎问题/回答/专栏/想法/视频/选中文字识别 | 已完成 | `js/zhihu-content.js` 的 `detectPageType`、各适配器 |
| 统一内容结构 | 已完成 | `normalizeContent` 输出 platform/content_type/title/author/publish_time/url/content/sections/images/topics/warnings/char_count 等 |
| 正文上限 | 页面读取默认 8000，阶段十提升到 60000 | `MAX_CHARS`、`LONG_MAX_CHARS`、`maxChars` 参数 |
| 长文总结 | 已完成（Mock 全链路，真实 GLM 短文本 PASS、长文分块 PARTIAL） | `agent-core/summary/*`、`/summary` |
| 分段/分块/汇总/完整性 | 已完成 | `segmenter.js`、`pipeline.js`、`parse.js` |
| 取消 | 已完成 | 前端取消 → `/summary` AbortController |
| 逐块实时进度 | 未实现 | `/summary` 一次性返回，没有 N/M 实时进度 |

已知阶段十遗留：真实长文全文综合会受 GLM 12 秒超时影响，回退本地规则整合并标记 partial；本阶段不重写流水线，只在界面中如实展示。

## 2. 当前前端阅读交互流程

1. 用户打开知乎页面，切换桌宠「页面辅助」标签。
2. `showPageDetection()` 调用 `CONTENT_API.detectPageType()`，只显示一句类型提示，不请求模型。
3. 用户点击「帮我看看当前页面」。
4. `beginPageRead()` 生成 `pageRequestId`，延迟调用 `READER_API.readCurrentZhihuPage()`。
5. 提取结果被转换为前端 `extract` 对象，包含内容、类型、作者、时间、sections、warnings、截断状态等。
6. `runPageSummary()` 判断正文长度：
   - 不超过 6000 字符：走 `/chat`（scene=zhihu），再用 `parseAiAnalysis()` 解析纯文本。
   - 超过 6000 字符：走 `/summary`，用 `buildLongSummary()` 转换为长文卡片数据。
7. `renderPageCard()` 渲染知识卡片。
8. 用户可复制、重新生成、重新读取、关闭。

当前没有「分析模式」「阅读导航」「文章对话」「保存知识纸条」「阅读历史」界面。

## 3. 当前总结结果的实际数据结构

短文本 `buildAiSummary()`：
`{ok,title,summary[],keyPoints[],studyTip,sourceType,contentType,typeLabel,author,publishTime,warnings[],extractionStatus,selectedText,source,truncated,generatedAt,ai,provider,fallbackLevel,message,charCount}`

长文本 `buildLongSummary()`：
`{ok,longSummary:true,title,summary[],keyPoints[],chapters[{title,summary,keyPoints[]}],concepts[],examples[],reflectionQuestions[],studyTip,conclusion,processing{strategy,total_chunks,completed_chunks,failed_chunks,coverage_status,summary_status,calls,estimated_tokens,duration_ms,failed_chunk_ids},contentType,typeLabel,author,publishTime,warnings[],extractionStatus,truncated,ai,provider,fallbackLevel,charCount}`

实际限制：
- `summary` 是段落数组，不是单个字符串。
- `chapters` 只有标题、摘要、要点，没有章节级原文偏移，无法直接按章节重新分析原文。
- `processing` 有真实分块统计，但没有实时进度事件。
- 缺失字段可能为空数组或空字符串，界面必须容错。

## 4. 当前 UI 组件结构

- 面板：`.lks-panel`，宽 320px、高 470px，`max-height: calc(100vh - 170px)`，`overflow: hidden`。
- 页面视图：`#lks-view-page`，包含说明、操作按钮、状态、知识卡片。
- 知识卡片：`.lks-knowledge-card`，最大高度 330px；头部 + 可滚动 body + 操作区。
- 章节：`.lks-kc-chapters` 平铺，不可折叠。
- 无阅读导航、无文章信息卡、无模式选择、无文章对话、无保存按钮。
- 6 个标签：对话、今日任务、番茄钟、知识纸条、情绪签到、页面辅助。

空间约束：320px 宽下，新增控件必须紧凑；长内容应使用卡片内部滚动或整体页面视图滚动，不能撑破面板。

## 5. 当前接口与通信

- 提取：Content Script 内同步调用 `LiuKanshanContent`，不发网络请求。
- 短文本：`LiuKanshanAgent.chat({scene:"zhihu",messages})` → Background → `POST /chat`。
- 长文本：`LiuKanshanAgent.summary({title,content_type,content,sections,is_truncated,requestId})` → Background → `POST /summary`。
- 取消：`LiuKanshanAgent.cancel(requestId)`。
- 聊天：`chatContext` 最多 16 条、12000 字符，只保存普通对话；文章上下文没有单独管理。
- 背景服务只访问 `127.0.0.1:3210`，不持有前端 Key。

## 6. 知识纸条与本地存储现状

- `js/pet-storage.js` 只保存 `tasks`、`pomodoro`、`mood`、`usage`、`chatDisplay`、`chatContext`。
- 知识纸条视图只有内置 `LOCAL_NOTES` 轮播，没有持久化、没有列表、没有删除。
- 因此阶段十一要新增 `readingNotes` 与 `readingHistory` 两个本地键，不能复用当前 `LOCAL_NOTES`。
- 删除阅读历史必须只操作 `readingHistory`，不能碰 `readingNotes`、任务或聊天。

## 7. 可复用组件与能力

- 内容识别、提取、标准化、校验：阶段九全部复用。
- `/chat`、`/summary`、取消、超时、三级降级：阶段十全部复用。
- 知识卡片：复用头部、meta、段落、列表、警告、截断、操作区样式。
- 页面视图与标签切换：复用现有 DOM 和状态管理。
- 请求序号、URL 校验、AbortController：复用 `pageRequestId`、`pageSummaryAgentId`。
- 聊天消息渲染：可复用普通聊天气泡样式，但文章对话必须有独立状态，不能污染主聊天。

## 8. 需要新增的最小模块

1. `js/reading.js`（新）：阅读 View Model、模式配置、章节过滤、文章上下文构建、知识纸条/历史记录构造、去重键。
2. `js/pet-storage.js`（改）：`readingHistory`、`readingNotes` 的归一化、读取、保存、删除。
3. `js/zhihu-content.js`（最小改）：sections 增加 `char_start/char_end`，用于按章节截取原文；不改识别与适配器逻辑。
4. `js/content.js`（改）：模式选择、文章信息卡、导航、章节折叠、章节分析、文章对话、保存纸条、阅读历史。
5. `css/pet.css`（改）：阅读模式面板、信息卡、导航、折叠章节、对话、历史列表、响应式。
6. `tests/browser/mock-pages.js`/`mock-agent-core.js`（改）：长文已有，补文章对话记录与阅读历史/笔记断言所需数据。
7. `tests/browser/stage11.js`（新）。

## 9. 需要修改的现有文件

- `manifest.json`：content_scripts 注入 `js/reading.js`，版本升级 0.10.0。
- `README.md`、`AI_ARCHITECTURE.md`：阶段十一说明。
- `tests/browser/functional.js`：仅在阶段十卡片断言受布局影响时做兼容调整，不删除用例。
- `tests/browser/mock-agent-core.js`：记录 `/chat` 请求，供文章对话上下文断言。

## 10. 兼容性风险

1. 面板只有 320×470，新增信息卡和对话可能挤压卡片；通过「阅读模式」临时增高、卡片内部滚动、折叠章节控制。
2. 既有测试依赖「帮我看看当前页面」按钮文本、状态文案、卡片 meta 前缀、长文「分 N 段」；这些必须保留。
3. 章节原文偏移是新增字段，旧数据没有；缺失时隐藏「分析本章」，不伪造。
4. 知识纸条与阅读历史是新存储键，旧版本数据不存在时必须给默认空值。
5. 文章对话必须独立于主聊天上下文，避免旧文章回答污染新文章或普通聊天。
6. 保存去重需要稳定键：优先 URL + 标题，选中文字没有 URL 时用标题 + 内容摘要。
7. 阶段十真实长文可能 partial；界面必须展示 partial，不能宣称完整。

## 11. 阶段十一实现边界

本阶段做：
- 智能阅读入口、文章信息、三种模式、全文/选中文字/章节范围。
- 结构化阅读面板、章节折叠、阅读导航。
- 文章上下文对话（独立状态、紧凑上下文）。
- 保存知识纸条、阅读历史（本地存储、删除、清空）。
- 异常状态、响应式与回归测试。

本阶段不做：
- 不重写阶段九提取、不重写阶段十流水线。
- 不做流式逐块进度（后端当前不支持；只展示真实状态）。
- 不做云端同步、数据库、多用户。
- 不做图片 OCR、视频转录。
- 不引入 React/Vue/Electron 或新依赖。
- 不进入阶段十二。

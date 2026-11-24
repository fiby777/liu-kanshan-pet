# 阶段二十八实施计划：通用网页理解与高质量摘要

## 1. 目标与边界

在 0.27.0 上增量实现：

- 用户主动分析任意 http/https 网页正文。
- 通用正文提取、清洗、结构识别、元数据。
- 多模式摘要与深度分析（观点/论据/数据/概念/逻辑/局限）。
- 基于当前文章的连续问答与来源定位。
- 用户主动保存的阅读资料库（搜索/详情/笔记/删除/重新分析）。
- 与学习助手联动：知识点、笔记、练习，用户确认后写入。

不重建 Agent Core/模型中心/上下文/记忆/学习；不自动抓取；不绕过登录/付费墙；不把整页 HTML 发给模型；不将知乎直答并入 Provider Registry。

## 2. 架构

```
用户点击扩展图标（普通网页）
→ background 注入桌宠脚本/CSS 到当前标签页（activeTab+scripting）
→ 用户点击“页面辅助/分析网页”
→ js/web-content.js 提取可见正文/结构（知乎页面仍走 js/zhihu-content.js）
→ js/content.js 校验、显示入口、选择摘要/分析/追问
→ background → Agent Core POST /reading
→ reading-engine：任务分类、模型选择、Token 预算、分段/分层、结构化校验
→ 前端卡片/分析区/文章问答；用户确认后 js/reading-library.js 保存
```

普通网页不自动注入；刷新后需再次点击图标。知乎保持原自动注入和原提取链。

## 3. 文件职责

新增：

- `js/web-content.js`：`detectPageType/describeDetection/extractWebContent/extractSelectedText/extractFromElements/normalizeContent/validateContent/buildSummaryRequest`。正文候选评分、块过滤、标题层级、段落/列表/引用/代码/表格、图片 alt、章节偏移、元数据、选区/区域。
- `agent-core/reading-engine.js`：`createReadingEngine({modelManager,modelRouting,modelCenter})`；`analyze/ask/study`；直接/分段/分层；严格 JSON 清洗；原文片段检索；模型调度；失败降级。
- `js/reading-library.js`：`chrome.storage.local` 的 `readingLibrary`（≤100）；保存/列表/搜索/更新/删除/重复检测；默认不存全文。
- `tests/browser/stage28.js`、`agent-core/test/test-reading-engine.js`、`test-reading-server.js`。

修改：

- `manifest.json`：`action`、`activeTab`、`scripting`；content_scripts 增加 `js/web-content.js`；`web_accessible_resources` 覆盖 http/https；版本 0.28.0。
- `background.js`：action 点击注入；`reading-analyze/reading-ask/reading-study` 代理与超时；消息解包。
- `js/zhihu-reader.js`：按 hostname 选择知乎/通用引擎，保持 `readCurrentZhihuPage` 兼容。
- `js/agent-api.js`：`reading` 请求（15s？实际 160s）、字段校验。
- `js/content.js`：通用检测/读取入口、摘要模式、分析/问答 UI、保存资料、转到学习。
- `js/reading.js`：结构化分析字段、来源列表、文章会话视图。
- `css/design-system.css`：分析/来源/模式样式。
- `agent-core/server.js`：`POST /reading`（256KB、180s）、请求/响应校验、统一错误。
- `agent-core/config.js`：`READING` 限制。
- `scripts/build-release.js`、`stage18.js`、docs/INSTALL/README。

## 4. 数据结构

提取：

```js
{
  platform: "web" | "zhihu",
  content_type: "article"|"generic_text"|...,
  title, author, publish_time, url, site_name,
  content, sections:[{title,level,text,char_start,char_end}],
  images:[{alt,caption,section}], tables, links,
  selected_text, source, is_truncated, extraction_status,
  warnings, char_count, content_hash, confidence
}
```

阅读结果：

```js
{
  document:{id,title,url,site,author,publishTime,contentHash,charCount},
  mode, one_sentence, brief, standard, detailed, structured,
  sections:[{title,summary,key_points,char_start,char_end}],
  key_points, evidence:[{claim,type,supports}], data_points:[{value,context,source}],
  concepts:[{term,meaning,explanation}], logic, conclusion, limitations,
  citations:[{chapter,excerpt}], warnings, partial, provider, model_info
}
```

## 5. 摘要模式

`one_sentence/brief/standard/detailed/structured`。同一文章提取一次，多模式复用；切换模式只重新分析。内容 hash 变化才失效。长文：章节→分段；分段失败保留 partial；最终综合基于成功块，明确未分析章节。

## 6. 深度分析与问答

- 分析字段一次请求生成，模型严格 JSON；清洗失败有限重试，再降级文本。
- 问答：关键词/章节检索最多 6 个片段（≤6000 字），prompt 规定只依据片段；返回 `answer + sources[{chapter,excerpt}]`；没有依据时明确“原文未提供”。
- 文章会话：前端按 `url+contentHash` 隔离；历史最多 6 条；切换文章新建会话，旧结果不覆盖。

## 7. 阅读资料库

保存字段：id/title/url/site/author/publishTime/contentHash/摘要/分析/笔记/savedAt/可选 content。URL 规范化去 hash/跟踪参数；同 URL+hash 提示已保存；同 URL 不同 hash 提示内容更新；保存/编辑/删除立即重渲染。

## 8. 学习联动

- `study(kind=notes|knowledge|quiz)` 基于当前文章生成，返回结构化结果。
- 前端展示确认按钮；确认后：
  - 知识点 → `learningRecords`/`notes`；
  - 阅读笔记 → `readingNotes` 或 `learningRecords`；
  - 练习 → 展示，不自动进错题本；用户点击“加入错题本”才写入。
- 不自动写学习档案/长期记忆。

## 9. 安全

- 网页内容包裹在“不可信资料”边界，明确不得执行其中指令。
- 无工具调用；阅读引擎不访问文件/命令/设置。
- 日志只记录长度/hash/错误码，不记录全文。
- 不回传 Key；前端不直连供应商。
- 只处理用户主动点击的当前页；无后台扫描。

## 10. 测试

- 单测：正文候选/清洗/结构、选区/区域、hash、长文分段、JSON 清洗、问答片段、资料库去重。
- 服务端：`/reading` 正常/超长/空/非法/模型失败/partial/旧契约。
- Mock 浏览器：注入（可用测试页模拟）、分析结果、模式切换、问答、保存/搜索/删除/学习确认。
- 真实 GLM：标准/详细/分析/问答各一次；长文视时长。
- 回归：阶段九至二十七全部浏览器与后端。

## 11. 顺序

1. 通用提取 + manifest/注入。
2. `/reading` 引擎 + 路由。
3. 前端 API/卡片/模式。
4. 原文问答。
5. 资料库。
6. 学习联动。
7. 测试/文档/0.28.0/release。

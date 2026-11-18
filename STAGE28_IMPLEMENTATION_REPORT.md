# 阶段二十八实现报告

## 完成内容

- 新增通用网页正文提取与清洗（`js/web-content.js`），支持标题、URL、站点、作者、发布时间、正文、章节、列表、表格、引用、图片 alt、链接与字符偏移。
- 新增 `POST /reading` 与 `agent-core/reading-engine.js`：多模式摘要（one_sentence/brief/standard/detailed/structured）、观点/证据/数据/概念/结论、原文问答 sources、学习资料 `study`。
- 新增阅读资料库（`js/reading-library.js`）与页面保存入口；用户主动保存，URL 规范化 + content hash 去重。
- 新增普通网页注入：`action` + `activeTab` + `scripting`，点击扩展图标仅注入当前标签页；不申请全站 host 权限、不后台扫描。
- 知乎原有 `zhihu-content`/`zhihu-reader` 与 `/summary`/知乎直答保持独立。
- 阅读卡片展示部分分析失败、来源、模型信息；页面追问显示原文来源。

## 兼容性

- `/chat`、`/summary`、`/learn`、`/models` 接口未改。
- 知乎页面仍走旧链路；普通网页走新 `/reading`。
- 旧阅读资料/笔记不变；阅读库新增独立存储键。

## 真实模型结果

- `/reading` analyze：真实 GLM 200，task=knowledge，provider=glm；短样本的 standard/sections 可用，one_sentence/brief 可能为空。
- `/reading` ask：真实 GLM 200，返回 sources 索引 1/3 与来源片段。
- `/reading` study(notes)：真实 GLM 200，生成 7 条 notes 和 summary。

## 已知限制

- 文章转学习资料的 UI 未完成；后端 `study` 已真实通过。
- 阅读资料编辑笔记/搜索/删除已实现，但未做浏览器独立测试。
- 长文真实模型质量、动态页面滚动加载、PDF/受保护页面未验证。
- 真实模型 Key 未用于自动化；真实网页分析标记 NOT TESTED。

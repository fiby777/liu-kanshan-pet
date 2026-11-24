# 阶段三十二知乎生态接入架构

## 分层

1. `agent-core/zhihu/url.js`：URL 解析、类型识别、canonical 化、ID 校验。
2. `agent-core/zhihu/content.js`：统一 `ZhihuContent`、清洗、hash、去重、来源。
3. `agent-core/zhihu/cli.js`：本机 `zhihu-cli` 只读封装。
4. `agent-core/zhihu/store.js`：`.data/zhihu-cache.json` 摘要/页面正文缓存。
5. `agent-core/zhihu/service.js`：搜索、热榜、问题摘要、缓存读取、页面缓存。
6. `agent-core/agent/tools.js`：Agent 工具注册；Agent 不直接依赖 DOM 或 CLI。
7. `agent-core/server.js`：`/zhihu/*` 本机 HTTP 接口。
8. `background.js` / `js/agent-api.js`：消息转发与统一结果。
9. `js/zhihu-explore.js`：搜索/热榜/来源/交给聊天。

## 数据流

- 搜索：前端 → background → `/zhihu/search` → CLI `search zhihu` → 统一结构 → 去重/缓存 → 前端。
- 热榜：前端 → background → `/zhihu/hot` → CLI `hot` → rank=列表序号（无官方热度不伪造）→ 前端。
- 当前页全文：Content Script 提取 → 用户分析 → `/reading` 分析；同时可 `POST /zhihu/cache` 缓存在本机，供后续工具读取。
- Agent：工具 `zhihu_search`/`zhihu_get_hot_list`/`zhihu_get_question`/`zhihu_get_answer`/`zhihu_get_article` → service；Agent 不接触 DOM。

## 统一内容

字段：`id/source/contentType/contentId/questionId/title/content/snippet/author/url/metadata/provenance/contentHash/sections/version`。

`sourceMethod`：`official_api`、`page_dom`、`manual_selection`、`user_provided`、`mock_data`。Mock 不得标为真实来源，模型摘要不得混入正文。

## 去重

同 `contentType + contentId` 优先；否则 canonical URL / content hash。页面正文优先于官方摘要，官方元数据可补充；不同 answerId 即使正文相似也不合并。

## 明确边界

- 官方能力只提供摘要，不提供全文；无全文缓存时 `getContent` 返回 `ZHIHU_CONTENT_REQUIRES_PAGE`。
- 不伪造搜索/热榜字段；缺失字段留空。
- 不自动修改模型 Provider Registry 或 API Key 存储。

# 阶段三十二实施报告

## 新增

- `agent-core/zhihu/url.js`、`content.js`、`cli.js`、`store.js`、`service.js`。
- `agent-core/test/test-zhihu-service.js`、`test-zhihu-server.js`。
- `js/zhihu-explore.js`、`css/zhihu-explore.css`。
- `tests/browser/stage32.js`、mock 路由。

## 修改

- `agent-core/agent/config.js`、`tools.js`：9 个工具，知乎工具走 service。
- `agent-core/server.js`：`/zhihu/*`，注入 service，统一错误。
- `js/agent-api.js`、`background.js`：搜索/热榜/解析/缓存消息。
- `js/content.js`：发现入口、当前页读取后缓存、交给聊天。
- `manifest.json`：0.32.0、加载发现面板。
- `tests/browser/mock-agent-core.js`、`stage18`、构建脚本。

## 实现范围

- 32.1 固化：保留新版 DOM 回退与 `.Reward` 修复，stage9/fallback 回归通过。
- 32.2 搜索：CLI 官方摘要；类型/作者/URL/来源统一。
- 32.3 热榜：官方列表；排名为列表序号，不伪造热度。
- 32.4 内容获取：问题回答摘要；回答/文章全文仅缓存读取，未缓存明确要求页面。
- 32.5 标准化/去重：统一结构 + hash/URL/ID。
- 32.6 溯源：`sourceMethod`、URL、作者、时间、验证状态。
- 32.7 工具/API/UI：已接入 Agent、HTTP、前端发现面板。

## 已知问题

- 无官方全文接口；不能只凭 answerId/articleId 获取全文。
- 搜索/热榜是摘要，不能自动当全文分析。
- `cachePage` 只缓存用户主动读取的正文；没有后台抓取。
- 知乎页面 A/B 仍需用户重载扩展后在真实登录环境确认。

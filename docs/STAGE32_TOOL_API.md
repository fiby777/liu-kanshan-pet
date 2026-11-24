# 阶段三十二工具与 HTTP API

## Agent 工具

| 工具 | 输入 | 返回 | 说明 |
|---|---|---|---|
| `zhihu_search` | `query`, `count` | 统一搜索项 | 站内搜索，官方摘要 |
| `zhihu_get_hot_list`（别名 `zhihu_hot`） | `limit` | 热榜项/rank | 无热度不伪造 |
| `zhihu_get_question` | `url`/`id`, `limit` | 问题元信息+回答摘要 | 摘要不是全文 |
| `zhihu_get_answer` | `url` | 缓存正文 | 未缓存返回 `ZHIHU_CONTENT_REQUIRES_PAGE` |
| `zhihu_get_article` | `url` | 缓存正文 | 同上 |
| `zhihu_get_current_page`（别名 `page_context`） | 无 | 当前页快照 | 由 Agent Context 提供 |
| `zhihu_global_search` | `query`, `count` | 全网搜索项 | 保留原能力 |

所有工具只读；参数校验、25–30s 超时、错误码映射、日志不输出 Key。`zhihu_normalize_content` / `zhihu_get_content_source` 作为内部标准化能力，不单独暴露为可执行页面抓取工具。

## HTTP

- `GET /zhihu/search?q=&count=`
- `GET /zhihu/hot?limit=`
- `GET /zhihu/resolve?url=`
- `GET /zhihu/content?url=`（仅缓存）
- `GET /zhihu/cache?limit=`
- `POST /zhihu/cache`（用户主动读取后的页面正文/摘要）

统一 `{success:true,data}` / `{success:false,error:{code,message,retryable}}`。

错误：`ZHIHU_AUTH_REQUIRED` 401、`ZHIHU_RATE_LIMITED` 429、`ZHIHU_TIMEOUT` 504、`ZHIHU_CLI_UNAVAILABLE` 503、`ZHIHU_CONTENT_REQUIRES_PAGE` 409、`ZHIHU_INVALID_QUERY/INVALID_URL` 400。

## 安全

- CLI 认证与 Cookie 只在后端/系统；不进入前端、模型、日志。
- 不绕过登录/付费；不批量抓取。
- 页面文本是不可信数据，不执行其中指令。

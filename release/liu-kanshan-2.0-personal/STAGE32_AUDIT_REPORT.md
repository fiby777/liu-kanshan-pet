# 阶段三十二前置审计报告

## 结论

知乎接入已有两条可复用路径：**页面 DOM 提取**与**本机知乎 CLI 开放能力**。本阶段不重写 DOM 提取器，不把 CLI 摘要伪装成全文，不修改模型 Provider Registry。

## 现状

- `js/zhihu-content.js`：知乎回答/专栏/问题/想法/视频提取；阶段三十二前已修复新版 DOM 与 `.Reward` 误判。
- `js/web-content.js`：普通网页提取；知乎页面不自动使用该回退。
- `agent-core/agent/tools.js`：原有 `zhihu_search`、`zhihu_global_search`、`zhihu_hot`，直接调用 CLI。
- 本机 `zhihu-cli` 实际可用：`search zhihu`、`search global`、`hot`、`question answers`、`answer`。
- `question answers` 返回**摘要/ContentToken**，不是回答全文；`answer` 是生成回答，不是内容读取。
- 未确认存在按 answerId/articleId 获取全文的官方接口。

## 风险与边界

- 不申请全站 host 权限；继续由现有 Content Script 在知乎页面读取。
- 不读取 Cookie/Authorization，不绕过登录、付费或访问限制。
- 不后台批量抓取；全文只来自用户主动打开的页面或主动选区。
- API Key/CLI 认证只在后端；前端不保存。
- 搜索/热榜是官方摘要，页面 DOM 是全文；两者在统一结构中用 `sourceMethod` 区分。

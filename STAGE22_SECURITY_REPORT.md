# 阶段二十二：安全报告

> 范围：模型 Provider 层的密钥、URL、错误信息、日志、请求边界。  
> 不包含用户 Key 管理 UI/加密存储（后续阶段）。

## 1. 密钥

- OpenAI 兼容 Adapter 的 `apiKey` 只存在于后端闭包/配置，不进入 descriptor、listModels、错误、日志。
- 请求使用 `Authorization: Bearer`，不放入 URL。
- `descriptor()`、`describe()`、`listModels()` 只返回 id/label/kind/protocol/models/capabilities/configured。
- `.env` 仍被 `.gitignore` 排除；`.env.example` 只放占位。
- **审计期间终端曾回显 `.env` 内容，建议轮换开发用 GLM Key。** 这是操作风险，不是代码把 Key 暴露给前端。

## 2. 错误与日志

`model-errors.js`：

- 只输出 `code/message/providerId/modelId/status/retryable`。
- `safeDetails()` 丢弃 key/secret/token/authorization/cookie/password 字段。
- Manager 失败仅记录 `attemptCount`/`failedProviders`，不包含 prompt、请求体、响应体。
- OpenAI Adapter 的 HTTP 错误只保留 upstreamCode，不保留完整 body。
- 超时/取消/网络错误分别映射，避免统一“不可用”掩盖原因。

## 3. URL/SSRF 防护

`model-url.js`：

- 只允许 http/https；远程必须 https。
- 拒绝 user:pass、query、hash。
- 拒绝 `169.254.169.254`、`metadata.google.internal`、`0.0.0.0`。
- 拒绝私网 IPv4（10/172.16-31/192.168）。
- `localhost`/`127.0.0.1`/`::1` 必须显式 `allowLocalhost`（测试/本地模型场景）。
- 未来用户 URL 输入必须复用该验证，且本阶段不提供 UI。

注意：这仍是基础 SSRF 边界，不等于完整企业级网络隔离；未来可加入 DNS 解析后校验、代理白名单。

## 4. 工具调用边界

- Adapter 只解析 `tool_calls`，**不执行**。
- Agent Runtime 只能通过 Tool Registry 白名单执行只读工具。
- 外部模型输出/搜索结果视为不可信数据，不改变系统提示词或工具权限。
- 知乎 CLI 固定子命令、`execFile` 数组参数、无 shell。

## 5. 请求/响应约束

- `messages` 必须非空、role 白名单；空 content 拒绝。
- `temperature` 限制 0–2；`max_tokens` 正整数。
- 不把未验证的 `response_format`/tools 直接透传为任意结构。
- 空响应、非法 JSON、缺少 choices 均拒绝，不伪装成功。

## 6. 前端/网络

- 本阶段未改前端，API Key 不进入前端。
- Agent Core 仍只监听 `127.0.0.1:3210`。
- 未新增 CORS 放宽；未新增远程资源。
- 未新增供应商，不产生真实第三方调用。

## 7. 测试证据

- OpenAI Adapter 错误映射测试：401/404/429/402、空/非法 JSON、超时、取消。
- URL 测试：https/私网/凭据/localhost。
- Manager 错误测试：details 不含 prompt/Key。
- 默认 Manager 测试：只注册 GLM，知乎不在通用列表。
- 后端全量 355/355。

## 8. 残余风险

| 风险 | 状态/建议 |
|---|---|
| 用户自定义 Base URL 的 SSRF | 基础校验已实现，UI/正式配置未实现 |
| API Key 轮换 | 审计回显后建议立即轮换 GLM Key |
| 动态 DNS/重定向 | 未验证；未来用户 URL 需解析后再次校验 |
| 第三方模型能力误声明 | 三态 unknown，仍需调用方严格判断 |
| 真实第三方 API 泄露 | 本阶段未接真实第三方，NOT TESTED |
| 日志级别 | 仍依赖现有 logger；未做集中脱敏审计 |

## 9. 结论

代码层已建立 Key 不展示、错误脱敏、URL 基础校验、工具不执行、能力不夸大的边界。正式用户 Key 管理/加密存储/完整 SSRF 防护留给后续阶段，不在本阶段伪装完成。

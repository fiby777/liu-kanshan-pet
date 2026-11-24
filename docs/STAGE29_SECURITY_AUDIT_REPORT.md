# 阶段二十九：本地数据与密钥安全审计报告

日期：2026-11-18  
范围：阶段二十九开发前的本地数据、API Key、日志、Agent Core 接口与备份能力。

## 1. 结论摘要

| 项目 | 当前状态 | 风险 |
| --- | --- | --- |
| 模型 API Key | Windows DPAPI（CurrentUser）密文保存于 `agent-core/.data/credentials.json` | 中：依赖 Windows 用户身份；跨电脑不可直接解密 |
| 主模型 GLM Key | `.env` 的 `GLM_API_KEY` | 中：明文文件；未写入前端；需要迁移路径 |
| 普通模型配置 | `.data/models.json`，不保存 Key | 低 |
| 浏览器数据 | `chrome.storage.local`（记忆、学习、阅读、任务、聊天） | 中：依赖浏览器 Profile；无应用层加密 |
| Agent Core 数据 | `.data` 下 conversations、stats、routing 等 | 中：依赖 Windows 文件权限；无静态加密 |
| 备份 | 仅模型/阅读等局部导出，无统一加密备份 | 高：无完整灾备 |
| 日志 | model-errors 脱敏；logger 统一结构 | 中：需统一 redact，防未来字段泄露 |
| 本地接口 | 绑定 127.0.0.1；Host/CORS 白名单；无客户端认证 | 中：本机网页/进程可尝试调用；CORS 不是认证 |
| 文件路径 | 未提供通用备份导入，暂无路径遍历入口 | 低（新增备份时必须校验） |

## 2. API Key 现状

- 当前主模型：`GLM_API_KEY` 来自 `agent-core/.env`，仅后端读取；前端无 Key。
- 自定义模型：`agent-core/model-center.js` 接收 Key 后交给 `credential-store.js`；配置与密钥分离，配置只保存 `credentialId`。
- DPAPI：`agent-core/credentials/dpapi.ps1` 使用 `ProtectedData`、`CurrentUser`、固定 entropy；`credential-store` 不降级明文。
- 删除模型：`model-center.deleteModel` 删除凭证；但 GLM 内置模型不可删除。
- 风险：DPAPI 密文绑定 Windows 用户；换机/换用户需重新配置 Key；`.env` 仍是开发期明文。

## 3. 本地数据分布

| 类别 | 实际位置 | 敏感级别 | 当前保护 |
| --- | --- | --- | --- |
| 聊天显示/上下文 | `chrome.storage.local` | B | 浏览器 Profile |
| 长期记忆/候选/更新 | `chrome.storage.local` | B | 浏览器 Profile |
| 学习错题/目标/记录/复习/掌握度 | `chrome.storage.local` | B | 浏览器 Profile |
| 阅读资料/笔记 | `chrome.storage.local` | B | 浏览器 Profile |
| 今日任务/番茄钟/签到/纸条 | `chrome.storage.local` | B/C | 浏览器 Profile |
| 模型配置 | `agent-core/.data/models.json` | C | 文件权限 |
| 模型 Key | `agent-core/.data/credentials.json` | A | DPAPI |
| 对话原文/摘要 | `agent-core/.data/conversations` | B | 文件权限 |
| 路由/统计 | `agent-core/.data` | C | 文件权限 |

## 4. 日志现状

- `logger.js` 结构化输出；`model-errors.js` 对 key/secret/token/authorization/cookie/password 做脱敏。
- 风险：不是所有模块都经过统一 redact；错误对象 `details` 可能包含请求字段。
- 本阶段增加统一 `redactSensitive`，对备份、密码、Token 和 Authorization 做兜底。

## 5. 接口现状

- `127.0.0.1` 绑定；Host 白名单；CORS 只允许配置的扩展 Origin/本机 Origin。
- 无客户端 Token：任意本机进程可调用 `/models`、`/chat`、`/security/*`。
- 请求体已有分接口限制；`/models` 32KB，`/summary` 6 万字符，`/reading` 256KB。
- 本阶段增加可选的本地配对 Token（生产默认开启），并把 CORS 继续作为辅助而非认证。

## 6. 已确认风险与修复计划

1. **无统一加密备份**：新增 `.lksbak`（scrypt + AES-256-GCM），默认备份浏览器数据与后端非凭证数据；凭证默认不进入备份。
2. **无恢复回滚**：恢复前在内存/临时目录快照，失败回滚；成功后清理。
3. **无本地客户端认证**：新增 `.data/api-token` 与 `/security/pair`；扩展配对后所有 API 带 `X-LKS-Token`。
4. **无数据安全中心**：新增安全状态/备份/恢复/数据大小接口；前端在记忆中心提供“数据安全”入口。
5. **日志泄露面**：新增统一 redact 与安全事件记录。
6. **`.env` 明文**：保留兼容；本阶段提供检测与说明，不自动删除；主 GLM 迁移需要后续改造 provider 初始化，避免假迁移。

## 7. 威胁模型与边界

- 防护目标：误上传/误打包 Key、前端读取 Key、普通文件被直接读取、恶意网页调用本地接口、备份文件被篡改。
- 不防护：Windows 用户账户已被恶意软件控制、管理员权限攻击、内存抓取、物理接触、SSD 删除残留。
- DPAPI 绑定当前 Windows 用户，换机/换用户不能直接解密；备份使用用户密码，密码丢失无法恢复。

## 8. 实施顺序

1. SecretStore 状态与本地配对 Token。
2. 备份管理器（加密/列表/校验/恢复）。
3. 安全 API 与日志脱敏。
4. 前端数据安全中心。
5. 单元/接口/浏览器测试、回归、文档与发布。

# 阶段二十三：安全报告

> 版本：0.23.0  
> 范围：模型列表/配置/测试接口、凭证存储、前端表单、聊天集成

## 1. 威胁模型

本阶段新增的攻击面：

- 任意网页尝试访问 `127.0.0.1:3210` 的 `/models`；
- 恶意 Base URL 指向本机/内网/metadata（SSRF）；
- 通过错误信息/日志/前端存储泄露 API Key；
- 恶意/超大请求耗尽本地服务；
- 删除/禁用默认模型导致聊天不可用；
- 模型测试被当作“任意 URL 请求器”。

不在范围：本机恶意软件、已被攻陷的 Windows 用户会话、绕过 DPAPI 的离线攻击。

## 2. 网络与访问控制

| 控制 | 实现 |
| --- | --- |
| 监听地址 | 仅 `127.0.0.1:3210`；`startServer` 固定 loopback |
| Host 校验 | 非本机 Host → 403（缓解 DNS rebinding） |
| CORS | Origin 白名单；默认允许 `chrome-extension://` 精确回显；不允许 `*`；无 Origin 的本机 curl 放行 |
| 请求体 | `/models` 32KB；JSON 对象/类型校验 |
| 限流 | `/models` 60 次/分钟/IP |
| 超时 | 测试路由 25s；上游 Adapter 20s；不无限重试 |
| 方法 | 只开放所需 GET/POST/PUT/DELETE；无文件路径参数 |

## 3. API Key 保护

- 接收：仅 `POST/PUT /models` 的 JSON `apiKey` 字段；必须字符串。
- 存储：CredentialStore → DPAPI CurrentUser → `.data/credentials.json` 密文；普通配置只存 `credentialId`。
- 响应：所有模型公开字段只含 `apiKeyConfigured` 布尔值；无 Key、无密文。
- 前端：Key 仅表单内存；提交后清空；不写 `chrome.storage`/`localStorage`。
- 日志：模型中心/服务端不记录 `apiKey`、Authorization、请求体；错误只回安全 code/message。
- 错误：`modelFailure` 对包含“Key”的消息使用通用文案；测试错误只返回 code。
- 仓库：`.env`、`.data` 被 `.gitignore`；发布包排除。

## 4. SSRF 与 Base URL

`model-url.js`：

- 仅 `http:`/`https:`；
- 远程默认只允许 `https:`；
- 拒绝 URL 中的 credentials、query、hash；
- 拒绝 loopback/private/link-local/metadata（`169.254.169.254` 等），除非显式 `allowLocalhost` 且仅允许 loopback；
- 不自动跟随任意重定向（Adapter 请求不设置 follow 策略；默认 fetch 跟随，但目标已校验，重定向到私网仍有残余风险）。

测试：

- `javascript:` → `INVALID_BASE_URL`。
- `http://127.0.0.1:3211`（未允许）→ `INVALID_BASE_URL`。
- `https://169.254.169.254/latest` → `INVALID_BASE_URL`。
- 真实本地联调必须显式 `allowLocalhost=true`。

**残余风险**：公网 URL 302 到私网、DNS 解析变化、用户显式允许 localhost。当前不实现逐跳重定向校验；文档明确提示不要在不可信环境使用自定义 URL。

## 5. 配置与删除安全

- 删除默认模型：必须提供可用 `fallbackDefault`，否则 409；不会把系统留在无默认状态。
- 禁用默认模型：409，必须先切换。
- 删除 GLM：拒绝；内置不可删。
- 删除模型只删自己的 `credentialId`，不按 provider 批量删除。
- 配置写入原子化；损坏条目跳过，避免一条坏数据毁掉全部模型。
- 凭证不可用：503，前端禁用保存，不落明文。

## 6. 前端安全

- 模型名称/Provider/错误文案通过 `textContent` 插入；表单值不拼 HTML。
- Key 输入始终为 `type=password`，不提供显示/隐藏；关闭/保存后清空。
- 不把模型配置写入 `chrome.storage`（仅后端 `.data`）。
- 无内联事件/`eval`；覆盖层只操作自己的 DOM。
- Key 不出现在截图/测试日志；测试只断言 storage 不含测试 Key。

## 7. 聊天与 Agent 边界

- 自定义默认模型仅当 `CONNECTED && enabled` 时进入 `/chat`；未验证不会拦截原 GLM 链路。
- 自定义模型失败：`completeWithConfiguredDefault` 返回 null，回落 GLM→知乎→本地预设；不把失败伪装成成功。
- 模型返回内容仍按不可信数据处理；人格/系统提示不由模型输出改写。
- Agent 工具白名单未因模型中心改变；模型不能通过 `/models` 获得 Shell/文件权限。
- 知乎 Access Secret 不在 CredentialStore、不在 `/models`；模型切换/删除不影响知乎。

## 8. 安全检查结果

| 检查 | 结果 |
| --- | --- |
| API Key 不在 `/models` 响应 | PASS（单测/浏览器断言） |
| API Key 不在 chrome.storage | PASS（stage23） |
| API Key 不在日志 | PASS（代码审查；日志仅启动信息） |
| DPAPI 密文存储 | PASS（本机实测） |
| DPAPI 不可用不降级明文 | PASS（单测 fake store） |
| CORS/Host/loopback | PASS（现有 test-server 35 项） |
| 自定义 URL 校验 | PASS（javascript/localhost/metadata） |
| 默认模型删除保护 | PASS（stage23 + test-server） |
| 删除只影响本模型凭证 | PASS（单测） |
| 知乎独立 | PASS（回归；未纳入列表） |
| 真实第三方 API Key 泄露测试 | NOT TESTED（无 Key） |
| 重定向到私网逐跳校验 | NOT IMPLEMENTED（残余风险） |

## 9. 结论

本阶段达到了“Key 不暴露给前端、普通配置与密钥分离、DPAPI 加密、不可用不降级明文”的本地安全目标；仍属于个人本机单用户方案，不应作为多用户/云端密钥管理系统宣传。阶段二十六再做更完整的 Windows 凭证管理与迁移。

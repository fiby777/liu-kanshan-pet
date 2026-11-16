# 阶段二十三：凭证存储报告

> 版本：0.23.0  
> 实现：`agent-core/credential-store.js`、`agent-core/credentials/dpapi.ps1`

## 1. 目标与边界

本阶段要解决的不是“把 Key 存哪儿都行”，而是：

- API Key 由后端接收、后端管理；
- Key 与普通模型配置分离；
- Key 不以明文出现在前端、普通 JSON、日志、错误、仓库；
- 安全存储不可用时明确失败，而不是静默降级；
- 为阶段二十六的 Windows 安全存储留扩展接口。

## 2. 存储架构

```text
前端表单（内存）
  → POST/PUT /models（localhost HTTP，只走本机）
  → CredentialStore.saveCredential
  → DPAPI Protect(CurrentUser)
  → .data/credentials.json（只含 base64 密文）
```

普通配置：

```text
.data/models.json
  { id, label, provider, kind, protocol, baseUrl, model,
    allowLocalhost, authType, credentialId, enabled, status,
    lastTestedAt, lastError, capabilities, ... }
```

凭证：

```text
.data/credentials.json
  { version: 1,
    entries: {
      "cred_xxx": { "cipher": "<DPAPI base64>", "modelId": "demo", "updatedAt": 179... }
    } }
```

`models.json` 只保存 `credentialId`；`credentials.json` 不保存可读 Key。

## 3. DPAPI 实现

- `agent-core/credentials/dpapi.ps1` 固定两种模式：`Protect` / `Unprotect`。
- 输入从 stdin 读取，输出 base64/明文到 stdout；失败 stderr + 非 0。
- 使用 `System.Security.Cryptography.ProtectedData`，`DataProtectionScope.CurrentUser`。
- 固定 entropy：`liu-kanshan-stage23-v1`。
- 仅 Windows 可用；Node 通过 `execFile` 调 `powershell.exe`，参数固定，`windowsHide`，15s、1MB 输出上限。
- 加密结果绑定当前 Windows 用户；换用户/重装系统后不能解密（预期行为）。

## 4. CredentialStore API

`createCredentialStore({ dataDir, platform, execFileImpl, scriptPath, now, logger })`

| 方法 | 行为 |
| --- | --- |
| `isAvailable()` / `supported()` | 仅 win32 且 DPAPI 可执行时为 true |
| `saveCredential({ modelId, secret, credentialId? })` | 生成/复用 id，加密后写入；返回 `cred_...` |
| `getCredential(id)` | 解密并短缓存；失败返回 null |
| `updateCredential(id, secret)` | 重新加密；不存在返回 null |
| `deleteCredential(id)` | 删除条目；返回是否删除 |
| `hasCredential(id)` | 只检查存在 |
| `listCredentials()` | 仅返回 `{ credentialId, modelId, updatedAt }`，不解密 |

## 5. 失败与回滚

- DPAPI 不可用（非 Windows、PowerShell 缺失、执行失败）：抛 `CREDENTIAL_STORE_UNAVAILABLE`。
- **绝不**回退到明文 JSON、localStorage、chrome.storage 或 Base64 伪装。
- 创建模型时先写配置、再写凭证；凭证失败则删除已写配置（回滚），列表不出现半成品。
- 删除模型时先删配置/注册，再删凭证；凭证删除失败会记日志但不影响其他模型。
- 解密失败返回 null；模型测试会得到 `INVALID_API_KEY`，不会崩溃。
- 日志不记录 secret/cipher 内容。

## 6. 真实测试

- 2026-11-16，本机 Windows DPAPI：
  - `Protect("test-key-123")` → base64；
  - `Unprotect` 返回原文；
  - **PASS**。
- 模型中心凭证不可用分支：`test-model-center.js` 使用不可用 fake store，确认创建被拒绝且不落配置（PASS）。
- 真实浏览器不接触 Key：`stage23.js` 断言 `chrome.storage.local` 无 Key 字符串（PASS）。

## 7. 安全限制与后续

1. DPAPI CurrentUser 是“本机单用户”方案，不是跨设备同步，也没有密钥托管/恢复。
2. 本地恶意程序若以同一 Windows 用户运行，可调用 DPAPI 解密；本阶段不声称防御同用户恶意软件。
3. Key 通过 `http://127.0.0.1:3210` 传输，未加 TLS；服务只监听回环，且 CORS/Host 校验限制网页访问。
4. 阶段二十六可评估 Windows Credential Manager、DPAPI 机器范围、密钥轮换/导入导出与迁移；本阶段**未实现**这些。
5. 真实第三方 API Key 未提供，未进行真实供应商测试；DPAPI 与本地 OpenAI-Compatible 联调不能替代第三方真实测试。

## 8. 结论

| 项 | 状态 |
| --- | --- |
| Key 与普通配置分离 | PASS |
| DPAPI 加密存储 | PASS（本机实测） |
| 不降级明文 | PASS |
| Key 不进前端响应/日志 | PASS（代码审查 + 测试） |
| 跨设备/恢复/阶段二十六能力 | DESIGNED ONLY / 未实现 |
| 真实第三方 Key 持久化 | NOT TESTED |

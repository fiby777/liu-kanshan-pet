# Stage 42 Provider 诊断报告

## 1. 分层状态模型

`GET /health`（兼容保留 `ok`）与 `GET /diagnostics` 返回同一结构：

```jsonc
{
  "ok": true,                       // 进程可用（不表示模型可用）
  "core": { "ok": true, "uptimeMs": 31271, "node": "v24.22.1" },
  "supported": true,
  "modelConfig": {
    "configured": true,             // 是否具备可调用条件（有 Key + 合法配置）
    "apiKeyConfigured": true,       // 只返回布尔，不返回 Key
    "defaultId": "glm",
    "model": "glm-4-flash",
    "baseUrlValid": true,
    "credentialStoreAvailable": true
  },
  "provider": {
    "initialized": true,
    "cooling": false,               // 是否在冷却
    "cooldownReason": null,         // 上游原因（如 RATE_LIMITED / QUOTA_EXCEEDED）
    "cooldownRemainingMs": 0,
    "allowed": true                 // 现在是否允许发起请求
  },
  "connectionTest": {
    "status": "CONNECTED",          // NOT_TESTED / CONNECTED / FAILED
    "lastTestedAt": 1796052247151,
    "lastError": ""
  },
  "dataDir": { "path": "…\\.data", "writable": true }
}
```

`provider.cooling` 由共享冷却注册表读取（GLM/知乎分别隔离）；`allowed=false` 时不会静默改成预设，而是让调用方按既有降级规则处理。

## 2. 四个状态层与判据

| 层 | 判据 | 失败时的可操作信息 |
| --- | --- | --- |
| Core Health | 进程在、端口在、`/health` 200 | “本地 Agent Core 未连接，请启动服务” |
| Model Configuration | `credentialStore` 可用 + 默认模型有 Key + Base URL 合法 + 模型名合法 | “模型未配置 / 配置无效，请到设置页填写 Key” |
| Provider Diagnostics | Provider 已初始化 + 不在冷却 + 最近错误类别 | “模型冷却中（约 Ns）/ 最近错误：限流” |
| Model Connection Test | 真实低成本请求 + 解析成功 | “GLM Key 校验失败（HTTP 401）…”/“供应商服务异常（HTTP 5xx）…” |

## 3. 连接测试（真实请求）

- 入口：`POST /models/glm/test`（`ModelCenter.testModel`）。
- 请求：单条 `只回复 OK`，`maxTokens=12`、`temperature=0`、`timeoutMs=TEST_TIMEOUT_MS`。
- 成功：`status=CONNECTED`、记录 `latencyMs`、写入 `glmTest.lastTestedAt`，`/health.connectionTest` 同步。
- 失败：分类映射后返回可操作文案，**不写入凭证、不伪造成功**。
- 实测（开发机）：`CONNECTED`，634ms（真实 GLM-4-Flash）。

## 4. 错误类别与文案

| 错误类别 | 判定依据 | 用户可见文案 |
| --- | --- | --- |
| AUTH_ERROR | HTTP 401/403，或 GLM `1000/1001/1002…` 鉴权码 | GLM Key 校验失败（HTTP 401），请检查 Key 是否正确、是否已过期 |
| QUOTA_EXCEEDED | GLM 1113（欠费）/1308（用量上限） | 额度不足（…），请充值或稍后重试 |
| RATE_LIMITED | GLM 1302，或 429 + `Retry-After` | 请求被限流（HTTP 429），请稍后再试 |
| UNKNOWN_RATE_OR_QUOTA | 429 无码、无 `Retry-After` | 请求过于频繁或额度受限，请稍后重试 |
| NETWORK_ERROR | fetch failed / ECONNREFUSED | 网络连接失败，请检查网络或代理 |
| TIMEOUT | 超时 | 连接超时，请稍后重试 |
| INVALID_RESPONSE | JSON 解析失败/结构异常 | 供应商返回内容无效 |
| CREDENTIAL_STORE_UNAVAILABLE | DPAPI 不可用 | 本机安全凭证存储不可用 |
| MODEL_UNAVAILABLE | 所有尝试失败 | 当前没有可用模型 |

错误响应保持既有契约 `{success:false,error:{code,message,retryable}}`；消息中任何 `sk-…`、`Bearer …` 都会被替换为 `***`。

## 5. 诊断导出

- `GET /diagnostics`：在 `/health` 基础上增加 `generatedAt`、`platform`、`cooldown` 快照（最多 20 条，含 provider/reason/source/剩余时间）。
- 不含：完整 Key、Cookie、密码、认证头、用户消息正文。
- 导出方式：当前由前端/脚本请求该接口保存为 JSON；未实现“一键导出按钮”（前端仅用分层状态，未新增导出 UI → 标记 PARTIAL）。
- 上传：默认不上传任何云端。

## 6. 前端展示（工作台）

`js/knowledge-workspace.js` 的标题状态由 `status.model` + `/health` 共同决定：

| 条件 | 文案 |
| --- | --- |
| 冷却中 | 模型冷却中（约 Ns） |
| 未配置 | 已连接 · 模型未配置 |
| 已配置但未测试 | 已连接 · 模型未测试 |
| 已配置 | Agent Core 已连接 · 模型就绪 |
| 请求失败 | 沿用错误提示（含下一步建议） |

测试：`stage37` 断言“已连接”+“模型就绪”，8/8 PASS；Mock `/health` 返回分层结构。

## 7. 遗留

- 未在 UI 增加“导出诊断”按钮（接口已具备）。
- 真实限流/欠费的 `/health` 冷却展示由 Mock 覆盖（MOCK PASS），真实 429 仍 NOT TESTED。
- 知乎直答的 `connectionTest` 不单独记录（保持独立服务定位，未并入通用诊断）。
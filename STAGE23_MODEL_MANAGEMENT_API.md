# 阶段二十三 API：模型管理接口

> 版本：0.23.0  
> 实现：`agent-core/server.js`、`agent-core/model-center.js`  
> 只监听 `127.0.0.1:3210`，不面向公网。

## 1. 通用约定

- 请求/响应：`Content-Type: application/json`。
- 请求体上限：`/models` 为 32KB（聊天仍为 64KB）。
- 成功：`{ "success": true, "data": ... }`。
- 失败：`{ "success": false, "error": { "code": "...", "message": "...", "retryable": false } }`。
- 不返回 API Key、Authorization、完整上游请求/堆栈。
- `Cache-Control: no-store`。
- 本机请求限流：`/models` 路由 60 次/分钟（按 `req.ip`）；测试接口有 25 秒超时。
- 沿用全局 CORS Origin 白名单与 Host 校验；任意网页不能直接调用。

## 2. 模型公开字段

```json
{
  "id": "deepseek",
  "label": "我的 DeepSeek",
  "provider": "deepseek",
  "kind": "openai-compatible",
  "protocol": "openai-chat",
  "model": "deepseek-chat",
  "baseUrl": "https://api.deepseek.com/v1",
  "builtin": false,
  "enabled": true,
  "isDefault": false,
  "status": "CONNECTED",
  "apiKeyConfigured": true,
  "capabilities": {
    "textChat": true,
    "multiTurn": true,
    "streaming": "unknown",
    "toolCalling": "unknown",
    "structuredOutput": "unknown",
    "cancellation": true,
    "multimodal": "unknown",
    "contextTokens": "unknown",
    "maxOutputTokens": "unknown",
    "chat": true,
    "complete": true,
    "notes": []
  },
  "lastTestedAt": 1794831032461,
  "lastError": "",
  "updatedAt": 1794831032462
}
```

`status`：`NOT_TESTED` / `CONNECTED` / `FAILED` / `DISABLED` / `CONFIG_INCOMPLETE`。  
能力：`true` / `false` / `"unknown"`；`unknown` 不等同于支持。

## 3. 接口

### GET `/models`

返回：

```json
{
  "success": true,
  "data": {
    "models": [ ... ],
    "defaultId": "glm",
    "credentialStoreAvailable": true,
    "presets": { "glm": {...}, "deepseek": {...}, "qwen": {...}, "openai": {...}, "custom": {...} }
  }
}
```

### GET `/models/:id`

返回单个模型；不存在 404 `MODEL_NOT_FOUND`。

### POST `/models`

创建自定义模型。必须带非空 `apiKey`。

```json
{
  "label": "我的 DeepSeek",
  "provider": "deepseek",
  "baseUrl": "https://api.deepseek.com/v1",
  "model": "deepseek-chat",
  "allowLocalhost": false,
  "apiKey": "sk-..."
}
```

- 201；`apiKey` 不落 `models.json`，只写 CredentialStore。
- 保存后状态为 `NOT_TESTED`，不会自动设默认。
- 重复 `baseUrl + model`：409 `MODEL_DUPLICATE`。
- 凭证不可用：503 `CREDENTIAL_STORE_UNAVAILABLE`，不会落明文。

### PUT `/models/:id`

编辑普通配置。`apiKey` 可省略或为空，表示保留旧 Key；非空则更新 Key 并重置状态为 `NOT_TESTED`。

- 404 `MODEL_NOT_FOUND`；400 `INVALID_BASE_URL` / `INVALID_API_KEY`；409 `MODEL_DUPLICATE`。
- GLM 内置不可编辑（404/不允许改内置）。

### DELETE `/models/:id`

删除自定义模型与对应凭证。默认模型不能直接删除，否则 409 `MODEL_DEFAULT_REQUIRED`；应先在 body 提供 `fallbackDefault`（如 `"glm"`）。

```json
{ "fallbackDefault": "glm" }
```

成功：`{ "removed": true, "defaultId": "glm", "models": [...] }`。GLM 拒绝删除。

### POST `/models/test`

草稿测试，不保存配置。字段同创建，不需要模型已存在。成功只表示“该组参数当前可连通”，不会把草稿写入列表。

### POST `/models/:id/test`

测试已保存模型。成功写回 `CONNECTED` 与 `lastTestedAt`；失败写 `FAILED` 与安全错误码，保留配置。GLM 走内置 Manager 测试。

### POST `/models/:id/default`

设为默认模型。自定义模型必须 `enabled=true` 且 `status=CONNECTED`，否则 409 `MODEL_NOT_VERIFIED`/`MODEL_DISABLED`。成功后返回新的 `defaultId` 与列表。GLM 可随时设为默认。

### POST `/models/:id/enable` / `/disable`

启用/禁用。默认模型不能直接禁用（409 `MODEL_DEFAULT_IN_USE`）；先切默认。GLM 为内置只读，不参与启停。

## 4. 错误码

| code | HTTP | 含义 |
| --- | --- | --- |
| `INVALID_REQUEST` | 400 | 字段结构/类型错误 |
| `INVALID_API_KEY` | 400 | Key 缺失/格式错误/无效 |
| `INVALID_BASE_URL` | 400 | 协议、私网、metadata、非法 URL |
| `INVALID_MODEL` | 400 | Model ID 缺失/非法 |
| `MODEL_DUPLICATE` | 409 | 同 Base URL + Model 已存在 |
| `MODEL_NOT_FOUND` | 404 | 模型不存在 |
| `MODEL_NOT_VERIFIED` | 409 | 未测试成功就设默认 |
| `MODEL_DISABLED` | 409 | 模型被禁用 |
| `MODEL_DEFAULT_IN_USE` | 409 | 禁用当前默认模型 |
| `MODEL_DEFAULT_REQUIRED` | 409 | 删除默认模型未提供替代 |
| `CREDENTIAL_STORE_UNAVAILABLE` | 503 | DPAPI/凭证库不可用 |
| `RATE_LIMITED` | 429 | 本机请求过频 |

## 5. 与 Model Manager 的关系

- `createModelCenter` 是唯一业务入口；HTTP 只做参数/响应包装。
- 创建/编辑/删除会同步 `ModelRegistry` 与 `ModelManager`；新增自定义模型使用 `createOpenAiCompatibleProvider` + `createProviderAdapter`。
- 默认模型变化会调用 `manager.setDefault(id)`；非 GLM 默认时 fallback 设为 `glm`。
- `/chat` 在默认不是 GLM 且自定义模型已连接/启用时，经 `completeWithConfiguredDefault` 使用 Manager；失败回落到原 GLM→知乎→预设。
- GLM 始终保留；知乎直答不在此 API 的模型列表中。

## 6. 示例

```bash
curl -s http://127.0.0.1:3210/models

curl -s -X POST http://127.0.0.1:3210/models \
  -H 'Content-Type: application/json' \
  -d '{"label":"DeepSeek","provider":"deepseek","baseUrl":"https://api.deepseek.com/v1","model":"deepseek-chat","apiKey":"sk-..."}'

curl -s -X POST http://127.0.0.1:3210/models/deepseek/test \
  -H 'Content-Type: application/json' -d '{}'

curl -s -X POST http://127.0.0.1:3210/models/deepseek/default \
  -H 'Content-Type: application/json' -d '{}'
```

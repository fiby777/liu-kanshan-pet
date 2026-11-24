# 阶段二十二：统一模型接口

> 代码入口：`agent-core/model-manager.js`、`agent-core/model-errors.js`

## 1. Provider Adapter 契约

```js
createProviderAdapter({
  id, label, kind, protocol, version,
  model, models, provider, capabilities, enabled
})
```

- `id`：稳定 Provider ID，例如 `glm`、`deepseek`、`my-openai`。
- `kind`：`glm` / `deepseek` / `qwen` / `openai-compatible` / `custom`。
- `protocol`：`glm-chat` / `openai-chat` / `custom`。
- `model`：默认模型 ID；`models`：可展示的模型列表。
- `provider`：必须包含 `complete({messages, maxTokens, timeoutMs, temperature, signal})`；可选 `chat`、`stream`、`isConfigured`。
- `capabilities`：见能力文档；未声明为 `unknown`，不默认支持。

Adapter 的 `descriptor()` 只返回可展示信息，不包含 API Key、Authorization、请求正文。

## 2. Manager 调用

```js
const manager = createModelManager({ registry, primary: "glm", fallback: "" });
const result = await manager.complete({
  messages: [{ role: "user", content: "你好" }],
  maxTokens: 1000,
  timeoutMs: 30000,
  signal,
  order: ["glm"],       // 可选
  modelId: "glm-4-flash" // 可选，指定模型
});
```

### 成功响应（统一）

```json
{
  "id": "resp_...",
  "text": "...",
  "provider": "glm",
  "providerId": "glm",
  "modelId": "glm-4-flash",
  "fallback_level": 1,
  "usage": { "prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2 },
  "finishReason": "stop",
  "toolCalls": [],
  "latencyMs": 123,
  "streamed": false
}
```

`provider`/`providerId` 同时保留以兼容阶段二十一的 Agent 调用。

### 失败

- 所有候选失败 → `MODEL_UNAVAILABLE`。
- 指定 `modelId` 不存在 → `MODEL_NOT_FOUND`。
- 外部取消 → `CANCELLED`，不继续尝试备用。
- 内部尝试信息仅保留 `attemptCount`/`failedProviders`，不含 prompt/Key。

`manager.invoke()` 返回 `{ ok: true, response }` 或 `{ ok: false, error }`，方便需要结构化错误的调用方。

## 3. 注册表

```js
const registry = createModelRegistry({ primary: "glm", fallback: "" });
registry.register(adapter);
registry.get("glm");
registry.findModel("glm-4-flash");
registry.list({ includeDisabled: false });
registry.setEnabled("deepseek", false);
registry.resolve(["glm", "deepseek"]);
```

Registry 拒绝重复 ID；`resolve` 去重并跳过不存在 ID；`setEnabled(false)` 的 Provider 不参与自动调用。

## 4. 统一错误结构

`model-errors.js`：

```json
{
  "code": "RATE_LIMITED",
  "message": "模型请求频率超限",
  "providerId": "my-openai",
  "modelId": "gpt-4o-mini",
  "status": 429,
  "retryable": true
}
```

错误码：

`INVALID_API_KEY`、`INVALID_BASE_URL`、`MODEL_NOT_FOUND`、`CAPABILITY_UNSUPPORTED`、`MODEL_UNAVAILABLE`、`QUOTA_EXCEEDED`、`RATE_LIMITED`、`NETWORK_ERROR`、`TIMEOUT`、`CANCELLED`、`INVALID_RESPONSE`、`PROVIDER_ERROR`。

不输出 Authorization、API Key、Cookie、完整请求体或原始响应体。

## 5. 能力查询

```js
manager.supports("glm", "complete");      // true / false
manager.capability("glm", "streaming");   // "supported" | "unsupported" | "unknown"
manager.listModels();
manager.describe();
```

`supports()` 仅当能力为 `true` 时返回 true；`unknown` 不会伪装成支持。

## 6. 默认 Manager

```js
createDefaultModelManager();
```

- 只注册 GLM，model 来自 `GLM.model`。
- 不注册知乎直答。
- 不改变 `fallback.js` 的聊天三级链路。

## 7. 版本与兼容

- 本接口是阶段二十一 Manager 的兼容扩展：旧 `complete()` 调用仍可用。
- 旧 `providers` 注入保留；`providers.zhihu` 会被 Manager 跳过。
- 旧 Agent completer 的 `providers` 路径仍保留；新路径优先 `modelManager`。

## 8. 未实现

- 真实供应商 API 接入（除已有 GLM）。
- 动态能力探测、自动模型路由、流式前端 UI。
- 用户自定义 Key/Base URL 配置和持久化。

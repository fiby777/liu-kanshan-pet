# 阶段二十二：Adapter 实现报告

> 当前对外可用 Adapter：GLM（既有，包装）、OpenAI-Compatible（新增，Mock 验证）。  
> 不包含真实第三方 API Key，也未向第三方发起真实请求。

## 1. OpenAI-Compatible Adapter

文件：`agent-core/providers/openai-compatible.js`

```js
const provider = createOpenAiCompatibleProvider({
  id: "my-openai",
  label: "我的兼容服务",
  baseUrl: "https://api.example.com/v1",
  apiKey: "在服务端读取，不返回前端",
  model: "model-id",
  timeoutMs: 30000,
  maxTokens: 1200,
  allowLocalhost: false,
  allowNoAuth: false,
  fetchImpl
});
```

### 请求

- `POST {baseUrl}/chat/completions`（`baseUrl` 已包含该后缀时不重复）。
- `Authorization: Bearer <key>`；Key 只存在后端闭包。
- `Content-Type: application/json`。
- 支持 `messages`（system/user/assistant/tool）、`temperature` 0–2、`max_tokens`、`response_format`（json_object）、`tools`/`tool_choice`。
- 超时默认 30s，可被调用参数覆盖；支持外部 `AbortSignal`。

### 响应

统一为：

```json
{
  "id": "chatcmpl-...",
  "providerId": "my-openai",
  "modelId": "model-id",
  "text": "...",
  "finishReason": "stop",
  "usage": {},
  "toolCalls": [{ "id": "call_1", "name": "tool", "arguments": {} }],
  "latencyMs": 123,
  "streamed": false
}
```

`tool_calls[].function.arguments` 若为合法 JSON 则解析为对象；非法时保留 `_raw`，不执行任何工具。

### 流式

`stream()` 是 async generator：

- 读取 SSE `data:` 行；
- `delta.content` → `{ type: "delta", text }`；
- `tool_calls` 按 index 聚合；
- `[DONE]` 结束；
- 最终 `{ type: "done", response }`。

### 错误映射

| HTTP/情况 | 统一 code |
|---|---|
| 401/403 | `INVALID_API_KEY` |
| 404 | `MODEL_NOT_FOUND` |
| 429 | `RATE_LIMITED` |
| 402 或额度文案 | `QUOTA_EXCEEDED` |
| 5xx | `PROVIDER_HTTP_ERROR`（retryable） |
| 空响应/非法 JSON | `INVALID_RESPONSE` |
| 超时 | `TIMEOUT` |
| 外部取消 | `CANCELLED` |
| 网络失败 | `NETWORK_ERROR` |

错误只暴露安全 code/message/status，不返回 Key、Authorization、请求体或原始响应。

## 2. GLM Adapter

- 既有 `providers/glm.js` 的 HTTP 行为未改。
- 通过 `createProviderAdapter` 包装：id `glm`、kind `glm`、protocol `glm-chat`、model `GLM.model`。
- 默认 Manager 只注册 GLM；仍是聊天/Agent 的主模型。
- 旧 `fallback.js` 的三级链路（GLM→知乎→预设）未改。

## 3. URL 校验

文件：`agent-core/model-url.js`

- 只允许 http/https。
- 远程必须 https。
- 拒绝 URL 内用户名/密码、query、hash。
- 拒绝 `169.254.169.254`、`metadata.google.internal`、`0.0.0.0`。
- 拒绝私网 IPv4（10/172.16-31/192.168）。
- localhost/127.0.0.1/::1 必须显式 `allowLocalhost`。
- 本阶段无用户 URL 输入 UI，但为未来配置预留边界。

## 4. 测试

`agent-core/test/test-openai-compatible.js`：

- URL 校验（https/私网/凭据/localhost）。
- 正常 Chat Completions、Bearer、多轮、temperature/max_tokens。
- tool_calls 解析。
- 401/404/429/402 错误映射。
- 空响应、非法 JSON。
- 超时、外部取消。
- SSE 流式 delta/done。
- chat 兼容形状。
- 缺少 Key/model/非法 URL 拒绝。

结果：**10/10 PASS**，使用 Mock/fetchImpl，不调用真实第三方 API。

## 5. 未做

- 真实 DeepSeek/通义/第三方兼容服务接入测试（未消耗额度）。
- 自动能力探测、模型列表拉取、用户配置 UI。
- 完整流式前端展示；当前仅 Adapter/测试层支持。

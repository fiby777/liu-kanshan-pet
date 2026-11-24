# 阶段二十二预审计报告：多模型 Provider 架构

- 项目：刘看山 AI 桌宠 2.0
- 审计日期：2026-11-16
- 当前版本：0.21.0
- 审计方式：只读代码检查 + 现有测试结果核对；本报告完成前未修改产品代码。

## 1. 结论摘要

阶段二十一补充已经建立了 `ModelManager / ModelRegistry / ProviderAdapter` 的**最小骨架**，Agent Runtime 的 planning/final 调用已经通过 `ModelManager.complete()`。

但它还不是阶段二十二要求的完整 Provider 架构：

1. 只有 GLM、知乎两个 provider 被注册；知乎属于独立辅助服务，**不应出现在通用模型注册表**。
2. 没有 OpenAI-Compatible Adapter。
3. 没有统一的模型响应 ID / model / finish reason / latency / toolCalls 结构。
4. 能力字段只有 5 个布尔项，没有 `UNKNOWN` 语义，也没有 context/max output/cancel/multimodal 能力。
5. 没有统一模型错误分类（认证、地址、模型不存在、能力不支持、取消等）。
6. 没有流式输出实现。
7. `fallback.js`、`summary/complete.js`、`learning-engine.js`、`intent-assist.js` 仍直接依赖具体 provider。
8. 没有自定义 Base URL 校验模块。

因此，阶段二十二应**扩展现有骨架，而不是重写**：保留 `model-manager.js` 的注入方式，补全契约、适配器、能力和错误；GLM 继续是默认主模型；知乎直答继续独立。

## 2. 当前模型调用架构

### 2.1 聊天

```text
/chat
→ fallback.js createGenerateReply
→ router.js getPrimaryProvider(scene)（当前均为 glm）
→ providers.glm.chat()
   失败 → quotaMonitor.shouldUseZhihu()
        → providers.zhihu.chat()
        → 失败 → presets.json 本地预设
```

这条链路由阶段六建立，带有额度冷却、非重试错误识别、三级降级和 JSON 回复协议。阶段二十二**不改变**该链路。

### 2.2 Agent

```text
/agent/run
→ Agent Runtime
→ agent/completer.js
→ createDefaultModelManager()
→ model-manager.complete()
→ providers.glm.complete()
→ provider 结果 { text, provider, usage }
```

`agent/completer.js` 保留旧 `providers` 注入路径，但生产默认已走 Manager。

### 2.3 长文摘要

```text
/summary
→ summary/pipeline.js
→ summary/complete.js
→ providers.glm.complete() 或 providers.zhihu.complete()
```

直接依赖具体 provider，未经过 Manager。

### 2.4 学习

```text
/learn
→ learning-engine.js
→ providers.glm.complete() → providers.zhihu.complete()
```

直接依赖具体 provider，未经过 Manager。

### 2.5 意图辅助

```text
/intent
→ intent-assist.js
→ providers.glm.complete()
```

直接依赖具体 provider。

## 3. 阶段二十一预留接口的实际完成情况

已存在：

- `agent-core/model-manager.js`
  - `createProviderAdapter`
  - `createModelRegistry`
  - `createModelManager`
  - `createDefaultModelManager`
  - `complete / chat / listModels / getModel / supports`
- `agent-core/agent/completer.js` 使用 manager。
- `agent-core/server.js` 支持 `options.modelManager`。
- `agent-core/test/test-model-manager.js` 12 项。

不足：

- `createDefaultModelManager()` 注册了 `glm` 与 `zhihu`，其中 `zhihu` 违反“知乎直答不纳入通用 Provider”的要求。
- adapter descriptor 缺少 version/protocol/models/enabled 等基础信息。
- capability 只有 5 项布尔值，未知能力被当成 false。
- Manager 的 `complete()` 返回 `{text, provider, fallback_level, usage}`，不是完整统一响应。
- 超时被当作直接终止，不能继续尝试备用模型（外部 abort 除外）。
- 没有 OpenAI 兼容实现、SSE 流式解析、tool_calls 解析。
- 没有统一模型错误分类。

## 4. 与 GLM 强耦合的位置

| 文件 | 耦合方式 | 阶段二十二处理 |
| --- | --- | --- |
| `providers/glm.js` | GLM HTTP/鉴权/重试/队列 | 保留，作为 GLM Adapter 底层 |
| `fallback.js` | 直接 import glm/zhihu | 保留聊天链路，不重写 |
| `summary/complete.js` | 直接调用 `glm.complete` / `zhihu.complete` | 本阶段不迁移，列入后续 |
| `learning-engine.js` | 直接调用 provider | 本阶段不迁移，列入后续 |
| `intent-assist.js` | 直接调用 GLM | 本阶段不迁移，列入后续 |
| `agent/completer.js` | 已通过 Manager | 保持并改为 Manager 默认仅通用模型 |

## 5. 可复用模块

- `providers/errors.js` 的 `AppError` 和 `ERROR_CODES`：继续作为内部错误类型。
- `providers/glm.js` 的队列、超时、1305 重试、额度映射：全部保留。
- `providers/parse.js` 的聊天 JSON 解析：聊天链继续使用；OpenAI Adapter 不复用聊天 reply 协议。
- `response.js` 的 usage 归一化：可作为参考，但 Agent 原始文本响应不需要 pet_state。
- `model-manager.js`：直接扩展，不另建一套 Manager。
- `agent/completer.js`：只改默认 manager 组合，不改 Runtime。

## 6. 需要调整的模块

1. `model-manager.js`
   - 增加完整 descriptor、protocol/version/models/enabled。
   - 能力支持 `true | false | "unknown"`。
   - 增加 `invoke()` 统一响应与错误。
   - 默认 Manager 只注册 GLM；知乎从通用注册表移除。
   - `supports()` 保持布尔兼容，新增 `capability()` 返回三态。
2. 新增 `providers/openai-compatible.js`
   - Chat Completions 协议；错误映射；SSE；tool_calls；超时/取消。
3. 新增 `model-url.js`
   - Base URL 校验（协议、凭据、localhost 策略、私网/云元数据拦截），供未来自定义地址使用。
4. 新增 `model-errors.js`
   - 统一模型错误码/retryable/安全消息。
5. `agent/completer.js`
   - 默认仅通用模型；保持旧注入兼容。
6. 测试
   - 扩展 `test-model-manager.js`；新增 `test-openai-adapter.js`、`test-model-url.js`。
7. 文档
   - 9 份阶段二十二文档。

## 7. 数据结构设计

### 7.1 Provider descriptor

```js
{
  id: "glm",
  label: "智谱 GLM",
  kind: "glm",
  protocol: "glm-chat",
  version: "1",
  enabled: true,
  models: ["glm-4-flash"],
  capabilities: {
    textChat: true,
    multiTurn: true,
    streaming: false,
    toolCalling: false,
    structuredOutput: "unknown",
    contextTokens: "unknown",
    maxOutputTokens: "unknown",
    cancellation: true,
    multimodal: false
  }
}
```

### 7.2 统一响应

```js
{
  id: "chatcmpl-...",
  providerId: "openai-compatible-1",
  modelId: "gpt-4o-mini",
  text: "...",
  finishReason: "stop",
  usage: { prompt_tokens, completion_tokens, total_tokens },
  toolCalls: [{ id, name, arguments }],
  latencyMs: 123,
  streamed: false
}
```

### 7.3 统一错误

```js
{
  code: "INVALID_API_KEY" | "INVALID_BASE_URL" | "MODEL_NOT_FOUND" |
        "CAPABILITY_UNSUPPORTED" | "QUOTA_EXCEEDED" | "RATE_LIMITED" |
        "NETWORK_ERROR" | "TIMEOUT" | "CANCELLED" | "INVALID_RESPONSE" |
        "PROVIDER_ERROR",
  providerId,
  modelId,
  status,
  retryable,
  message
}
```

错误消息与 details 必须剔除 `key/secret/token/authorization/cookie/password` 字段。

## 8. 安全审计

现状：

- `.env` 被 `.gitignore` 忽略；`.env.example` 被跟踪。
- `AppError.details` 有键名过滤。
- Provider descriptor 不含 Key。
- 前端不持有 Key。
- Agent Core 仅监听 `127.0.0.1`。

需补：

- OpenAI 兼容 Adapter 的错误体只保留 status + 上游 code/message 的安全截断。
- 日志绝不打印 Authorization。
- Base URL 不允许 `user:pass@`、`file:`、`data:`、云元数据地址；默认仅 https，localhost 需显式允许。
- 工具调用只返回结构化建议，必须交给 Tool Registry 校验，不能直接执行。

## 9. 兼容性风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 默认 Manager 移除知乎 | Agent 最终整理少一层兜底 | Runtime 已有本地模板；聊天链路不受影响 |
| 统一响应字段增加 | 旧调用方只读 text/provider/fallback_level/usage | 保留这些字段，只追加 |
| 能力 unknown | 旧 `supports` 布尔语义 | `supports` 保持 false，新增 `capability` 三态 |
| 超时继续尝试备用 | 可能多一次请求 | 外部 abort 仍立即终止；单 Provider 超时后尝试备用 |
| OpenAI Adapter 未默认注册 | 不影响现有 | 仅测试和未来配置使用 |

## 10. 本阶段实施方案

1. 扩展 `model-manager.js`：descriptor、能力三态、统一 `invoke()`、默认仅 GLM。
2. 新增 `model-errors.js`、`model-url.js`。
3. 新增 `providers/openai-compatible.js`：JSON、SSE、tool_calls、错误映射、取消。
4. GLM 通过 `createProviderAdapter` 注册，GLM 仍为默认主模型；不改 `providers/glm.js` HTTP 行为。
5. 更新 `agent/completer.js` 默认 manager 只含通用模型，保留旧注入。
6. 测试：Manager/Registry 扩展、OpenAI Mock、URL、GLM 回归、Agent 集成、知乎独立。
7. 9 份文档；版本 0.22.0；release 重建；最终验收。

## 11. 明确不在本阶段

- 不开发模型管理 UI、Key 输入页、用户注册、云端。
- 不接入真实 DeepSeek/通义/OpenAI 付费 API。
- 不迁移 summary/learning/intent（只记录为后续）。
- 不修改知乎直答调用方式、搜索、热榜。
- 不重写 Agent Runtime 或 Tool Executor。

## 12. 审计结论

**PASS（可继承）**：阶段二十一 ModelManager 骨架、Agent 注入、GLM 主模型、知乎独立工具、现有三级聊天降级。

**需要补齐**：OpenAI Adapter、能力 UNKNOWN、统一响应/错误、Base URL 校验、GLM 默认注册表去知乎。

**审计完成，可进入阶段二十二编码。**

# 阶段二十一补充设计：多模型 Provider 扩展接口

> 状态：本阶段实现最小接口与 Agent Runtime 默认接线；未来供应商、自定义地址、用户 Key 管理属于后续阶段，未在本阶段实现。

## 1. 目标与非目标

### 目标

- Agent 业务逻辑只依赖统一的 `complete()` / `chat()` 接口，不依赖 GLM 的 HTTP 细节。
- 一个注册表可列出模型、查询能力、解析主/备顺序。
- 当前仍然只启用 GLM（主）与知乎直答（备），不新增供应商。
- 为未来 GLM、DeepSeek、通义千问、OpenAI 兼容 API、自定义地址/模型名预留字段。
- 任何返回/日志/错误都不包含 Key。

### 非目标

- 本阶段不实现供应商管理 UI。
- 不实现用户自定义 Key 的持久化/加密（阶段二十三/二十六）。
- 不实现真正的流式协议、工具调用协议或模型自动探测。
- 不改变聊天、长文、学习、语义记忆现有的降级行为。

## 2. 模块

```
agent-core/
├── model-manager.js          # Adapter/Registry/Manager 与默认组合
├── providers/
│   ├── glm.js                 # 既有 GLM HTTP 适配器
│   └── zhihu.js               # 既有知乎 HTTP 适配器
└── agent/completer.js         # 改为优先依赖 ModelManager
```

### 2.1 Model Provider Interface

统一适配器形状：

```js
{
  id: "glm",                    // 稳定标识，不使用显示名做逻辑判断
  label: "智谱 GLM-4-Flash",
  kind: "glm" | "zhihu" | "openai-compatible" | "custom",
  model: "glm-4-flash",         // 仅展示；不参与路由判断
  capabilities: {
    chat: true,
    complete: true,
    streaming: false,
    toolCalling: false,
    structuredOutput: true,
    contextTokens: null,        // 未验证时不得编造
    notes: []
  },
  isConfigured(): boolean,
  chat(params): Promise<normalized>,
  complete(params): Promise<{ text, usage }>
}
```

`createProviderAdapter({ id, label, kind, provider, capabilities, model })` 做运行时不变量检查：

- `id` 非空、唯一；
- 至少实现 `complete`；
- 返回对象只包含声明字段；
- 不复制 provider 私有状态/Key。

### 2.2 Model Registry

```js
createModelRegistry({ primary = "glm", fallback = "zhihu" })
```

API：

- `register(adapter)`
- `get(id)`
- `list()`：安全元数据，不含 provider 实例
- `resolve(order?)`：默认 `[primary, fallback]`，去重并过滤未注册
- `primaryId` / `fallbackId`

### 2.3 Model Manager

```js
createModelManager({ registry, logger })
```

`complete({ messages, maxTokens, timeoutMs, signal, order? })`：

1. 依次取 adapter；
2. 未配置的跳过，并记录 `PROVIDER_NOT_CONFIGURED`；
3. 调用 adapter.complete；
4. 校验 `text` 非空；
5. 返回 `{ text, provider, fallback_level, usage }`；
6. 全部失败抛 `MODEL_UNAVAILABLE`，`details.attempts` 只含 provider/code/短消息，不含请求正文与 Key；
7. 外部 abort/超时直接抛出，不继续尝试。

`chat()` 在 Manager 中只做单 Provider 代理，不改变聊天响应协议；聊天降级仍由 `fallback.js` 负责，避免把两类协议混在一起。

### 2.4 Model Configuration Schema（未来）

本阶段只在设计文档定义，不写入存储：

```json
{
  "id": "custom-openai-1",
  "kind": "openai-compatible",
  "label": "我的兼容 API",
  "model": "model-name",
  "baseUrl": "https://example.com/v1",
  "credentialRef": "provider:custom-openai-1",
  "capabilities": {
    "chat": true,
    "streaming": true,
    "toolCalling": true,
    "structuredOutput": true,
    "contextTokens": 128000
  }
}
```

安全约束：

- `credentialRef` 只引用安全存储中的条目，不出现明文 Key。
- `baseUrl` 只允许 `https`（本机开发可显式允许 `http://127.0.0.1`），禁止 `file:`、私网/回环默认、重定向到其他主机。
- 能力字段是“声明值”，不是探测结果；真实接入前需 capability probe。

### 2.5 Model Capability Detection（预留）

- 静态：adapter 声明 `capabilities`；
- 动态：未来对模型发一个最小探测请求，验证 JSON/工具/流式；
- 本阶段只实现静态声明与 `supports(id, capability)`，不发送探测请求。

## 3. 本阶段接线

- `agent/completer.js`：
  - 若传入 `modelManager`，直接使用；
  - 否则若传入旧 `providers`，走旧逻辑（兼容测试）；
  - 否则使用 `createDefaultModelManager()`。
- `server.js` 的 `createAgentRuntime` 默认路径因此自动经过 Manager，Agent Runtime 代码不变。
- `fallback.js`、`summary/complete.js`、`learning-engine.js`、`intent-assist.js` 本阶段不迁移；审计报告明确列出，作为后续阶段迁移项。

## 4. 未来阶段衔接

| 阶段 | 工作 |
| --- | --- |
| 二十二 | Provider 配置存储、模型列表 API、主/备 UI 只读展示 |
| 二十三 | 用户 Key 安全存储（系统凭据/加密）、自定义 baseUrl 校验 |
| 二十四 | 多 Provider 路由、能力探测、流式/工具调用适配，迁移 learning/summary/fallback |

## 5. 验收

- 现有 GLM/知乎调用行为不变；
- Agent Runtime 不再直接知道 GLM/知乎；
- Registry 能列出安全能力信息；
- 单测覆盖注册、能力、主备、跳过未配置、失败尝试、abort；
- 全量后端与 stage21 回归通过。

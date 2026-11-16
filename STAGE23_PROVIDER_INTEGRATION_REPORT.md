# 阶段二十三：Provider 与 Model Manager 集成报告

> 版本：0.23.0  
> 实现：`agent-core/model-center.js`、`model-manager.js`、`providers/openai-compatible.js`、`server.js`

## 1. 集成拓扑

```text
浏览器模型中心
  → background.js models-* action
  → POST/GET/PUT/DELETE /models
  → ModelCenter（业务规则/凭证/配置）
  → ModelRegistry / ModelManager（动态注册、默认、启停）
  → ProviderAdapter
      ├─ GLM（内置，只读）
      └─ OpenAI-Compatible（用户自定义）
  → 供应商 API
```

聊天：

```text
/chat
  ├─ 默认 GLM：原 fallback.js（GLM→知乎→本地预设）
  └─ 默认自定义且 CONNECTED/enabled：
       completeWithConfiguredDefault
         → buildPromptMessages（人格/意图/上下文/记忆）
         → ModelManager.chat
         → 失败返回 null → 原 fallback.js
```

Agent：

```text
Agent Runtime → completer → ModelManager
```

## 2. 动态注册

`model-manager.js` 阶段二十三新增：

- Registry：`remove(id)`、`setPrimary(id,{fallback})`、`setFallback(id)`。
- Manager：`registerAdapter(adapter,{replace})`、`removeModel(id)`、`setDefault(id)`、`getDefault()`。
- 默认内置仍是 GLM；`createDefaultModelManager()` 不注册知乎。

`model-center.createModel`：

1. `configStore.create` 保存普通配置。
2. `credentialStore.saveCredential` 保存 Key。
3. `createOpenAiCompatibleProvider` + `createProviderAdapter`。
4. `manager.registerAdapter(adapter)`。
5. 失败按顺序回滚凭证/配置。

`updateModel`：重建 adapter 并替换；`deleteModel`：Registry/配置/凭证依次清理。

## 3. 默认模型

- `manager.setDefault(id)`：自定义默认时 `primary=id`、`fallback=glm`；GLM 默认时 fallback 为空。
- `configStore.setDefault(id)` 持久化。
- `/chat` 只在自定义默认已 `CONNECTED && enabled` 时走自定义；未测试/失败/禁用则继续 GLM 链路，避免“默认模型未验证却拦截聊天”。
- Agent Runtime 使用同一个 `modelCenter.manager`，因此 Agent 的规划/整理也使用默认模型；如果自定义模型不支持工具调用，Agent 仍以运行时确定性计划 + 工具结果工作，不假设模型原生 tool calling。

## 4. 能力处理

- `textChat` / `multiTurn`：OpenAI-Compatible 基础默认为 true。
- `streaming` / `toolCalling` / `structuredOutput`：适配器默认 `unknown`，不因为“OpenAI 兼容”就宣称支持。
- `contextTokens` / `maxOutputTokens`：用户未提供/未探测时为 `unknown`。
- UI 显示 `✓ / ✕ / ?（未验证）`；`unknown` 不显示为支持。
- 不支持 `toolCalling` 不影响普通聊天；Agent 仍可用确定性计划与只读工具，但不会声称模型原生工具调用可用。

## 5. 连接测试

- GLM：`manager.complete({order:["glm"], messages:[只回复OK]})`；失败映射安全错误。
- 自定义（已保存）：直接使用已注册 Adapter；成功写 `CONNECTED`，失败 `FAILED`。
- 草稿：按表单参数临时构造 Adapter，不写配置；成功只返回测试结果。
- 超时 20s（模型中心常量），服务端测试路由 25s；不无限重试。
- 测试成功不代表第三方所有能力都可用；只验证最小文本请求。

## 6. 真实联调记录

本地 OpenAI-Compatible 上游（`http://127.0.0.1:3211/v1`，自建测试服务器，返回固定 Chat Completions）：

1. 创建 `local-compat`（`allowLocalhost=true`）→ 201，`apiKeyConfigured=true`。
2. `/models/local-compat/test` → `CONNECTED`，83ms。
3. `/models/local-compat/default` → 返回新 `defaultId`；模型列表 `isDefault=true`。
4. `/chat` → `provider=local-compat`、`fallback_level=1`、回复来自本地上游；证明 Adapter 与 Manager 链路真实可用。
5. `/models/local-compat` DELETE（fallbackDefault=glm）→ 凭证与配置删除，默认回落 GLM。
6. GLM `/models/glm/test` → `CONNECTED`；GLM `/chat` → `provider=glm`。
7. 测试数据清理：`models.json` 空、`credentials.json` 空。

这是“真实 HTTP + 真实 Adapter + 真实 ModelCenter”的集成验证，但上游是本地模拟服务，不是第三方供应商。真实 DeepSeek/通义/OpenAI **NOT TESTED**。

## 7. 未集成/未改变

- 知乎直答继续走 `providers/zhihu.js`，不注册到 Registry，不出现在 `/models`。
- `summary`、`learning`、`intent` 仍直接调用现有 provider，未迁移到 ModelManager；这是已知架构债。
- 聊天原有 `fallback.js` 仍保留；自定义默认失败会回落到它，不会删除三级降级。
- 未实现自动模型路由/故障转移策略（除“自定义失败→GLM 链”外）。

## 8. 结论

| 项 | 状态 |
| --- | --- |
| 新增模型注册 Manager | PASS |
| 默认切换 + 持久化 | PASS |
| 自定义模型参与聊天 | PASS（本地兼容） |
| GLM 原链路 | PASS |
| 知乎独立 | PASS（代码/回归） |
| 真实第三方 Provider | NOT TESTED |
| summary/learning/intent 统一 | NOT IMPLEMENTED |

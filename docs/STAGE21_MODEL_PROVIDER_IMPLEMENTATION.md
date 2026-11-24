# 阶段二十一补充实现报告：多模型 Provider 接口预留

- 日期：2026-11-16
- 版本：0.21.0（补充改动，不提前进入阶段二十二）
- 状态：**接口与 Agent Runtime 默认路径已实现；其余调用链仅完成审计与设计**

## 1. 实现范围

本次只做阶段二十一补充要求所必需的最小改动：

| 内容 | 状态 |
| --- | --- |
| Provider 统一适配器（`createProviderAdapter`） | 已实现 |
| Model Registry（注册/查找/主备/安全列表） | 已实现 |
| Model Manager（统一 `complete`/`chat`、顺序、错误归一） | 已实现 |
| 能力声明与 `supports()` 静态检测 | 已实现 |
| Agent Runtime 默认通过 ModelManager 调用模型 | 已实现 |
| `server.js` 可注入 `modelManager` | 已实现 |
| 模型配置 Schema（自定义地址/Key 引用） | 仅设计 |
| 动态能力探测（发探测请求） | 未实现 |
| 供应商管理 UI / 用户自定义 Key | 未实现（留给阶段二十三/二十六） |
| 将 summary/learning/intent 全量迁移到 Manager | 未实现（保留现有直接调用） |
| 新供应商（DeepSeek/千问/OpenAI 兼容） | 未新增，仅预留 adapter kind |

## 2. 修改文件

新增：

- `agent-core/model-manager.js`
  - `ADAPTER_KINDS`、`CAPABILITY_KEYS`、`normalizeCapabilities()`
  - `createProviderAdapter()`
  - `createModelRegistry()`
  - `createModelManager()`
  - `createDefaultModelManager()`
- `agent-core/test/test-model-manager.js`（12 项）
- `STAGE21_MODEL_PROVIDER_AUDIT.md`
- `STAGE21_MULTI_PROVIDER_DESIGN.md`
- `STAGE21_MODEL_PROVIDER_IMPLEMENTATION.md`（本文件）

修改：

- `agent-core/agent/completer.js`
  - 支持 `options.modelManager`；
  - 没有显式 manager/providers 时使用 `createDefaultModelManager()`；
  - 保留旧 `providers` 注入路径，避免破坏测试与自定义调用。
- `agent-core/server.js`
  - 导入 `createDefaultModelManager`；
  - `createApp` 支持 `options.modelManager`；
  - 默认 Agent Runtime 的 completer 显式使用 manager。
- `agent-core/package.json`
  - 测试脚本加入 `test/test-model-manager.js`。

未修改：

- `agent-core/providers/glm.js`、`zhihu.js` 的 HTTP 行为；
- `agent-core/fallback.js` 的聊天三级降级；
- `agent-core/router.js` 的 GLM 主路由；
- `js/` 前端任何文件；
- 模型链、Key 来源、`.env` 机制。

## 3. 修改前后对比

### 修改前

```
Agent Runtime
  → createAgentCompleter()
  → import providers/glm.js + providers/zhihu.js
  → provider.complete()
```

Agent Runtime 本身不直接 import Provider，但默认 completer 绑定两家实现；新增模型需要改 completer 内部。

### 修改后

```
Agent Runtime
  → complete({messages,...})               （Runtime 不变）
  → createAgentCompleter()
  → ModelManager.complete()
  → ModelRegistry.resolve([glm,zhihu])
  → Adapter[glm|zhihu].complete()
```

- Runtime 只依赖返回结构 `{text, provider, fallback_level, usage}`。
- 新 Provider 只需注册 adapter；不需要改 Agent Runtime。
- 聊天/长文/学习仍走各自现有链路（见审计报告），没有在本阶段冒险迁移。

## 4. 统一接口

```js
const manager = createDefaultModelManager({ logger });
const result = await manager.complete({
  messages,
  maxTokens,
  timeoutMs,
  signal,
});
// { text, provider: "glm"|"zhihu", fallback_level: 1|2, usage }
```

Registry：

- `listModels()` 返回 `{id,label,kind,model,capabilities,configured}`；
- 不返回 provider 实例、Key、Authorization、请求正文；
- `resolve(order)` 去重并过滤未注册；
- 未配置 Provider 被跳过并记录安全 code。

能力：

```js
capabilities = {
  chat: true,
  complete: true,
  streaming: false,
  toolCalling: false,
  structuredOutput: true,
  contextTokens: null
}
```

`contextTokens:null` 表示未验证，不在本阶段编造数值。

## 5. 安全验证

- 单测断言 `descriptor` 不含 `apiKey`/`Authorization`；
- 全部失败时 `details` 只包含 `attemptCount` 与 `failedProviders`，不含 messages、Key；
- `abort` 直接抛出，不继续切备用；
- 默认 Manager 只注册 `glm` 与 `zhihu`，数量断言通过；
- 未新增网络请求、未新增供应商、未改前端、未改 Key 读取。

注意：审计期间曾在本地终端检索到 `.env` 内容；建议轮换一次开发用 GLM Key，避免终端/日志留存。

## 6. 回归结果

- `agent-core/npm test`：**343/343 PASS**（新增 12 项 ModelManager 测试；原 331 项全部通过）。
- 新增测试覆盖：
  - 能力白名单/未知字段过滤；
  - adapter 必填校验与 descriptor 脱敏；
  - registry 注册/重复/主备顺序/去重；
  - manager 主模型成功、备用成功、跳过未配置、全部失败、abort、supports；
  - 默认只注册 GLM/知乎；
  - Agent completer 通过 manager 调用并保持返回结构。
- 真实 Agent Core（重启后）`/health` 正常；真实 `/agent/run` 使用 manager 完成，`provider=agent-glm`、5 条来源，表面 chat/complete 路径未被破坏。
- 前端未修改，stage21 浏览器 Mock 测试不在本补充中重新执行；阶段二十一完整浏览器回归结果仍有效。

## 7. 阶段二十二至二十四衔接

### 阶段二十二：模型配置与只读管理

- 定义持久化 `modelConfigs`（不含明文 Key）；
- 增加 `listModels`/`activeModel` API，前端只读展示；
- 主模型仍是 GLM，UI 只能看，不能改。

### 阶段二十三：用户 Key 与自定义地址

- 系统凭据/加密存储 `credentialRef`；
- 自定义 `baseUrl` 校验（https、域名、禁止环回/私网/重定向）；
- 接入 `openai-compatible` adapter；
- 仍不改变当前默认链路。

### 阶段二十四：多 Provider 路由与能力

- 将 `fallback.js`、`summary/complete.js`、`learning-engine.js`、`intent-assist.js` 迁移到 Manager；
- 动态 capability probe（JSON/工具/流式）；
- 主/备模型选择、成本与上下文策略。

## 8. 未完成与风险

- `fallback.js`、学习、总结、意图辅助仍直接导入 Provider；已记录为后续迁移，不在本阶段扩大改动。
- `createModelManager.chat()` 仅提供单模型代理，未接管聊天 JSON 协议；聊天仍由 fallback 处理。
- 动态能力检测、流式、工具调用只是 schema 预留，不可宣称已支持。
- 自定义 baseUrl/Key 管理未实现，不能在前端配置。
- 真实 Agent 运行成功一次，但未做独立的多 Provider 故障注入回归；manager 单测覆盖主备。

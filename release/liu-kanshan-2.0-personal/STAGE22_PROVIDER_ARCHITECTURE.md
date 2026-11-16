# 阶段二十二：Provider / Registry / Manager 架构

> 版本：0.22.0  
> 范围：仅 Agent Core 后端模型层；不含模型管理 UI、用户 Key 页面、云端账号。

## 1. 目标

在不改变 GLM-4-Flash 主模型、不改变现有聊天/Agent/知乎功能的前提下，建立：

```text
Agent Runtime / 业务模块
        ↓
Model Manager（统一调用、主备顺序、错误归一化）
        ↓
Model Registry（Provider / Model / Adapter 注册与能力）
        ↓
Provider Adapter（GLM、OpenAI-Compatible、未来供应商）
        ↓
外部模型 API
```

知乎直答**不在这条链路里**。它继续由 `providers/zhihu.js` 及 `fallback.js` 作为独立辅助服务使用。

## 2. 核心概念

| 概念 | 说明 | 当前实现 |
|---|---|---|
| Provider | 一个服务商或连接配置（如 GLM、DeepSeek、自定义 OpenAI 兼容端点） | `model-manager.js` |
| Model | Provider 下的具体模型（如 `glm-4-flash`） | adapter 的 `model`/`models` |
| Adapter | 负责协议转换、认证、HTTP/流式/错误解析 | `providers/*` |
| Registry | 注册、查询、主备顺序、启用禁用 | `createModelRegistry` |
| Manager | 分发请求、尝试顺序、统一结果/错误、能力检查 | `createModelManager` |
| Capability | 模型能力声明，三态 `true/false/unknown` | `normalizeCapabilities` |

Provider 名称、模型名称、API 地址、协议不得混用：Adapter 通过 `kind` + `protocol` + `model` 显式描述。

## 3. 当前默认拓扑

```text
chat:
  /chat → fallback.js（既有三级链路，不改）
         GLM 主 → 知乎直答备 → 本地预设

Agent:
  /agent/run → Agent Runtime → ModelManager
         → 默认只注册 GLM（glm-chat）
         → 最终整理失败时 Runtime 本地模板

summary / learning / intent:
  阶段二十二未迁移，仍直接调用既有 provider（审计中已记录）
```

- 默认 `createDefaultModelManager()` 只注册 GLM。
- 通用 Provider 列表不包含 `zhihu`；即使调用方把 `zhihu` 放进 `providers`，Manager 也会显式跳过。
- `fallback.js` 保持原行为，不改知乎定位、不改主模型。

## 4. 关键文件

| 文件 | 职责 |
|---|---|
| `agent-core/model-manager.js` | Adapter/Registry/Manager、统一调用、能力、默认 GLM |
| `agent-core/model-errors.js` | 统一模型错误、安全 details 过滤 |
| `agent-core/model-url.js` | Base URL 校验、Chat Completions URL 构造 |
| `agent-core/providers/openai-compatible.js` | OpenAI 兼容适配器 |
| `agent-core/providers/errors.js` | 新增模型错误码与公开文案 |
| `agent-core/agent/completer.js` | Agent 规划/整理经 Manager |
| `agent-core/server.js` | 可注入 `modelManager`，默认 manager |
| `agent-core/test/test-model-manager.js` | Manager/Registry/Adapter 测试 |
| `agent-core/test/test-openai-compatible.js` | OpenAI 适配器 Mock/SSE/错误测试 |

## 5. 扩展方式（未来）

新增 OpenAI 兼容供应商：

1. 创建 `createOpenAiCompatibleProvider(...)`；
2. 用 `createProviderAdapter(...)` 包装；
3. 注册到 Registry；
4. 显式声明能力；
5. 不修改 Agent Runtime 或工具执行器业务代码。

新增非兼容协议供应商：实现同样的 `complete`/可选 `chat`/`stream` 契约，新增专用 adapter，再注册。

## 6. 非目标与边界

- 不内置真实第三方 API Key，不消耗真实额度。
- 不实现模型管理 UI、用户 Key 持久化、云端同步。
- 不实现自动模型路由 UI；调用顺序由配置/注册表决定。
- 不把知乎直答改造成 OpenAI 兼容模型。
- 不重写 Agent Runtime；只替换模型调用出口。
- 不迁移 summary/learning/intent（阶段二十二只记录，后续评估）。

## 7. 兼容性

- 现有 `/chat` 请求/响应不变。
- 现有 `/agent` 任务状态与结果形状不变。
- 现有工具系统不变。
- 现有 `.env` 配置继续用于 GLM/知乎。
- 旧调用方可继续直接使用 `providers/*`；新代码优先走 Manager。

## 8. 验收映射

| 要求 | 状态 |
|---|---|
| 统一 Provider 接口 | 已实现（Adapter 契约） |
| Model Manager / Registry | 已实现 |
| 统一响应/错误 | 已实现 |
| 能力声明 | 已实现（三态） |
| OpenAI 兼容 Adapter | 已实现（Mock 验证） |
| GLM 默认主模型 | 已实现 |
| Agent Runtime 经 Manager | 已实现 |
| 知乎独立 | 已实现 |
| 真实第三方 API | 未接入（NOT TESTED） |
| 模型管理 UI | 明确不实现 |

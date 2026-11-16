# 阶段二十二：模型能力声明

> 原则：**未知即 unknown，不因为“OpenAI 兼容”就默认支持工具调用、JSON 输出或流式。**

## 1. 能力键

| 键 | 含义 | 取值 |
|---|---|---|
| `textChat` | 基本文本对话 | true/false/unknown |
| `multiTurn` | 多轮消息 | true/false/unknown |
| `streaming` | 流式输出 | true/false/unknown |
| `toolCalling` | Function/Tool Calling | true/false/unknown |
| `structuredOutput` | JSON/结构化输出 | true/false/unknown |
| `cancellation` | 可取消请求 | true/false/unknown |
| `multimodal` | 多模态输入 | true/false/unknown |
| `contextTokens` | 上下文窗口 | 正整数或 `unknown` |
| `maxOutputTokens` | 输出上限 | 正整数或 `unknown` |

兼容阶段二十一：`chat`、`complete` 仍保留。

## 2. 当前声明

| Provider | 文本 | 多轮 | 流式 | 工具 | 结构化 | 取消 |
|---|---|---|---|---|---|---|
| GLM（默认） | true | true | false | false | unknown | true |
| OpenAI 兼容 | true | true | unknown（可由配置声明） | unknown | unknown | true |

- OpenAI 兼容 Adapter 的 HTTP 层支持 SSE/tools，但**模型是否支持**必须由调用方/配置显式声明。
- 未声明时 Manager 的 `capability()` 返回 `unknown`，`supports()` 返回 false。
- 不把 adapter 的协议能力混同模型能力。

## 3. 选择行为

`createModelManager` 在自动尝试时：

- `enabled === false` → 跳过；
- `configured === false` → 跳过；
- `capabilities.complete === false` → 跳过；
- `capabilities.complete === unknown` 不阻止调用（未知不代表不可用），但调用方可用 `supports()` 做严格判断。

未来任务级路由（阶段二十三/二十四）可在启动 Agent 前检查：

```js
if (manager.capability(providerId, "toolCalling") !== "supported") {
  // 阻止需要工具调用的模型，返回 CAPABILITY_UNSUPPORTED
}
```

## 4. 动态探测（未实现）

本阶段只做**声明式能力**：

- 不向供应商发探测请求；
- 不根据模型名猜测能力；
- 不自动信任 `/models` 返回的功能；
- 不把真实测试通过的结果写死为通用能力。

未来可在显式配置/用户确认后加入探测，并记录证据来源与时间。

## 5. 验收状态

| 项 | 状态 |
|---|---|
| 三态能力声明 | PASS |
| unknown 不默认支持 | PASS |
| GLM 能力表 | PASS |
| OpenAI Adapter 能力可配置 | PASS |
| 任务级能力拦截 | DESIGNED ONLY（Manager 提供 `capability`，Runtime 尚未强制） |
| 真实能力探测 | NOT TESTED / 未实现 |

# 阶段二十四：Token 预算与最近对话选择

> 版本：0.24.0  
> 重要：本文中的“token”是本地保守估算，不是供应商计费 token。

## 1. 模型窗口来源

`resolveModelWindow(modelManager, defaults)` 每轮读取当前默认模型：

```js
const capabilities = modelManager.getDefault().capabilities;
contextTokens = capabilities.contextTokens || 8192;
maxOutputTokens = capabilities.maxOutputTokens || 1200;
```

- 模型声明了数值才使用真实值；
- 缺失/未知/非法时使用 `CONTEXT_DEFAULT_WINDOW=8192`、`CONTEXT_DEFAULT_OUTPUT=1200`；
- 返回 `estimated=true` 表示至少一个值是保守默认；
- 模型切换后下一轮自动按新窗口计算，不缓存旧模型预算。

当前默认 GLM 的内置能力未声明可靠上下文窗口，因此正常运行时使用保守默认值，不能把 8192 宣称为 GLM 的真实上限。

## 2. 估算方式

- 文本 token ≈ Unicode 字符数；
- 每条消息额外 4 token；
- 不是 BPE/供应商 tokenizer 的精确值；
- 预算保留安全余量，宁可提前压缩，不依赖精确计数。

## 3. 预算公式

```
可用输入 = max(800, 模型窗口 - 输出预留 - 安全余量 - 系统提示占用)
摘要预算 = 可用输入 × 0.25
任务预算 = 可用输入 × 0.10
历史预算 = min(可用输入 × 0.55, 可用输入 - 摘要 - 任务 - 当前消息)
```

默认配置：

| 配置 | 默认值 | 作用 |
| --- | --- | --- |
| `contextTokens` | 8192（未知时） | 模型窗口 |
| `maxOutputTokens` | 1200（未知时） | 输出预留 |
| `safetyTokens` | 800 | 安全余量 |
| `systemTokens` | 900 | 系统提示基础占用 |
| `historyRatio` | 0.55 | 最近对话预算比例 |
| `summaryRatio` | 0.25 | 摘要预算比例 |
| `taskRatio` | 0.10 | 任务状态预算比例 |
| `currentReserveTokens` | 200 | 当前消息额外预留 |
| `summaryMaxChars` | 1800 | 摘要渲染上限 |
| `taskMaxChars` | 600 | 任务渲染上限 |
| `maxPromptMessages` | 60 | 单次 prompt 消息硬上限 |

## 4. 最近对话选择

`selectRecentMessages(messages, { budget, maxMessages })`：

1. 从最新消息向前累计；
2. 只保留完整 user/assistant 轮次，不允许以 assistant 开头；
3. 不超过历史预算；
4. 不超过 `maxPromptMessages=60`；
5. 返回按时间正序的数组。

因此“最近对话”不是固定八轮，也不是固定 60 条；实际数量由模型窗口、消息长度、摘要/任务占用共同决定。

## 5. 超预算处理

- 单条当前用户消息本身超过历史预算：返回 `413 INVALID_REQUEST`，不静默截断。
- 历史消息超预算：裁剪最早消息；被裁部分由滚动摘要/本地摘要兜底。
- 摘要本身超预算：按字符上限截断；不破坏 JSON 输入（摘要已在 Prompt 中渲染为文本）。
- 工具调用参数与 JSON 结构不进入聊天上下文裁剪路径；Agent Runtime 使用独立上下文。
- 如果仍无法构建安全上下文：返回明确错误，而不是无限裁剪当前消息。

## 6. 返回给前端的上下文信息

`/chat` 在启用 ContextManager 时返回：

```json
{
  "context_info": {
    "managed": true,
    "summary_version": 2,
    "summary_due": false,
    "dropped_messages": 40,
    "messages_used": 59,
    "estimated_context_tokens": 3091,
    "persisted": true
  }
}
```

- `estimated_context_tokens` 是本轮选中的消息 + 摘要 + 任务 + 系统占用的估算和；
- `persisted=false` 表示回复已返回但会话保存失败；
- 前端不使用这些字段做模型决策，只用于状态/调试。

## 7. 实测数据

- 50 轮真实 GLM：`messages_used=59`，`estimated_context_tokens≈3091`，`dropped_messages` 从 2 增长到 40；原始消息 100 条仍保留。
- 30 轮真实 GLM：`messages_used=59`，未发生丢弃，`summary_v=0`。
- 5/8/15 轮：分别使用 9/15/29 条消息。
- 入参仍限制 20 条；服务端内部降级路径放宽到 64 条，避免第 11 轮把历史误判为非法请求。

## 8. 已知限制

- 字符估算对英文/代码可能偏低或偏高；当前只用保守余量抵消，不声称精确。
- 系统提示占用固定 900 token 起步；实际提示更长时由安全余量吸收，未做逐 token 精确计算。
- 未接入供应商 usage 做自适应校准。
- 摘要/任务预算按比例分配，未根据任务复杂度动态调整比例。

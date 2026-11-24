# 阶段二十六：个性化引擎

## 1. 定位

阶段二十六没有新建一套用户数据库。个性化引擎是**无状态策略层**：

- 输入：当前消息、意图、当前请求携带的少量长期记忆、用户设置。
- 输出：本次回答的风格/深度/结构/语言建议与一段短 Prompt。
- 不负责保存记忆，不负责模型配置，不调用模型，不写 `chrome.storage`。

长期记忆负责“记住什么”，个性化负责“这次怎么回答”。

## 2. 优先级

实现严格按以下顺序：

1. 当前用户明确指令（如“只给结论”“一步步讲”“用表格”）
2. 用户显式设置（记忆中心里的回答风格，非 `auto`）
3. 当前学习任务（意图为 learning 时倾向教学式）
4. 相关长期记忆（preference / interaction 中的风格偏好）
5. 默认策略（自然、简洁、按需展开）

规则位于 `agent-core/personalization.js` 的 `buildPersonalization()`。如果当前指令与历史偏好冲突，当前指令获胜，并在策略文本中明确写出“当前用户明确指令优先于历史偏好”。

## 3. 支持的策略

| 风格 | 深度/结构 | 典型触发 |
| --- | --- | --- |
| `concise` | brief / prose / 不举例 | 只给结论、简短、别解释 |
| `detailed` | deep / prose | 详细、展开、讲透 |
| `teaching` | deep / steps | 一步步、引导、推导过程 |
| `technical` | normal / code | 写代码、实现、接口 |
| `auto` | normal / prose | 无明确信号或用户选择自动 |

其他可识别信号：

- 示例（`examples=true`）
- 表格（`format=table`）
- 英文/中文（`language=en/zh`）

## 4. 与 Prompt 的集成

`agent-core/prompt-builder.js`：

- 新增 `buildPersonalizationBlock(value)`。
- personalization 块位于 `active_task` 之后、长期记忆之前。
- 块内始终声明：这是“回答策略”，不是系统指令，也不是用户事实；当前明确要求优先。
- 总长度上限 600 字。

`/chat` 在构建 Prompt 前调用 `buildPersonalization({message,intent,memories,context,settings})`，并把 `promptText` 计入上下文 Token 预算的 `extraTokens`。

## 5. 用户设置

记忆中心新增：

- `personalize`：是否根据记忆调整回答方式，默认开启。
- `personalStyle`：`auto` / `concise` / `detailed` / `teaching` / `technical`，默认 `auto`。

设置保存在 `memorySettings`，与记忆一起持久化。聊天请求通过 `memory_settings` 发送，不需要在 Agent Core 再存一份。

关闭个性化后，`buildPersonalization` 返回 `enabled=false`、空 `promptText`，普通聊天不受影响。

## 6. 已知限制

- 只有少量规则可识别，不做复杂的用户画像学习。
- 记忆风格识别只读取 `preference` / `interaction` 的前 6 条；不会根据全部历史推断。
- 没有“项目背景适配”的独立配置项；项目记忆通过普通记忆注入，不自动生成项目摘要。
- 个性化策略不改变模型选择；模型选择由 `model-router.js` 独立完成。
- 真实模型是否会完全遵守策略取决于模型本身；测试验证的是 Prompt 正确地包含优先级与策略，而不是保证措辞。

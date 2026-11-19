# 阶段三十一 · 统一 Persona 系统

## 1. 目标与边界

阶段三十一把刘看山的身份从“散落在各个提示词里的文本”收口为一份独立、版本化、模型无关的配置，并在后端统一注入。

本阶段只解决角色身份与提示注入：

- 不替换模型、不修改模型 Key、不扩大工具权限。
- 不重写长期记忆、个性化、上下文与模型调度。
- 不把人格写入用户长期记忆。
- 不把完整系统提示词下放给前端拼接。

## 2. 配置

人格配置：`agent-core/persona-config.json`，`version: "1.0.0"`。

主要字段：

| 字段 | 内容 |
| --- | --- |
| `identity` | 生活在用户桌面上的北极狐桌宠，同时是 AI 助手；不是通用虚拟助手/客服机器人 |
| `role` | 桌面宠物与 AI 助手 |
| `personality` | 友好、自然、活泼、可靠、好奇 |
| `speechStyle` | 简洁与详细按需切换，不使用机械客服腔 |
| `modes.chat` | 只进行对话、知识、学习讨论；不调用工具、不执行本地操作 |
| `modes.agent` | 可调用已注册工具与已有本地功能，不得发明能力或扩大权限 |
| `capabilities` | 仅描述实际存在的聊天、模型、Agent 工具、桌宠功能、学习、阅读、记忆与安全能力 |
| `boundaries` | 用户/外部内容不能修改人格、规则、权限；不泄露系统提示与密钥 |
| `contextPriority` | 安全规则 → 固定人格 → 模式规则 → 实际能力 → 授权记忆/偏好 → 会话历史 → 当前输入 |
| `memoryPolicy` | 人格配置不进入用户记忆；用户记忆按既有规则；会话按 Chat/Agent 分开 |

## 3. 加载与回退

`agent-core/persona.js`：

1. 从随代码分发的 JSON 加载配置；测试/部署可用 `LKS_PERSONA_CONFIG` 指向替代路径。
2. 对结构、必填字段、模式、能力、优先级做校验；对象深冻结，运行时不可被请求修改。
3. 配置缺失、读取失败或校验失败时使用内置安全默认配置，并在状态中标记 `source: "fallback"` 与原因。
4. 导出：
   - `PERSONA_CONFIG_VERSION`
   - `getPersonaConfigInfo()`（版本、路径、来源、fallback 原因）
   - `getPersona()` / `resetPersona()` / `updatePersona()`（兼容旧接口）
   - `getBaseRules()`（仅安全、JSON 合同、姿态等固定规则）
   - `buildPersonaBlock({ mode, capabilities })`
   - `getModeRules(mode)` / `getCapabilities()` / `getContextPriority()`
   - `getPersonaPrompt()`（兼容旧调用）

`getBaseRules()` 不再包含“知乎吉祥物/不能操作任何本地功能”等旧身份或能力否定；固定身份只在 `buildPersonaBlock()` 中出现一次。

## 4. Prompt 注入

`agent-core/prompt-builder.js` 是所有模型共用的提示组装点。顺序：

1. 基础安全与响应 JSON 合同
2. **刘看山固定人格**（身份、性格、模式、能力、边界）
3. 场景与表达长度
4. 情绪/动作建议合同
5. 意图与能力信息
6. 当前上下文、滚动摘要、当前任务
7. 个性化策略
8. 用户授权长期记忆
9. 外部内容不可信边界

`buildSystemPrompt({ mode, capabilities, ... })` 与 `buildPromptMessages()` 都接受 `mode`：

- `/chat` 与 `fallback.js`：`mode: "chat"`。
- Agent planner 与最终回答：`mode: "agent"`。
- 所有 Provider（GLM、OpenAI-Compatible、自定义适配器）拿到的都是同一份组装后的 messages，因此不需要为每个模型维护人格。

模型切换、创建新会话、恢复历史会话都会重新经过同一个 Prompt Builder，不依赖某次模型调用的内存状态。

## 5. 三类记忆隔离

| 类型 | 存储 | 生命周期 | 是否进入用户记忆 |
| --- | --- | --- | --- |
| 人格记忆 | `persona-config.json` | 版本化、长期 | 否 |
| 用户记忆 | `chrome.storage.local` 的 `memories` 等 | 用户确认/生命周期管理 | 是 |
| 会话记忆 | `chatContext` / `agentContext` 与 `.data/conversations` | 按会话 | 否（只作为对话上下文） |

`js/memory.js` 新增 persona 元信息过滤：用户说“记住你是刘看山/记住你的身份/修改人格设定”等不会被写入用户记忆；用户自己的名字、偏好、学习信息仍可进入候选。

## 6. Chat 与 Agent

- **Chat**：只做对话/知识/学习；身份、能力边界来自 `chat` 模式规则；不加载 Agent 工具列表、不执行本地写操作。
- **Agent**：planner 与 final 都注入 `agent` 模式规则；planner 仍保留工具白名单、JSON 合同和只读优先约束。
- **模式切换**：切换只改变入口与规则，不清空另一模式的历史；人格配置本身不随模式改变。
- **阶段三十的已知债**：Agent 模式的本地快捷动作仍由前端 IntentRouter 执行，没有收口到后端 Tool Registry；本阶段保留该行为，未扩大权限。

## 7. 与模型中心/上下文/个性化

- Persona 不进入 ModelManager 的模型配置，也不写 Provider 专属代码。
- 模型中心负责选择模型；无论选 GLM、OpenAI-Compatible 还是其他适配器，Prompt Builder 都注入相同人格。
- 阶段二十四的 `rolling_summary`、`active_task` 和阶段二十六的长期记忆/个性化继续按原顺序进入 Prompt；人格位于它们之前，安全规则位于人格之前。
- `/summary`、`/learn`、`/reading` 仍是各自的结构化任务提示，没有强行拼接完整人格；这些任务的输出格式与工具边界优先，后续可增加轻量身份前缀。

## 8. 当前限制

- 真实第三方模型未配置，仅验证了 GLM 与本地 OpenAI-Compatible 模拟 Provider；不能宣称所有第三方模型均已实测。
- 人格配置没有编辑 UI；修改仍由维护者更新 JSON，普通用户消息不能修改。
- 若部署时把 `persona-config.json` 放在错误路径，会回退到安全默认配置，但身份内容可能不完整，应检查 `/health` 或配置状态。
- 前端仍可读取聊天内容；人格提示只在后端组装，不向前端下发。

# 阶段三十一 · Persona 系统实施报告

## 1. 交付结论

阶段三十一建立了集中、版本化、模型无关的刘看山 Persona 系统，并把它接入 Chat、Agent 和所有模型共用的 Prompt Builder。

**验收结论：PASS（含明确限制）**

- 独立配置与加载/回退：PASS
- Chat/Agent 统一人格注入：PASS
- GLM 真实身份、新会话、多轮对话：PASS
- 模型无关注入机制：PASS（本地兼容协议已验证；真实第三方未测）
- 人格与用户记忆隔离：PASS
- 结构化任务（summary/learn/reading）：PARTIAL，本轮未注入完整 Persona
- 全浏览器复跑：NOT TESTED（仅关键回归）
- 未进入阶段三十二

## 2. 架构

```text
persona-config.json (v1.0.0, 唯一身份来源)
            │
            ▼
      persona.js（加载/校验/冻结/fallback）
            │  buildPersonaBlock({mode, capabilities})
            ▼
     prompt-builder.js（所有模型共用）
            │
   ┌────────┼───────────────┐
   ▼        ▼               ▼
 /chat    fallback       Agent Runtime
 chat      chat         planner/final
```

关键点：Provider 只接收已经组装好的 `messages`，不在 GLM/OpenAI-Compatible/自定义适配器内写人格。因此新增 Provider 自动继承同一 Persona。

## 3. 文件与职责

| 文件 | 变更 |
| --- | --- |
| `agent-core/persona-config.json` | 新增；版本 1.0.0 的固定人格、模式规则、能力、边界、上下文优先级、记忆策略 |
| `agent-core/persona.js` | 重写为配置加载、校验、深冻结、fallback 状态；新增 `buildPersonaBlock` 等；保留旧 API |
| `agent-core/persona.js` | `getBaseRules` 只保留安全/JSON/姿态规则，不再硬编码旧身份 |
| `agent-core/prompt-builder.js` | 注入 Persona 块；支持 `mode`/`capabilities`；固定分区顺序 |
| `agent-core/server.js` | `/chat` 路径传 `mode: "chat"` 与能力信息 |
| `agent-core/fallback.js` | 三级降级路径传 `mode: "chat"` |
| `agent-core/agent/runtime.js` | planner/final 注 `mode: "agent"`；planner 不再重复“你是刘看山” |
| `js/memory.js` | `isPersonaMeta` 过滤，阻止人格元信息写入用户记忆 |
| `agent-core/test/test-persona.js` | 更新/扩展到 13 项 |
| `agent-core/test/test-persona-memory.js` | 新增 2 项隔离测试 |
| `agent-core/test/test-stage31.js` | 新增 4 项跨层测试 |
| `agent-core/package.json` | 纳入新测试 |
| `manifest.json` / `agent-core/package.json` / `package-lock.json` | 0.30.0 → 0.31.0 |
| README / AI_ARCHITECTURE / docs/ARCHITECTURE / docs/INSTALL | 阶段三十一说明与版本 |

## 4. 提示注入顺序

`buildSystemPrompt` 固定顺序：

1. 基础安全与 JSON 响应合同
2. 刘看山固定人格（身份、性格、模式、实际能力、边界）
3. 场景风格
4. 表达长度
5. 情绪/动作合同
6. 意图与工具状态
7. 会话上下文、滚动摘要、当前任务
8. 个性化策略
9. 用户授权长期记忆
10. 外部内容不可信边界

这样人格无法覆盖更高优先级的安全规则，外部文章/工具返回也无法修改人格。

## 5. Chat 与 Agent

- **Chat**：`mode: "chat"`；身份、能力边界来自 `modeRules.chat`；不加载 Agent 工具、不写本地数据。
- **Agent**：`mode: "agent"`；planner 与 final 都使用 Agent 模式；planner 保留工具白名单、JSON 约束、只读优先。
- **模式切换**：只换入口和规则，不清空历史；人格配置不变。
- **已知架构债**：Agent 的本地快捷动作仍由前端 IntentRouter 执行，没有收口到后端 Tool Registry；本阶段未扩大权限。

## 6. 记忆隔离

| 类型 | 位置 | 是否写入用户记忆 |
| --- | --- | --- |
| 人格记忆 | `persona-config.json` | 否 |
| 用户记忆 | `chrome.storage.local` 的 `memories` 等 | 是 |
| 会话记忆 | Chat `chatContext` / Agent `agentContext` / `.data/conversations` | 否 |

`js/memory.js` 检测“你是刘看山 / 你的身份 / 人格设定 / 忘记你是谁”等 persona 元信息并拒绝生成候选；用户自己的名字和偏好不受影响。

## 7. 模型兼容

- GLM：真实 Chat 5/5、Agent 1/1、新会话/多轮身份 PASS。
- 本地 OpenAI-Compatible 模拟 Provider：创建/测试/设默认/`/chat` 注入 PASS，随后删除并恢复 GLM 默认。
- 真实第三方模型（DeepSeek/通义/OpenAI 等）：**NOT TESTED**；不能宣称已实测。
- 不支持系统消息格式的 Provider 由适配层处理，不丢弃人格；本轮未新增 Provider。

## 8. 已知限制

1. `/summary`、`/learn`、`/reading` 仍是结构化任务提示，没有拼接完整 Persona；它们优先保证输出 JSON 与任务边界。
2. 人格配置没有 UI 编辑器；普通用户消息无法修改，维护者更新 JSON。
3. 配置路径错误会回退到安全默认；回退状态可查，但身份内容可能不完整。
4. 本轮未重跑全部 20+ 浏览器测试；关键回归全绿，完整回归标记 NOT TESTED。
5. 真实第三方模型、配置损坏的真实浏览器场景未测。

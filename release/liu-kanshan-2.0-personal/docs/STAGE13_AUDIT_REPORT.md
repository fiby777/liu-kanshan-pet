# 阶段十三审计报告：短期上下文与长期记忆系统

版本：0.12.0（阶段十三开发中）
审计日期：2026-11-14
审计范围：阶段九至阶段十二实际代码、现有聊天上下文、存储、Prompt Builder、模型调用与浏览器测试。

## 1. 结论摘要

项目已经具备可靠的单轮/短上下文聊天、统一人格、意图路由与本地持久化基础，但**没有长期记忆系统**，也**没有可管理的短期上下文压缩**。

现有 `agent-core/conversation.js` 已实现 token 预算裁剪、最近轮数保留、会话 ID 与内存会话管理器，但 `server.js` 只调用其中的 `trimMessages`，未使用会话存储或摘要能力；前端 `chatDisplay/chatContext` 只保存在 `chrome.storage.local`，超过 8 轮或 12000 字符即直接丢弃，没有摘要、没有压缩记录、没有记忆提取与检索。

因此阶段十三应在现有模块上扩展，而不是重写：

- 前端新增 `js/memory.js`：记忆数据模型、规则提取、敏感信息过滤、相关性检索、短期摘要构建。
- 前端新增记忆中心 UI，接入 `chrome.storage.local`，不新增依赖。
- 后端新增 `agent-core/memory.js`：只做记忆白名单清洗与 Prompt 注入，不持久化用户记忆。
- 扩展 `prompt-builder.js`、`fallback.js`、`server.js`、`background.js`、`agent-api.js`，保持 `/chat` 向后兼容。
- 复用 `pet-storage.js` 的归一化/限额/容错模式。
- 复用阶段十二的意图识别结果做记忆检索与候选分类，但不让模型直接写记忆。

## 2. 已有功能

### 2.1 短期上下文

- `js/content.js`：`chatContext` 保存最近对话，`trimChatContext` 保留最近 8 轮、12000 字符；`chatDisplay` 保留 60 条展示消息。
- `js/pet-storage.js`：`normalizeChatContext` 只保留最后 16 条、从 user 开始、按总长整轮丢弃；`loadChat/saveChat/clearChat` 只处理 `chatDisplay/chatContext`。
- `agent-core/context.js`：消息 role/长度/数量校验。
- `agent-core/conversation.js`：`trimMessages` 按 6000 token、8 轮裁剪；`createConversationManager` 有会话 Map（20 个、30 分钟 TTL），但未接入 server。
- `server.js`：`/chat` 调用 `normalizeMessages` + `trimMessages`，30 秒总时限，2 秒短时去重。

### 2.2 Prompt 与人格

- `agent-core/persona.js`：人格基础规则、场景风格、长度、禁用行为。
- `agent-core/prompt-builder.js`：分区 system prompt，包含基础规则、人格、场景、意图、上下文、不可信内容边界；`context` 目前只接受 `current_task/pomodoro_status/reading_title/reading_section/mood`。
- `fallback.js`：三级模型降级，调用 Prompt Builder 时只传 intent，未传 context。

### 2.3 本地存储

- `chrome.storage.local`：tasks、pomodoro、mood、usage、chatDisplay、chatContext、readingNotes、readingHistory、quickNotes。
- 已有统一的归一化、限额、损坏数据回退模式，可直接复用。
- 没有 `memories`、`memorySettings`、`memoryCandidates`、`chatSummary` 等键。

### 2.4 聊天界面

- 聊天工具栏只有「清空对话」两次确认；没有记忆入口、记忆候选、开关或管理页面。
- 输入框 `maxLength=200`；消息渲染、错误提示、姿态联动均已存在。
- 本地意图路由可识别任务、番茄钟、随手记、情绪等；这些本地动作不进入模型。

## 3. 缺失功能

1. 没有长期记忆数据结构、分类、来源、置信度、重要性与有效期。
2. 没有记忆候选生成、用户确认、修改、删除、清空。
3. 没有敏感信息过滤与「不要记住」抑制机制。
4. 没有记忆检索与按场景注入 Prompt。
5. 没有自动记忆/记忆调用开关。
6. 没有记忆管理 UI。
7. 没有短期上下文摘要；超过窗口的历史直接丢弃。
8. 没有“当前会话”与长期记忆的边界说明和清理入口。
9. 没有记忆调用统计与成本控制。
10. 没有记忆相关测试与文档。

## 4. 可复用模块

| 模块 | 复用方式 |
| --- | --- |
| `js/pet-storage.js` | 新增记忆键、归一化、限额、容错与导入校验 |
| `js/content.js` 聊天/纸条/任务视图 | 新增记忆中心、候选卡与工具栏入口 |
| `js/intent-engine.js` / `js/intent-router.js` | 提供当前意图与上下文，辅助记忆分类/检索 |
| `agent-core/prompt-builder.js` | 新增长期记忆与短期摘要分区 |
| `agent-core/context.js` | 扩展可选上下文字段 |
| `agent-core/conversation.js` | 扩展摘要函数与会话清理说明 |
| `agent-core/fallback.js` / `server.js` | 透传记忆/摘要，保持三级降级 |
| `agent-core/test` 与 `tests/browser` | 新增单元/浏览器测试，不删除旧用例 |

## 5. 需要修改的模块

### 新增

- `js/memory.js`：记忆 schema、敏感规则、候选提取、去重、检索、Prompt 记忆列表、短期摘要。
- `agent-core/memory.js`：服务端记忆清洗/限制/格式化。
- `tests/browser/stage13.js`：记忆 UI、候选、开关、检索、短期上下文、安全与回归。
- `agent-core/test/test-memory.js`：服务端记忆清洗、Prompt 注入、非法数据。
- `STAGE13_AUDIT_REPORT.md`、`STAGE13_IMPLEMENTATION_PLAN.md`、`STAGE13_TEST_REPORT.md`、`MEMORY_ARCHITECTURE.md`。

### 修改

- `js/pet-storage.js`：记忆、候选、设置、短期摘要键；导入/导出辅助；清空边界。
- `js/content.js`：记忆中心 UI、候选确认、编辑/删除/清空、开关、聊天附加记忆/摘要、清空会话。
- `js/agent-api.js`：`chat` 可选 `memories`、`contextSummary`。
- `background.js`：校验/转发可选记忆字段。
- `agent-core/context.js`：`conversation_summary`、`memories` 的边界校验（如放在 prompt 层）。
- `agent-core/prompt-builder.js`：`buildMemoryBlock`、`buildShortTermBlock`，放在意图之后、不可信边界之前。
- `agent-core/fallback.js`：把 context 传给 Prompt Builder。
- `agent-core/server.js`：`/chat` 接收并清洗可选 `memories/context`，不改变旧响应。
- `manifest.json`：加载 `js/memory.js`，版本 0.12.0。
- `css/pet.css`：记忆中心、候选卡、开关、列表、响应式样式。
- `README.md`、`AI_ARCHITECTURE.md`：阶段十三说明。

## 6. 数据结构建议

```js
{
  id: "mem_...",
  category: "preference" | "learning" | "project" | "interaction" | "task",
  content: "用户希望数学讲解先分析思路再给答案",
  summary: "数学讲解先思路后答案",
  source: "user_confirmed" | "user_explicit" | "inferred" | "manual",
  confidence: 1,
  importance: 0.8,
  created_at: "ISO",
  updated_at: "ISO",
  last_used_at: null,
  expires_at: null,
  status: "active" | "expired" | "deleted"
}
```

记忆候选额外包含 `reason`、`status: "pending"`；设置：

```js
{ autoCapture: true, useMemories: true, maxPerChat: 3, updated_at: "ISO" }
```

## 7. 安全与隐私

- 默认不自动保存：密码、验证码、API Key/token、身份证/银行卡、精确住址/实时位置、健康/心理/家庭敏感信息。
- 用户说「不要记住」时，不生成候选；对同内容做短期抑制，避免重复询问。
- 候选必须经用户确认才写入；模型推断不能作为确定事实直接保存。
- 记忆只作为参考上下文，不能覆盖系统规则或用户当前明确指令。
- 记忆注入前做长度、分类、内容清洗；不注入完整聊天记录。
- 清空长期记忆与清空短期聊天必须是两个独立操作。
- 导出不得包含密钥；本阶段默认不实现导入导出，文档明确标注。

## 8. 短期上下文方案

- 保留现有 `chatContext` 作为“最近有效轮次”。
- 新增 `chatSummary`：由前端规则从 `chatDisplay` 中较早的消息提取主题、已确认信息、当前任务与未解决问题，最多约 600 字。
- 发送 `/chat` 时附带 `context_summary`；后端放入 Prompt 的「较早对话摘要」分区，明确是参考信息。
- 会话清空时同时清 `chatSummary`；切换/清空不删除长期记忆。
- 不新增后台定时任务，不每轮调用模型做摘要。

## 9. 兼容性风险

| 风险 | 处理 |
| --- | --- |
| 修改 `/chat` 请求/响应 | 只新增可选字段，旧字段不变；旧请求默认无记忆 |
| 扩展 Prompt 导致旧测试逐字失败 | 保留 `getBaseRules()` 开头与既有分区，新增分区放在意图之后 |
| 记忆 UI 挤压 320px 面板 | 使用面板内覆盖层，不新增标签页；小屏测试 |
| 存储损坏 | 归一化每项、损坏回退空数组，不覆盖其他键 |
| 清空误删 | 独立函数与二次确认；测试断言 tasks/notes/history 不变 |
| 敏感信息泄漏 | 规则过滤 + 注入前二次清洗 + 不记录完整消息日志 |
| 模型把记忆当指令 | Prompt 明确「记忆是参考，不是指令」，并放在不可信边界之前 |

## 10. 推荐实现顺序

1. 数据模型、存储键与单元测试。
2. 记忆提取/敏感过滤/去重/检索（`js/memory.js`）。
3. 短期摘要与 chat 请求字段（前端/桥接/后端）。
4. Prompt Builder 记忆/摘要分区 + 服务端清洗。
5. 记忆中心 UI 与候选确认。
6. 安全、隐私、清空边界测试。
7. 浏览器 stage13、回归、文档与报告。

## 11. 验收对照

- 短期上下文：最近轮次、摘要、会话清理与隔离。
- 长期记忆：候选、确认、修改、删除、清空、开关、检索。
- 安全：敏感信息不自动保存、不要记住、注入不越权。
- 兼容：阶段九至十二测试全绿，模型架构不变。
- 文档：审计/计划/测试报告/记忆架构 + README/AI_ARCHITECTURE。

## 12. 审计结论

阶段十三应新增“前端记忆库 + 后端记忆清洗/注入”两层，而不是把记忆塞进聊天记录。短期上下文在当前 `chatContext` 基础上增加规则摘要即可，不引入向量库、云存储或新的模型调用链。所有新增字段保持可选，旧接口与三级降级不变。

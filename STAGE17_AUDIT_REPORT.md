# 阶段十七审计报告：聊天体验、性能与稳定性

> 审计对象：刘看山 2.0 AI 桌宠（阶段九至十六 + 自由拖动补丁）
> 当前版本：manifest / agent-core 0.16.0
> 审计方式：只读代码检查；本文件落盘前未修改产品代码。

## 1. 当前架构

- 前端：Manifest V3 扩展，原生 HTML/CSS/JS；桌宠 DOM 由 `js/content.js` 动态挂载。
- 后端：`agent-core/`，Node.js + Express，ESM，只监听 `127.0.0.1:3210`。
- 模型链保持不变：GLM-4-Flash（主）→ 知乎直答（备）→ `agent-core/presets.json` 本地预设。
- 前端不直接调用模型 API，不保存 API Key；后台仅通过 `/chat`、`/summary`、`/learn`、`/memory/analyze` 访问本地 Agent Core。

聊天调用链：

```text
输入框/发送
→ js/content.js sendMessage()
→ js/intent-router.js（本地功能优先）
→ js/agent-api.js chat()
→ Background Service Worker handleChat()
→ Agent Core POST /chat
→ conversation.trimMessages()（后端第二道预算）
→ fallback.createGenerateReply()
→ GLM / 知乎 / preset
→ providers/parse.js
→ response.js（reply/pet_state/emotion/action）
→ background 校验
→ content 渲染消息
→ 情绪/动作控制器
→ chrome.storage.local 持久化
```

## 2. 已确认的现状

### 2.1 聊天前端（`js/content.js`）

- `appendMessageRow()` 只使用 `textContent` 渲染，安全但**不支持 Markdown、代码块、列表和公式**。
- 每条消息保存了 `at` 时间，但界面**没有显示时间**。
- `appendMessageRow()` 默认 `messages.scrollTop = messages.scrollHeight`；用户向上查看历史时，新消息会**强制拉回底部**。
- 展示记录 `CHAT_DISPLAY_LIMIT=60`，上下文 `8` 轮 / `12000` 字符；两者分离。
- 输入框是单行 `<input maxLength=200>`：仅 Enter 发送，**不支持 Shift+Enter 换行、自适应高度**；中文输入法组合期间按 Enter 也可能误发送。
- `isSending` 是布尔锁；发送中再次按 Enter 会直接 return，输入内容保留但**没有明确状态提示**。
- 只有 `isSending` 与 loading 行，未建立 idle/sending/thinking/responding/success/error/fallback 的显式状态。
- 成功回复才写入 `chatContext`；失败/本地功能回复不进入模型上下文，这一点是正确的。
- `chatRequestSeq`/`requestId` 已能防止旧请求覆盖新结果；`clearChatHistory` 会使在途结果作废。
- 本地意图/feature 回复不调用模型，保留现有低成本路径。
- `persistChat()` 多次异步写 `chatDisplay`/`chatContext`；并发写入可能乱序，**存在旧快照覆盖新快照的风险**。

### 2.2 Background 与 API

- `background.js` `CHAT_TIMEOUT_MS=35000`，`validateChatPayload` 校验 scene/messages/role/长度，`handleChat` 带 `request_id` 与 `session_id`。
- `validateChatResponse` 校验 reply/pet_state/provider/fallback_level，可选透传 emotion/action。
- `js/agent-api.js` 页面侧超时 `38000ms`，超时会取消后台请求；无无限 loading。
- 后台消息监听每次只处理一次；无持久后台状态，符合 MV3。

### 2.3 Agent Core

- `/chat`：Content-Type、对象、scene、messages 校验；`normalizeMessages` 与 `trimMessages` 双层裁剪；`request_id` 透传；30 秒总时限；短时去重（同 session + 同最后一条 user，2 秒窗口）；统一错误中间件。
- `fallback.js`：GLM → 知乎 → preset；只对额度错误做 60 秒冷却；只对平台过载 1305 做有限重试；单次失败不会污染下一次请求。
- `prompt-builder.js`：安全/人格/场景/意图/上下文/短期摘要/记忆/不可信内容分区；历史 assistant 纯文本会归一化为 JSON 协议，避免第二轮起 `INVALID_RESPONSE`。
- `conversation.trimMessages`：按 8 轮 + 6000 token 估算裁剪；保留 system 与最后一条 user。
- 现有真实回归（上一专项）：连续 5 轮 / 10 轮均为 GLM，无降级污染。

### 2.4 存储与兼容

- `js/pet-storage.js` 使用 `chrome.storage.local`；聊天展示与上下文分开保存；旧数据通过 `normalizeChatDisplayEntry` / `normalizeChatContextEntry` 兼容。
- 任务、番茄钟、知识纸条、阅读、记忆、学习、情绪、主动交互、拖动位置均有独立键；本阶段不应修改这些数据格式。
- 现有测试：后端 315/315；浏览器 stage9–17、functional、edge 均通过（阶段十六/拖动收尾时）。

## 3. 问题分级

### P0（阻断核心使用）

当前审计未发现新的 P0 阻断问题。上一阶段已修复“第二轮起只走本地预设”的协议问题；本次需保留并回归验证。仍需在实施前用真实 5/10 轮确认当前 0.16.0 无回归。

### P1（明显影响体验/可靠性）

1. **消息可读性**：模型回复的 Markdown、代码块、列表、公式以纯文本显示，代码和公式难读。
2. **历史阅读被强制拉底**：用户上翻查看历史时，任何新消息/loading 都会跳到最底部。
3. **输入体验**：单行输入、无 Shift+Enter、无自适应高度；中文输入法组合期间 Enter 可能误发送。
4. **发送状态不清晰**：发送中按 Enter 无反馈；缺显式 sending/thinking/success/error/fallback 状态。
5. **时间缺失**：消息有 `at` 但不显示，长对话难以判断先后。
6. **存储写入竞态**：连续 append/append 后的 `persistChat()` 可能乱序，极端情况下旧快照覆盖新快照。
7. **快速连续发送**：当前直接忽略，不提示、不排队；用户可能误以为消息已发送。
8. **后端健康检查信息有限**：`/health` 只返回 `{ok:true}`，无法区分“配置是否加载”；但不能为验证模型频繁调用真实 API。

### P2（可后续优化）

- 多会话/会话切换（本阶段不强行开发）。
- 完整 Markdown 表格/脚注/数学排版（不引入外部库的前提下做基础展示）。
- 聊天记录搜索、导出、虚拟列表。
- 主动交互与聊天并存时的提示优先级细节。
- 更细的 Token 统计展示与成本面板。

## 4. 兼容性风险

- 修改消息渲染不能使用 `innerHTML`，不能让模型/网页内容执行 HTML/JS。
- 不能改变 `appendChatEntry` 的存储字段语义；旧 `chatDisplay` 必须可读。
- 不能改变 `/chat` 请求/响应契约；只能在前端展示层增强。
- 输入框从 `input` 改 `textarea` 会影响测试选择器 `.lks-input` 与面板高度；需保留 class、`value` 行为和 `setInput` 兼容。
- 自动滚动逻辑不能影响“新消息出现”测试等待。
- 存储写入队列不能改变 `saveChat`/`clearChat` 的返回语义，也不能吞掉错误。

## 5. 本阶段预计修改文件

- 新增：`js/chat-format.js`（安全 Markdown/时间格式化）、`tests/browser/stage17.js`、`STAGE17_TEST_REPORT.md`。
- 修改：`js/content.js`（渲染、输入、状态、滚动、持久化调用）、`css/pet.css`（Markdown/时间/输入/状态/跳转按钮）、`js/pet-storage.js`（串行写入队列）、`manifest.json`（加载 chat-format，版本 0.17.0）、`tests/browser/mock-agent-core.js`（多轮脚本响应），`README.md`、`AI_ARCHITECTURE.md`。
- 后端预期**无需改业务逻辑**；仅做回归和必要的测试补充。`/health` 的扩展信息因现有测试约定“只返回 ok”暂缓，避免无收益契约变更。

## 6. 结论

阶段十七不应重写聊天系统，而应在现有安全渲染、请求序号、三级降级和存储结构上做增量优化。优先级为：先验证连续对话（P0 回归）→ 聊天渲染/输入/状态/滚动（P1）→ 存储串行化（P1）→ 性能与兼容性回归（P2）。不改变模型架构、不新增依赖、不破坏阶段九至十六功能。

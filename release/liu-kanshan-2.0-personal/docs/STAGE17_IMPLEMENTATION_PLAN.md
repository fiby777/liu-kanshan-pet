# 阶段十七实施计划：聊天体验、性能与稳定性

> 依据 `STAGE17_AUDIT_REPORT.md`。严格按 P0 → P1 → P2 增量实施，不重写既有模块。

## 1. 目标与边界

目标：让连续聊天稳定可恢复、消息易读、输入自然、状态清晰、历史不被打断、数据写入不丢；保持 GLM-4-Flash → 知乎直答 → 本地预设，前端不直连模型、不存 Key。

不做：新模型供应商、云端/账号/数据库、React/Vue、重写聊天、改变 `/chat` 契约、删除用户数据、复杂多会话、外部 Markdown/KaTeX/CDN。

## 2. P0：连续对话与降级回归

| 任务 | 文件 | 验收 |
| --- | --- | --- |
| 真实 5/10 轮连续对话 | 现有 `/chat` + 真实 Agent Core | 每轮 `provider=glm`、`fallback_level=1`，无 `INVALID_RESPONSE` |
| 第二轮失败、第三轮恢复 | `agent-core/test/test-fallback.js` 已有 27 | 第二轮按降级，第三轮重新尝试 GLM |
| 历史协议归一化 | `agent-core/prompt-builder.js` 已有 | 纯文本 assistant 历史被包装为 JSON，仅影响提交给模型的消息 |
| Mock 多轮 UI | `tests/browser/stage17.js` + Mock | 连续 5 轮回复按顺序显示，requestId 不串轮 |

本阶段不改 fallback 路由；若回归发现问题，只在原模块做最小修复并补单测。

## 3. P1：聊天渲染与阅读体验

### 3.1 安全 Markdown 渲染

新增 `js/chat-format.js`（IIFE `window.LiuKanshanChatFormat`）：

- `renderInto(container, text)`：只用 `document.createElement`/`textContent`，绝不 `innerHTML`。
- 块级：段落、`#`/`##`/`###` 标题、`-`/`*` 列表、`1.` 有序列表、`>` 引用、``` 代码块、`---` 分隔线。
- 行内：`` `code` ``、`**粗体**`、`*斜体*`、`[文本](https?://...)`、裸 http(s) 链接、`$...$` 以等宽公式样式展示。
- 链接只允许 http/https，`target=_blank`、`rel=noopener noreferrer`；拒绝 javascript/data。
- `formatTime(at)`：当天 HH:mm，跨天 M/D HH:mm；无效时间返回空。
- 不对代码块内容做行内解析；不执行 HTML。

修改 `appendMessageRow`：把文本放入 `.lks-md`，不再直接 `bubble.textContent`；来源标签保留在 bubble 内；错误消息仍按普通文本渲染。

### 3.2 时间与滚动

- 每条消息渲染 `<time class="lks-msg-time">`，`datetime` 用 ISO；旧记录 `at` 缺失由存储层补当前时间。
- 跟踪 `chatStickToBottom`：仅当用户原本在底部 24px 内时，新消息/loading 自动滚动；用户上翻后保持位置。
- 用户自己发送消息强制滚到底部。
- 用户上翻期间收到新回复，显示 `#lks-chat-jump`「有新消息 ↓」；点击滚到底并隐藏。
- 清空/刷新后 `renderChatHistory()` 滚到底。

### 3.3 输入框与发送状态

- `input` 改为 `textarea.lks-input.lks-chat-input`（rows=1，maxLength=2000，`resize:none`）。
- 输入时自动增高（36–112px）；发送后恢复单行。
- Enter 发送；Shift+Enter 换行；`event.isComposing`/`keyCode===229` 时不发送（中文输入法）。
- 空消息只 focus；发送中按 Enter 保留草稿并提示「正在回复，请稍候」。
- 新增 `#lks-chat-status`（role=status，aria-live=polite），状态：
  - sending「正在发送…」/ thinking「刘看山正在思考…」/ success「已回复」/ fallback「已切换到备用回复」/ error「请求失败」。
- `finishSending` 只恢复按钮/busy，不清空输入草稿，不重置下一次状态。

### 3.4 消息顺序与请求隔离

- 保留 `isSending` 单飞与 `chatRequestSeq`；每次请求设置 requestId，返回时校验。
- 快速连续发送时不重复发起；保留用户已输入草稿，提示等待。
- 失败后下一次发送重新走完整三级路由，不缓存失败状态。

## 4. P1：存储串行化

修改 `js/pet-storage.js`：

- 新增模块内 `writeChain`，`storageSet(items)` 通过 Promise 链串行执行；前一次失败不阻断后续。
- 仅改变写入顺序，不改变返回 Promise 语义；`chrome.storage.local` 不可用时仍直接写内存。
- `saveChat` 一次写 `chatDisplay`/`chatContext`；连续 append 不再可能旧快照覆盖新快照。
- 不迁移/不删除任何已有键；旧数据仍由 normalize 兼容。

## 5. P2：后端与兼容性

- 不改变 `/chat`、`/summary`、`/learn`、`/memory/analyze` 契约。
- 复核 `/chat` 大小限制、30s 时限、429/超时映射、空回复拒绝；已有测试覆盖，补阶段十七聚合用例。
- `/health` 暂保持 `{ok:true}`（现有测试约定，避免暴露配置细节）。
- 复核自由拖动与聊天/面板：拖动中不误触发送，面板重排不破坏输入焦点；stage17 回归覆盖。

## 6. 测试方案

新增 `tests/browser/stage17.js`：

1. 安全 Markdown：标题/列表/代码/链接/粗体/公式渲染；`<script>` 只显示为文本；`javascript:` 链接不生成。
2. 时间：消息含 `time` 且格式合法。
3. 滚动：用户上翻后新消息不强制拉底；点击“有新消息”回到底部。
4. 输入：Shift+Enter 换行、Enter 发送、空消息不发送、自动增高、IME composing 不发送。
5. 状态：sending/thinking/success、fallback（Mock preset）标签、error 恢复、下一轮重新成功。
6. 多轮：Mock 连续 5 轮不同回复按顺序显示；快速连点不重复请求；失败后第三轮恢复 GLM。
7. 持久化：发送后刷新，消息与时间恢复；清空不影响任务/番茄钟。
8. 回归：stage9–17、functional、edge；后端 `npm test` 315+。

真实测试：真实 Agent Core 连续 5/10 轮、真实 GLM 回复（标记 REAL，不使用 Mock 冒充）。

## 7. 实施顺序与验收

1. 先跑 P0 真实/Mock 基线，记录结果。
2. 新增 chat-format + 渲染/时间/滚动；跑 stage17 渲染用例。
3. 输入/状态/快速发送；跑 stage17 交互用例。
4. 存储串行化；跑持久化/并发用例。
5. 全量回归与真实连续对话。
6. 文档：`STAGE17_TEST_REPORT.md`、README、AI_ARCHITECTURE（0.17.0）；最终报告，停止，不进入阶段十八。

验收：聊天可用、连续对话不降级污染、历史不被打断、Markdown 安全、输入自然、数据不丢、既有功能不退化。每项以 PASS/FAIL/NOT TESTED/BLOCKED/DEFERRED 记录，不以“代码已写”代替测试。

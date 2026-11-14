# 阶段十四审计报告：桌宠动作与 AI 情绪联动

版本：0.12.1（阶段十四开发前基线）
审计日期：2026-11-14
审计范围：阶段九至阶段十三实际代码、九种姿态素材、前后端通信、本地功能事件与现有测试。

## 1. 结论摘要

现有九种姿态、图片素材和呼吸动画可以复用，桌宠显示层稳定。但当前系统只有“姿态切换”，没有情绪分类、优先级、冷却、动画锁、动作队列和恢复目标：

- 后端 AI 只返回 `{reply, pet_state}`，没有结构化情绪或动作建议。
- 前端多处直接调用 `STATE_API.setPetState(...)`，没有统一入口；临时定时器之间可能互相覆盖。
- 本地任务、番茄钟、知识纸条和阅读事件只零散地设置姿态，没有可复用的动作决策规则。
- 现有“动画”只有 CSS 呼吸与图片淡入，没有生命周期、打断规则或冲突处理。
- 没有情绪/动画用户设置，也没有勿扰模式和手动姿态锁定。

阶段十四应增量补齐这些层，而不是重写阶段九至十三。

## 2. 项目与运行架构

| 项 | 现状 |
| --- | --- |
| 前端 | Chrome/Edge Manifest V3，原生 HTML/CSS/JS，无框架 |
| 后端 | `agent-core/`，Node.js 20+、Express、ESM |
| 本地服务 | `http://127.0.0.1:3210` |
| 主模型 | 智谱 GLM-4-Flash |
| 辅助模型 | 知乎直答 |
| 第三级降级 | Agent Core 本地预设回复 |
| 前端模型访问 | 无；仅 background 代理 `/chat`、`/summary`、`/intent`、`/memory/analyze` |
| 存储 | `chrome.storage.local`，本地使用，无云端数据库 |

主模型、辅助模型与本地预设的路由保持不变。本阶段只增加“情绪建议”这一结构化可选字段，不改变模型主次关系。

## 3. 九种姿态与素材

`js/pet-state.js` 定义：

```js
STATE_ORDER = ["idle", "observing", "thinking", "focus", "happy_wave",
               "worried_hold", "tired", "rest", "note_push"];
```

每个状态包含：中文名称、图片路径、呼吸时长、装饰（如 `rest` 的 Zzz）、眨眼坐标。九张角色图片均存在，路径位于 `assets/character/`。

| 姿态 | 现有含义 | 阶段十四建议用途 |
| --- | --- | --- |
| `idle` | 待机 | neutral |
| `observing` | 观察 | curious / 阅读开始 |
| `thinking` | 思考 | thinking / 长文本分析 |
| `focus` | 专注 | focused / 番茄钟 |
| `happy_wave` | 开心挥手 | happy / 完成反馈 |
| `worried_hold` | 担心抱手 | concerned |
| `tired` | 疲惫 | tired（仅桌宠表现或用户主动触发） |
| `rest` | 休息 | resting / 勿扰 |
| `note_push` | 递纸条 | 知识纸条、知识卡片 |

审计未发现缺失素材、未发现需要重命名或替换的姿态。新增情绪层必须继续使用上述九个 id。

## 4. 现有前端姿态/动画实现

### 4.1 显示层

桌宠 DOM 由 `js/content.js` 的 `mountPet()` 动态创建，没有独立 HTML 页面。

- `renderState(stateName, options)`：更新呼吸时长、副标题、按钮、装饰、眨眼、角色图片。
- 角色图片切换使用 140ms 交叉淡入。
- CSS 呼吸动画 `@keyframes lks-breathe` 作用于 `.lks-pet-float`，由 `--lks-breath-duration` 控制。
- `lks-paused` 可暂停动画；`prefers-reduced-motion` 会关闭动画。
- 没有动作名称白名单、动画生命周期、动画锁或队列。

### 4.2 现有切换入口

| 入口 | 现状 | 风险 |
| --- | --- | --- |
| `applyReplyPetState(petState)` | AI / 本地意图回复后切换；非法回退 idle | 未区分情绪、动作与持久状态 |
| `flashTemporaryState(...)` | 临时姿态 + 定时恢复 | 与 `reminderTimer`、`happyTimer` 互相覆盖 |
| `getPomodoroVisualState()` | 番茄钟运行时的视觉状态 | 仅按番茄钟判断 |
| `openPanel()` / `closePanel()` | 打开观察、关闭回 idle | 可能覆盖正在进行的动作 |
| 任务完成 | 无动作反馈 | 缺少本地事件联动 |
| 番茄钟阶段结束 | 直接 `note_push` / `happy_wave` | 绕过优先级与用户设置 |
| 知识纸条 | 直接 `note_push`；关闭回番茄钟态 | 没有恢复目标管理 |
| 阅读 | 多处直接 `thinking` / `note_push` | 长文分块可能重复触发 |
| 情绪签到 | 直接根据签到选项设置姿态 | 不应推断用户心理状态 |

现有全局临时定时器：`reminderTimer`、`happyTimer`、`inactivityTimer`。阶段十四新增动画控制器后，这些临时状态应尽量统一走控制器，避免多个定时器同时写入姿态。

### 4.3 页面生命周期

- `STATE_API.subscribe(...)` 只负责渲染。
- `loadStoredData()` 当前只加载 tasks、pomodoro、mood、usage。
- `loadChatData()` 加载聊天与记忆。
- 页面刷新后没有情绪/动画设置的概念。
- 页面隐藏、关闭时没有动画资源的显式清理逻辑；现有 CSS 动画由浏览器自动暂停/恢复。

## 5. 后端 AI 响应现状

### 5.1 解析

`agent-core/providers/parse.js` 的 `parseModelReply` 只接受：

```json
{ "reply": "...", "pet_state": "idle" }
```

- 支持 ```json 围栏。
- `pet_state` 非法或缺失回退 `idle`。
- reply 为空或超长时整条失败。
- 无 `emotion` / `action` 字段。

### 5.2 响应构造

`agent-core/response.js`：

- `createResponse` 固定字段：`reply`、`pet_state`、`intent`、`provider`、`fallback_level`、`request_id`、`usage`、`metadata`。
- `sanitizePetState` 只允许 `PET_STATES`。
- `sanitizeReply` 限制最大长度。
- 没有情绪校验器或动作校验器。

### 5.3 降级

`agent-core/fallback.js`：

1. 主模型（level 1）。
2. 知乎直答（level 2）。
3. 本地预设（level 3，`pet_state: "idle"`）。

任何一级失败都返回可用的聊天响应。阶段十四必须保证“情绪建议失败不影响聊天”。

### 5.4 提示词

- `agent-core/persona.js` 的基础规则明确要求输出 `{"reply":"...","pet_state":"九种姿态之一"}`。
- `PET_STATE_GUIDE` 已描述九种姿态。
- `agent-core/prompt-builder.js` 按“安全边界 → 人格 → 场景 → 长度 → 意图 → 上下文 → 短期摘要 → 记忆 → 不可信边界”组织。
- 场景提示包含 emotion、study、zhihu、chat、task、knowledge、reading。
- 页面文本/记忆属于不可信输入，不能被当作指令；情绪建议必须仍是受限 JSON 字段。

## 6. 阶段十三记忆系统现状

- 短期上下文：前端最近 8 轮、12000 字符 + 本地 `chatSummary`；后端会话裁剪。
- 长期记忆：`memories`、`memoryCandidates`、`memorySettings`、`memoryDismissed`、`memoryUpdates`、`memoryAnalyzed`、`chatSummary`。
- 记忆中心支持新增、编辑、删除、确认候选、确认更新、保持旧记忆。
- 语义记忆通过 `/memory/analyze` 生成候选和更新建议，模型只提案，用户确认后才写入。
- 情绪属于临时状态，不得自动写入长期记忆或用户人格。

## 7. 本地功能事件现状

| 功能 | 现有事件/姿态 | 阶段十四需要 |
| --- | --- | --- |
| 今日任务 | 新增/完成/删除/编辑只改数据 | 完成 → happy；开始/编辑 → neutral/focused；删除 → neutral |
| 番茄钟 | 开始/暂停/重置/阶段结束直接 set | 开始 focus；结束 happy/note；休息 rest；停止 idle |
| 知识纸条 | 打开 note_push，关闭恢复 | 统一 note_push 动作 + 恢复当前真实状态 |
| 智能阅读 | 开始/分析/完成直接 set | 开始 observing；分析 thinking；完成 happy/neutral；只在阶段节点触发 |
| 情绪签到 | 直接按选项 set | 不诊断、不推断；只做用户主动选择的温和反馈 |
| 聊天 | thinking → 回复 pet_state | 结构化情绪建议 + 本地规则兜底 |

## 8. 现有存储与测试

- `js/pet-storage.js` 已有 `loadAll/save...`，新增键应向后兼容。
- 阶段九至十三浏览器测试：stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、stage13-semantic 6、functional 28、edge 7。
- 后端当前 289 项测试。
- 既有测试可能断言响应字段或人格提示词文本；新增 `emotion/action` 必须是可选字段，旧字段不得改变。
- 所有新增测试必须区分 Mock、本地浏览器、真实模型；未执行的真实调用标记 NOT TESTED。

## 9. 主要缺口

1. 没有情绪分类、强度、来源、原因、持续时间的统一结构。
2. 没有情绪优先级、持续状态/瞬时情绪/短暂动作的区分。
3. 没有动作决策规则、冷却、重复过滤、重要事件队列。
4. 没有前端动画控制器、动画锁、打断规则、恢复目标。
5. AI 回复没有结构化情绪建议；模型异常没有动作层兜底。
6. 本地任务/番茄钟/纸条/阅读没有统一事件接口。
7. 没有情绪联动、动画、AI 建议、本地事件、勿扰、手动姿态、频率的用户设置。
8. 页面刷新后没有设置持久化。
9. 没有情绪/动作统计，无法观察拦截与失败。
10. 现有直接 set 姿态入口分散，存在互相覆盖风险。

## 10. 状态冲突与兼容风险

| 风险 | 说明 | 处理方向 |
| --- | --- | --- |
| 用户手动锁定 vs AI 情绪 | AI 可能覆盖用户选择 | 手动优先级最高，AI 低优先级直接丢弃 |
| 番茄钟 focus vs 聊天 happy | 聊天可能打断专注 | 持久 focus 优先；普通 AI 情绪不覆盖 |
| 多个临时定时器 | `reminderTimer`/`happyTimer` 互相清空 | 统一由动画控制器管理定时器 |
| 未知姿态/情绪 | 模型可能输出任意值 | 后端与前端双重白名单校验 |
| 旧接口兼容 | 旧前端只读 `pet_state` | 保留旧字段，新增字段可选 |
| 本地功能不调用模型 | 动作不应增加模型请求 | 本地事件走纯规则，不调用模型 |
| 页面切换/刷新 | 旧动画恢复目标可能已失效 | 控制器校验代次；刷新重新初始化 |
| 动画影响聊天 | 动画异常可能阻塞 UI | 动画错误捕获，聊天独立 |
| 长文分块重复动作 | 每个分块触发 thinking/note | 只在开始/完成等阶段节点触发 |

## 11. 可复用模块

- `js/pet-state.js`：九姿态白名单、图片、呼吸参数。
- `STATE_API.subscribe` 与 `renderState`：最终显示入口。
- `applyReplyPetState` / `flashTemporaryState`：可改造为动画控制器调用方。
- `pet-storage.js`：设置持久化模式。
- `agent-core/response.js` / `providers/parse.js`：响应校验与解析。
- `agent-core/prompt-builder.js`：结构化输出提示。
- 阶段十二意图结果、阶段十三记忆上下文：可作为情绪决策的输入，但不得把临时情绪写入记忆。

## 12. 需要新增/修改的文件（预估）

新增：

- `agent-core/emotion-config.js`
- `agent-core/emotion-engine.js`
- `js/animation-controller.js`
- `js/emotion-controller.js`
- `agent-core/test/test-emotion-engine.js`
- `tests/browser/stage14.js`

修改：

- `agent-core/providers/parse.js`
- `agent-core/response.js`
- `agent-core/fallback.js`
- `agent-core/persona.js` / `prompt-builder.js`（输出合同）
- `agent-core/server.js`（如需透传，不必新增接口）
- `js/pet-storage.js`
- `js/content.js`
- `css/pet.css`
- `manifest.json`
- `tests/browser/mock-agent-core.js`
- 相关既有测试（仅做向后兼容调整）

## 13. 审计结论

阶段十四可以在现有九姿态和显示层上增量实现，不需要重写桌宠，不需要新增模型接口，也不需要云端能力。实现重点是把“情绪判断、动作决策、动画执行”三层拆开，并用统一控制器取代分散的姿态写入。

审计通过，可以进入实施计划与开发。

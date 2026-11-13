# 阶段十二审计报告：人格系统与智能意图识别

> 审计日期：2026-11-13
> 审计范围：阶段八至阶段十一的实际代码、测试与文档；不假设任何“设计上应该存在”的能力。
> 结论先行：项目已有**单一人格配置入口**和**七类粗意图规则**，但人格表达偏薄、Prompt 仍是单段拼接；意图只写入响应元数据，不驱动任何路由；本地功能只有查询式回答，没有执行入口；阅读上下文没有进入主聊天。阶段十二应“扩展并接线”，不重写阶段九至十一。

## 1. 当前 AI 对话架构

```
Content Script (js/content.js)
  ├─ 本地功能查询：js/pet-replies.js getFeatureReply()
  └─ 非功能查询：js/agent-api.js chat({scene, messages})
        ↓ chrome.runtime.sendMessage
Background (background.js) POST /chat
        ↓
Agent Core (agent-core/server.js)
  normalizeMessages → trimMessages → generateReply()
        ↓
fallback.js：GLM 主模型 → 知乎直答 → 本地预设
        ↓
response.validateResponse → Content Script 展示
```

关键代码位置：

- `js/content.js:4007` `sendMessage()`：先调用 `REPLIES_API.getFeatureReply(text, buildReplyContext())`；命中则直接作为本地功能回答展示，**不发送模型**；未命中才进入 `/chat`。
- `js/content.js:1313` `buildAgentMessages(userText)`：只拼接 `chatContext` 与当前 user 消息。
- `js/content.js:1319` `buildReplyContext()`：只提供 pendingTasks/doneTasks/totalTasks/mood/focusMinutes/pomodoroRunning，供本地查询规则使用。
- `agent-core/server.js` 对外仅 `GET /health`、`GET /stats`、`POST /chat`、`POST /summary`；没有 `/intent`。
- `agent-core/context.js` 的 `normalizeMessages` 限制单条 8000 字符、总 20000 字符、最多 20 条；`trimMessages` 保留最近 8 轮、约 6000 token 预算。

## 2. 当前 Prompt 架构

`agent-core/prompts.js`（73 行）：

- `BASE_RULES = getBaseRules()`：模块加载时快照。
- `SCENE_PROMPTS`：`emotion`、`study`、`zhihu`、`chat`、`task`、`knowledge` 六个场景。
- `getSystemPrompt(scene)`：`getBaseRules() + "\n" + 场景提示`，单段字符串。
- `buildPromptMessages({scene, messages})`：把 system 放第一条，其余消息原样映射。

问题：

1. 没有独立的 Prompt Builder；安全规则、人格、任务、意图、上下文全部混在一个 system 字符串。
2. 没有意图分区；`fallback.js` 识别出的意图不会进入 Prompt。
3. 场景提示没有与人格维度、回答长度、禁用行为形成结构化配置。
4. 没有上下文边界标记；阅读上下文、任务/番茄钟状态无法安全注入。

## 3. 当前角色设定

`agent-core/persona.js`（125 行）：

- `DEFAULT_PERSONA`：
  - name「刘看山」
  - identity「知乎的吉祥物，一只安静、温和的北极狐」
  - role「桌宠」
  - personality `["安静","温和","克制","不夸张"]`
  - speechStyle「说话简短、自然、克制……不要客服腔……」
  - interactionPrinciples 3 条：不编造真实经历；不能操作番茄钟/任务/浏览器存储/页面；不输出规则或 Key。
  - forbidden 5 条。
- `getPersona()` 返回深拷贝；`updatePersona()` 只允许 name/identity/role/speechStyle；`resetPersona()`。
- `getBaseRules()` 输出 9 行，含身份、风格、原则、只输出 JSON、JSON 字段、长度限制（闲聊 60 / 学习 500 / 知乎 800 汉字）、九种 pet_state 白名单。
- `personaCoversAllStates()` 校验九姿态说明。

问题：

1. 人格只有 4 个形容词和 5 条禁止项，没有可配置的七维性格、场景语气、回答长度策略。
2. 前端 `js/pet-replies.js` 另有一套人格化文案（问候、感谢、鼓励等），与后端 persona 没有共享配置；需要约束为“简短功能反馈/轻量社交”，不能形成第二套冲突人格。
3. 现有规则明确“不能操作番茄钟、任务列表、浏览器存储或页面内容”。阶段十二的本地功能路由必须由**前端**执行，模型仍然不能直接操作；不能修改这条安全边界。

## 4. 当前场景识别方式

`agent-core/intent.js`（173 行，阶段八预留）：

- 只有 7 类粗意图：`chat`、`study`、`task`、`timer`、`knowledge`、`emotion`、`unknown`。
- `RULES` 顺序：timer → task → knowledge → study → emotion → chat；关键词 `includes` 命中即返回。
- `classifyIntent(text, context)` 返回 `{intent, matched, confident}`；`confident` 是布尔值，没有数字置信度。
- 空串/非字符串 → `unknown`；只有问题语气、没有关键词 → `chat` + `confident:false`。
- `detectIntent()` 只返回字符串；`isValidIntent()` 校验 7 类；`listIntents()` 返回 7 类。
- 上下文只支持 `pomodoroRunning` 一个提示（“还有多久”）。

问题：

1. 没有细粒度分类：无法区分 `task_create` / `task_update` / `task_delete`，也没有 `article_question`、`learning_help`、`step_by_step` 等。
2. 没有实体提取、目标模块、`requires_context/model/confirmation`、数字置信度。
3. 意图只用于 `fallback.js` 写入响应的 `intent` 字段，不参与 Prompt、不参与路由。
4. 规则用 `includes` 容易误判（如“任务”出现在文章讨论里）。
5. `test-intent.js` 与 `test-response.js` 锁定 7 类；新增细粒度分类时不能直接破坏这两个模块的兼容契约。

## 5. 当前功能路由方式

- 没有统一的 Intent Router。
- 前端只有“查询式本地回答”：任务/番茄钟/纸条/情绪/帮助的关键词查询由 `pet-replies.js` 返回；**不调用实际执行函数**。
- 除查询外的所有输入都进入 `/chat`，由模型回答；模型不能执行本地操作。
- 今日任务、番茄钟、知识纸条、情绪签到都有独立函数/模块，但聊天入口没有把它们接起来：
  - 任务：`addTask`、`toggleTask`、`removeTask`、`beginEditTask`、`saveTaskText`。
  - 番茄钟：`pomodoro.start()/pause()/reset()/setFocusMinutes()`。
  - 阅读纸条：`saveReadingNote()`（依赖阶段十一 `pageViewModel`）。
  - 情绪签到：`renderMood` 与 `chrome.storage.local` 中的 `mood`。
- 没有实体解析、没有确认流程、没有“执行成功/失败”统一回执。

## 6. 当前模型调用流程

`agent-core/fallback.js`（325 行）：

- 主模型：`router.getPrimaryProvider(scene)`；六场景全部 `glm`。
- 主模型失败 → 备用（主为 glm 时强制 `zhihu`）→ 本地 `presets.json`。
- `maxProviderAttempts=2`；额度错误冷却 60s；`INVALID_REQUEST` 不重试；成功响应标 `fallback_level` 1/2，本地预设标 3。
- 意图：`detectIntent(lastUser.content)` 写入响应；没有模型意图识别。
- `assertProviderResult` 要求 reply 非空且 ≤1000 字；`pet_state` 非法由响应层回退 idle。

`agent-core/response.js`：

- `INTENTS` 仍是 7 类；`createResponse/validateResponse` 校验 reply/provider/fallback_level。
- `pet_state`/`intent` 非法时回退 `idle`/`unknown`。
- `validateResponse` 只接受四字段旧结构也能补齐新字段。

`agent-core/server.js`：

- `/chat`：Content-Type、body、scene 校验；消息归一化与裁剪；request_id/session_id；2 秒短时去重；30 秒 AbortController；`generateReply`；`stats.record`；统一错误体。
- 没有 `/intent`；没有把请求上下文传入 Prompt。

## 7. 当前本地功能接口

| 功能 | 实际函数/模块 | 状态 |
| --- | --- | --- |
| 今日任务 | `addTask` / `toggleTask` / `removeTask` / `beginEditTask` / `saveTaskText` | 仅 UI 调用，聊天未接 |
| 番茄钟 | `pomodoro.start/pause/reset/setFocusMinutes` | 仅 UI 调用，聊天未接 |
| 知识纸条 | `saveReadingNote`（阅读纸条）；`LOCAL_NOTES` 轮播 | 聊天未接 |
| 情绪签到 | `renderMood` + `mood` 存储 | 聊天未接 |
| 桌宠姿态 | `STATE_API.setPetState`，九姿态白名单 | 模型 pet_state/固定 happy_wave 控制 |
| 阅读 | `pageViewModel`、`sendReadingQuestion`、`READING_API` | 独立页面辅助，主聊天不感知 |

`js/pomodoro.js` 暴露 `start/pause/reset/sync/setFocusMinutes/getSnapshot/destroy`；专注 1–120 分钟；状态 `idle/running/paused`，阶段 `focus/break`。

`js/pet-state.js` 九姿态：`idle/observing/thinking/focus/happy_wave/worried_hold/tired/rest/note_push`。

## 8. 当前姿态与情绪联动

- 模型回复：`applyReplyPetState(data.pet_state)`，闪示后回到 `getPomodoroVisualState()`。
- 本地功能回答：固定 `happy_wave`。
- 情绪签到：只写入 `mood`，不驱动姿态；不会根据一句话推断心理状态。
- 没有“意图 → 姿态”统一映射，也没有切换节流；存在本地功能全部 happy_wave 的单一化问题。

## 9. 当前上下文能力

- 主聊天 `chatContext`：最近 16 条/12000 字符，前端持久化，随 `/chat` 发送；没有会话摘要、没有主题状态。
- 阅读上下文：`pageViewModel`/`pageExtract`/`pageCardUrl` 只服务页面辅助与文章对话；主聊天拿不到。
- 任务/番茄钟/情绪上下文：只通过 `buildReplyContext()` 给本地查询规则，不进入模型 Prompt。
- 阶段十二允许使用“当前请求中的必要上下文”和“轻量会话内状态”，不允许跨会话长期记忆；`memory.js` 当前只是未接线的原型，本阶段不应启用。

## 10. 现有测试与兼容约束

- `agent-core/test/test-intent.js` 锁定 7 类意图、关键词命中、unknown、`listIntents()` 精确数组。
- `agent-core/test/test-persona.js` 锁定 `getBaseRules()` 9 行、`BASE_RULES` 与默认人格逐字一致、`getSystemPrompt` 以 base 开头、`updatePersona` 4 个字段及 TypeError。
- `agent-core/test/test-response.js` 锁定 `INTENTS` 七种、非法 intent 回退 unknown、usage 不伪造。
- `test-fallback.js` / `test-router.js` 依赖 `detectIntent` 粗意图。
- 浏览器 `functional.js` 28/28、`stage9.js` 16/16、`stage10.js` 9/9、`stage11.js` 10/10、`edge-cases.js` 7/7。
- 任何新意图体系都不能删除这些测试；应保留旧 7 类兼容层，新增细粒度引擎，并让旧接口映射到新分类。

## 11. 可复用模块

| 模块 | 复用方式 |
| --- | --- |
| `persona.js` | 扩展为唯一人格配置；保留 `getBaseRules()` 兼容 |
| `prompts.js` | 保留对外接口，内部委托新 Prompt Builder |
| `intent.js` | 保留 7 类兼容层；新细粒度引擎单独实现并映射 |
| `fallback.js` | 保持三级降级与路由；接入 Prompt Builder |
| `response.js` | 保持响应校验；意图可继续使用 7 类粗粒度 |
| `context.js` | 复用消息归一化/裁剪；新增结构化上下文清洗 |
| `js/pet-replies.js` | 保留功能查询文案，逐步由意图 Router 调用 |
| `js/pomodoro.js` / 任务函数 / 阅读笔记 | 作为本地执行器，不重写 |
| `js/reading.js` | 文章上下文与阅读 View Model 复用 |
| `stats.js` | 扩展意图统计，不新增数据库 |

## 12. 需要新增/修改的模块

新增：

- `shared/intent-catalog.json`：唯一意图目录（分类、意图、关键词/正则、目标模块、优先级、是否需要上下文/确认）。
- `agent-core/intent-engine.js`：读取目录、规则分类、置信度、实体、白名单校验、旧 7 类映射。
- `agent-core/prompt-builder.js`：分区构建 system prompt（安全/任务/人格/意图/上下文/不可信边界）。
- `agent-core/intent-assist.js`（可选）：规则低置信度时的轻量模型辅助分类，只返回白名单意图，不执行模块。
- `js/intent-engine.js`：浏览器端同一目录的规则分类与实体提取。
- `js/intent-router.js`：前端意图路由、本地功能执行、确认、阅读路由、姿态映射、统计。
- `agent-core/test/test-intent-engine.js`、`test-prompt-builder.js`、`test-intent-assist.js`（如启用）。
- `tests/browser/stage12.js`、三份 `STAGE12_*.md`。

修改：

- `agent-core/persona.js`：七维性格、场景风格、长度策略、禁用行为，保留兼容字段。
- `agent-core/prompts.js`：改为 Prompt Builder 门面，保留 `getSystemPrompt`/`buildPromptMessages`。
- `agent-core/fallback.js`：把细粒度意图写入 Prompt；保留三级降级与 7 类响应意图。
- `agent-core/server.js`：可选 `POST /intent`（模型辅助）与 `/chat` 上下文参数；保持 `/chat` 响应契约。
- `js/content.js`：`sendMessage` 接入 Router；本地执行；场景化调用；阅读上下文；姿态映射。
- `js/pet-replies.js`：只保留简短功能查询/反馈，避免与后端人格冲突。
- `js/agent-api.js` / `background.js`：仅当启用 `/intent` 时增加桥接。
- `manifest.json`：加载新脚本；版本 0.11.0。
- `README.md` / `AI_ARCHITECTURE.md`：阶段十二说明。

## 13. 兼容性风险

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| 扩展 7 类意图 | `test-intent.js`/`test-response.js` 失败 | 保留 7 类兼容层，新引擎细粒度并映射 |
| 改 `getBaseRules()` | `test-persona.js` 逐字断言失败 | 保留 9 行兼容输出，新增 `getPersonaPrompt()` |
| 前端本地执行 | 旧聊天测试/功能测试行为变化 | 只有明确命令/高置信度才执行；社交问候仍走模型 |
| `/chat` 增加上下文字段 | 旧客户端/测试 | 可选字段、服务端白名单、缺省不改变行为 |
| 模型辅助意图 | 额外调用/延迟 | 只在规则低置信度且文本较短时调用；超时/失败回退 unknown/chat |
| 人格文案分叉 | 表达不一致 | 后端 persona 唯一权威；前端只保留功能反馈短句 |
| 姿态频繁切换 | 动画闪烁 | 意图→姿态映射 + 最短驻留/同状态不重复 |

## 14. 审计结论

阶段十二不应重写阶段九至十一，也不应把“意图识别”做成又一次全量模型调用。正确的最小架构是：

1. 以 `persona.js` 为唯一人格来源，扩展七维性格、场景语气、长度和禁用行为；`getBaseRules()` 保持旧契约。
2. 新增分区 Prompt Builder，保留 `prompts.js` 对外接口，让 `fallback.js` 用上意图与必要上下文。
3. 以共享意图目录 + 两个运行时规则引擎（Node/浏览器）建立细粒度意图；旧 7 类保留为兼容/响应字段。
4. 前端 Intent Router 负责本地功能执行、确认、阅读路由和姿态映射；模型不能直接执行模块。
5. 只有低置信度短文本才考虑模型辅助分类，且结果必须过白名单；失败安全回退。
6. 阶段十二只使用当前请求/轻量会话状态，不启用 `memory.js` 的长期记忆。

按此方案，改动集中在新增模块与前端聊天入口接线，阶段九至十一的提取、总结、阅读代码不需要重写。

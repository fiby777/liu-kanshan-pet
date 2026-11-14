# 阶段十四实施计划：桌宠动作与 AI 情绪联动

版本：0.12.1 → 0.13.0
依据：`STAGE14_AUDIT_REPORT.md`
原则：增量实现、优先复用、先后端纯函数、再前端控制器、最后接入 UI；不改变模型链与既有接口。

## 1. 目标与边界

实现六个系统：

1. 情绪识别（Emotion Recognition）。
2. 情绪状态管理（Emotion State Manager）。
3. 动作决策（Action Decision Engine）。
4. 动画调度（Animation Controller）。
5. AI 回复与动作联动。
6. 本地功能事件与动作联动。

边界：

- 情绪是临时状态，不写入长期记忆，不推断用户身心健康。
- 模型只给出受限的 `emotion`/`action` 建议；前端白名单校验后执行。
- 用户手动姿态、勿扰模式、动画开关优先级最高。
- 本地事件不调用模型。
- 不新增模型接口；`/chat` 只增加向后兼容的可选字段。
- 九种姿态 id 不变。

## 2. 分层与数据流

```text
用户输入 / 本地事件
        ↓
意图识别 / 场景（已有）
        ↓
AI 回复（可选 emotion/action）
        ↓
前端 Emotion Controller（设置、优先级、事件映射）
        ↓
Animation Controller（白名单、冷却、锁、队列、恢复）
        ↓
STATE_API.setPetState(九姿态之一)
```

后端与前端各自校验，任何一层失败都不得影响聊天或本地功能。

## 3. 统一数据结构

### 3.1 情绪

```json
{
  "type": "happy",
  "intensity": 0.7,
  "source": "ai_reply",
  "source": "local_event",
  "duration_ms": 2400,
  "reason": "task_completed",
  "priority": 75,
  "created_at": "2026-11-14T14:00:00.000Z"
}
```

允许情绪：`neutral | curious | happy | thinking | focused | concerned | tired | resting`。
强度限制 0–1；持续时间限制 800–6000ms（持久状态用 0）；`reason` 截断到 120 字符。

### 3.2 动作

```json
{
  "pose": "happy_wave",
  "animation": "wave",
  "duration_ms": 2400,
  "interruptible": true
}
```

姿态必须属于九姿态白名单；动画必须属于 `none | breathe | wave | peek | think | focus | hold | droop | sleep | note`。未知值安全回退。

### 3.3 前后端字段

`/chat` 响应新增可选：

```json
{
  "reply": "...",
  "pet_state": "thinking",
  "emotion": { "type": "thinking", "intensity": 0.5, "reason": "analysis" },
  "action": { "pose": "thinking", "animation": "think", "duration_ms": 2200 }
}
```

旧前端只读 `reply/pet_state` 仍然可用。`emotion/action` 缺失时前端按 `pet_state` 本地映射。

## 4. 后端模块

### 4.1 `agent-core/emotion-config.js`

- `EMOTIONS`：八类情绪，含中文名、默认强度、优先级、持续时间、映射姿态/动画。
- `EMOTION_PRIORITIES`：`resting 90`、`focused 70`、`thinking 55`、`concerned 55`、`happy 50`、`curious 45`、`tired 40`、`neutral 10`。
- `EMOTION_POSE` / `EMOTION_ANIMATION`。
- `ACTION_ANIMATIONS`、`ACTION_DURATION` 上下限。
- `PET_STATE_TO_EMOTION`：`idle→neutral`、`observing→curious`、`thinking→thinking`、`focus→focused`、`happy_wave→happy`、`worried_hold→concerned`、`tired→tired`、`rest→resting`、`note_push→curious`。

### 4.2 `agent-core/emotion-engine.js`

纯函数：

- `clampIntensity(value)`。
- `sanitizeEmotion(raw, fallback)`：类型白名单、强度、持续时间、reason 清洗；非法返回 fallback。
- `sanitizeAction(raw, emotion)`：姿态/动画白名单，duration 与 interruptible 校验；缺失时按情绪映射。
- `deriveEmotionFromPetState(petState)`。
- `deriveEmotionFromIntent(intent)`：学习/分析→focused/thinking；问候/闲聊→neutral；困惑/求助→concerned；完成/积极→happy；新话题→curious。
- `buildEmotionSuggestion({modelEmotion, modelAction, petState, intent, source})`：优先模型值，失败用本地推导；返回 `{emotion, action}`。
- `shouldShowEmotion(emotion, petState)`：普通 AI 情绪不覆盖 focus/rest；完成/关心事件可短暂覆盖。
- `createEmotionStats`? 统计在前端，不占后端状态。

### 4.3 解析、响应、降级、提示词

- `providers/parse.js`：保留 `pet_state` 行为，额外返回原始 `emotion/action`（只保证是普通对象，不在此处信任）。
- `response.js`：新增 `sanitizeEmotionFields`，`createResponse` 接受可选 `emotion/action`，始终输出经过校验的字段；`validateResponse` 校验。
- `fallback.js`：每级模型输出都经过 `buildEmotionSuggestion`；本地预设也返回 neutral/resting 等安全建议。
- `persona.js` / `prompt-builder.js`：输出合同增加可选 `emotion`/`action` 说明与枚举，强调“不夸大、不随机、不控制前端代码”。现有 `reply/pet_state` 合同保留。
- 不新增 HTTP 路由。

## 5. 前端模块

### 5.1 `js/animation-controller.js`

工厂：`window.LiuKanshanAnimation.create({ onPose, onAnimation, now, setTimer, clearTimer })`。

职责：

- 姿态/动画白名单二次校验。
- 基础状态（base）与瞬时动作（transient）分离。
- 优先级：手动 100、勿扰 90、完成事件 75、专注 70、关心/思考 55、AI 普通 50、好奇 45、默认 10。
- 冷却：同一动作/姿态、全局切换；频率设置 low/normal/high。
- 动画锁：不可打断动作播放期间，高优先级入队（最多 3），低优先级丢弃。
- 恢复：动作结束恢复到“当前基础状态”，不是固定 idle。
- 关闭动画：仍可更新姿态，但不添加 CSS 动画类。
- 统计：`events`、`played`、`blocked`、`queued`、`failed`、`interrupted`。
- `setBaseState(pose,{source,priority})`、`releaseBaseState`、`setManualPose`、`setDnd`、`configure`、`reset`、`getSnapshot`。

### 5.2 `js/emotion-controller.js`

工厂：`window.LiuKanshanEmotion.create({animation})`。

职责：

- 合并用户设置默认值：`enabled/animations/aiSuggestions/localEvents/frequency/dnd/manualPose`。
- `handleAIReply(data,{intent})`：校验 `data.emotion/action`，缺失时按 `pet_state` 映射；调用动画控制器。
- `handleLocalEvent(name,payload)`：任务、番茄钟、纸条、阅读、情绪签到的本地映射。
- `setBaseState/releaseBaseState/setManualPose/setDnd/configure/reset`。
- 统计并暴露快照。
- 所有异常捕获，返回 `{accepted:false, reason}`，不影响调用方。

### 5.3 动画与 CSS

- 在 `.lks-pet` 上增加短暂动画类：`lks-anim-wave/peek/think/hold/droop/sleep/note`。
- 动画通过 CSS keyframes 实现，优先 `transform/opacity`。
- 呼吸动画继续保留；动作类结束后移除。
- `prefers-reduced-motion` 与“关闭动画”都不添加动作类。
- 页面隐藏时暂停定时器/动画；恢复时按当前基础状态显示。

### 5.4 用户设置

新增“动作”标签：

- 情绪联动开关。
- 动画开关。
- AI 情绪建议开关。
- 本地事件动作开关。
- 动画频率（低/标准/高）。
- 勿扰模式。
- 手动姿态（自动/九姿态）。
- 恢复默认按钮。
- 当前情绪/动作统计。

设置持久化到 `chrome.storage.local` 的 `emotionSettings`，刷新后保留。

## 6. 接入现有功能

| 功能 | 接入方式 |
| --- | --- |
| 聊天 | 成功回复后 `handleAIReply(data,{intent})`；失败保持原视觉，不影响聊天 |
| 本地意图 | 保持原 `pet_state`，通过 `handlePose` 映射；不调用模型 |
| 任务新增 | `handleLocalEvent("task_added")` → curious/observing |
| 任务完成 | `task_completed` → happy/happy_wave，短暂后恢复 |
| 任务删除 | `task_removed` → neutral |
| 番茄钟开始 | `pomodoro_started` → base focused/focus |
| 番茄钟暂停/重置 | `pomodoro_paused/reset` → base neutral/idle |
| 专注结束 | `pomodoro_focus_end` → happy（可短暂覆盖 focus） |
| 休息开始/结束 | `pomodoro_break_start/end` → resting/neutral base |
| 知识纸条 | `note_show` → note_push；关闭恢复基础状态 |
| 阅读开始 | `reading_start` → observing |
| 阅读分析 | `reading_analyzing` → thinking |
| 阅读完成 | `reading_done` → happy/neutral；保存卡片用 note_push |
| 情绪签到 | 只做温和反馈，不推断、不写记忆 |
| 面板打开/关闭 | 打开 base observing，关闭 base idle（番茄钟运行保持 focus） |
| 页面隐藏 | 暂停动画，不改变持久状态 |

## 7. 设置优先级与恢复

```text
手动姿态（100）
  > 勿扰/休息（90）
  > 完成事件（75）
  > 专注（70）
  > 关心/思考（55）
  > AI 普通情绪（50）
  > 好奇（45）
  > 默认 idle（10）
```

- 手动姿态开启时，自动情绪不覆盖；用户清除后恢复基础状态。
- 勿扰时只允许用户手动解除；不播放普通动作。
- 瞬时动作结束恢复到当时的基础姿态（focus/rest/idle）。
- 同一动作冷却期内不重复播放。

## 8. 异常与降级

- 模型未返回 emotion/action：按 pet_state 与 intent 本地推导。
- 未知 emotion/pose/animation：丢弃并回退到安全映射。
- 非法 intensity/duration：clamp。
- 动画失败：移除动作类，保持当前姿态，统计 failed。
- 情绪控制器异常：聊天与本地功能继续。
- 页面切换/刷新：控制器清理定时器，重新初始化，不恢复过期动作。
- 动画锁超时兜底：6000ms 后强制恢复。

## 9. 测试计划

### 9.1 后端单元

- 情绪白名单/强度/持续时间 clamp。
- 未知 emotion/pose/animation 回退。
- pet_state → emotion 映射。
- intent → emotion 推导。
- 模型建议优先、非法建议回退。
- 响应包含 emotion/action 且旧字段不变。
- 解析支持可选字段与旧格式。
- 人格/提示词包含枚举且不破坏不可信边界。

### 9.2 浏览器测试 `tests/browser/stage14.js`

- 九姿态仍可显示/切换。
- 动作设置标签与开关。
- 关闭情绪联动后 AI 情绪不切换姿态。
- 关闭动画后姿态仍切换但不加动画类。
- 勿扰模式阻止自动动作，手动解除。
- 手动姿态锁定优先于 AI。
- AI happy 情绪 → happy_wave；结束后恢复基础状态。
- 任务完成 → happy_wave；番茄钟 focus 优先；完成后恢复 focus。
- 番茄钟开始/结束/休息事件。
- 知识纸条 note_push 与关闭恢复。
- 阅读开始/分析/完成。
- 动画冷却阻止重复动作。
- 非法 emotion/pose 安全回退。
- 设置刷新后持久化。
- 统计计数增加。

### 9.3 回归

- 后端全量 `npm test`。
- stage9/10/11/12/13/13-semantic、functional、edge。
- 真实 GLM 至少一条聊天含 emotion/action；无 Key 或失败标记 NOT TESTED/BLOCKED。
- 真实知乎阅读不强制；如未测明确标注。

## 10. 实施顺序

1. 审计、计划（本文件）。
2. 后端 emotion-config/emotion-engine + 单测。
3. 解析/响应/降级/提示词接入 + 单测。
4. 前端 animation-controller/emotion-controller + 单测（可浏览器内）。
5. 设置界面与存储。
6. 接入聊天、任务、番茄钟、纸条、阅读。
7. 浏览器 stage14 与回归修复。
8. 真实模型测试与性能检查。
9. 文档：`STAGE14_TEST_REPORT.md`、`EMOTION_ARCHITECTURE.md`、`ANIMATION_STATE_MACHINE.md`、README、AI_ARCHITECTURE。
10. 最终报告并停止，不进入阶段十五。

## 11. 验收标准

- 九姿态保持不变且可正常显示。
- 八类情绪有统一结构与白名单。
- AI 回复含可选结构化 emotion/action，旧接口兼容。
- 前端有动画控制器，具备优先级、冷却、锁、队列、恢复。
- 任务、番茄钟、纸条、阅读事件能触发合理动作。
- 用户可关闭情绪/动画、开启勿扰、手动锁定、调频率、恢复默认。
- 设置刷新持久化。
- 模型/动画异常不影响聊天与本地功能。
- 无明显重复动画、姿态卡死或高频切换。
- 阶段九至十三回归通过。
- 文档与测试报告真实反映实现。

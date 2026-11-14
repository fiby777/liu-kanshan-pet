# 主动交互架构（阶段十六）

> 版本：0.15.0  
> 范围：`js/proactive.js`、`js/content.js`、`js/pet-storage.js`、`css/pet.css`  
> 模型链：未改变 GLM-4-Flash → 知乎直答 → 本地预设；本阶段主动提醒不调用模型。

## 1. 设计目标

刘看山的主动交互是**用户可控的辅助功能**，不是自动聊天或增长机制。默认低频、默认关闭轻量问候和长时间无交互提示，用户可随时全部关闭或立即暂停。

设计原则：

- 只基于真实事件（任务、番茄钟、学习、面板打开、用户定时提醒）。
- 本地规则与本地模板优先；不为每条提醒调用大模型。
- 统一入口、统一去重、统一频率、统一勿扰，禁止各模块自行弹窗。
- 姿态必须经过阶段十四 Animation Controller；不直接操作 DOM 动画状态。
- 页面内运行，不新增 `alarms` / `notifications` 权限。

## 2. 分层

```text
任务完成 / 番茄钟结束 / 学习完成 / 打开面板 / 用户活动 / 定时提醒
                              ↓
                  js/proactive.js 事件入口
                              ↓
  enabled → 手动勿扰 → 每日勿扰 → 类型开关 → 过期/去重
                              ↓
           同类间隔 → 每小时/每日上限 → 忙碌保护
                              ↓
        普通提醒 700ms 合并（最多 3 条）/ 重要/即时直接进入
                              ↓
              本地模板（按风格） + 优先级 + 姿态映射
                              ↓
       桌宠左侧气泡 + 反馈按钮 + emotionPose（九姿态）
```

没有独立后端 proactive 服务：Agent Core 的模型路由、人格、记忆、学习、摘要接口均未改动。页面关闭后不保证提醒，这是明确限制。

## 3. 核心模块

### 3.1 `js/proactive.js`

IIFE：`window.LiuKanshanProactive`；同时支持 Node `require` 以便纯函数测试。

导出：

- `DEFAULT_SETTINGS` / `DEFAULT_STATE` / `STYLES` / `TYPE_LABELS` / `TYPE_POSE`
- `normalizeSettings` / `normalizeState` / `isQuietAt` / `timeToMinutes` / `buildText`
- `createManager` / `mountSettings` / `mountBubble`

管理器：

- `init()`：读取设置与状态，启动 60 秒检查（idle / 定时提醒），立即检查一次到期提醒。
- `submit(event, { immediateFlush })`：统一事件入口，完成校验、去重、勿扰、频率、忙碌与合并。
- `notifyPanelOpen({ tasks })`：问候、待办、学习待办合并；每个自然日至多一次。
- `notifyTaskCompleted(task)` / `notifyPomodoroEnd(phase)` / `notifyLearningCompleted(payload)`。
- `addReminder/removeReminder/checkScheduled`：页面内定时提醒。
- `noteActivity` / `setBusy` / `checkIdle` / `snapshot` / `destroy`。
- `defer(category, minutes)`：用户“暂不需要”后的同类冷却。
- `updateSettings` / `resetSettings`。

### 3.2 `js/pet-storage.js`

新增两个键，沿用现有 `chrome.storage.local` 封装：

- `proactiveSettings`
- `proactiveState`

API：`loadProactiveData()`、`saveProactiveSettings()`、`saveProactiveState()`。不建立第二套记忆库，不保存完整聊天记录或网页正文。

### 3.3 `js/content.js`

- 第 9 个“互动”标签；9 个标签采用 3×3 布局，`页面辅助` 保持在可视区。
- `initProactive()`：创建管理器、挂载气泡、设置视图、把姿态交给 `emotionPose`。
- 事件接入：
  - `openPanel` → `noteActivity()` + `notifyPanelOpen({ tasks })`
  - 任务完成 → `notifyTaskCompleted(item)`
  - 番茄钟阶段结束 → `notifyPomodoroEnd(finishedPhase)`
  - 学习完成 → `notifyLearningCompleted(...)`
  - 聊天/输入 → `setBusy(true/false)` + `noteActivity()`
  - 页面内活动 → `noteActivity()`

### 3.4 `css/pet.css`

- `.lks-tab { flex: 1 0 calc(33.333% - 1px) }`，9 标签 3×3。
- 互动设置：总开关、暂停、六类开关、风格、频率/自定义上限、勿扰/时间、定时提醒、统计、恢复默认。
- 气泡：桌宠左侧、最大宽度受视口约束、12 秒自动隐藏、横向不溢出；小屏改为较窄布局。

## 4. 数据结构

### 4.1 设置

```js
{
  enabled: true,
  style: "brief", // brief | detailed | encouraging | rational | casual
  types: {
    study: true,
    pomodoro: true,
    task: true,
    completion: true,
    greeting: false,
    idle: false
  },
  frequency: "low", // low | normal | custom
  hourlyLimit: 1,
  dailyLimit: 3,
  sameTypeIntervalMin: 60,
  quiet: { enabled: false, start: "22:00", end: "08:00" },
  manualDnd: false,
  idleMinutes: 30,
  updatedAt: 0
}
```

- 低频：1 次/小时、3 次/天、同类 60 分钟。
- 标准：2 次/小时、6 次/天、同类 30 分钟。
- 自定义：每小时 1–12、每日 1–30、同类 5–1440 分钟；非法值回退默认。
- 勿扰默认关闭；开启后普通/问候/无交互全部阻止，重要提醒仍受每日上限。

### 4.2 状态

```js
{
  seenEventIds: [],       // 最多 120，事件去重
  records: [],            // 最多 80，只记录时间/类型/优先级/ID
  lastByType: {},         // category -> timestamp（也可作为拒绝冷却）
  lastGreetingDay: "",
  lastPanelDay: "",
  lastTaskPromptDay: "",
  lastStudyPromptDay: "",
  lastInteractionAt: 0,
  reminders: [],          // 最多 20，页面内定时提醒
  updatedAt: 0
}
```

`reminders` 项：`{id, at, text, type: "task"|"study", createdAt}`。到点后触发一次并移除；过期 15 分钟的提醒直接丢弃。

### 4.3 事件

```js
{
  eventId, eventType, timestamp, source, payload,
  priority: "normal" | "important" | "immediate",
  expiresAt
}
```

事件 ID 持久去重；刷新/重开面板不重复；合并消息会把所有子事件 ID 写入 seen。

## 5. 事件、优先级与姿态

| 事件 | 默认类型 | 优先级 | 姿态 |
| --- | --- | --- | --- |
| `panel_open` 问候 | greeting（默认关） | normal | happy_wave |
| `panel_open` 学习/任务待办 | study/task | normal | observing / note_push |
| `task_completed` | completion | immediate | happy_wave |
| `pomodoro_end` | pomodoro | immediate | happy_wave |
| `learning_completed` | completion | immediate | happy_wave |
| `scheduled_task` | task | important | note_push |
| `scheduled_study` | study | important | observing |
| `idle` | idle（默认关） | normal | observing |

所有姿态通过 `emotionPose(..., { source: "proactive" })`，由 Animation Controller 处理优先级、锁、冷却、恢复；主动动画短暂（2.6–4.2 秒），不长期占用。

## 6. 决策顺序

1. 总开关关闭 → 停止。
2. 手动勿扰/每日勿扰 → 停止普通提醒。
3. 类型开关关闭 → 停止。
4. 过期/重复事件 → 停止。
5. 同类间隔不足 → 停止。
6. 普通提醒达到每小时/每日上限 → 停止。
7. 用户忙碌（聊天/学习/阅读/摘要/设置/任务编辑）→ 普通提醒延后或丢弃。
8. 普通事件进入 700ms 合并队列（最多 3 条）；重要/即时直接展示。
9. 生成本地模板 → 应用风格 → 展示气泡 + 播放姿态。
10. 记录事件、频率、统计；写回本地存储。

## 7. 反馈

气泡按钮：

- **有帮助**：更新状态提示，不改设置。
- **暂不需要**：收起，并写入同类 30 分钟冷却。
- **不再提醒此类**：对应类型开关关闭，持久化。
- **×**：仅关闭本次气泡。

反馈不会导致反复推送；关闭类型后同类提醒不再出现。

## 8. 定时提醒

- 用户在“互动”设置中填写文本、时间（datetime-local）与类型（任务/学习）。
- 页面内每 60 秒检查一次；到点展示一次并移除。
- 仅在知乎页面内容脚本存活时有效；关闭页面、浏览器退出或 Service Worker 暂停后不保证触发。
- 没有 `alarms` 权限，不做系统通知，不后台唤醒。

## 9. 频率与合并

- 普通提醒：每小时/每日/同类间隔 + 忙碌保护。
- 重要提醒（用户定时提醒）：较高小时/每日预算，仍受同类间隔与每日硬上限约束。
- 即时反馈（完成任务/番茄钟/学习完成）：允许绕过普通小时/日上限，但同类间隔至少 5 分钟。
- 多个普通提醒在 700ms 内合并为一条；保留最重要信息，丢弃过期内容。
- 合并消息不绕过类型开关和勿扰。

## 10. 存储、隐私与异常

- 只保存设置、事件 ID、类型、时间、提醒文本摘要、统计；不保存聊天正文和网页内容。
- 设置/状态损坏时使用 `normalizeSettings`/`normalizeState` 默认值，不覆盖任务、学习、阅读、记忆等其他键。
- 初始化/存储/气泡/姿态失败均只记录本地警告，不影响聊天、任务、番茄钟、学习、摘要。
- 时间使用本地时区；`start >= end` 时按跨午夜处理。系统时间大幅回拨可能导致间隔判断延长，不会产生重复推送。
- 不新增网络请求；不调用模型；不新增第三方依赖。

## 11. 明确边界

- 不做关闭页面后的系统通知/后台定时；无 `alarms`、`notifications`。
- 不自动向聊天窗口发送消息；气泡是独立轻量层。
- 不实现按任务截止时间自动提醒（需要任务截止字段与跨页面调度，超出本阶段页面内边界）。
- 不实现长期无交互主动聊天（`idle` 默认关闭，仅做页面内轻量检查）。
- 不修改阶段九至十五的后端模型路由、人格、记忆、情绪、学习与摘要实现。

## 12. 后续扩展

若未来需要跨页面提醒：

1. 单独评估 `chrome.alarms` 的最小权限与用户授权说明；
2. 在 Service Worker 中只恢复调度，不保存聊天正文；
3. 提醒事件仍由同一去重/频率/勿扰规则约束；
4. 不把主动提醒变成自动聊天。

在此之前，页面内模式是当前版本的明确能力边界。

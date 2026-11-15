# 阶段十六实施计划：主动交互与个性化系统

## 一、架构

```text
任务完成 / 番茄钟结束 / 学习完成 / 打开面板 / 用户活动
                ↓
        js/proactive.js 事件入口
                ↓
   设置开关 → 手动/定时勿扰 → 忙碌保护 → 去重 → 频率
                ↓
        优先级 + 普通提醒合并
                ↓
       本地模板 / 个性化文案（P0 不调用模型）
                ↓
   桌宠气泡 + 反馈按钮 + 九姿态（现有动画控制器）
```

主动交互在 content script 页面内运行，不使用 Service Worker 常驻定时器。页面关闭后不保证提醒，这是阶段十六的明确边界。

## 二、数据结构

### 设置 `proactiveSettings`

```js
{
  enabled: true,
  style: "brief", // brief/detailed/encouraging/rational/casual
  types: {
    study: true,
    pomodoro: true,
    task: true,
    completion: true,
    greeting: false,
    idle: false
  },
  frequency: "low", // low/normal/custom
  hourlyLimit: 1,
  dailyLimit: 3,
  sameTypeIntervalMin: 60,
  quiet: {
    enabled: false,
    start: "22:00",
    end: "08:00"
  },
  manualDnd: false,
  idleMinutes: 30,
  updatedAt: 0
}
```

### 状态 `proactiveState`

```js
{
  seenEventIds: [],       // 最多 120
  records: [],            // {at,type,priority,eventId}，最多 80
  lastByType: {},         // category -> timestamp（含拒绝冷却）
  lastGreetingDay: "",    // YYYY-MM-DD
  lastTaskPromptDay: "",
  lastStudyPromptDay: "",
  lastInteractionAt: 0,
  reminders: [],          // 手动页面内提醒，最多 20
  updatedAt: 0
}
```

### 事件

```js
{
  eventId, eventType, timestamp, source, payload,
  priority: "normal"|"important"|"immediate",
  expiresAt
}
```

## 三、频率与勿扰

- 默认低频：每小时 1 次、每日 3 次、同类普通提醒间隔 60 分钟。
- 即时事件（任务完成、番茄钟结束、学习完成）允许突破普通小时/日上限，但同类至少间隔 5 分钟。
- 重要提醒遵循同类间隔；仍受每日 6 次硬上限保护。
- 勿扰：手动勿扰 + 每日固定时段；跨午夜判断为 `now >= start || now < end`。
- 忙碌保护：聊天输入、学习、阅读、摘要、任务编辑、设置操作时，普通提醒延后或丢弃；即时反馈仍可显示，但不抢焦点。
- 普通提醒短时间合并成一条；重要/即时不合并。

## 四、事件与内容

| 事件 | 触发 | 默认 |
| --- | --- | --- |
| `panel_open` | 打开桌宠 | 学习/任务待办每日一次；问候默认关闭 |
| `task_completed` | 勾选今日任务 | 即时鼓励 |
| `pomodoro_end` | 专注/休息结束 | 即时提示 |
| `learning_completed` | 学习请求完成 | 即时反馈 |
| `idle` | 无交互达到阈值 | 默认关闭 |
| `feedback` | 用户“暂不需要/不再提醒” | 更新设置/冷却 |

文案使用本地模板，按 `style` 调整长度和语气；不虚构用户状态，不制造焦虑/内疚，不暗示依赖。

## 五、UI

第 9 个标签「互动」，内容：

1. 总开关、暂停主动互动。
2. 六类提醒独立开关。
3. 互动风格 select。
4. 频率 select：低频/标准/自定义；自定义时显示每小时、每日、同类间隔。
5. 勿扰：开关、开始/结束时间、跨午夜提示。
6. 恢复默认、保存状态、统计（已展示/已阻止/最近一次）、手动定时提醒（文本/时间/任务或学习）。
7. 气泡：桌宠旁短文本 + “有帮助 / 暂不需要 / 不再提醒”。

标签改为 3×3，`页面辅助` 保持最后且可见。

## 六、测试

- `tests/browser/stage16.js`：
  - 设置保存/刷新持久化、总开关、单项开关、风格、频率、勿扰跨午夜、恢复默认。
  - 任务完成、番茄钟结束、学习完成触发；关闭类型后不触发。
  - 同一事件重复不触发；普通提醒合并；忙碌保护。
  - 拒绝后 30 分钟同类冷却；不再提醒关闭类别；姿态播放并恢复。
- `tests/browser/stage15.js` 更新标签数量与「页面辅助」断言。
- 回归 stage9–15、functional、edge；后端不新增模型调用。

## 七、实施顺序

1. 存储键与 `js/proactive.js` 纯逻辑（设置/勿扰/频率/去重/模板）。
2. 管理器单例、气泡、设置 UI。
3. content 接入第 9 标签与事件。
4. CSS 3×3 标签、互动面板、气泡。
5. 浏览器专项与回归；修复。
6. 文档 `STAGE16_TEST_REPORT.md`、`PROACTIVE_ARCHITECTURE.md`，更新 README/AI_ARCHITECTURE；最终报告停止。

## 八、明确不做

- 不新增 `alarms`/`notifications` 权限。
- 不做关闭页面后的系统通知。
- 不自动向用户发送聊天消息。
- 不重写人格、记忆、情绪、学习、摘要系统。
- 不进入阶段十七。

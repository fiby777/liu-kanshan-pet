# 刘看山动画状态机（阶段十四起，阶段十九扩展待机层）

> 版本：0.19.0
> 实现：`js/animation-controller.js` + `js/content.js` + `css/pet.css`
> 目标：在保留九种姿态与原有呼吸/淡入的前提下，加入可预测、可打断、可恢复的轻量动作调度。

---

## 1. 状态模型

动画控制器维护三部分：

```
base      持续状态（面板/番茄钟/阅读/勿扰/手动）
current   瞬时动作（正在播放的一条）
queue     等待队列（最多 3 条）
```

`base` 不会被瞬时动作改写；`current` 只保存一条；队列只保存可等待的低优先级动作。

---

## 2. 九种姿态（白名单）

| pose | 中文 | 用途 |
| --- | --- | --- |
| idle | 待机 | 默认 |
| observing | 观察 | curiosity、面板打开、阅读开始 |
| thinking | 思考 | 聊天等待、阅读分析 |
| focus | 专注 | 番茄钟、学习 |
| happy_wave | 挥手 | 完成、开心、积极反馈 |
| worried_hold | 担心 | 关心、读取失败 |
| tired | 疲惫 | 桌宠自身疲惫 |
| rest | 休息 | 勿扰、休息阶段 |
| note_push | 纸条 | 知识纸条/知识卡片 |

任何未知 pose 都被拒绝；回退到当前 base 或 `idle`。

---

## 3. 十种动画（白名单）

`none`、`breathe`、`wave`、`peek`、`think`、`focus`、`hold`、`droop`、`sleep`、`note`。

- 动画只是 `#liu-kanshan-pet .lks-pet-float` 上的 `lks-anim-<name>` 类；
- 原有呼吸 `lks-breathe` 与图片淡入保持不变；
- 关闭动画时仍切换姿态，但 `animation` 强制为 `none`；
- `prefers-reduced-motion` 下不播放新动画。

---

## 4. 生命周期

```
attempt(suggestion)
  ├─ 白名单校验（pose/animation/duration）
  ├─ 开关：enabled / animations / dnd / manualPose
  ├─ 优先级与锁：base_priority / locked / lower_priority
  ├─ 冷却：cooldown / switch_cooldown
  ├─ 队列：queue_full
  └─ startTransient
        ├─ 记录 token、startedAt、duration
        ├─ emitPose(transient)
        ├─ emitAnimation(start)
        └─ setTimeout(duration)
              └─ finish(token)
                    ├─ emitAnimation(end)
                    ├─ current=null
                    ├─ applyBase()
                    └─ drainQueue()
```

### 关键不变量

1. 旧定时器必须被清除，令牌不匹配的回调不得生效；
2. 瞬时动作结束必须恢复到 `base`，不能固定 idle；
3. 手动姿态/勿扰/关闭动画会先结束当前动作，避免残留类；
4. 所有回调异常被捕获，不能影响聊天、任务或番茄钟；
5. 同一时刻最多一个 `current`，不会同时播放两个冲突动作。

---

## 5. 优先级与冷却

```js
PRIORITIES = {
  manual: 100,
  dnd: 90,
  completion: 75,
  focus: 70,
  care: 55,
  ai: 50,
  curious: 45,
  default: 10,
};
```

- 完成类（≥75）可绕过普通冷却；
- 基础态优先级高于普通建议时，低优先级被拦截；
- 全局切换冷却 `260ms`，防止同一帧连续切换；
- 同一轮 `chat` → `ai` 例外：`current.source==="chat" && item.source==="ai"`，避免思考表情刚出现就被 AI 回复自己拦截；
- 频率设置映射：low=6000ms、normal=3000ms、high=1500ms。

阻挡原因：

`disabled`、`manual`、`dnd`、`base_priority`、`locked`、`lower_priority`、`cooldown`、`switch_cooldown`、`queue_full`。

---

## 6. 打断规则

| 当前 | 新动作 | 行为 |
| --- | --- | --- |
| 无 | 任意合法 | 立即播放 |
| 瞬时 A | 高优先级 B | A 结束（标记 interrupted），B 播放 |
| 瞬时 A | 低优先级 B | 拒绝或入队 |
| 基础 focus | AI happy | 拒绝（70 > 50） |
| 基础 rest | 普通事件 | 拒绝（90 保护） |
| 手动姿态 | 所有自动动作 | 拒绝 |
| 关闭动画 | 任意 | 切姿态，animation=none |
| 关闭联动 | AI/本地 | 拒绝；设置/面板 base 仍可更新 |

---

## 7. 基础态切换

`setBaseState(pose,{priority,source})`：

- 更新 base；
- 若没有瞬时动作，立即显示新 base；
- 若正在播放，等当前动作结束后再应用；
- 同一姿态不重复发事件。

`releaseBaseState(source)`：

- 仅当 base.source 匹配时释放；
- 释放后 base 回到 `idle/default`；
- 若没有瞬时动作，立即应用。

`restore()`：

- 清空队列；
- 结束当前瞬时动作；
- 立即应用 base；
- 用于关闭对话/阅读/纸条、取消读取、重置番茄钟等场景。

---

## 8. CSS 动画映射

| 类 | 动作 | 用途 |
| --- | --- | --- |
| `lks-anim-wave` | 挥手 | happy |
| `lks-anim-peek` | 探头 | curious |
| `lks-anim-think` | 思考微动 | thinking |
| `lks-anim-focus` | 专注呼吸 | focused |
| `lks-anim-hold` | 担心抱持 | concerned |
| `lks-anim-droop` | 垂头 | tired |
| `lks-anim-sleep` | 休息 | resting |
| `lks-anim-note` | 纸条提示 | note_push |

动画使用 `transform` / `opacity`，避免布局抖动；不重新加载图片；类名在结束时清理。

---

## 9. 异常处理

- 素材加载失败：沿用图片事件降级，不阻塞动画控制器；
- `onPose`/`onAnimation` 回调抛错：计数 `failed`，继续调度；
- 定时器被覆盖：token 校验，旧回调无效；
- 页面隐藏/关闭：清除定时器与队列，避免迟到回调；
- 关闭动画/勿扰/手动：先结束当前动作，确保无残留类；
- 恢复失败：`applyBase` 仍会把当前有效 base 应用，避免永久卡住。

---

## 10. 统计

`getSnapshot()` / `getStats()` 提供：

```json
{
  "events": 12,
  "played": 8,
  "blocked": 3,
  "queued": 2,
  "interrupted": 1,
  "failed": 0,
  "blockReasons": { "cooldown": 2, "base_priority": 1 }
}
```

`events` 统计所有尝试，含被拦截；统计只在当前页面生命周期有效，不写入长期存储，不记录用户消息。

---

## 11. 典型时序

### AI happy

```
sendMessage
  → emotionPose("thinking", source=chat, 6000ms)
  → /chat 返回 emotion=happy, action=happy_wave/wave/2000
  → animation.play(priority=50, source=ai)
  → 2000ms 后 finish
  → applyBase() → observing（面板打开）
```

### 任务完成

```
toggleTask(done=true)
  → handleEmotionLocal("task_completed")
  → happy_wave/wave/3200, priority=75
  → 结束 → base（focus/observing/idle）
```

### 知识纸条

```
showNote()
  → note_show → note_push/note/3200, priority=45
closeNote()
  → note_close → restore() → base
```

### 番茄钟

```
开始 → setBaseState(focus,70) + focus
AI happy → 被 base_priority 拦截
暂停/重置 → release pomodoro + restore → idle
专注结束 → happy 75
休息开始 → base rest 60
```

---

## 12. 测试覆盖

`tests/browser/stage14.js` 覆盖：

- 设置与持久化；
- AI happy 播放 wave 并恢复 observing；
- 非法建议回退；
- 任务完成恢复；
- 番茄钟 focus 优先；
- 知识纸条 note_push/note 动画/关闭恢复；
- 手动锁定与勿扰；
- 关闭联动/关闭动画；
- 安全边界。

未覆盖：4 条以上队列压力、全部 8 个动画逐帧视觉、真实低端设备性能、页面隐藏期间的定时器压力。以上为 PARTIAL / NOT TESTED，见 [STAGE14_TEST_REPORT.md](STAGE14_TEST_REPORT.md)。

---

## 13. 相关文档

- [EMOTION_ARCHITECTURE.md](EMOTION_ARCHITECTURE.md)
- [STAGE14_TEST_REPORT.md](STAGE14_TEST_REPORT.md)
- [STAGE14_AUDIT_REPORT.md](STAGE14_AUDIT_REPORT.md)

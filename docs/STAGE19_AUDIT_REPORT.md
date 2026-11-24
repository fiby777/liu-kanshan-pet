# 阶段十九审计报告：刘看山视觉表现与角色生命感 2.0

日期：2026-11-15
审计对象：`liu-kanshan-pet` 0.18.0（阶段十八发布后的工作区）
审计方式：只读检查现有源码、CSS、素材和测试，不修改产品代码、不新增素材。

## 1. 结论

现有角色系统可以支撑“自然待机动作 + 统一调度 + 轻量情绪表现”，**不需要重写九姿态或动画控制器**。主要缺口不是图片，而是：

1. 缺少一个统一的待机动作注册表与调度器；
2. 待机动作频率、强度、页面生命周期没有统一配置；
3. 点击桌宠只有开关面板，没有即时微反馈；
4. 待机呼吸固定为 5px、固定周期，缺少强度分层；
5. 动画控制器只接受“业务事件动作”，没有“安静时的随机小动作”来源。

因此采用增量方案：在现有 `animation-controller.js` 之上新增 `idle-actions.js`，所有动作继续通过现有 `play()` 执行，绝不绕过控制器直接改 DOM。九姿态、图片、模型链、拖动、情绪、主动交互、学习、摘要等功能保持不变。

## 2. 当前角色系统架构

```
js/pet-state.js（九姿态配置、白名单、当前状态、订阅）
        │
        ▼
js/content.js  renderState()
  ├─ 图片交叉淡入（140ms）
  ├─ 呼吸 CSS 变量
  ├─ 眨眼遮盖层
  ├─ 状态按钮 / 装饰（Zzz）
  └─ 空闲定时器
        │
        ▼
js/animation-controller.js（姿态/动画、优先级、冷却、队列、base/current）
        ▲
        │
js/emotion-controller.js（AI 情绪、本地事件、用户设置、统计）
        ▲
        │
聊天 / 任务 / 番茄钟 / 阅读 / 主动交互 / 拖动
```

- `manifest.json` 为 MV3；20 个 content script，按顺序加载 `pet-state → animation-controller → emotion-controller → ... → content`。
- 角色素材全部为本地 PNG，本地 `chrome.runtime.getURL()` 加载，无远程资源。
- 模型链没有参与角色动画：动画只来自前端事件和 `pet_state`，模型不能直接操作 DOM。

## 3. 当前九种姿态与素材

| 状态 | 中文 | 文件 | 尺寸 | 适合动画 | 备注 |
|---|---|---|---|---|---|
| idle | 待机 | `微信图片_20261111220522_43_42.png` | 418×418 | 是 | 眨眼坐标存在 |
| observing | 观察 | `微信图片_20261111220523_44_42.png` | 418×418 | 是 | 眨眼坐标存在 |
| thinking | 思考 | `微信图片_20261111220524_45_42.png` | 418×418 | 是 | 自带思考气泡 |
| focus | 专注 | `微信图片_20261111220525_46_42.png` | 418×418 | 是 | 自带书本 |
| happy_wave | 挥手 | `微信图片_20261111220526_47_42.png` | 418×418 | 是 | 自带手势 |
| worried_hold | 担心 | `微信图片_20261111220527_48_42.png` | 418×418 | 是 | 眨眼坐标存在 |
| tired | 疲惫 | `微信图片_20261111220527_49_42.png` | 418×418 | 是 | 无 blink |
| rest | 休息 | `微信图片_20261111220528_50_42.png` | 418×418 | 是 | 无 blink，Zzz |
| note_push | 纸条 | `微信图片_20261111220529_51_42.png` | 1254×1254 | 是 | 用户新图，无 blink |

- 九张素材均存在，无重复引用；`note_push` 尺寸不同但 `object-fit: contain` + 固定显示盒 128×128（窄屏 108×108），比例正常。
- 素材为白底 RGB PNG，无透明通道；白色圆角卡片使白底融入页面。
- 显示层没有裁切；`overflow: hidden` 只裁圆角，不影响角色。眨眼坐标按 418 原图百分比换算，`note_push` 的新图仍可使用现有眨眼坐标。
- **没有独立闭眼素材**。现有眨眼是白色椭圆遮盖层，不是真正的眼睑；本阶段不伪造闭眼帧，保留该轻量方案并记录素材缺口。

## 4. 当前动画实现

### 4.1 CSS

- `.lks-pet-float` 常驻 `lks-breathe`，50% `translateY(-5px)`，周期由 `--lks-breath-duration` 设置（各姿态 3.4–6.8s）。
- 图片切换使用 `opacity` 140ms 交叉淡入；无 `transitionend` 依赖。
- 阶段十四已有 8 个动作类：`wave/peek/think/focus/hold/droop/sleep/note`；`prefers-reduced-motion` 下全部禁用。
- 页面不可见时 `.lks-paused` 暂停呼吸/装饰动画。

### 4.2 JavaScript

- `animation-controller.js` 已具备：
  - 九姿态与十动画白名单；
  - base/current 分离、优先级、全局切换防抖、同姿态冷却、3 条队列；
  - `play/setBaseState/configure/setManualPose/setDnd/reset/restore`；
  - `onPose` 只通知 content，不直接操作 DOM。
- `emotion-controller.js` 把 AI 情绪（8 类）和本地事件映射为 `animation.play()`，已有 `happy/curious/thinking/focused/concerned/tired/resting`。
- 目前缺少：
  - 待机动作注册表；
  - 随机调度器和冷却/权重；
  - 待机场景（普通/活跃/久坐/专注/阅读/休息）的统一频率；
  - 页面隐藏时主动暂停调度（CSS 暂停不等于调度器停止）；
  - 点击的即时微反馈。

## 5. 当前交互与生命周期

- `petButton` 的 click 只调用 `openPanel/closePanel`，没有角色反馈。
- 拖动由 `js/drag.js` 处理；拖动后的合成 click 会被抑制 350ms，因此点击反馈必须复用同一个 click 监听且不能与拖动冲突。
- `scheduleBlink()`：随机 3200–6800ms，眨眼 130ms；页面隐藏清定时器，恢复重排。
- `scheduleInactivityTimer()`：90s 无操作后进入 tired；交互时退出 tired/rest。
- `handleVisibilityChange()`：切换 `.lks-paused`，清 blink/inactivity 定时器；恢复后重新排程。
- 图片 `onerror` 只有 warning，没有角色备用图；如果图片损坏，显示区会保留空白。
- 当前动作设置页已有：情绪联动、AI 建议、本地事件、动画、勿扰、动作频率、手动姿态、恢复默认、统计、恢复默认位置。

## 6. 存在的问题（按优先级）

### P1（本阶段必须处理）

1. 无自然待机动作：不点击、不聊天时只有固定呼吸。
2. 呼吸幅度/周期偏机械，缺少“低/标准/高”强度。
3. 无随机小动作调度，无法避免多个模块各自 setTimeout。
4. 点击桌宠没有即时角色反馈。
5. 页面隐藏只暂停 CSS，调度器若新增会被遗忘；需要统一暂停/恢复。
6. 无待机动作注册表、冷却、权重、场景限制。

### P2（本阶段可处理）

1. 图片加载失败无可见备用状态。
2. 姿态切换虽已有淡入，但快速切换时可能出现 140ms 空白；可加预加载与 `decoding="async"`。
3. 没有“情绪动作”独立开关；现有总开关覆盖情绪联动，需要补待机/随机开关。
4. 眨眼固定为单次遮盖，无法做双眨眼；素材不足，保留接口不伪造。

### P3（记录，不在本阶段扩范围）

1. 九姿态之外没有独立闭眼/侧身/行走素材。
2. `dist/extension` 为旧发布包，本阶段只改源码，不改发布包。
3. 真实 Chrome/触摸/浏览器缩放未测；本轮用 Edge headless 回归。

## 7. 可直接复用的代码

- `js/animation-controller.js` 的 `play()`、优先级、冷却、base/current、队列、`onPose/onAnimation`。
- `js/emotion-controller.js` 的 AI/本地事件入口和 `handlePose`。
- `js/content.js` 的 `emotionPose`、`setEmotionBase`、`handleEmotionLocal`、`renderState`、`scheduleBlink`、`handleVisibilityChange`。
- `js/pet-storage.js` 的 `normalize*`/`save*` 模式。
- 阶段十四“动作”设置页和测试选择器。

## 8. 需要修改的模块

| 文件 | 修改 |
|---|---|
| `js/idle-actions.js` | 新增：动作注册表、单调度器、场景/频率/强度/冷却、页面隐藏暂停、点击反馈入口、统计 |
| `js/animation-controller.js` | `ANIMATIONS` 增加 `sway/tilt/nod/look/settle/perk`；其余接口保持兼容 |
| `js/content.js` | 初始化/配置 idle controller；呼吸强度变量；点击反馈；可见性暂停；场景同步；设置 UI 绑定 |
| `js/pet-storage.js` | 新增 `idleSettings` 归一化/读写，`loadAll` 返回；旧数据兼容 |
| `css/pet.css` | 呼吸幅度变量；6 个轻量 idle 动画类/keyframes；设置行；reduced-motion |
| `manifest.json` | 版本 0.19.0，加载 `js/idle-actions.js` |
| `tests/browser/stage19.js` | 新增专项测试 |
| `tests/browser/stage14/15/16/17/18` | 仅在标签/设置数量变化时同步，不删除既有断言 |

## 9. 素材不足

- **缺少独立闭眼素材**：保留现有白色遮盖眨眼，不做全脸压扁；报告中标记为素材缺口。
- **缺少侧身/行走/多角度素材**：不做“走动”“转身”，只用 transform 做轻微重心/观察；不伪造新角色图。
- **note_push 为 1254×1254，其他为 418×418**：依靠 `object-fit: contain` 和固定盒子兼容，不重采样、不裁切。
- 不需要新增图片即可完成本阶段核心目标。

## 10. 推荐实施方案

1. 新增 `js/idle-actions.js`：
   - 静态动作注册表（6 个动作），每个含 `actionId/category/priority/duration/cooldown/weight/scenes/interruptible/animation`；
   - 单 `setTimeout` 调度，随机加权选择；
   - `normal/active/longIdle/focus/reading/rest` 场景；
   - 频率 low/normal/high、强度 low/standard/high；
   - `start/stop/pause/resume/noteInteraction/reactToClick/configure/getStats`。
2. 扩展 `animation-controller.ANIMATIONS`，让新动画仍走 `play()`。
3. CSS 用 `--lks-idle-amplitude` 和 6 个 keyframes，幅度 1–4px，不改变布局。
4. `content.js`：
   - `INIT` 时创建 idle controller；
   - `loadStoredData` 读取 `idleSettings`；
   - `renderState` 设置呼吸幅度；
   - `handleVisibilityChange` 暂停/恢复；
   - click 先 `reactToClick()` 再开关面板；
   - 聊天/专注/阅读通过现有 base 优先级自然阻断待机动作，不新增业务系统。
5. 设置页新增待机/随机开关、强度/频率，持久化到 `idleSettings`。
6. 新增 stage19 测试：动作注册、调度、冷却/场景/隐藏、点击、设置持久化、九姿态回归。
7. 生成素材清单、实现报告、测试报告，更新 README/AI_ARCHITECTURE 到 0.19.0。

## 11. 实施边界

- 不新增远程资源、新框架、新模型、新素材。
- 不改变九姿态名称/图片/比例。
- 不让 idle 动作绕过 `animation-controller`。
- 不因为待机动画打断聊天、拖动、阅读、番茄钟。
- 不删除既有功能；所有新设置默认可关闭。
- 完成后停止，不进入阶段二十。

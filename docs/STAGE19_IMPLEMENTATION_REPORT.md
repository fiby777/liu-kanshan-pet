# 阶段十九实施报告：视觉表现与角色生命感 2.0

> 版本：0.19.0  
> 范围：自然待机、随机小动作、动作调度、姿态过渡、情绪视觉、点击反馈、动画设置与生命周期。

## 1. 审计结论

现有角色系统只有九张静态姿态图、CSS 呼吸和 140ms 图片交叉淡入；没有自然待机动作、随机调度或独立的动作注册表。眨眼由 `.lks-eyelid` 白色椭圆遮住原图眼睛实现，没有独立闭眼素材。

九张素材全部保留，未修改或新增角色图。前八张为 418×418，`note_push` 为用户提供的 1254×1254 新图；显示区 `128×128`、`object-fit: contain`，没有裁切或比例跳动。

## 2. 实现结构

### 2.1 Action Registry / Scheduler

新增 `js/idle-actions.js`（`window.LiuKanshanIdle`），集中登记待机动作并由**单一调度器**管理。没有让各业务模块各自创建随机定时器。

| actionId | 动画 | 时长 | 冷却 | 权重 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| `idle_sway` | `sway` | 2.6s | 12s | 3 | 18 |
| `idle_tilt` | `tilt` | 1.8s | 16s | 2 | 20 |
| `idle_look` | `look` | 2.0s | 18s | 2 | 20 |
| `idle_nod` | `nod` | 1.4s | 20s | 1 | 17 |
| `idle_settle` | `settle` | 3.0s | 28s | 1 | 16 |
| `idle_perk` | `perk` | 1.1s | 30s | 1 | 22 |

动作统一包含 `actionId / category / priority / duration / cooldown / weight / scenes / interruptible / animation`。待机动作仍通过现有 `js/animation-controller.js` 的 `play()` 执行，不直接修改角色 DOM。

### 2.2 场景与频率

支持场景：`normal / active / longIdle / focus / reading / rest`。

- `focus`、`reading`、`rest` 不调度随机待机动作。
- 最近 8 秒有交互视为 `active`，60 秒无交互视为 `longIdle`。
- 频率：低（18–28s）、标准（10–17s）、高（6.5–11s）；强度会缩放间隔与动画幅度。
- 页面隐藏时暂停，恢复可见时重新调度；聊天发送期间 `busy` 暂停。

### 2.3 呼吸与姿态过渡

- 呼吸幅度改为 CSS 变量 `--lks-breath-amplitude`，默认 4px（原文 5px 偏机械）；低/标准/高对应 2.5/4/5.5px。
- 保留原 140ms 图片交叉淡入；切换前预加载九姿态图片，失败时回退 `idle` 图并输出警告，不让桌宠消失。
- 拖动只修改外层 `#liu-kanshan-pet` 的 `left/top`；动画仍在 `.lks-pet-float`，两者互不覆盖。

### 2.4 情绪视觉

阶段十九在原有八类情绪基础上补充 `encouraging`（鼓励）与 `confused`（困惑）：

- `encouraging` → `happy_wave` / `wave`，优先级 52。
- `confused` → `observing` / `peek`，优先级 48。
- 后端 `emotion-config.js`、`emotion-engine.js`、前端 `emotion-controller.js` 与 Prompt 白名单已同步；AI 仍只能给可选建议，前端二次校验。

### 2.5 点击与动作连续性

- 点击桌宠的反馈使用 `idle_perk`，优先级 40；聊天 thinking/回复、阅读和完成反馈都可以覆盖它。
- 点击反馈不再占用“真实姿态切换”的全局防抖，避免刚点开面板就吞掉 AI 回复。
- 关闭面板时清除点击反馈，立即回到 idle，不留下 observing 残影。
- 拖动后 350ms 内抑制合成 click，不会误开面板。

## 3. 文件变更

新增：

- `js/idle-actions.js`
- `tests/idle-actions.test.js`
- `tests/browser/stage19.js`
- `STAGE19_AUDIT_REPORT.md`
- `STAGE19_ASSET_REQUIREMENTS.md`
- `STAGE19_IMPLEMENTATION_REPORT.md`
- `STAGE19_TEST_REPORT.md`

修改：

- `js/animation-controller.js`：新增 6 个待机动画白名单；待机动作不占用真实姿态全局冷却；点击反馈可被本地事件覆盖。
- `js/emotion-controller.js`：新增 `encouraging` / `confused`；阅读完成优先级提升到 75，避免被同姿态冷却误拦。
- `js/content.js`：动作设置、调度器初始化、点击反馈、可见性、busy、图片预加载/回退、九姿态设置。
- `js/pet-storage.js`：`idleSettings` 归一化/读写。
- `css/pet.css`：呼吸幅度、6 个待机动画、待机设置样式。
- `manifest.json`、`agent-core/package.json`、`agent-core/package-lock.json`：0.19.0。
- `agent-core/emotion-config.js`、`agent-core/persona.js`、`agent-core/prompt-builder.js`：情绪白名单扩展。

没有删除文件，没有修改模型路由、后端端点、权限或发布目录之外的架构。

## 4. 性能与边界

- 只有一个 1 分钟 idle 检查与一个待机调度定时器；页面隐藏时暂停。
- 动画只使用 `transform` / `opacity`，不触发高频 DOM 查询。
- 待机动作被高优先级拦截时退避 4 秒以上，不无限重试。
- 动作统计包含 `scheduled/played/blocked/skipped/failed/byAction`，可在设置页查看。
- 扩展在关闭知乎页面后不会继续动画；这是 MV3 content script 的边界，不是异常。

## 5. 已知限制

1. **没有独立闭眼素材**：保留白色眼睑遮盖方案，不能实现高质量的真实眼睑闭合；已在素材需求报告中列为可选后续素材。
2. **观察动作是整图轻微位移**：没有眼动追踪，不声称角色能识别屏幕外环境。
3. **待机动作数量有限**：六个动作均由现有单张静态图的 transform 实现，没有新增帧或骨骼动画。
4. **页面隐藏/长时间运行未做真实长时自动化**：代码有 pause/resume，测试覆盖场景但未做数小时运行。
5. **真实模型情绪字段未重新验收**：阶段十九只扩展白名单；真实 GLM 的 encouraging/confused 识别准确率未测。
6. `dist/extension` 与 `release/` 已重建为 0.19.0；stage18 6/6 与 package-smoke 通过，SHA-256 见发布目录外的 `release/SHA256.txt`。

## 6. 手动验收建议

1. 打开动作设置，切换低/标准/高强度，观察呼吸幅度与待机频率。
2. 关闭随机小动作，静置 30 秒，确认没有随机动作；重新开启后恢复。
3. 进入专注或阅读状态，静置，确认不触发随机动作。
4. 在普通待机点击桌宠，确认轻微反馈且面板正常打开；关闭后立即回 idle。
5. 聊天发送消息，确认 thinking 与 AI 回复不被待机动作遮挡。
6. 快速连续点击、拖动、切标签，确认无残留动画类、无半透明/偏移。

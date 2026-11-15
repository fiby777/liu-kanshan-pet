# 阶段十六审计报告：主动交互与个性化系统

> 审计时间：2026-11-14  
> 项目版本：0.14.0  
> 结论：现有项目具备事件来源、情绪动作、人格、记忆和本地存储能力，但没有统一的主动交互层；阶段十六应新增一个页面内管理器，复用现有模块，不修改模型路由与既有功能。

## 一、现有模块清单

### 前端

| 文件 | 现有职责 | 阶段十六可复用点 |
| --- | --- | --- |
| `js/content.js` | 桌宠 DOM、聊天、任务、番茄钟、纸条、签到、学习、动作、页面辅助（阶段十六后为 9 个标签） | 面板打开/关闭、任务完成、番茄钟阶段结束、学习活动、情绪动作入口 |
| `js/pet-state.js` | 九姿态白名单、图片、呼吸与眨眼 | 所有主动姿态必须仍通过 `setPetState` |
| `js/animation-controller.js` | base/current、优先级、冷却、队列、恢复 | 主动互动姿态通过 `emotionPose` / `handlePose` 播放，不直接改 DOM 状态 |
| `js/emotion-controller.js` | AI/本地事件到情绪/姿态的映射 | 复用 `handleLocalEvent`、`setBaseState`、`handlePose` |
| `js/pet-storage.js` | tasks/pomodoro/mood/usage/emotion/reading/memory 存储 | 新增 `proactiveSettings`、`proactiveState`，沿用 `chrome.storage.local` |
| `js/learning.js` | 学习助手、学习会话/笔记/薄弱点/进度 | `onActivity` 已有 `learning_started` / `learning_completed` |
| `js/pomodoro.js` | 专注/休息计时、`onPhaseEnd` | 直接产生番茄钟结束事件 |
| `background.js` | Agent Core 代理、Service Worker | 不在 Service Worker 内做常驻定时；主动交互在页面内运行 |

### 后端

Agent Core 现有 `/chat`、`/summary`、`/intent`、`/memory/analyze`、`/learn` 和三级模型降级。阶段十六不新增模型供应商、不改变路由优先级；主动提醒默认使用本地模板，不调用模型。

## 二、当前直接可复用能力

- 九姿态与阶段十四动画控制器：`emotionPose(pose, options)`、`handleEmotionLocal(name, payload)`、`setEmotionBase`。
- 今日任务：`taskState.items`，任务包含 `id/text/done/source/subject/topic` 等元数据。
- 番茄钟：`pomodoro.onPhaseEnd(finishedPhase, snapshot)`。
- 学习助手：`onActivity("learning_started"|"learning_completed")`。
- 本地存储封装：`STORAGE_API.loadAll/saveTasks/loadEmotionSettings/saveEmotionSettings`。
- 设置界面：“动作”标签的开关/下拉/状态模式可直接借鉴。

## 三、需要新增的模块

1. `js/proactive.js`
   - 主动交互管理器（单例）。
   - 个性化设置归一化与默认值。
   - 事件统一格式、去重、过期判断。
   - 勿扰时间（含跨午夜）、手动勿扰、频率/同类间隔/每日上限。
   - 提醒优先级、普通提醒合并、本地模板、姿态映射、反馈统计。
   - 第 9 个“互动”标签的设置 UI 与桌宠轻量气泡。

2. `js/pet-storage.js`
   - `loadProactiveData()` / `saveProactiveSettings()` / `saveProactiveState()`。
   - 只增加两个键，不建立第二套记忆库。

3. `js/content.js`
   - 第 9 个“互动”标签、挂载设置 UI 与气泡。
   - 打开面板、任务完成、番茄钟结束、学习完成、用户活动的事件上报。
   - 所有姿态仍通过现有情绪/动画入口。

4. `css/pet.css`
   - 9 个标签的 3×3 布局，确保“页面辅助”仍在可视区。
   - 互动设置、气泡、反馈按钮、统计、小屏适配。

## 四、需要修改的文件

- `js/pet-storage.js`：新增主动交互存储函数与默认读取。
- `js/content.js`：接入管理器与事件；新增第 9 标签。
- `manifest.json`：版本 0.15.0；加载 `js/proactive.js`。
- `css/pet.css`：互动设置/气泡/3×3 标签。
- `tests/browser/stage16.js`：新增专项测试。
- `tests/browser/stage15.js`：标签数量 8→9、文案「页面辅助」。
- `README.md`、`AI_ARCHITECTURE.md`：阶段十六说明。

## 五、潜在风险

1. **时间与定时**：现有应用没有 `alarms` 权限；MV3 Service Worker 会被暂停。阶段十六 P0 只在页面存活时调度，不承诺关闭页面后的提醒；不新增权限。必须如实写入报告。
2. **打扰风险**：默认低频、轻量问候关闭、长时间无交互关闭、勿扰默认关闭但可一键开启。
3. **与阶段十四动画冲突**：主动姿态必须经过 Animation Controller，短暂、低优先级，不能长期占用动画控制权。
4. **重复事件**：事件 ID 必须持久化去重；页面刷新/重开面板不能重复问候或重复提醒。
5. **设置覆盖**：用户当前明确设置优先于长期记忆；不自动从点击推断长期偏好。
6. **隐私**：只保存事件 ID、类型、时间、文本摘要；不保存完整聊天记录和网页内容。
7. **标签挤出**：8 个标签已经需要两行；新增第 9 个后必须改成 3×3，避免“页面辅助”再次被挤出。

## 六、结论与实施边界

- 本阶段不新增 `alarms`/`notifications` 权限，不做跨页面后台定时推送；这是明确限制，不是隐藏缺陷。
- P0 完成主动交互管理器、总开关、学习/番茄钟/任务提醒、勿扰、频率、去重、本地存储、异常回退。
- P1 完成设置 UI、任务完成反馈、人格风格、九姿态、普通提醒合并。
- P2 的长时间无交互、统计、更多自定义按时间实现；不得影响 P0/P1 稳定性。
- 主动互动默认使用本地模板；不为了“AI 主动”而每条定时事件调用 GLM。

## 七、实施后的实际状态（0.15.0）

- 新增 `js/proactive.js`、第 9 个“互动”标签、`proactiveSettings`/`proactiveState` 存储键与 `PROACTIVE_ARCHITECTURE.md`。
- 9 个标签采用 3×3 布局，`页面辅助` 保持可见；设置/气泡/提醒样式已落盘。
- 事件接入：打开面板、任务完成、番茄钟阶段结束、学习完成、聊天忙碌、页面活动、手动定时提醒。
- 反馈实现：“有帮助”只提示；“暂不需要”写同类 30 分钟冷却；“不再提醒此类”关闭对应类别；“×”只关闭本次。
- 页面内限制仍成立：无 `alarms`/`notifications`，关闭页面后不提醒；没有按任务截止时间自动提醒。
- 测试结果见 `STAGE16_TEST_REPORT.md`：stage16 11/11、后端 315/315、阶段九至十五回归通过。

# 刘看山桌宠 · 自由拖动功能审计与实现报告

> 版本：0.16.0（桌宠自由拖动）
> 日期：2026-11-15
> 范围：前端拖动交互、位置持久化、边界修正、面板与气泡重排、回归测试。
> 未修改 Agent Core 模型路由、后端接口、九姿态素材和既有数据键。

## 1. 审计结论

### 1.1 当前 DOM 与定位

- 桌宠最外层容器：`#liu-kanshan-pet`，由 `js/content.js` 的 `mountPet()` 动态创建。
- 默认定位：`position: fixed; right: 24px; bottom: 24px; width: 128px; height: 128px`。
- 角色按钮：`#liu-kanshan-pet .lks-pet`，`position: absolute; inset: 0`，点击打开/关闭面板。
- 角色动画层：`.lks-pet-float`，呼吸、淡入、眨眼与姿态动画主要作用在这里。
- 功能面板：`.lks-panel`，绝对定位在桌宠上方；它是桌宠容器的子元素，因此会跟随容器移动。
- 主动交互气泡：同样是桌宠容器的子元素，需要在拖动后重新判断左右/上下位置。

### 1.2 为什么不能直接加 `left/top`

1. 角色动画使用 `transform`；如果把拖动位置也写到同一个元素上，会和呼吸/动作动画互相覆盖。
2. 面板和气泡使用相对桌宠的绝对定位；只移动角色图片而不移动容器，会导致面板与角色分离。
3. 现有点击打开面板绑定在 `.lks-pet` 上，拖动和点击必须共享同一事件源，但要用阈值区分。
4. 页面滚动时 `position: fixed` 以视口为坐标，拖动不能叠加 `scrollX/scrollY`。
5. 页面缩小后原有坐标可能越界，必须在初始化和 resize 时修正。

### 1.3 现有事件冲突

- `.lks-pet` 有 `click` 打开/关闭面板。
- 桌宠容器对 `click`、`mousedown` 等事件有 `stopPropagation`，避免污染知乎页面。
- 容器冒泡阶段的 `pointerup` 会被拦截，因此拖动控制器的全局 `pointerup` 必须使用捕获阶段。
- 没有既有拖动监听，不需要与旧拖拽库共存。

## 2. 实现方案

### 2.1 分层

```
#liu-kanshan-pet（host：只负责 left/top 位置）
  ├─ .lks-panel（聊天/任务/... 面板，跟随 host）
  ├─ .lks-proactive-bubble（主动提醒气泡，跟随 host 并自动翻转）
  └─ .lks-pet（handle：只负责点击与拖动起点）
       └─ .lks-pet-float（动画层：呼吸、眨眼、姿态，不参与拖动定位）
```

- 拖动只修改 host 的 `left/top`，并设置 `right/bottom: auto`。
- 不改 `.lks-pet-float` 的 `transform`，不切换九姿态，不重载图片。
- 拖动期间只加轻量阴影，结束后恢复。

### 2.2 Pointer Events

- `pointerdown` 记录起点、host 起点和 pointerId。
- 移动距离小于 5px 时仍视为点击，不进入拖动。
- 超过阈值后才 `setPointerCapture`、加 `.is-dragging`、开始 rAF 更新。
- `pointermove` 使用 `requestAnimationFrame` 合并位置，不在每个事件里多次写样式。
- `pointerup`、`pointercancel`、`lostpointercapture`、`window.blur` 都会安全结束或取消拖动。
- `pointerup` 后保存一次位置；拖动过程中不写存储。

### 2.3 偏移与边界

- 新位置 = 按下时 host 左上角 + 鼠标位移（dx/dy）。
- 不把 host 左上角直接设成鼠标坐标，因此按住身体中部拖动时不会突然跳到指针位置。
- 边界为视口内 8px 安全边距，按 host 实际宽高 clamp。
- 窗口 resize 时：自定义位置越界则修正并保存；未越界则只通知面板/气泡重排。

### 2.4 点击与拖动区分

- 移动小于 5px：不进入拖动，原有 click 正常打开面板。
- 移动超过 5px：进入拖动，并在拖动结束后的 350ms 内捕获并阻止一次合成 click。
- 不使用长期 `pointer-events: none`，不永久屏蔽按钮点击。

### 2.5 位置持久化

- 存储键：`petPosition`。
- 格式：`{ x, y, positionMode: "fixed", updatedAt }`。
- 初始化：读取并校验数值；越界时修正到最近合法位置；损坏或缺失时使用默认右下角。
- 恢复默认：清除 `petPosition`，清空 host 内联定位，刷新后仍为右下角。
- 不覆盖任务、聊天、记忆、学习、主动交互等既有数据。

### 2.6 面板与气泡

- 打开面板时根据 host 当前 rect 重排：
  - 桌宠靠左时，把面板向右推，避免左边界溢出；
  - 上方空间不足时使用 `.lks-panel--below` 翻到下方；
  - 按可用空间设置 `maxHeight`，面板内部滚动。
- 拖动时同步重排面板和气泡；关闭面板后清除 inline 覆盖。
- 主动气泡在桌宠靠左时切到右侧，靠上时切到下方，并按剩余空间限制宽度。

## 3. 修改文件

| 文件 | 变更 |
| --- | --- |
| `js/drag.js` | 新增拖动控制器：Pointer Events、阈值、rAF、边界、持久化、恢复默认、销毁清理 |
| `js/pet-storage.js` | 新增 `loadPetPosition` / `savePetPosition` / `clearPetPosition` 与归一化 |
| `js/content.js` | 初始化拖动、面板重排、气泡重排、恢复默认按钮与状态 |
| `js/proactive.js` | 气泡 `reposition()` 与 resize 监听 |
| `css/pet.css` | 拖动光标/阴影、面板下置、气泡左右/下置样式 |
| `manifest.json` | 版本 0.16.0，加载 `js/drag.js` |
| `tests/browser/stage17.js` | 拖动专项测试 |
| `tests/browser/results-stage17.json` | 测试结果 |

未修改 Agent Core、模型路由、九姿态配置、图片素材。

## 4. 测试结果

测试方式：Edge headless + CDP `Input.dispatchMouseEvent` + Mock Agent Core。拖动是浏览器真实指针事件，不是纯函数模拟。

| 用例 | 结果 |
| --- | --- |
| 默认位置：右下角、尺寸 128 | PASS |
| 基础拖动：保持鼠标相对偏移并停在新位置 | PASS |
| 拖动与点击区分：短按打开、拖动后不误开 | PASS |
| 四方向边界限制 | PASS |
| 刷新后恢复自定义位置 | PASS |
| 恢复默认后刷新回右下角 | PASS |
| 面板拖到左上不溢出 | PASS |
| 窗口缩到 480×460 自动修正 | PASS |
| 气泡拖到左上不出界 | PASS |
| 九姿态、9 标签、聊天入口回归 | PASS |

汇总：**10/10 PASS**。

回归：

- stage16 主动交互：11/11
- stage15 学习助手：7/7
- stage14 情绪动作：9/9
- stage13 语义记忆：6/6；stage13：6/6
- stage12：8/8；stage11：10/10；stage10：9/9；stage9：16/16
- functional：28/28；edge：7/7
- 后端未修改，沿用 315/315。

## 5. 用户操作

1. 按住刘看山角色本身拖动；聊天输入框、按钮、面板不会触发拖动。
2. 松开后位置立即保存。
3. 刷新页面/重新打开页面，桌宠恢复到上次位置；若视口变小则自动修正到可见范围。
4. 打开“动作”标签，点击“恢复桌宠默认位置”，回到右下角并清除自定义位置。

## 6. 已知限制

- 仅验证鼠标拖动；触摸屏 Pointer Events 理论上兼容，但未单独测试。
- 浏览器缩放（Ctrl +/-）未单独自动化测试；窗口 resize 已测试。
- 多标签页共享 `petPosition` 存储，但当前页面不会实时接收其它标签的拖动更新；按任务要求未引入复杂跨页面同步。
- 未实现可选的“双击恢复默认位置”和边缘吸附。
- `dist/extension` 仍是旧的 0.6.0 发布包，不包含本功能；使用源码目录加载扩展。
- 拖动期间不触发 AI 请求，不写聊天/记忆数据。

## 7. 最终结论

- 桌宠可以自由拖动：**是**。
- 松开后停留并刷新恢复：**是**。
- 不完整移出视口：**是**。
- 拖动不误触聊天、点击仍可用：**是**。
- 保持九姿态与动画、不重载图片：**是**。
- 支持恢复默认位置：**是**。
- 未修改模型架构或后端：**是**。

# 阶段二十设计系统

版本：0.20.0  
实现文件：`css/design-system.css`  
作用域：所有规则限定在 `#liu-kanshan-pet` 内，不影响宿主页面。

## 1. 设计原则

- 角色优先：刘看山是视觉主体，界面退到纸面层级。
- 温暖克制：暖纸底、墨色文字、墨蓝强调；不使用高饱和渐变和厚重装饰。
- 清晰层级：标题 / 模块标题 / 正文 / 辅助说明 / 数据五级。
- 一致性：聊天、任务、番茄钟、纸条、签到、阅读、学习、记忆、设置共用同一套 token 和组件。
- 安全增量：旧 `pet.css` 不删除，设计系统在其后覆盖，业务 JS 不改。

## 2. 颜色

全部颜色通过 `#liu-kanshan-pet` 作用域变量管理。

| Token | 值 | 用途 |
| --- | --- | --- |
| `--lks-bg` | `#f6f2e9` | 页面/舞台暖纸背景 |
| `--lks-bg-soft` | `#fbf8f1` | 次级背景 |
| `--lks-surface` | `#fffdf8` | 面板、卡片 |
| `--lks-surface-2` | `#f8f3e9` | 输入、次级卡片 |
| `--lks-surface-3` | `#f0e9dc` | 徽标、浅底 |
| `--lks-ink` | `#26231d` | 主文字 |
| `--lks-ink-2` | `#4b463c` | 次级文字 |
| `--lks-muted` | `#776f61` | 辅助说明 |
| `--lks-faint` | `#a49b8c` | 时间、占位 |
| `--lks-line` | `#e7dfd1` | 边框、分割线 |
| `--lks-line-strong` | `#d6cbb8` | hover/强调边框 |
| `--lks-accent` | `#2b59c3` | 主按钮、选中 |
| `--lks-accent-strong` | `#21479e` | 主按钮 hover |
| `--lks-accent-soft` | `#edf2fd` | 选中底、信息底 |
| `--lks-accent-line` | `#c9d8f6` | 选中边框 |
| `--lks-success` | `#2f7d5c` | 成功/已保存 |
| `--lks-warning` | `#a2681f` | 警告/降级 |
| `--lks-danger` | `#b3453a` | 错误/删除 |

状态色只表达状态，不用于装饰；重要状态同时有文字，不只依赖颜色。

## 3. 字体

| Token | 值 | 用途 |
| --- | --- | --- |
| `--lks-font` | 系统字体栈（PingFang SC / Microsoft YaHei / Noto Sans CJK） | 全部 UI |
| `--lks-font-mono` | 系统等宽字体 | 代码、时间数据 |
| `--lks-text-xs` | 11px | 时间、徽标、辅助 |
| `--lks-text-sm` | 12px | 次级说明 |
| `--lks-text-md` | 13px | 正文、聊天、阅读 |
| `--lks-text-lg` | 15px | 模块标题 |
| `--lks-text-xl` | 18px | 页面主标题 |
| `--lks-text-hero` | 40px | 番茄钟数字 |

正文行高 1.6–1.7；聊天 Markdown 为 13px/1.68；不使用远程字体。

## 4. 间距

4px 基准：`--lks-space-1` 4、`-2` 8、`-3` 12、`-4` 16、`-5` 20、`-6` 24。页面内边距优先 12/14px，卡片内边距 10–14px，组件间距 6–10px。

## 5. 圆角

`xs 7`、`sm 10`、`md 12`、`lg 16`、`xl 20`、`pill 999`。  
面板 20px，卡片 10–12px，输入/按钮 7–10px，标签 pill。

## 6. 阴影

- `xs`: `0 1px 2px rgba(38,35,29,.05)`，用于轻分隔。
- `sm`: `0 4px 14px rgba(38,35,29,.08)`，用于面板/浮层。
- `md`: `0 16px 40px rgba(38,35,29,.14)`，仅用于主面板。
- 不给每个卡片都加大阴影；角色卡片使用单独的双层柔和阴影。

## 7. 动效

- 快 120ms、标准 180ms、慢 240ms。
- 缓动：`cubic-bezier(0.2, 0.8, 0.2, 1)`。
- 统一用于 hover、按压、面板切换、加载淡入。
- `prefers-reduced-motion: reduce` 下把过渡降到 0.01ms，并保留阶段十九的动画暂停语义。

## 8. 组件规范

### 8.1 面板
- 344px 宽；高度 560px，`max-height: calc(100vh - 156px)`。
- 暖白 surface、20px 圆角、轻阴影、1px 边框。
- header 高约 58px：左侧「看」字头像、标题「刘看山」、状态副标题、右侧关闭。

### 8.2 标签
- 3×3 grid，9 个入口全部可见；每项 32px 高、12px 字号、pill 选中态。
- 不使用横向滚动；避免“页面辅助”被挤出。

### 8.3 按钮
- 主按钮：墨蓝底白字；次按钮：白底细线；幽灵：透明底；危险：浅红底红字。
- 统一 30–32px 高、7–10px 圆角、10.5–11px 字号。
- hover / active / disabled / focus-visible 四态齐全。
- `:focus-visible` 使用 2px accent 半透明外圈。

### 8.4 输入
- 高度 30–40px；textarea 40px 起，自适应到 112px。
- surface-2 底、line 边框、focus 时 accent 边。
- 占位符 faint；禁用时降低透明度并禁用光标。
- 聊天输入隐藏原生滚动条，Enter 发送 / Shift+Enter 换行保持不变。

### 8.5 卡片
- surface 底、line 边框、10–12px 圆角、xs/sm 阴影。
- 标题 12–13px/600，正文 11.5–13px/1.6，辅助 10–11px。
- 笔记卡使用暖黄虚线和纸感；阅读/学习/记忆使用同一纸卡。

### 8.6 状态
- 状态行统一 `.lks-status`：11.5px、muted；success/error 使用语义色。
- 错误/降级必须有文字说明，不能只靠颜色。
- 空列表使用 `.lks-empty`：虚线边框、surface-2 底、居中说明。

### 8.7 图标与头像
- 不使用远程图标库；沿用项目文本符号和 CSS 伪元素。
- 头像为「看」字方块，26px，surface-2 底、line 边框、10px 圆角，仅作角色标识。
- 功能图标保持 12–14px，与文字基线对齐。

## 9. 主题

- 当前实现：完整浅色主题。
- 深色主题：**NOT IMPLEMENTED**。原因：角色素材为白底 PNG，直接反色或深底会破坏角色边缘和对比度；当前阶段优先保证浅色主题的一致性和稳定性，不引入半成品主题切换。
- 所有颜色已 token 化，为后续深色主题保留入口。

## 10. 无障碍

- 键盘可聚焦按钮/标签/输入，`focus-visible` 有清晰外圈。
- 重要状态同时有文字（已回复/备用回复/失败）。
- 按钮保留 aria-label，标签保留 role=tab/aria-selected 原逻辑。
- 对比度以 ink/muted 在 surface 上达到可读水平；不使用 8px 以下正文。

## 11. 与阶段十九动画的边界

- 设计系统只改容器、卡片、文字、颜色和间距，不修改角色图片、`.lks-pet-float` 的动画 keyframes、九姿态映射、动作优先级、冷却和恢复逻辑。
- 角色图片仍 `object-fit: contain`，128×128（窄屏 108），不裁切、不变形。
- 面板/气泡的 z-index 与 pointer-events 保持原逻辑；拖动只移动外层 host。

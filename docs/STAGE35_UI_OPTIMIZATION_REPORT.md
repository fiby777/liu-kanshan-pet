# 阶段三十五 UI 整合与优化专项报告

> 版本：0.35.1  
> 范围：桌宠互动界面；不新增业务能力，不修改 Agent Core、工具注册、模型链、知识库后端、九姿态素材与动画状态机。  
> 模式：整体连续开发（审计 → 设计 → 实施 → 测试 → 验收）。

## 1. 结论

- 主界面从「9 个平铺标签 + 6 个聊天工具 + 重复知识库入口」收敛为 **5 个一级入口**：对话、知识库、探索、学习、更多。
- 所有原功能仍可到达；旧 9 个标签的 DOM 与事件保留为内部路由，不再显示。
- 新增学习概览、探索入口页、更多面板和统一导航样式；没有重写业务模块。
- `stage36` **8/8 PASS**，`functional` **28/28 PASS**，既有核心回归与 `stage18` 通过。
- 已知限制：真实模型无需在本 UI 专项重新测试；所有浏览器测试使用 Mock Agent Core；Chrome、非 1280 宽度与长时运行未测。

## 2. 原界面审计

### 2.1 主要入口

默认对话页的常驻导航/操作控件：

| 区域 | 控件 | 实际问题 |
| --- | --- | --- |
| 顶部 | 9 个主标签 | 平铺过多，认知负担高 |
| 顶部 | 知识库按钮 | 与知识分析页内的“知识库”重复 |
| 聊天 | 普通聊天 / Agent 模式 | 保留（核心模式） |
| 聊天工具栏 | 清空对话、记忆、模型、发现、知识、研究 | 6 个按钮挤在一行，发现/知识/研究属于探索入口 |
| 开发区 | 9 个姿态测试按钮 | 折叠在开发区，测试用途；未删除 |
| 覆盖层 | 知乎发现、知识分析、自主研究、知识空间 | 入口分散，知识空间只能从知识分析二次进入 |

默认主路径共有 **19 个常驻控件**（9 标签 + 1 知识库 + 2 模式 + 6 工具栏 + 1 关闭），另有折叠的开发姿态按钮。

### 2.2 重复与问题

1. 知识空间有“顶部知识库”和“知识分析 → 知识库”两个入口。
2. 发现、知识、研究既是聊天工具，又属于探索业务，位置不统一。
3. 今日任务、番茄钟、学习、复习、记录分属不同标签，缺少“今日学习”总览。
4. 知识纸条、情绪签到、提醒、动作、页面辅助、记忆、模型、安全等低频功能占用一级标签。
5. 9 标签在 344px 面板中三列铺满，新增功能只能继续挤占。
6. 入口层级不一致：有的直接切标签，有的打开覆盖层，关闭行为不统一。
7. 旧测试依赖隐藏元素也能 `click()`；改造时必须保留 DOM/事件，不能只删按钮。

## 3. 新信息架构

```text
刘看山面板
├── 对话（默认）
│   ├── 普通聊天 / Agent 模式
│   ├── 输入、发送、历史、草稿
│   └── 清空对话 / 记忆 / 模型
├── 知识库（直接打开个人知识空间）
├── 探索
│   ├── 知乎搜索与热榜
│   ├── 知识理解
│   ├── 自主研究
│   └── 个人知识库
├── 学习
│   ├── 概览（真实任务/待复习/今日记录/番茄钟）
│   ├── 今日任务
│   ├── 专注（番茄钟）
│   ├── 学习中心
│   └── 复习
└── 更多
    ├── 日常工具：知识纸条、情绪签到、提醒与互动、页面辅助
    └── 设置与管理：记忆中心、模型中心、动作与动画、数据与安全
```

旧 9 标签（对话/今日任务/番茄钟/知识纸条/情绪签到/学习/动作/互动/页面辅助）与 9 个视图仍在 DOM 中，设置 `hidden` 与 `aria-hidden`；内部 `switchTab` 仍可路由，兼容既有测试与覆盖层的返回逻辑。

## 4. 功能迁移对照

| 原入口 | 新位置 | 是否保留 | 测试 |
| --- | --- | --- | --- |
| 对话标签 | 一级“对话” | 是 | functional、stage36 |
| 今日任务标签 | 学习 → 任务；学习概览快捷入口 | 是 | stage36、functional |
| 番茄钟标签 | 学习 → 专注；概览“开始专注” | 是 | stage36、functional |
| 知识纸条标签 | 更多 → 知识纸条 | 是 | stage36、functional |
| 情绪签到标签 | 更多 → 情绪签到 | 是 | stage36、functional |
| 学习标签 | 学习 → 学习中心；概览快捷入口 | 是 | stage36、stage15 |
| 动作标签 | 更多 → 动作与动画 | 是 | stage20、stage19 |
| 互动标签 | 更多 → 提醒与互动 | 是 | stage36、stage16 |
| 页面辅助标签 | 更多 → 页面辅助 | 是 | stage36、stage16 |
| 顶部知识库按钮 | 一级“知识库” | 是（去重） | stage36、stage35 |
| 聊天“发现” | 探索 → 知乎搜索与热榜 | 是 | stage36、stage32 |
| 聊天“知识” | 探索 → 知识理解 | 是 | stage36、stage33 |
| 聊天“研究” | 探索 → 自主研究 | 是 | stage36、stage34 |
| 聊天“记忆” | 对话工具栏 + 更多 → 记忆中心 | 是 | stage36、stage20 |
| 聊天“模型” | 对话工具栏 + 更多 → 模型中心 | 是 | stage36、stage23 |
| 数据与安全 | 更多 → 数据与安全 | 是 | stage20、stage29 |
| 九姿态/动画 | 未改 | 是 | functional、stage19 |
| 拖动/位置 | 未改 | 是 | functional |

## 5. 实现

### 5.1 主界面

- `js/content.js` 新增 `.lks-primary-nav`，5 个 `.lks-primary-btn`：
  - `#lks-primary-chat`
  - `#lks-primary-knowledge`（`data-primary="knowledge"`，沿用 `id="lks-knowledge-space-open"`）
  - `#lks-primary-explore`
  - `#lks-primary-study`
  - `#lks-primary-more`
- 顶部 header 移除重复“知识库”，仅保留标题/状态与关闭。
- 旧 `.lks-tabs` 设置 `hidden`、`aria-hidden="true"`；旧按钮不删除。
- 聊天工具栏隐藏 `discoverButton`、`knowledgeButton`、`researchButton`，保留元素与事件；只显示清空、记忆、模型。

### 5.2 学习

- `#lks-view-study` 从真实数据读取：
  - 未完成任务数（`chrome.storage.local` 今日任务）；
  - 待复习数（`LiuKanshanLearningData.buildStats`）；
  - 今日学习分钟（学习记录）；
  - 番茄钟状态（`pomodoro.getSnapshot()`）。
- 快捷按钮：今日任务、番茄钟、学习中心、复习。
- 二级导航：概览、任务、专注、学习、复习；复习通过点击学习页 `data-mode="review"` 复用原模式。
- 番茄钟启动/暂停/结束会刷新概览，不复制计时逻辑。

### 5.3 探索

- `#lks-view-explore` 四张卡片：
  - 知乎搜索与热榜 → `LiuKanshanZhihuExplore.open()`
  - 知识理解 → `LiuKanshanKnowledge.open()`
  - 自主研究 → `LiuKanshanResearch.open()`
  - 个人知识库 → `LiuKanshanKnowledgeSpace.open()`
- 覆盖层关闭后返回原一级页，不销毁聊天或学习状态。

### 5.4 更多

- `#lks-view-more` 8 个入口：
  - 日常工具：知识纸条、情绪签到、提醒与互动、页面辅助；
  - 设置与管理：记忆中心、模型中心、动作与动画、数据与安全。
- 每项调用原 `switchTab` 或原覆盖层 open，不新建业务逻辑。

### 5.5 导航与样式

- `switchTab` 支持 `chat/tasks/pomodoro/note/mood/learning/emotion/proactive/page` 与 `study/explore/more`；
- `syncPrimaryNav` 将 tasks/pomodoro/learning 归到“学习”，note/mood/emotion/proactive/page 归到“更多”；
- 旧 tab 点击仍更新对应视图与一级高亮；
- 新增 `css/navigation.css`，由 `manifest.json` 在 design-system 后加载；只使用既有 token。
- 360×640：主入口 5 列、卡片单列、无横向溢出，面板可滚动。

## 6. 文件变更

### 新增

| 文件 | 作用 |
| --- | --- |
| `css/navigation.css` | 五入口、学习/探索/更多、二级导航、焦点/空态/小屏 |
| `tests/browser/stage36.js` | UI 导航与功能保留专项测试 |
| `STAGE35_UI_OPTIMIZATION_REPORT.md` | 本报告 |

### 修改

| 文件 | 作用 |
| --- | --- |
| `js/content.js` | 五入口、三视图、学习概览、explore/more、switchTab/高亮、工具栏收敛 |
| `manifest.json` | 加载 navigation.css；版本 0.35.1 |
| `tests/browser/stage20.js` | 布局断言改为五入口/旧标签隐藏 |
| `tests/browser/stage16.js` | 页面辅助改从“更多”进入 |
| `tests/browser/stage18.js` | 版本断言 0.35.1 |
| `agent-core/package.json` / `package-lock.json` | 版本 0.35.1 |
| `README.md`、`AI_ARCHITECTURE.md` | 导航与版本说明 |
| `docs/ARCHITECTURE.md`、`docs/FEATURES.md`、`docs/INSTALL.md`、`docs/PRIVACY.md` | 版本与 UI 导航同步 |

### 删除

- 无。旧标签、旧按钮、旧事件均保留；未删除业务文件。

## 7. 测试结果

### 7.1 专项

`node tests/browser/stage36.js`：**8/8 PASS**

1. 五入口、旧标签隐藏/DOM 保留、聊天主界面；
2. 知识库一级入口直接打开个人知识空间；
3. 今日学习真实任务/记录/待复习/番茄钟；
4. 探索四卡及知乎覆盖层；
5. 更多 8 项、进入纸条并返回；
6. 学习二级导航与复习模式；
7. 切页保留聊天草稿/消息；
8. 360×640 不横向溢出、入口可点。

截图：`tests/browser/shots/36-navigation.png`、`36-study.png`、`36-explore.png`、`36-more.png`、`36-small.png`。

### 7.2 既有回归

| 测试 | 结果 |
| --- | --- |
| functional | 28/28 PASS |
| stage9 | 16/16 PASS |
| stage10 | 9/9 PASS |
| stage11 | 10/10 PASS |
| stage12 | 8/8 PASS |
| stage13 / semantic | 6/6 + 6/6 PASS |
| stage14 | 9/9 PASS |
| stage15 | 7/7 PASS |
| stage16 | 11/11 PASS |
| stage17 / chat | 10/10 + 8/8 PASS |
| stage19 | 8/8 PASS |
| stage20 | 7/7 PASS（已更新五入口断言） |
| stage21 | 6/6 PASS |
| stage23 | 8/8 PASS |
| stage24 | 4/4 PASS |
| stage25 | 5/5 PASS |
| stage26 | 7/7 PASS |
| stage27 | 8/8 PASS |
| stage28 | 7/7 PASS |
| stage29 | 3/3 PASS |
| stage30 | 7/7 PASS |
| stage31 | 无独立浏览器文件；Persona 由后端测试覆盖 |
| stage32 | 4/4 PASS |
| stage33 | 4/4 PASS |
| stage34 | 3/3 PASS |
| stage35 | 5/5 PASS |
| edge-cases | 7/7 PASS |
| stage18 | 6/6 PASS（发布包验证） |

上表为实际存在的浏览器测试文件。批量脚本曾误列不存在的 `stage31.js` 与 `edge.js`，因此脚本退出码为 1；实际存在的测试均 PASS，`edge-cases.js` 已单独验证 7/7。后端业务未改，最终后端测试 **471/471 PASS**。

### 7.3 发布

- 版本：`0.35.1`；`manifest.json`、`agent-core/package.json`、`agent-core/package-lock.json` 一致。
- `node scripts/build-release.js` 构建 `release/liu-kanshan-2.0-personal-release.zip`。
- `stage18` 对发布包做 6 项验收（静态结构、五入口、聊天、任务刷新、页面读取、拖动）并全部通过。
- 最终 ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准（报告在包内，无法自引用最终哈希）。

### 7.4 测试边界

- 浏览器测试全部使用 Mock Agent Core / Mock 页面，不代表真实模型质量。
- 本专项不需要真实 API；UI 不接触模型 Key。
- 未测：Chrome 实机、1366 以下其它宽度、屏幕阅读器、长时运行、真实知乎账号受限页。
- 未测：直接键盘 Tab 全路径；已实现按钮语义与 `aria-label`，但仅做了 DOM 检查。

## 8. 验收问答

1. **主界面是否明显简洁？** 是。默认常驻控件从 19 个减少到 11 个（5 入口 + 2 模式 + 3 聊天工具 + 关闭），旧 9 标签不再显示。
2. **是否完成四个核心入口整合？** 是。知识库/探索/学习/更多四个业务入口 + 对话默认页。
3. **是否保留全部旧功能？** 是。旧标签 DOM/事件全部保留，新导航和更多面板均可到达；未删业务模块。
4. **是否存在失效按钮？** 未发现。专项与全量回归均通过；覆盖层关闭、返回、重复打开均正常。
5. **是否存在重复事件触发？** 未发现。工具栏隐藏而非删除，未新增重复监听；专项验证单次打开/关闭。
6. **页面导航是否正常？** 是。五入口、学习二级导航、覆盖层返回与主标签切换均有测试。
7. **小窗口是否正常？** 360×640 无横向溢出，卡片单列、输入可用。
8. **角色、姿态和动画是否正常？** 是。未改角色素材、九姿态、动画控制器；functional/stage19 通过。
9. **Agent 工具调用是否未受影响？** 是。未改 Agent Core、工具注册、模型链；UI 只调用原模块 open/API。
10. **尚未解决的问题？** 见第 9 节。

## 9. 已知限制与后续建议

- 旧标签仍存在 DOM 中，便于兼容；后续若要彻底移除，应先迁移全部旧测试并确认内部路由。
- 知识库/探索/研究为覆盖层，不改变一级高亮；关闭后回到原页，不影响状态。
- 更多面板 8 项在 344px 宽度下需滚动；这是有意保留信息层级，未做成二级抽屉。
- 未引入新图标库，使用轻量字符图标；如需统一品牌图标可另做资产规范。
- AI 自动标签/专题建议等业务 PARTIAL 项仍是阶段三十五遗留，不属于本次 UI 专项。

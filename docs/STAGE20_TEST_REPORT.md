# 阶段二十测试报告

版本：0.20.0  
测试环境：Windows，Node v24.22.1，Edge headless（CDP），Mock Agent Core（除另行说明）  
测试日期：2026-11-16

## 1. 测试范围

- 统一设计系统：颜色/字体/间距/圆角/阴影 token、9 标签 3×3、面板尺寸、header。
- 主界面：角色显示、面板、标签、按钮、输入、拖动兼容。
- 聊天：气泡宽度、时间、Markdown、输入区、状态、滚动。
- 功能页：今日任务、番茄钟、知识纸条、情绪签到、页面辅助、阅读、学习、记忆、动作/互动设置。
- 响应式：360×640。
- 阶段十九兼容：九姿态图片、自然待机控制器、点击反馈动画。
- 回归：阶段九至十九既有浏览器测试与后端 315 项。

## 2. 新增专项测试

`tests/browser/stage20.js`：**7 PASS / 0 FAIL**

1. 设计系统：变量、面板、9 标签与 3×3 网格 — PASS
2. 聊天：气泡宽度、时间、Markdown 与输入区 — PASS
3. 任务与番茄钟：布局、控件与计时展示 — PASS
4. 阅读/学习/设置：面板与设置控件可用 — PASS
5. 记忆中心：文字对比度与边界 — PASS
6. 响应式：360×640 下不溢出且输入可用 — PASS
7. 阶段十九兼容：九姿态图片、待机与点击反馈 — PASS

结果文件：`tests/browser/results-stage20.json`。

## 3. 实机截图检查

| 页面 | 截图 | 结果 |
| --- | --- | --- |
| 主面板/标签 | `20-panel.png` | PASS：344px、20px 圆角、3×3、头像/状态/关闭清晰 |
| 聊天 | `20-chat.png` | PASS：暖灰/墨蓝气泡、时间、来源、状态、输入区 |
| 今日任务 | `20-tasks.png` | PASS：输入卡、任务行、完成数、编辑/删除 |
| 番茄钟 | `20-pomodoro.png` | PASS：25:00、主/次按钮、时长设置 |
| 情绪签到 | 实机检查 | PASS：四选项纸卡、说明次级 |
| 主动交互 | `20-proactive.png` | PASS：开关、类型、状态、暂停 |
| 页面辅助 | `20-page.png` | PASS：摘要范围/卡片 |
| 学习 | `20-learning.png` | PASS：六模式、表单、说明 |
| 动作/设置 | `20-settings.png` | PASS：情绪/自然待机/位置/统计 |
| 记忆中心 | `20-memory.png` | PASS：白底墨字、候选/编辑/清空 |
| 小屏 360×640 | `20-small.png` | PASS：面板在视口内、输入可见、无横向溢出 |

> Mock 页面的页面背景为 “not found”/知乎样例，不代表真实知乎页面；面板本身是真实扩展渲染。

## 4. 回归测试

| 测试 | 结果 |
| --- | --- |
| 后端 `npm test` | **315/315 PASS** |
| stage9 | 16/16 PASS |
| stage10 | 9/9 PASS |
| stage11 | 10/10 PASS |
| stage12 | 8/8 PASS |
| stage13 | 6/6 PASS |
| stage13-semantic | 6/6 PASS |
| stage14 | 9/9 PASS |
| stage15 | 7/7 PASS |
| stage16 | 11/11 PASS |
| stage17（拖动） | 10/10 PASS |
| stage17-chat | 8/8 PASS |
| stage18（0.20 发布包） | 6/6 PASS |
| stage19 | 8/8 PASS |
| functional | 28/28 PASS |
| edge-cases | 7/7 PASS |
| package-smoke（release 扩展） | PASS |

发布包：
- `release/liu-kanshan-2.0-personal/` 144 文件；
- 最终 ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准；
- 发布包无 `.env`/`.data`/`node_modules`/`tests`/`assets/backup`；stage18 静态验收通过。

## 5. 性能探针

`node tests/browser/perf.js`（Mock 页面，短时）：

- 初始：DOM 716、监听器 122、JS 堆 1.2MB。
- 操作后：DOM 720、监听器 124、JS 堆 1.4MB。
- 非知乎请求：0；控制台错误：0。

说明：这是短时探针，不代表长时运行、长时间聊天或 Service Worker 休眠场景。

## 6. 未测试/未实现

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 深色主题 | NOT IMPLEMENTED | 当前完成统一浅色主题；颜色已 token 化，深色因角色白底素材与对比度暂不交付 |
| Chrome 实机 | NOT TESTED | 仅验证 Edge；Chrome 未安装 |
| 浏览器 200% 缩放 | NOT TESTED | 仅测 360×640 与默认视口 |
| 触摸拖动/触摸状态 | NOT TESTED | 阶段二十未改拖动，但未做触摸回归 |
| 长时运行/内存增长 | NOT TESTED | 仅短时性能探针 |
| 真实知乎页面视觉 | PARTIAL/BLOCKED | 真实页面返回 40362，面板在错误页仍渲染；无法验证真实文章页完整视觉 |
| 所有页面逐项深色/高对比度 | NOT TESTED | 仅默认浅色主题 |

## 7. 已知问题

1. 设计系统以覆盖层方式加载，旧 `pet.css` 仍保留 3333 行和 98 种硬编码颜色；未做大规模清理。
2. 聊天长消息顶部可能被固定工具栏/滚动位置裁切，需要用户滚动；不是内容丢失。
3. 学习页说明文字偏小（约 11px），属于信息密度取舍；后续可增加字号设置。
4. 深色主题未实现。
5. 发布包版本 0.20.0，但 `docs/` 中旧阶段报告仍保留历史内容，已用版本/历史标注区分。

## 8. 结论

- 统一设计系统：**PASS**
- 主界面/聊天/功能面板/设置：**PASS**
- 交互反馈与浅色主题：**PASS**
- 响应式 360×640：**PASS**；200% 缩放：**NOT TESTED**
- 深色主题：**NOT IMPLEMENTED**
- 阶段十九动画兼容：**PASS**
- 原有功能回归：**PASS**
- 真实知乎完整页面与 Chrome：**PARTIAL/BLOCKED**

最终结论：**PASS（个人本地使用版，带明确未测边界）**。

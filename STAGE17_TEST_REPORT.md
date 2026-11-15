# 阶段十七：聊天体验、性能与稳定性测试报告

> 版本：0.17.0  
> 范围：聊天 UI、发送状态、连续对话、上下文、模型降级、请求去重、前端性能与数据恢复。  
> 模型架构保持：智谱 GLM-4-Flash（主）→ 知乎直答（备）→ Agent Core 本地预设（兜底）。  
> 本阶段未更换模型、未引入新供应商、未新增云端/账号/数据库、未删除已有数据。

## 1. 完成结论

阶段十七的 P0/P1 目标已完成：

- 聊天消息支持安全的**基础 Markdown**渲染（标题、列表、引用、代码块、行内代码、粗体/斜体、http(s) 链接、`$公式$` 文本），不执行 HTML。
- 用户消息与 AI 消息显示**时间**，刷新后保留。
- 修复“每次追加消息都强制滚到底”的问题：用户上翻历史时不再被拉回底部，出现“有新消息 ↓”按钮。
- 输入框升级为**自适应高度 textarea**：Enter 发送、Shift+Enter 换行、IME 组合输入不误发、空输入不发送、发送中保留草稿。
- 聊天状态明确区分 `sending / thinking / success / fallback / error`，降级回复显示“已切换到备用回复”，下一轮仍会重新尝试 GLM。
- 快速连续发送只产生一个请求；旧请求不会覆盖新请求；多轮上下文按顺序发送。
- `chrome.storage.local` 写入串行化，避免连续追加聊天消息时旧快照覆盖新快照。
- 后端 `/chat`、`/health`、模型路由和三级降级保持原契约；未修改后端代码。

后端全量测试：**315/315 PASS**（Mock Provider；不代表真实模型调用）。  
浏览器专项：**8/8 PASS**；功能回归：**28/28 PASS**；边界：**7/7 PASS**。

## 2. 修改文件

### 新增

| 文件 | 作用 |
| --- | --- |
| `js/chat-format.js` | 安全基础 Markdown 渲染、时间格式；只使用 DOM API/textContent，不使用 `innerHTML` |
| `tests/browser/stage17-chat.js` | 阶段十七聊天专项自动化测试（8 项） |
| `STAGE17_AUDIT_REPORT.md` | 阶段十七审计报告 |
| `STAGE17_IMPLEMENTATION_PLAN.md` | 阶段十七实施方案 |
| `STAGE17_TEST_REPORT.md` | 本报告 |
| `tests/browser/stage17-real-chat.js` | 真实 GLM 10 轮手动脚本（会发起真实 API 调用，默认不纳入自动回归） |
| `tests/browser/shots/17-chat-markdown.png` | Markdown、时间与代码块 |
| `tests/browser/shots/17-chat-jump.png` | 上翻历史与新消息跳转 |
| `tests/browser/shots/17-chat-fallback.png` | 降级状态 |
| `tests/browser/shots/17-real-chat-10.png` | 真实 GLM 10 轮后的聊天界面 |

### 修改

| 文件 | 原因 |
| --- | --- |
| `js/content.js` | 消息渲染、时间、滚动状态、textarea、发送状态、跳转按钮、错误/降级文案 |
| `js/pet-storage.js` | `writeChain` 串行化 `storageSet`，避免聊天写入乱序 |
| `css/pet.css` | Markdown、时间、状态、textarea、跳转按钮、小屏 |
| `manifest.json` | 版本 0.17.0；在 `content.js` 前加载 `js/chat-format.js` |
| `agent-core/package.json` / `package-lock.json` | 版本 0.17.0（后端代码未改） |
| `tests/browser/mock-agent-core.js` | `/chat` 支持按轮次返回的 `chatReplies` |
| `tests/browser/functional.js` | 用户消息读取改为气泡文本（排除新时间节点）；保留 XSS 原文断言 |
| `README.md` / `AI_ARCHITECTURE.md` | 版本与阶段十七说明 |

### 删除

无产品文件删除。

## 3. 测试结果

### 3.1 自动化

| 测试 | 结果 | 说明 |
| --- | --- | --- |
| 后端 `npm test` | **315/315 PASS** | 21 个测试文件；Mock Provider |
| `tests/browser/stage17-chat.js` | **8/8 PASS** | Markdown/时间/XSS、滚动跳转、输入/IME、状态/降级恢复、5 轮顺序、快速发送、持久化、九姿态回归 |
| `tests/browser/functional.js` | **28/28 PASS** | 原有功能 + 聊天安全文本 + 新增时间节点 |
| `tests/browser/edge-cases.js` | **7/7 PASS** | 小窗口、重载、损坏存储等 |
| `tests/browser/stage17.js`（自由拖动） | **10/10 PASS** | 拖动/边界/持久化/面板与气泡避让 |
| `tests/browser/stage16.js` | **11/11 PASS** | 主动交互 |
| `tests/browser/stage15.js` | **7/7 PASS** | 学习助手 |
| `tests/browser/stage14.js` | **9/9 PASS** | 情绪动作 |
| `stage13-semantic` / `stage13` | **6/6 / 6/6** | 记忆与语义记忆 |
| `stage12` / `stage11` / `stage10` / `stage9` | **8/8 / 10/10 / 9/9 / 16/16** | 意图、阅读、长文、提取 |

### 3.2 真实模型

| 测试 | 结果 | 证据 |
| --- | --- | --- |
| 真实 GLM 连续 5 轮（后端 `/chat`） | **PASS** | 5/5 `provider=glm`、`fallback_level=1`，耗时 1810/1884/1869/1443/1301ms（修改前基线） |
| 真实 GLM 连续 10 轮（真实浏览器 UI） | **PASS（路由）** | 10/10 显示 `GLM 主模型`；未出现本地备用回复；输入包含姓名、学科、 “它”、话题切换 |
| 真实浏览器聊天截图 | **PASS** | `tests/browser/shots/17-real-chat-10.png`；真实知乎页面返回 40362 安全验证，聊天功能仍可用 |
| 真实知乎页面正文 | **BLOCKED** | 知乎返回“当前请求存在异常”40362；未进行真实页面提取验收 |

10 轮输入与回复（摘要）：

1. 你好，我叫小林。→ 嗨，小林！有什么我可以帮忙的吗？
2. 我最近在学高等数学。→ 高等数学很有挑战性呢！加油！
3. 中值定理我有点不熟。→ 中值定理是挺重要的，可以多练习一下。
4. 它有哪些常见题型？→ 常见题型有：罗尔定理、费马定理等。
5. 先讲一个最简单的例子。→ 罗尔定理示例……
6. 换个话题，矩阵的秩是什么？→ 矩阵的秩是线性无关的行或列的最大数目……
7. 那电路里的戴维南定理呢？→ 戴维南定理……
8. 用一句话总结你刚才说的。→ 戴维南定理：电路可用等效电压源代替。
9. 你还记得我叫什么吗？→ 我记不住你的名字呢，可以告诉我吗？
10. 最后给我一个今天的学习建议。→ 复习戴维南定理和矩阵的秩。

第 4 轮“它”能接到第 3 轮的中值定理，说明短上下文有效。第 9 轮未记住第 1 轮的姓名，是因为前端/后端按 8 轮窗口裁剪，第 1 轮已被裁掉；这不是模型路由失败，但属于**跨 8 轮早期信息丢失**的已知限制。

### 3.3 性能探针

`tests/browser/perf.js`（Mock 页面；反复开关面板、切换标签与 20 次姿态切换）：

- DOM 节点：642 → 646
- JS 事件监听器：116 → 118
- JS 堆：1.2MB → 1.3MB
- 注入桌宠：1
- 非知乎网络请求：0
- 控制台错误：0

该探针只覆盖短时交互，**不是长时间运行/内存泄漏测试**；持续聊天、多标签、Service Worker 休眠恢复仍为 `NOT TESTED`。

## 4. 验收矩阵

| # | 验收项 | 状态 | 说明 |
| --- | --- | --- | --- |
| 1 | 聊天消息展示 | PASS | 气泡、Markdown、时间、来源标签 |
| 2 | 输入框交互 | PASS | Enter/Shift+Enter/IME/自适应/空输入 |
| 3 | 连续对话 | PASS | Mock 5 轮；真实 10 轮 |
| 4 | 上下文衔接 | PARTIAL | 8 轮内正常；第 9 轮已丢失第 1 轮姓名 |
| 5 | 话题切换 | PASS | 真实第 6 轮从高数切到矩阵；未继承无关内容 |
| 6 | GLM 主模型调用 | PASS | 真实 10/10 `GLM 主模型` |
| 7 | 知乎直答辅助降级 | PASS（Mock） | `/chat` Mock fallback；真实故障注入未做 |
| 8 | 本地预设回复 | PASS（Mock） | 真实 10 轮未触发；单测覆盖 |
| 9 | 降级状态恢复 | PASS（Mock） | fallback 后下一轮恢复 GLM |
| 10 | 请求超时处理 | PASS（单测）/NOT TESTED（真实） | 后端 30s/前端 38s/background 35s；真实超时未注入 |
| 11 | 重复请求控制 | PASS | 快速双发只 1 请求；2s 短时去重保留 |
| 12 | Token 控制 | PASS（规则）/NOT MEASURED | 8 轮/12000 字符前端、6000 token 后端；未做真实 token 账单对比 |
| 13 | 前端动画 | PASS | stage14 9/9 |
| 14 | 前端性能 | PASS（短时探针）/NOT TESTED（长时） | 无节点/监听器明显增长；未做长时间聊天 |
| 15 | 后端稳定性 | PASS | 315/315；未做真实长时压测 |
| 16 | 本地数据恢复 | PASS | 聊天/时间刷新恢复；损坏存储回退 |
| 17 | 长期记忆 | PASS | stage13 / stage13-semantic |
| 18 | 学习助手 | PASS | stage15 7/7；真实 `/learn` 已验证 |
| 19 | 主动交互 | PASS | stage16 11/11 |
| 20 | 知乎阅读系统 | PASS（Mock）/BLOCKED（真实页面） | 真实知乎 40362 |
| 21 | Chrome 扩展兼容性 | NOT TESTED | 当前只有 Edge |
| 22 | Edge 扩展兼容性 | PASS | Edge headless + CDP |
| 23 | 桌宠拖动 | PASS | stage17 10/10 |
| 24 | 原有功能回归 | PASS | functional 28/28、edge 7/7、stage9–16 |

## 5. 已知问题

1. **跨 8 轮早期信息会丢失**：聊天上下文保留最近 8 轮 / 12000 字符；第 9 轮无法回忆第 1 轮姓名。本阶段未扩大窗口或做长期摘要合并。
2. **真实知乎页面被 40362 拦截**：真实浏览器 10 轮聊天可用，但真实知乎正文提取无法验收；仍以 Mock 页面测试为准。
3. **Chrome 未测试**：仅 Edge；触摸、浏览器缩放、真实输入法仍未验收。
4. **真实 429/500/超时故障注入未做**：降级和恢复由后端单测与 Mock 覆盖；真实网络故障时的表现仍为 `NOT TESTED`。
5. **真实长时运行未测试**：未验证数小时聊天、60 条以上历史、Service Worker 休眠/重启、多标签并发写入。
6. **Markdown 是有限子集**：不支持表格、嵌套列表、图片、HTML；代码围栏缺失闭合时按文末处理；链接 URL 含右括号会被截断（仍安全）。
7. **长文本历史仍限制 60 条展示**；旧消息被截断但不删除已保存数据（持久化仍限 60 条显示，需注意这是现有数据上限）。
8. **`dist/extension` 仍是旧发布包**：源目录已更新到 0.17.0，发布包未重新打包。
9. **10 轮真实回复内容质量未做教学正确性核验**：例如第 4 轮把“罗尔定理/费马定理”称为常见题型，表述并不严谨；本阶段只验证流程、路由和 UI，不把模型内容当作教学正确性证明。
10. **旧聊天记录没有时间字段时不伪造时间**：`normalizeChatDisplayEntry` 对缺失 `at` 的历史记录保留 `null`，界面不显示时间；阶段十七之后的新消息才有时间。

## 6. 运行方式

```powershell
cd agent-core
npm start
```

另开终端运行浏览器专项（需先停止真实 Agent Core，避免 3210 端口冲突）：

```powershell
node tests/browser/stage17-chat.js
node tests/browser/functional.js
node tests/browser/edge-cases.js
```

真实 10 轮脚本会发起真实 GLM 调用，只在本地手动运行：

```powershell
node tests/browser/stage17-real-chat.js
```

## 7. 最终状态

- `manifest.json` / `agent-core/package.json`：**0.17.0**
- Agent Core：可启动，`/health` 正常
- 后端测试：**315/315 PASS**
- 聊天专项：**8/8 PASS**
- 功能回归：**28/28 PASS**
- 阶段十七停止，不进入阶段十八。

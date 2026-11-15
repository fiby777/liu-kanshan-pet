# 阶段五测试报告（历史存档）

> **历史存档（阶段五，0.5.0），不代表当前版本。** 当前 0.18.0 的完整验收结果见 [FINAL_TEST_REPORT.md](FINAL_TEST_REPORT.md)，功能清单见 [FEATURES.md](FEATURES.md)，安装见 [INSTALL.md](INSTALL.md)。本报告中的“纯本地、不联网、无 Background Service Worker”等描述仅适用于阶段五版本。

- **项目**：刘看山 AI 桌宠（Manifest V3 扩展）
- **版本**：0.5.0
- **测试日期**：2026-11-12
- **测试环境**：Windows，Node.js v24.22.1，Microsoft Edge 157.0.4341.42（headless=new），原生 CDP
- **测试方式**：Edge + `--load-extension` 加载未打包扩展；通过 CDP `Fetch` 拦截 `https://www.zhihu.com/*` 的 Document 请求，返回本地 mock HTML；content script 走真实注入路径。另做真实知乎 smoke、性能采样和静态安全扫描。
- **状态定义**：PASS = 实际执行并通过；FAIL = 实际执行且失败；NOT TESTED = 未实际执行；BLOCKED = 因环境/权限无法执行。

## 一、结论摘要

| 项目 | 结果 |
| --- | --- |
| 摘要算法单元测试 | 17/17 组用例通过 |
| Edge 功能测试 | 26 PASS / 1 FAIL / 0 BLOCKED，共 27 项 |
| Edge 异常与边界测试 | 7/7 PASS |
| 重启后数据持久化 | PASS |
| 真实知乎页面 smoke | PARTIAL（桌宠注入成功，正文读取无法验证） |
| 性能采样 | PASS（无重复 DOM/明显监听增长；非严格泄漏证明） |
| 静态安全检查 | PASS（无远程请求、无 innerHTML/eval、无密钥、最小权限） |
| Chrome 兼容性 | NOT TESTED（环境未安装 Chrome） |

唯一功能 FAIL 是“任务文本修改能力”缺失。该能力不在阶段三既定范围内；为避免在收尾阶段新增功能，本次未实现，按阶段五清单如实记为 FAIL。

## 二、测试方法

### 2.1 自动化夹具

`tests/browser/lib.js` 启动 Edge headless，使用临时用户目录，加载项目根目录扩展；通过 CDP 建立页面会话与扩展 isolated world 会话。页面路由由 `tests/browser/mock-pages.js` 提供：

- `/question/1001`：问题页 + 单个回答；
- `/question/1001/answer/1001`：单回答页；
- `/question/1002`：无回答，但保留问题描述；
- `/question/1003`：空页；
- `/p/2001`：文章页；
- `/p/3001`：超过 8000 字的长文；
- `/`、`/search`：首页/搜索混合流。

所有 mock 页面都带评论区、推荐区、脚本、隐藏节点等干扰，用于验证正文过滤。

### 2.2 真实页面

`tests/browser/real-smoke.js` 使用 `launch({ mock: false })`，不拦截网络，访问真实知乎。结果见第五节。

### 2.3 复现命令

```bash
node tests/run-summary-tests.js
node tests/browser/functional.js
node tests/browser/edge-cases.js
node tests/browser/restart.js
node tests/browser/real-smoke.js
node tests/browser/perf.js
```

结果文件：

- `tests/browser/results-functional.json`
- `tests/browser/results-edge.json`
- `tests/browser/results-restart.json`
- `tests/browser/results-real.json`
- `tests/browser/results-perf.json`

## 三、功能测试（Edge，27 项）

| # | 测试项 | 结果 | 说明 |
| --- | --- | --- | --- |
| 1 | 扩展加载与桌宠注入 | PASS | 扩展成功加载；`#liu-kanshan-pet`、面板各 1 个；初始 idle；无 console 错误 |
| 2 | 点击桌宠打开/关闭面板与 Escape | PASS | 点击打开、再次点击关闭；`aria-hidden` 正确；Esc 关闭 |
| 3 | 九种姿态切换、图片与装饰 | PASS | 九种状态逐一切换；图片文件名、呼吸时长、rest 的 `Zzz/is-visible` 正确 |
| 4 | 呼吸动画、眨眼与 reduced-motion | PASS | 初始 idle 呼吸 4.2s；眨眼节点存在；reduced-motion 不启动动画 |
| 5 | 状态图片加载失败降级 | PASS | 图片拦截后 `naturalWidth=0`，桌宠仍存在；动画切换时输出警告；恢复后可加载 |
| 6 | 聊天欢迎语、固定回复与姿态联动 | PASS | 欢迎语正确；“你好”固定回复正确；thinking→happy_wave→1.6s 回落 |
| 7 | 聊天空输入与不可信文本安全处理 | PASS | 空输入不发送；HTML/脚本按文本显示，不执行 |
| 8 | 今日任务添加/完成/删除/刷新持久化 | PASS | 增删勾选、完成数量、刷新后保留均正确 |
| 9 | 任务输入边界与 50 条上限 | PASS | 空白不添加；80 字截断；第 51 条被拒绝并提示 |
| 10 | 任务文本修改能力 | **FAIL** | 无双击编辑、无编辑按钮；阶段三计划未要求编辑，阶段五清单要求“修改”，按现状 FAIL；未擅自新增功能 |
| 11 | 跨天任务重置与损坏数据容错 | PASS | 旧日期任务重置；null/数字/空白被过滤；合法任务保留 |
| 12 | 番茄钟开始/暂停/继续/重置 | PASS | 倒计时递减；暂停后按钮“继续”；继续恢复；重置回停止 |
| 13 | 番茄钟设置持久化与非法值 | PASS | 自定义时长刷新后保留；0、121、非整数被拒绝并提示 |
| 14 | 番茄钟阶段结束与休眠恢复（模块级） | PASS | 覆盖 `Date.now` 模拟跨阶段；sync 后自动切换 focus/break 并回调 |
| 15 | 番茄钟整分钟端到端结束 | PASS | 真实等待 62 秒，1 分钟专注结束并进入 5 分钟休息 |
| 16 | 知识纸条打开/切换/关闭/重开 | PASS | 未进标签时初始隐藏；进入后自动显示；换一条、关闭、重开、切标签保持关闭 |
| 17 | 情绪签到四种选择、姿态与持久化 | PASS | 四种映射正确；当天再次进入显示“今天已签到”；刷新保留 |
| 18 | 情绪历史显示与损坏数据 | PASS | 非当天显示“上次签到”；非法 mood 被忽略；界面可渲染 |
| 19 | 文章页面读取与本地摘要卡片 | PASS | 读取 `/p/2001`；卡片标题、正文段落、关键观点、提示均渲染 |
| 20 | 回答读取与问题描述兜底 | PASS | 回答页读取单个 AnswerItem；无回答页读取问题描述 |
| 21 | 无正文页面读取失败 | PASS | 空页显示“读取失败：…”，进入 worried_hold，卡片不显示 |
| 22 | 长文截断提示 | PASS | 8254 字长文被截到 8000 字；显示“正文已截断”和对应状态 |
| 23 | 取消读取后不产生迟到结果 | PASS | 读取中立即取消；卡片隐藏；1 秒后仍隐藏；无迟到摘要 |
| 24 | SPA 跳转清除旧摘要 | PASS | 切换路由后旧卡片清空；提示“页面已切换…” |
| 25 | 重新生成/重新读取/关闭卡片 | PASS | 重新生成不重新读取；重新读取刷新；关闭后提示“知识卡片已关闭…” |
| 26 | 复制摘要 | PASS | 卡片摘要写入剪贴板；成功提示正确 |
| 27 | 读取时过滤隐藏/脚本/图片内容 | PASS | 卡片文本不含隐藏节点、SCRIPT_MARKER、IMG_MARKER；不出现页面脚本/图片节点 |

**统计**：PASS 26，FAIL 1，BLOCKED 0。  
**结果文件**：`tests/browser/results-functional.json`。

### 3.1 FAIL 项说明

- **问题**：今日任务没有“修改文本”入口。
- **实际表现**：双击任务文字无编辑框；任务项没有编辑按钮；只能删除后重新添加。
- **根本原因**：阶段三计划对今日任务的范围是“添加、删除、标记完成、查看完成数量”，未包含编辑；阶段五检查清单新增“修改”，两者存在范围冲突。
- **处理**：按“阶段五不增加新功能”的约束，不实现编辑；测试如实标记 FAIL，并在 README/FEATURES/验收报告中列为已知问题。
- **回归**：任务添加、完成、删除、持久化、边界和跨天重置均 PASS，未因该 FAIL 影响其他任务功能。

## 四、异常与边界测试

`tests/browser/edge-cases.js`，7/7 PASS；结果 `tests/browser/results-edge.json`。

| # | 场景 | 结果 | 说明 |
| --- | --- | --- | --- |
| 1 | 重复注入 | PASS | 在扩展 isolated world 再次执行完整 `js/content.js`；host/panel 仍各 1；欢迎消息不重复；无 console 错误 |
| 2 | 快速连续点击桌宠 11 次 | PASS | host/panel 各 1；最终打开；消息仍 1 |
| 3 | 多次开关面板 5 次后发送 | PASS | 用户消息 1；欢迎+回复共 2；host 1 |
| 4 | 360×640 小窗口 | PASS | 面板与桌宠矩形均在视口内 |
| 5 | 640×400（200% 等效视口） | PASS | 面板不水平/垂直溢出 |
| 6 | 扩展重新加载 | PASS | 通过 `edge://extensions/` 的“重新加载”按钮；回知乎后桌宠恢复，host/panel 各 1 |
| 7 | 损坏的本地存储 | PASS | 非法 tasks/pomodoro/mood/usage 不阻止启动；合法任务保留；非法值回退默认 |

补充：

- **关闭浏览器后重新打开**：`tests/browser/restart.js` PASS。同一临时 profile 第一次添加“重启后仍存在的任务”，关闭进程后第二次启动，任务仍在；结果 `results-restart.json`。
- **重复注入保护**：`js/content.js:77` 与 `mountPet` 内 `js/content.js:105` 双重检查；实测符合预期。
- **扩展重载**：content script 无法调用 `chrome.runtime.reload()`；测试改为真实扩展管理页按钮，符合用户操作路径。
- **存储损坏**：覆盖非对象、非数组、null、数字、空白、非法日期；归一化逻辑按预期工作。

### 4.1 未覆盖的异常场景（NOT TESTED）

- 浏览器缩放（Ctrl +/-）而非视口尺寸变化：只测了 360×640、640×400 视口，未测真实页面缩放。
- 操作系统休眠/唤醒：只测了模块级 `Date.now` 跨阶段和页面可见性逻辑，未做真实睡眠。
- `chrome.storage` 配额超限/权限拒绝：未做系统级故障注入，只做了数据损坏注入。
- 剪贴板权限被拒绝：正常复制已测，拒绝后的回退提示未触发。
- 多标签页同时打开知乎：未测跨标签页状态同步。
- 图片加载超时（非立即失败）：未单独测。

## 五、浏览器兼容性

### 5.1 Microsoft Edge

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| 扩展加载（未打包目录） | PASS | Edge 157.0.4341.42，开发者模式加载 |
| Manifest V3 解析 | PASS | 版本 0.5.0；无清单错误 |
| Content Script 注入 | PASS | 仅 `https://www.zhihu.com/*`；mock 与真实页面均注入 |
| CSS 注入 | PASS | 桌宠/面板样式正常 |
| Storage API | PASS | 任务、番茄钟、情绪、usage 读写正常 |
| 页面通信 | N/A | 扩展无 background，不使用 runtime 消息通信；页面内模块直接调用 |
| 扩展重新加载 | PASS | `edge://extensions/` 重新加载后恢复 |
| 小窗口/窄屏 | PASS | 360×640、640×400 |
| Console/Service Worker 错误 | PASS | 测试中无 console error；无 Service Worker |
| 真实知乎注入 | PASS | 403 页与登录页均注入桌宠 |
| 真实知乎正文读取 | NOT TESTED | 页面 403/登录，无可用正文 |

**Edge 结论**：功能与异常测试通过；唯一功能 FAIL 为任务编辑缺失。

### 5.2 Google Chrome

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| Chrome 安装 | NOT TESTED | 当前环境未安装 Chrome（Program Files、LOCALAPPDATA 均无 chrome.exe，注册表无 App Paths） |
| 扩展加载 | NOT TESTED | 未实际执行 |
| MV3/注入/Storage/样式 | NOT TESTED | 未实际执行 |

**Chrome 结论**：**NOT TESTED**。本项目使用标准 Manifest V3 与 `chrome.*` API，理论上与 Chrome 兼容，但没有实际运行证据，不能声称 Chrome 兼容性通过。安装步骤见 `docs/INSTALL.md`。

## 六、真实知乎页面 smoke

`tests/browser/real-smoke.js`，结果 `tests/browser/results-real.json`，状态 **PARTIAL**。

| 页面 | 结果 |
| --- | --- |
| `https://www.zhihu.com/question/19550225` | HTTP 403 JSON，`code: 40362`，“您当前请求存在异常…”；`bodyLength=118`；桌宠 1、面板 1 |
| `https://www.zhihu.com/signin?next=%2F` | 登录页；`bodyLength=468`；桌宠 1、面板 1 |

- **已验证**：真实知乎页面（含 403/登录页）能注入桌宠和面板，说明 matches、content script、资源加载在真实站点路径上可用。
- **未验证**：真实文章/回答 DOM 的正文读取、摘要、卡片、复制。原因：当前网络环境被知乎安全策略限制或要求登录。
- **结论**：只能记为 PARTIAL；不能把 mock 页面的正文测试结果等同于真实知乎 DOM 验证。

## 七、性能检查

`tests/browser/perf.js`，结果 `results-perf.json`。

| 指标 | 基线 | 20 轮开关/标签切换 + 20 次姿态切换后 |
| --- | --- | --- |
| DOM Nodes | 281 | 285 |
| JSEventListeners | 64 | 66 |
| Documents | 1 | 1 |
| JSHeap（MB） | 0.9 | 1.0 |
| 桌宠 host 数 | 1 | 1 |
| 页面请求数 | — | 9 |
| 非知乎/非扩展请求 | — | 0 |
| Console errors | — | 0 |

**结论**：未发现重复注入、重复 host、明显监听器暴涨或非预期网络请求。DOM/监听器的小幅增长来自面板/状态节点，属于单次初始化与交互结果；该采样不能作为严格内存泄漏证明，长时间运行/真实页面下的泄漏仍需后续观察。

**体积**：`js/` 约 172K，`css/` 约 24K，`assets/` 约 1.3M，`tests/` 约 3.1M（含截图），项目总计约 6.1M。

## 八、安全检查

### 8.1 权限

- `permissions` 仅 `["storage"]`。
- `content_scripts.matches` 仅 `https://www.zhihu.com/*`。
- 无 `host_permissions`、无 `background`、无 `webRequest`、无 `cookies`、无 `tabs`。
- `web_accessible_resources` 仅 `assets/character/*`。

### 8.2 远程代码与网络

静态扫描 `js/` 与 `manifest.json`：

- 无运行时的 `http://` / `https://` 请求地址；
- 无 `fetch`、`XMLHttpRequest`、`WebSocket`、`sendBeacon`、动态 `import()`；
- 无远程 CDN、远程脚本、远程字体、远程图片；
- 无 `eval`、`new Function`、`document.write`；
- 无 `innerHTML`、`outerHTML`、`insertAdjacentHTML`；
- 无硬编码 API Key、secret、password；
- 扫描到的 `token` 均为摘要分词变量或图片 token，不是密钥。

### 8.3 DOM 与消息安全

- 所有用户输入和页面文本通过 `textContent` / `createTextNode` 插入。
- 页面读取结果先按块收集为字符串，再以文本节点渲染。
- 不使用 `innerHTML` 渲染不可信内容。
- 无 background，不使用 `chrome.runtime.onMessage` 处理跨源消息；不存在不安全的扩展消息通道。
- 页面读取必须由用户点击触发，不自动抓取。

### 8.4 隐私

- 正文、摘要、聊天、卡片内容不写入存储、不上传。
- 只有 tasks/pomodoro/mood/usage 四类数据写入 `chrome.storage.local`。
- 无统计、无埋点、无第三方 SDK。

## 九、摘要算法回归

`node tests/run-summary-tests.js`：17/17 组用例通过。

阶段四优化前后（同一批用例，测试环境为 Node.js v24.22.1）：

| 指标 | 旧算法 | 新算法 |
| --- | --- | --- |
| 覆盖率 | 86.7% | 100% |
| 重复度 | 6.7% | 0% |
| 章节覆盖 | 69.4% | 91.7% |
| 连贯性 | 86.7% | 93.3% |
| 平均耗时 | 0.55ms | 3.68ms |

长文/重复文本用例：

- `very-long-knowledge` 覆盖率 33.3% → 100%；
- `repeated-text` 重复度 100% → 0%。

说明：摘要算法耗时随机器负载波动，多次运行中新算法约 3.7–7.5ms；该测试验证规则与阈值，不代表真实知乎文章的语义质量。

## 十、问题与修复记录

| 问题 | 根本原因 | 修改 | 回归 |
| --- | --- | --- | --- |
| 姿态测试语法错误 | CSS 选择器字符串引号冲突 | 测试改用模板字符串 | 九姿态 PASS |
| 呼吸时长期望 4.2s 实际 4s | 测试打开面板后状态已切 observing（4.0s） | 改为不打开面板直接读 idle | 呼吸 PASS |
| 装饰断言失败 | `.lks-deco` 用 class `is-visible` 控制，不设置 `hidden` | 测试改查 class | 九姿态 PASS |
| 图片失败无警告 | 初始渲染分支不挂 `onerror`，仅动画切换挂 | 测试改为触发动画切换后断言 | 图片降级 PASS |
| 纸条初始隐藏断言失败 | 进入 note 标签会自动打开纸条 | 测试改为先查未进入时隐藏，再查自动打开 | 纸条 PASS |
| 情绪选择语法错误 | 选择器引号冲突 | 改用模板字符串 | 情绪 PASS |
| 长文未截断 | fixture 仅约 3499 字，低于 8000 | 扩为 60 段约 8254 字 | 长文 PASS |
| 取消后姿态期望 idle | 面板打开时基础姿态是 observing | 测试改期望 observing | 取消 PASS |
| 取消竞态 | 60ms 延迟后取消可能晚于读取完成 | 同一次 eval 内点击读取后立即取消 | 取消 PASS |
| 扩展重载失败 | content script 无 `chrome.runtime.reload()` | 改走 `edge://extensions/` 真实按钮 | 重载 PASS |

> 以上修改均在 `tests/browser/` 内，属于测试夹具修正；未通过修改产品测试标准掩盖产品缺陷。唯一产品缺陷（任务编辑缺失）保留为 FAIL。

## 十一、已知问题与环境限制

1. **任务文本不可编辑**：产品缺陷/范围冲突，记为 FAIL；未新增功能。
2. **Chrome 未测试**：环境无 Chrome，记 NOT TESTED。
3. **真实知乎正文未验证**：403/登录限制，只能验证注入，记 PARTIAL。
4. **情绪无完整历史**：只保存最近一次 + 30 个 usage 日期，符合阶段三范围。
5. **无 background**：关闭标签页后番茄钟停止。
6. **无图标/弹窗**：使用默认图标；`popup/` 为空。
7. **摘要为规则算法**：复杂内容效果有限。
8. **未做系统级故障注入**：storage 配额/权限拒绝、剪贴板拒绝、OS 休眠、浏览器缩放、多标签同步均 NOT TESTED。
9. **性能采样非泄漏证明**：只做了短时 DOM/监听器/Heap 采样。

## 十二、发布包验证

`node tests/browser/package-smoke.js` 直接加载 `dist/extension/`（不是源码根目录），验证发布包本身：

- 扩展版本 `0.5.0` 读取成功；
- mock 文章页 `/p/2001` 中桌宠注入数量为 1；
- 点击桌宠、进入“页面辅助”、点击“帮我看看当前页面”后，知识卡片显示；
- 卡片标题“把学习变成习惯”、正文段落 3 段、关键观点 3 条；
- 状态“读取完成，规则摘要已生成。”；
- console errors 与 exceptions 均为空。

**结果：PASS。**

同时检查 `dist/extension.zip`：

- ZIP 内 `manifest.json` 位于根层，无 `project/` 或 `extension/` 外层目录；
- 包含 `manifest.json`、`README.md`、`COPYRIGHT.md`、`js/`、`css/`、`assets/character/`（9 张 PNG）、`docs/`；
- 不包含 `tests/`、`dist/`、`.git/`、截图或临时文件；
- 使用 PowerShell `Expand-Archive` 解压到临时目录后，中文图片文件名正常，`manifest.json` 可直接用于“加载已解压的扩展程序”。

## 十三、测试文件与产物

- 功能测试：`tests/browser/functional.js` → `tests/browser/results-functional.json`
- 异常测试：`tests/browser/edge-cases.js` → `tests/browser/results-edge.json`
- 重启测试：`tests/browser/restart.js` → `tests/browser/results-restart.json`
- 真实 smoke：`tests/browser/real-smoke.js` → `tests/browser/results-real.json`
- 性能：`tests/browser/perf.js` → `tests/browser/results-perf.json`
- 摘要算法：`tests/run-summary-tests.js`
- 截图：`tests/browser/shots/`（不进入发布 ZIP）

## 十四、版权声明

本项目为非知乎官方产品，仅用于学习和 Hackathon 展示。刘看山相关角色形象及知识产权归原权利人所有。本项目不代表知乎官方立场，不得擅自用于商业用途。

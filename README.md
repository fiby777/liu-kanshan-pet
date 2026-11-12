# 刘看山 AI 桌宠

> 在知乎网页右下角陪伴你的刘看山桌宠：本地对话、今日任务、番茄钟、知识纸条、情绪签到，以及基于当前知乎页面正文的本地规则摘要。

**版本**：0.5.0（阶段五发布版）  
**形态**：Chrome / Edge Manifest V3 浏览器扩展  
**运行方式**：纯本地、无远程服务、无付费 AI 接口

> 本项目为非知乎官方产品，仅用于学习和 Hackathon 展示。刘看山相关角色形象及知识产权归原权利人所有。本项目不代表知乎官方立场，不得擅自用于商业用途。

## 项目简介

这是一个加载在 `https://www.zhihu.com/*` 页面上的陪伴型浏览器扩展。桌宠“刘看山”以固定位置悬浮在页面右下角，点击后打开功能面板。扩展不自动抓取页面，只有用户主动点击“帮我看看当前页面”时，才会读取当前页面可见正文，并在本地用规则算法生成摘要卡片。

项目从阶段一到阶段五逐步完成：基础桌宠与九种姿态、聊天/任务/番茄钟/纸条/情绪签到、知乎正文读取与本地摘要算法优化，以及阶段五的真实浏览器测试、异常修复、文档与打包。

## 主要功能

- **桌宠与九种姿态**：待机、观察、思考、专注、开心挥手、担忧、疲惫、休息、纸条推送；支持呼吸动画、眨眼、休息时的 `Zzz` 装饰。
- **本地聊天**：12 条本地正则回复规则，覆盖问候、学习、任务、番茄钟和情绪；不联网、不调用大模型。
- **今日任务**：添加、勾选完成、删除、完成数量统计；按本地日期保存，跨天自动重置；最多 50 条，单条最多 80 字。
- **番茄钟**：5/15/25/45/60 分钟预设与 1–120 分钟自定义；开始、暂停、继续、重置；休息固定 5 分钟；基于结束时间计算，页面恢复时校正。
- **知识纸条**：8 条本地知识纸条，打开、切换、关闭；不写入存储。
- **情绪签到**：开心、平静、有点累、有点烦恼四种选择；保存最近一次签到和最近 30 个使用日期。
- **知乎页面辅助**：读取当前文章、单个回答或问题描述，生成本地规则摘要与知识卡片；支持复制、重新生成、重新读取、关闭。
- **数据持久化**：任务、番茄钟设置、最近情绪和 usage 日期保存在 `chrome.storage.local`；刷新页面或重启浏览器后保留。
- **安全边界**：知乎正文、摘要和卡片内容不写入存储、不上传；不使用 `innerHTML` 渲染不可信文本；不加载远程 JavaScript。

## 技术架构

- **Manifest V3**，仅声明 `storage` 权限；没有 background service worker，也没有远程主机权限。
- **原生 JavaScript**，无构建步骤、无第三方运行时依赖。
- **Content Script** 按以下顺序注入：
  1. `js/pet-state.js`：九种状态配置、状态切换与订阅；
  2. `js/pet-storage.js`：`chrome.storage.local` 读写、数据归一化与损坏容错；
  3. `js/pet-replies.js`：本地回复规则；
  4. `js/pomodoro.js`：基于 `endAt - Date.now()` 的计时器；
  5. `js/zhihu-reader.js`：知乎页面正文提取；
  6. `js/summary.js`：本地规则摘要（句子切分、TF-IDF、余弦去重、MMR、章节覆盖）；
  7. `js/content.js`：桌宠 DOM、面板、交互、页面读取流程与事件绑定。
- **样式**：`css/pet.css`，桌宠 `position: fixed`，面板自适应小窗口，支持 `prefers-reduced-motion`。
- **图片**：`assets/character/` 下 9 张 418×418 PNG，通过 `web_accessible_resources` 提供给知乎页面中的桌宠图片使用。

## 项目目录

```text
liu-kanshan-pet/
├── manifest.json
├── README.md
├── COPYRIGHT.md
├── .gitignore
├── assets/
│   └── character/              # 九张姿态 PNG
├── css/
│   └── pet.css
├── js/
│   ├── pet-state.js
│   ├── pet-storage.js
│   ├── pet-replies.js
│   ├── pomodoro.js
│   ├── zhihu-reader.js
│   ├── summary.js
│   └── content.js
├── docs/
│   ├── ASSET_MAPPING.md        # 素材与状态映射
│   ├── DEVELOPMENT_PLAN.md     # 六阶段开发计划
│   ├── INSTALL.md
│   ├── FEATURES.md
│   ├── PRIVACY.md
│   └── TEST_REPORT.md
├── tests/
│   ├── run-summary-tests.js    # 摘要算法回归测试
│   ├── fixtures/
│   └── browser/                # Edge + CDP 浏览器测试
├── popup/                      # 预留，当前无弹窗
└── dist/                       # 打包产物（不提交 Git）
    ├── extension/              # 扩展运行文件
    └── extension.zip           # 根目录直接含 manifest.json
```

## 环境要求

- **浏览器**：Microsoft Edge 或 Google Chrome（Chromium 内核，支持 Manifest V3）。本次发布在 Edge 157.0.4341.42 上完成真实加载与自动化测试；Chrome 未安装，未做实际 Chrome 测试。
- **页面**：`https://www.zhihu.com/*`。登录页、403 安全验证页也可以注入桌宠，但无法读取正文。
- **测试环境（可选）**：Node.js 18+；浏览器自动化测试使用本机 Edge 路径与原生 CDP，不依赖 Playwright。
- **无需**：npm install、构建命令、后端服务或 API Key。

## 安装

详细步骤见 [docs/INSTALL.md](docs/INSTALL.md)。简要流程：

1. 解压发布包，确认解压后的文件夹**直接包含** `manifest.json`。
2. Chrome 打开 `chrome://extensions/`；Edge 打开 `edge://extensions/`。
3. 开启“开发者模式”。
4. 点击“加载已解压的扩展程序”，选择包含 `manifest.json` 的文件夹。
5. 打开或刷新知乎页面，右下角出现刘看山桌宠；点击桌宠打开面板。

## 使用方法

1. **打开面板**：点击右下角桌宠；再次点击或点右上角关闭按钮收起；按 `Esc` 也可关闭。
2. **对话**：在“对话”标签输入文字并发送；回复由本地规则生成。
3. **今日任务**：在“今日任务”添加任务，勾选完成或点 `×` 删除；刷新后保留。
4. **番茄钟**：选择预设或输入 1–120 分钟，开始/暂停/继续/重置；专注结束后自动进入 5 分钟休息。
5. **知识纸条**：进入“知识纸条”查看，点“换一条”切换，点“关闭”收起。
6. **情绪签到**：在“情绪签到”选择一种心情；当天再次进入会显示今天已签到。
7. **页面辅助**：进入“页面辅助”，点击“帮我看看当前页面”；等待读取完成后查看知识卡片，可复制摘要、重新生成、重新读取或关闭。
8. **九种姿态**：在“对话”标签展开“姿态调试”，可手动切换九种姿态，用于检查素材和动画。

## 数据与隐私

扩展只使用 `chrome.storage.local` 保存以下数据：

```js
{
  tasks: { date: "YYYY-MM-DD", items: [{ id, text, done }] },
  pomodoro: { focusMinutes: 25 },
  mood: { date: "YYYY-MM-DD", mood: "happy" },
  usage: { firstDate, lastDate, dates: ["YYYY-MM-DD"] }
}
```

- 不保存知乎正文、摘要、知识卡片内容、浏览记录或账号信息。
- 不发起任何远程请求，不加载远程脚本/图片，不上传用户数据。
- 页面读取只在用户点击后发生；摘要完全在本地计算。
- 复制摘要使用浏览器剪贴板 API，失败时使用本地 `textarea` 回退。
- 详细说明见 [docs/PRIVACY.md](docs/PRIVACY.md)。

## 测试

```bash
# 摘要算法回归（17 组用例，不依赖浏览器）
node tests/run-summary-tests.js

# Edge headless 功能测试（27 项，使用 mock 知乎页面）
node tests/browser/functional.js

# 异常与边界测试（重复注入、快速点击、小窗口、扩展重载、损坏存储）
node tests/browser/edge-cases.js

# 关闭浏览器后重新打开的数据持久化
node tests/browser/restart.js

# 真实知乎页面 smoke（不使用 mock；受登录/403 限制）
node tests/browser/real-smoke.js

# 直接加载打包后的 dist/extension 验证发布包
node tests/browser/package-smoke.js
```

完整结果、失败项与环境限制见 [docs/TEST_REPORT.md](docs/TEST_REPORT.md)。

## 已知问题

1. **今日任务没有“修改文本”入口**：阶段三计划只要求添加、删除、标记完成和数量统计；阶段五检查清单中的“修改”未实现。为避免在收尾阶段增加新功能，本次未擅自补充编辑功能，测试报告如实记为 `FAIL`。
2. **情绪只保存最近一次签到**：同时保存最近 30 个使用日期，但不保存完整历史明细列表；这与阶段三的既定范围一致。
3. **Chrome 未实际测试**：当前环境未安装 Chrome，兼容性报告只能给出 Edge 实测结果，Chrome 记为 `NOT TESTED`。
4. **真实知乎正文读取未验证**：真实页面返回 403 安全验证或跳转登录，只能确认桌宠在真实页面成功注入；正文读取、摘要和卡片流程使用 mock 页面完成确定性测试，不能等同于真实知乎 DOM 验证。
5. **没有 background service worker**：所有计时与页面读取都依赖知乎标签页存活；标签页关闭后番茄钟停止，重新打开页面时按本地数据与结束时间校正。
6. **摘要为规则算法，不是大模型**：对复杂排版、强反讽、跨段落指代的理解有限；首页、搜索页、多回答页会主动拒绝读取，避免生成混合摘要。
7. **无扩展图标与弹窗**：`popup/` 仅为预留目录，浏览器会显示默认扩展图标；这不影响功能，但发布到商店前建议补齐。
8. **存储 API 失败路径未真实注入测试**：已测试损坏数据容错；`chrome.storage` 配额/权限拒绝等系统级失败只能通过代码审查判断，未做故障注入。
9. **剪贴板拒绝路径未自动化**：正常复制已测试；浏览器拒绝剪贴板时的回退提示未在自动化中触发。

## 版权与免责声明

本项目为非知乎官方产品，仅用于学习和 Hackathon 展示。刘看山相关角色形象及知识产权归原权利人所有。本项目不代表知乎官方立场，不得擅自用于商业用途。

- 本项目没有获得知乎官方授权，也不应被描述为知乎官方产品。
- 角色图片仅用于学习与展示；如需商用，请自行取得权利人授权。
- 详见 [COPYRIGHT.md](COPYRIGHT.md)。

## 文档入口

- [安装说明](docs/INSTALL.md)
- [功能说明](docs/FEATURES.md)
- [隐私说明](docs/PRIVACY.md)
- [测试报告](docs/TEST_REPORT.md)
- [素材与状态映射](docs/ASSET_MAPPING.md)
- [六阶段开发计划](docs/DEVELOPMENT_PLAN.md)

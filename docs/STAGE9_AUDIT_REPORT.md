# 阶段九审计报告：知乎多类型内容智能提取系统

- 审计对象：`./liu-kanshan-pet`（项目根目录）、`./liu-kanshan-pet/agent-core`（后端）
- 审计时间：2026-11-13
- 审计方式：只读阅读源码、manifest、测试夹具与阶段八文档；运行现有浏览器回归测试（Mock Agent Core）确认基线。
- 审计结论：现有「页面读取 → 统一摘要请求 → 知识卡片」链路可复用；阶段九的重点是把单文件、按 URL 分流的读取器升级为「页面识别 + 多适配器 + 标准化 + 校验」的内容引擎，同时保持 `/chat` 契约、三级模型架构与桌宠功能不变。

---

## 1. 当前知乎总结架构

### 1.1 扩展侧文件加载顺序

`manifest.json` 是 MV3 扩展，`content_scripts` 目前只匹配 `https://www.zhihu.com/*`，按以下顺序注入：

1. `js/pet-state.js`：九种姿态状态机。
2. `js/pet-storage.js`：`chrome.storage.local` 封装。
3. `js/pet-replies.js`：本地预设回复。
4. `js/pomodoro.js`：番茄钟。
5. `js/zhihu-reader.js`：知乎页面读取（阶段四）。
6. `js/summary.js`：本地规则摘要（纯函数）。
7. `js/agent-api.js`：Content Script → Background 的消息封装。
8. `js/content.js`：桌宠 UI、页面辅助视图、知识卡片。
9. `css/pet.css`：样式。

`background.js` 为 Service Worker；`host_permissions` 仅包含 `http://127.0.0.1:3210/*`。

### 1.2 一次「帮我看看当前页面」的完整调用链

```
用户点击「帮我看看当前页面」
  → js/content.js: beginPageRead()
  → js/zhihu-reader.js: readCurrentZhihuPage()
       ├─ 按 location.pathname 分支：/answer/<id>、/question/<id>、/p/<id>
       ├─ readAnswerPage() / readQuestionDescription() / readArticlePage()
       └─ 返回 { success, title, content, sourceType, truncated, message, url }
  → js/content.js: runPageSummary()
       ├─ buildZhihuMessages() 组装不可信文本边界与输出格式要求
       └─ js/agent-api.js: LiuKanshanAgent.chat({ scene: "zhihu", messages })
  → chrome.runtime.sendMessage({ type: "lks:agent-core" })
  → background.js: handleChat() → POST http://127.0.0.1:3210/chat
  → agent-core/server.js: POST /chat
       ├─ 参数校验、上下文裁剪、短时去重
       └─ agent-core/fallback.js: GLM-4.7-Flash → 知乎直答 → 本地预设
  → { reply, provider, fallback_level, pet_state }
  → js/content.js: parseAiAnalysis()（纯文本解析）
       ├─ 成功：buildAiSummary() → renderPageCard()
       └─ provider=preset 或请求失败：SUMMARY_API.generateLocalSummary(extract)
  → .lks-knowledge-card 展示；姿态切换到 note_push
```

关键状态与防护（`js/content.js`）：

- `pageRequestId`：每轮读取自增，异步返回时校验，避免旧请求覆盖新请求。
- `pageReadUrl` / `pageCardUrl`：记录提取时的 URL；`syncPageAssist()` 在 SPA 跳转、`popstate`、`hashchange`、面板再次交互时清除旧结果。
- `pageReadTimer` / `pageSummaryTimer`：延迟 220ms 执行，取消时清理。
- `isReadingPage`：重复点击只提示「正在读取」，不会并发提取。
- 切换离开「页面辅助」标签时取消读取。

### 1.3 现有读取器能力边界（`js/zhihu-reader.js`，648 行）

- 对外只暴露 `MAX_CHARS = 8000` 与 `readCurrentZhihuPage()`。
- 页面类型完全由 URL 决定：
  - `/answer/(\d+)`、`/question/(\d+)` → 回答/问题描述；
  - `/p/(\d+)` 或存在文章容器 → 文章；
  - `/`、`search|follow|hot|explore|recommend|topic|market|paid|education|apps` → 直接失败；
  - 其他页面 → 失败。
- 返回结构只有 `success / title / content / sourceType / truncated / message / url`，**没有** `author`、`publish_time`、`sections`、`images`、`content_type`、`confidence`、`selected_text`、`warnings`。
- 正文提取：`BLOCK_SELECTOR`（p/h1-h6/li/blockquote/pre/figcaption/dt/dd/td）+ 叶子块 + TreeWalker 取文本；连续重复块去重；超过 8000 字符截断。
- 评论、侧栏、推荐、广告、登录弹窗、文章头作者区等通过 `SKIP_SELECTOR` 排除。
- 文章标题选择器：`.Post-Title`、`.Post-Header h1`、`article h1`、`h1[itemprop="headline"]`；正文候选：`.Post-RichTextContainer`、`.Post-RichText`、`.Article-RichText`、`[itemprop="articleBody"]`、`article .RichText.ztext`、`.Post-Main .RichText.ztext`。
- 回答：`.AnswerItem`、`.AnswerCard`、`.ContentItem.AnswerItem` 且含 `.RichText`；通过 `name`、`data-answer-id`、`data-zop`、`a[href*="/answer/"]` 匹配 answerId；多回答页面无法定位时直接报错。

### 1.4 前端页面辅助视图（`js/content.js`）

- 视图：`#lks-view-page`（约 541 行起），包含说明文案、`帮我看看当前页面`、`取消`、状态行 `.lks-page-status`、知识卡片 `.lks-knowledge-card`。
- 卡片字段：`.lks-kc-eyebrow`（固定「知乎页面 · 本地规则摘要」）、`.lks-kc-title`、`.lks-kc-meta`、`.lks-kc-paragraphs`、`.lks-kc-points`、`.lks-kc-tip`、`.lks-kc-truncated`、`.lks-kc-disclaimer`。
- `renderPageCard()` 的来源标签只有 `article/answer/question/unknown`。
- `buildZhihuMessages()` 把正文截到 7200 字符，并声明 `<<< >>>` 之间为不可信文本。
- `runPageSummary()` 仅在 `provider !== "preset" && fallback_level !== 3` 时使用 AI 结果，否则回退 `generateLocalSummary()`。
- 状态文案目前只有：读取中、读取完成、读取失败、摘要生成失败、AI 分析暂时不可用；未区分 Agent Core 离线、模型降级、页面限制、内容截断等细分原因。

### 1.5 本地规则摘要（`js/summary.js`）

- 对外：`window.LiuKanshanSummary = { MAX_INPUT_CHARS: 8000, CONFIG, generateLocalSummary }`。
- 输入实际只使用 `title`、`content`、`sourceType`、`truncated`。
- 输出：`{ ok, title, summary[], keyPoints[], studyTip, sourceType, truncated, generatedAt, message, charCount }`。
- 纯函数、无 DOM、无网络，适合作为阶段九的第三级兜底。

---

## 2. 当前问答提取方式

### 2.1 问题页 / 回答页

1. URL 命中 `/question/<id>` 或有 `/answer/<id>` 时进入 `readAnswerPage(pathInfo)`。
2. 收集 `.AnswerItem` / `.AnswerCard` / `.ContentItem.AnswerItem` 且包含 `.RichText` 的根节点，并去掉嵌套根。
3. 若 URL 带 answerId：
   - 在根节点中按 `name`、`data-answer-id`、`data-zop-answer-id`、`data-za-answer-id`、`data-zop`、回答链接、`meta[itemprop="url"]` 匹配；
   - 找不到时尝试 `[name="<id>"]`；
   - 仍找不到且页面只有一个回答根时使用该根；
   - 否则报错「未能定位你当前打开的回答正文」。
4. 取 `.RichText.ztext` / `.RichText--withComment` / `.RichText` 作为正文根。
5. `collectBlocks()` 提取叶子块文本 → `limitContent()` 截断到 8000。
6. 标题优先 `getQuestionTitle()`，退化到 `document.title`。
7. 问题描述兜底：`.QuestionRichText--withComment` / `.QuestionRichText` / `.QuestionRichText.ztext`。

### 2.2 文章页

- 只看候选正文容器的第一个有效结果；标题走 `getArticleTitle()`。
- 没有作者、发布时间、章节、图片说明、引用/代码块结构信息。
- 文章页与回答页共用同一套扁平化块提取，`<pre>`、`<li>`、`<blockquote>` 会被拍平成普通段落，代码换行和列表层级丢失。

### 2.3 空内容与异常

- 内容少于 30 字符 → `success:false`。
- 页面未加载完成、结构变化、访问受限 → 统一返回「未能定位…请刷新/稍后再试」。
- 没有区分「页面受限」「加载未完成」「正文为空」「选择器失配」。

---

## 3. 前后端通信流程

### 3.1 Content Script 侧（`js/agent-api.js`）

- 只通过 `chrome.runtime.sendMessage`，消息类型 `lks:agent-core`；取消类型 `lks:agent-core-cancel`。
- 页面分析超时 38000ms，健康检查 8000ms。
- 限制：最多 20 条消息、单条 8000 字符、总计 20000 字符。
- 错误码：`NO_EXTENSION_RUNTIME`、`CLIENT_TIMEOUT`、`BRIDGE_ERROR`、`AGENT_CORE_ERROR`、`HTTP_ERROR`、`INVALID_JSON`、`AGENT_CORE_OFFLINE`（来自 Background）、`PAGE_TIMEOUT` 等。
- 不会接触任何 API Key，也不会直接访问模型或知乎接口。

### 3.2 Background（`background.js`）

- 只允许本机 `http://127.0.0.1:3210`。
- `validateChatPayload()` 校验 `scene`、`messages`；`/chat` 请求附带 `request_id`、`session_id`。
- `AbortController` 支持取消；连接失败返回 `AGENT_CORE_OFFLINE`，HTTP 错误按状态码给出中文提示。
- 只把 `scene`、`messages`、请求标识转发给 Agent Core，不转发页面 HTML。

### 3.3 Agent Core（`agent-core/server.js` + `fallback.js`）

- 仅监听 `127.0.0.1:3210`；Host 白名单；CORS 默认允许 `https://www.zhihu.com` 与 Chrome 扩展来源。
- `express.json({ limit: 64KB })`；`/chat` 校验 → 上下文裁剪（6000 tokens、最多 8 轮）→ 2 秒去重 → 30 秒 deadline → 三级模型调用 → 响应校验 → 统计。
- 三级顺序：`glm`（GLM-4.7-Flash）→ `zhihu`（知乎直答）→ `preset`（本地预设）。
- `zhihu` 场景提示词要求纯文本「核心观点 / 关键知识点 / 逻辑分析 / 学习提示」，并明确页面正文是不可信内容。
- 响应统一：`{ reply, provider, fallback_level, pet_state, request_id? }`；错误统一 `{ error: { code, message } }`。

**结论**：现有 `/chat` 契约足以承载阶段九新增的内容类型。阶段九不需要新增后端接口，只需要在请求消息中补充内容类型/结构提示（仍然是纯文本），并保持字段向后兼容。

---

## 4. 当前存在的问题

### 4.1 内容识别

1. 只按 URL 判断页面类型，没有 DOM/标题/可见内容交叉验证，无法给出置信度。
2. `/p/` 只在 `www.zhihu.com` 下被注入，**`zhuanlan.zhihu.com` 不在 `content_scripts.matches` 中**，专栏页根本不会出现桌宠。
3. 没有 `pin`、`zvideo` 识别与适配器。
4. 复杂页面直接失败，不会引导用户使用通用文本选择。

### 4.2 内容提取

1. 返回结构缺少作者、发布时间、章节、图片说明、内容类型、置信度、警告等字段。
2. 文章正文扁平化：多级标题、列表层级、引用、代码块、公式的可读文本未保留。
3. 没有图片 `alt`/`figcaption` 提取。
4. 没有「用户选中文字」和「用户指定页面区域」能力。
5. 文章候选容器失败后没有逐级诊断，用户只得到笼统错误。
6. 问题页无法选择「当前回答 / 多个回答」；多个回答页面直接报错。

### 4.3 前端交互与状态

1. 没有「检测到知乎专栏文章」这类识别反馈。
2. 卡片 eyebrow 与 disclaimer 固定写「本地规则摘要」，与实际 AI 摘要不符。
3. 来源标签只有四种，无法展示「想法 / 视频 / 选中文字」。
4. 没有作者、发布时间、内容类型、提取完整性的展示。
5. 错误提示不区分：前端提取失败、Agent Core 离线、模型调用失败、模型降级成功。
6. 没有选择范围入口（当前页面 / 选中文字 / 指定区域）。

### 4.4 长文本与阶段十衔接

1. 只在 8000 字符处静默截断，`truncated` 是唯一标记。
2. 没有字符数统计、没有章节边界保留、没有「后续阶段将升级长文本处理」的明确提示。
3. 截断后仍把前 7200 字符交给模型，用户可能误以为总结了全文。

### 4.5 安全与性能

1. 现有 `SKIP_SELECTOR` 已覆盖评论/推荐/广告，但新增的想法、视频、区域选择需要复用同一套可见性与排除规则，避免误抓。
2. 现有实现没有常驻 `MutationObserver`，这是优点，阶段九必须保持「只在用户操作时提取」。
3. 页面文本已按不可信输入处理，但新增字段（作者、章节标题、图片 alt）也必须继续放在不可信边界内。

### 4.6 测试与文档

1. `tests/browser/mock-pages.js` 只有问题、回答、文章、长文、首页、搜索页；没有想法、视频、多级结构文章、`zhuanlan` 宿主。
2. 浏览器测试的 `Fetch` 拦截只匹配 `https://www.zhihu.com/*`，新增域名需要同步扩展。
3. 文档没有阶段九内容类型、统一数据结构、选择范围、限制条件的说明。

---

## 5. 需要新增的模块

### 5.1 `js/zhihu-content.js`（新增，核心）

职责：页面识别 + 多适配器 + 标准化 + 校验。建议对外暴露：

```js
window.LiuKanshanContent = {
  CONTENT_TYPES,               // question/answer/article/pin/video/generic_text/unknown
  detectPageType,              // () => { platform, content_type, confidence, supported, label, evidence }
  extractZhihuContent,         // (options) => 统一结构
  extractFromSelection,        // (text) => 统一结构
  extractFromElement,          // (element) => 统一结构
  normalizeContent,            // (raw) => 统一结构
  validateContent,             // (content) => { ok, status, warnings, charCount }
  buildSummaryRequest,         // (content) => { scene, messages }（仅纯文本）
};
```

内部结构：

- `detect/`：URL 规则 + DOM 特征 + 标题特征，输出置信度与证据列表。
- `adapters/`：question、answer、article、pin、video、generic。
- `normalize/`：标题清理、作者/时间提取、块级结构（标题/段落/列表/引用/代码/图注）、重复过滤、章节切分、8000 字符限制与截断标记。
- `validate/`：空内容、最小长度、页面类型、截断、访问受限/未加载的提示语。

为避免过度拆分，阶段九把上述逻辑集中在 `js/zhihu-content.js` 一个文件内，以「命名空间 + 纯函数」组织；`js/zhihu-reader.js` 保留为兼容包装层。

### 5.2 统一数据结构

```js
{
  platform: "zhihu",
  content_type: "article",       // question|answer|article|pin|video|generic_text|unknown
  title: "标题",
  author: "作者",
  publish_time: "2026-01-01" | null,
  url: "https://...",
  content: "纯文本正文",
  sections: [{ title, level, charCount }],
  images: [{ alt, caption, section }],
  selected_text: false,
  source: "visible_page" | "user_selection" | "user_region",
  is_truncated: false,
  extraction_status: "success" | "partial" | "empty" | "unsupported" | "error",
  warnings: ["..."],
  confidence: 0.95,
  char_count: 1234
}
```

兼容字段（继续返回给 `content.js` 旧逻辑）：`success`、`sourceType`、`truncated`、`message`、`url`。

### 5.3 前端改动

- 页面辅助视图增加两个次要入口：「总结选中文字」「选择页面区域」。
- 打开页面辅助标签时只做一次轻量识别，显示「检测到知乎专栏文章」等；不启动定时扫描。
- 区域选择：进入选择模式后，鼠标悬停高亮元素，点击确认；`Escape` 取消；选择结果只在本地转成纯文本，不上传 DOM。
- 卡片增加：内容类型、作者、发布时间、提取状态、警告列表、完整的长文提示。
- 状态文案细分：提取失败、Agent Core 离线、模型失败、主模型降级到知乎直答、本地规则兜底。

### 5.4 测试新增

- `tests/browser/stage9.js`：识别、提取、选择、降级、异常场景的端到端测试。
- `tests/browser/mock-pages.js`：补充专栏宿主、结构化长文、想法、视频（有/无字幕）、多回答、受限页。
- `tests/browser/lib.js`：Fetch 拦截增加 `https://zhuanlan.zhihu.com/*`；增加在扩展 isolated world 执行表达式的测试辅助。
- `tests/browser/functional.js`：保留并适配原有断言（现有测试不得删除）。

---

## 6. 需要修改的文件

| 文件 | 修改类型 | 说明 |
| --- | --- | --- |
| `manifest.json` | 修改 | `content_scripts.matches` 增加 `https://zhuanlan.zhihu.com/*`；脚本顺序在 `zhihu-reader.js` 前加入 `js/zhihu-content.js`；版本号升级。 |
| `js/zhihu-content.js` | 新增 | 识别、适配器、标准化、校验、构建摘要请求。 |
| `js/zhihu-reader.js` | 修改 | 保留 `readCurrentZhihuPage()` 兼容入口，内部委托 `LiuKanshanContent`；继续返回旧字段。 |
| `js/content.js` | 修改 | 页面视图新增范围按钮、识别提示、区域选择、卡片字段与状态细分；保持原有按钮与事件。 |
| `js/summary.js` | 小改（可选） | 对 `pin/video/generic_text` 的 `studyTip`/类型识别做兜底，不改变现有算法。 |
| `css/pet.css` | 修改 | 新增范围按钮、区域高亮、警告列表、类型标签样式。 |
| `tests/browser/lib.js` | 修改 | 双域名 Fetch 拦截；isolated world 求值辅助。 |
| `tests/browser/mock-pages.js` | 修改 | 新增阶段九夹具。 |
| `tests/browser/stage9.js` | 新增 | 阶段九端到端测试。 |
| `README.md` | 修改 | 功能、测试命令、目录说明。 |
| `AI_ARCHITECTURE.md` | 修改 | 内容引擎、统一数据结构、请求流程、安全边界。 |
| `STAGE9_AUDIT_REPORT.md` | 新增 | 本文件。 |
| `STAGE9_IMPLEMENTATION_PLAN.md` | 新增 | 实施计划。 |
| `STAGE9_TEST_REPORT.md` | 新增 | 测试报告。 |

**不修改**：`agent-core/*`（除非测试暴露兼容性问题）、`background.js`、`js/agent-api.js`、`js/pet-*.js`、`js/pomodoro.js`、现有接口契约。

---

## 7. 预计修改范围

- 前端内容层：新增约 900–1200 行（`js/zhihu-content.js`），`js/zhihu-reader.js` 缩减为约 100 行包装。
- 前端 UI：`js/content.js` 约 +300 行、改 20 处；`css/pet.css` 约 +120 行。
- 测试：新增约 500–700 行；改造夹具约 150 行。
- 文档：三份阶段九报告 + README/AI_ARCHITECTURE 增量。
- 后端：0 行（保持 `/chat` 契约）。
- 依赖：0 个新增。

风险控制：先实现引擎与兼容包装，跑通原有 `functional.js`，再扩展 UI 与测试；每个模块完成后单独运行相关测试。

---

## 8. 潜在兼容性风险

1. **manifest 域名扩展**：`zhuanlan.zhihu.com` 注入后，桌宠会出现在专栏页；需确认 `content.js` 对非 `www` 域名的逻辑没有硬编码。
2. **旧测试断言**：`functional.js` 断言 `.lks-kc-meta` 以「文章/回答/问题描述」开头、长文提示含 `7200`、状态含「正文已截断」。新卡片必须保持这些文本。
3. **返回值兼容**：`content.js` 目前只读 `success/title/content/sourceType/truncated/message/url`；新字段只增不改，避免旧逻辑崩溃。
4. **模型请求长度**：统一结构中的 `sections/images` 不得进入 `/chat` 请求；只发送清理后的 `title/content` 与类型提示，继续遵守 8000/7200/20000 字符限制。
5. **多回答页面**：现有测试没有覆盖；新增「指定回答」交互时必须保证旧行为（单回答直接读取、问题描述兜底）不回归。
6. **可见性判断**：新增的选择器如果包含隐藏容器，可能把隐藏文本带入摘要；必须复用 `isVisible()` 并过滤 `aria-hidden`、`hidden`、零尺寸元素。
7. **`dist/extension`**：发布包是阶段七副本，阶段九默认只改源码；如 README 的打包测试仍指向 `dist/extension`，需在测试报告中注明「发布包未重新打包」，避免误报。
8. **端口占用**：浏览器测试需要 `127.0.0.1:3210`；审计时发现用户已有一个 `node server.js` 进程，已征得同意临时停止，测试后恢复。
9. **真实模型**：本机是否有 `GLM_API_KEY` / `ZHIHU_ACCESS_SECRET` 未验证；没有 Key 时只能做 Mock 测试，报告中不得写成真实模型成功。
10. **不可信输入**：新增的作者名、章节标题、图片 alt 仍需置于 `<<< >>>` 边界内，不能拼接进系统提示词。

---

## 9. 审计结论

阶段九不需要重写项目，也不需要改后端模型架构。正确路径是：

1. 新增 `js/zhihu-content.js` 作为统一内容引擎；
2. 让 `js/zhihu-reader.js` 变成兼容包装；
3. 在现有页面辅助视图上增加识别反馈与范围选择；
4. 扩展卡片字段与错误/降级状态；
5. 用现有 Edge headless + Mock Agent Core 体系补阶段九测试；
6. 只在必要时改后端提示词，不改 `/chat` 契约。

该方案满足「先审计、再计划、后实施」的要求，并将改动限制在扩展前端与测试/文档范围内。

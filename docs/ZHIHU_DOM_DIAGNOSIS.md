# 知乎指定回答页与专栏文章页 DOM 故障联合诊断

- 诊断日期：2026-11-18
- 诊断范围：仅页面读取链路；不修改代码、不读取 Cookie、不绕过登录或付费限制。
- 当前工作区：上一轮“方案 A”修复已在工作区（`js/zhihu-content.js`），本轮只做诊断与记录。
- 结论标注：**已确认** / **高度怀疑** / **待验证**

## 一、测试页面

| 编号 | URL | 页面类型 |
|---|---|---|
| A | https://www.zhihu.com/question/2094390233919926767/answer/2094742471548860161 | 问题下的指定回答页 |
| B | https://zhuanlan.zhihu.com/p/1989396900957406499 | 专栏文章页 |

共同点：两个内容 ID 都是 19 位长 ID。ID 长度不是失败判据，但可作为“可能是新版页面模板”的线索。

## 二、联合诊断表

| 检查项 | 页面 A 指定回答 | 页面 B 专栏文章 | 证据等级 |
|---|---|---|---|
| 页面能否打开 | 匿名 HTTP 请求 403；你的登录浏览器可打开 | 匿名 HTTP 请求 403；你的登录浏览器可打开 | 页面可打开：**待验证**；匿名限制：**已确认** |
| 正文是否可见 | 你反馈可以选中文字，说明正文可见 | 你反馈可以选中文字，说明正文可见 | **已确认（用户观察）** |
| Content Script 是否运行 | 静态注入匹配 `https://www.zhihu.com/*`；Mock 同构页面已出现桌宠面板 | 静态注入匹配 `https://zhuanlan.zhihu.com/*`；Mock 同构页面已出现桌宠面板 | 配置：**已确认**；真实页面运行：**待验证** |
| 页面类型识别 | 旧版逻辑依赖回答根节点内 `.RichText`；缺失时返回 `unknown` | 旧版逻辑依赖 `.Post-RichTextContainer` 等文章容器；缺失时返回 `unknown` | 代码路径：**已确认**；真实页面：**待验证** |
| 正文容器命中 | 旧逻辑只认 `.AnswerItem` / `.AnswerCard` / `[data-za-module='AnswerItem']` + `.RichText` | 旧逻辑只认 `.Post-RichTextContainer` / `.Post-RichText` / `.Article-RichText` 等 | **高度怀疑**是本次失败环节 |
| 提取前文本长度 | 真实页面未取得 DOM，无法测量 | 真实页面未取得 DOM，无法测量 | **待验证** |
| 清洗后文本长度 | Mock 新版回答：155 字符 | Mock 新版专栏：174 字符，3 个章节 | Mock：**已确认**；真实：**待验证** |
| 消息传递 | 页面读取在 Content Script 内完成；本轮未取得真实页面的消息日志 | 同左 | **待验证** |
| 失败环节 | 最可能：正文根节点/正文容器未命中，进入 `unsupported`，随后提示选区 | 最可能：文章根节点未命中，进入 `unsupported` | **高度怀疑** |
| 是否同一原因 | 同属“旧版知乎 DOM 选择器失配”，但走不同适配器（Answer vs Article） | 同左 | **高度怀疑** |

### 关键判断

1. **页面 A 与页面 B 不是同一个适配器，但很可能是同一类故障：正文容器选择器失配。**
2. 两者的 URL 路径识别本身没有失败：
   - A 命中 `/answer/<id>`；
   - B 命中 `/p/<id>`。
3. 失败发生在“URL 之后、正文之前”：
   - 回答：找不到带 `.RichText` 的回答根节点；
   - 专栏：找不到旧文章正文容器。
4. 因此用户能选中文字，但自动读取提示“无法识别/无法读取”；选中文字不依赖正文容器，所以仍可用。

## 三、Manifest V3 检查

当前 `manifest.json`：

- `content_scripts[0].matches` 同时包含：
  - `https://www.zhihu.com/*`
  - `https://zhuanlan.zhihu.com/*`
  - **已确认：没有遗漏 `zhuanlan.zhihu.com`。**
- `run_at` 为 `document_idle`。
- `permissions`：`storage`、`activeTab`、`scripting`。
- `host_permissions`：仅 `http://127.0.0.1:3210/*`。
  - 这不影响静态声明式 content script 的注入；静默注入由 `content_scripts.matches` 授权。
  - `activeTab`/`scripting` 用于普通网页点击扩展图标后的临时注入。
- `web_accessible_resources` 覆盖 `http://*/*`、`https://*/*`，用于桌宠素材加载；这不是正文读取权限。

### 已发现的一个独立问题

`background.js:1059` 用 `window.__lksPetInjected` 判断是否已经注入，但当前代码库没有设置这个标志的地方（全局搜索只找到读取处）。

- 影响：点击浏览器工具栏扩展图标时，可能重复执行 content scripts；静态注入的知乎页面本身已经加载过，再点击图标可能重复挂载。
- 与本次“页面辅助无法读取正文”不是同一个根因。
- 等级：**已确认（代码缺失标志写入）**；实际重复挂载影响：**待验证**。
- 本轮不修复。

## 四、独立页面识别机制检查

当前已有 `detectPageType()`，但它不是独立的 URL 识别器，而是 URL + DOM 评分：

- `/question/<id>` → question
- `/answer/<id>` → answer
- `/p/<id>` → article
- `/pin/<id>` → pin
- `/zvideo/<id>` → video
- 其他知乎页面 → unknown

建议的分类映射：

| 建议类型 | 当前 content_type |
|---|---|
| `zhihu_question` | `question` |
| `zhihu_answer` | `answer` |
| `zhihu_column_article` | `article` |
| `zhihu_other` | `unknown` / 其他 |

对于指定回答页，URL 中的 answerId 应作为目标回答校验条件；当前旧逻辑确实尝试用 `answerIdFromElement` / `findAnswerById` 校验，但前提是根节点先被识别。**待验证：真实页面是否使用了新的 answer 根节点属性。**

对于专栏页，当前没有用 URL 中的 articleId 做正文归属校验；只要能找到第一个文章容器就读取。**这是潜在风险，但不是本次两个页面失败的已确认原因。**

## 五、两个页面的最小修复方案

### 页面 A：指定回答页

1. 在 `js/zhihu-content.js` 增加新版回答根候选（`data-za-detail-view-path-module`、`data-answer-id` 等）。
2. 不再强制回答根节点内存在 `.RichText`；使用“根节点内最大可见正文块”兜底。
3. 优先按 URL 的 answerId 精确匹配，禁止把其他回答或评论区当正文。
4. 保留旧 `.AnswerItem` + `.RichText` 路径。

### 页面 B：专栏文章页

1. 增加新版文章根候选（`data-za-detail-view-path-module='ArticleItem'`、`data-za-module='ArticleItem'`、`main article` 等）。
2. 允许 `main`/`[role='main']` 作为最后候选，但**仅在 `/p/<id>` 或 `zhuanlan.zhihu.com` 下启用**，避免把搜索页、首页误判为文章。
3. 正文仍通过可见性、最小长度、排除评论/侧栏/推荐来清洗。
4. 保留旧 `.Post-RichText` 路径。

### 不应采用的方案

- 不要直接把整页 `body.innerText` 当正文；会把导航、推荐、评论混入。
- 不要对知乎页面直接套通用网页提取而不做正文范围限制；会破坏现有问答结构。
- 不要用 Cookie 或登录态绕过；本次失败是 DOM 选择器问题，不是权限问题。

## 六、手动选区回归

- 已有 `stage9` 选区测试：总结选中文字、选择多个区域、选择评论区域均通过。
- 本次诊断未修改选区代码。
- 结论：**已确认保留**；真实页面仍需你点击测试。

## 七、当前证据边界

我无法直接读取你登录态浏览器中的这两个页面 DOM：

- 普通 HTTP 请求返回 403 登录/风控页；
- 公开 API 返回 40353；
- 本机 `zhihu-cli` 只能拿到回答摘要，不能证明页面 DOM；
- 复制 Edge 配置读取 Cookie 被浏览器独占锁定，且按约束不应读取/导出 Cookie。

因此：

- “正文容器失配”是**高概率代码级诊断**，不是对真实 DOM 的最终确认；
- 上一轮已按方案 A 增加了新版 DOM 候选，并用同构 Mock 页面验证：
  - 新版回答：PASS
  - 新版专栏：PASS
  - 旧知乎 stage9：16/16 PASS
- 但**真实两个页面的最终结果仍是待验证**，需要重新加载扩展后在登录浏览器中实测。

## 八、待你确认/执行的验证

1. 在扩展管理页重新加载扩展（更新后必须刷新已打开的页面）。
2. 打开页面 A/B，等待正文完全显示。
3. 点击桌宠“页面辅助”里的“帮我看看当前页面”。
4. 如果仍失败，请提供失败时页面主内容容器的 DOM 结构（只需容器标签/class/data 属性，不要 Cookie、不要账号信息），我再做最小选择器补充。

本轮只诊断，未新增代码修改。

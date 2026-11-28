# 阶段四十 P1.6-C-A：官方来源深链发现专项审计

> 类型：**只读审计**（未修改任何业务代码、未修改历史任务、未改 KB Schema、未改模型路由、未改验证标准、未重建发布包）
> 日期：2026-11-28
> 标注约定：**【事实】**＝本次读取代码/任务记录/真实网络请求得到；**【推断】**＝由事实推导但未实测；**【假设】**＝尚未验证。

## 1. 当前深链发现架构

### 1.1 链路（自上而下）

| 阶段 | 位置 | 行为 | 依据 |
| --- | --- | --- | --- |
| 搜索 | `agent-core/web/search.js:106` `webSearch` | 依次尝试 `bingSearch` → `duckResults`；`limit` 上限 8，执行器实际传 `maxSearchCount=3` | 【事实】`research/executor.js:375`、`:412` |
| 结果解析 | `web/search.js:46` `bingResults` | 只解析 `<h2><a href>`；DDG 解析 `result__a` | 【事实】 |
| 搜索期相关性 | `web/search.js:110-120` + `web/relevance.js` | 只用 **title / snippet / url** 评估，不看正文；`reject` 的丢弃 | 【事实】 |
| 入库配额 | `research/executor.js:201` `addSources` | 按 provider 限额（Web 预留槽位、provider 独立计数） | 【事实】 |
| 取正文 | `research/executor.js:511-570` `sourceText` | `web_fetch` 抓取；首页走摘要分支，其余按是否截断记 `FULL_TEXT/PARTIAL_TEXT` | 【事实】 |
| 内容准入 | `exploration/source-insight.js` | 11 类形态 + 资格判定，不合格不进入分析 | 【事实】 |
| 缓存 | `agent-core/.data/research-content/*.json` | 只存 `content`（纯文本）、`title`、`url`、`status`、`hash`；**不存 HTML** | 【事实】见 1.3 |
| 安全 | `web/fetch.js` | 每跳 `assertPublicUrl`（私网/元数据/DNS 复检）、2MB、15s、4 次重定向；仅接受 text/html、text/plain、application/xhtml、application/xml、application/rss+xml、text/xml | 【事实】`web/fetch.js:97-150` |

### 1.2 关键结论

- **系统目前没有“发现”能力，只有“跟随”能力**：唯一的新 URL 来源就是搜索引擎返回的那几条结果本身。
- 代码库中**没有** sitemap、robots.txt、站内搜索、页面内链接抽取的任何实现【事实：`grep -rn "sitemap\|robots\|extractLinks"` 仅命中搜索结果解析】。
- **PDF 完全不可获取**：`fetch.js` 的 `textual` 白名单不含 `application/pdf`，命中即抛 `WEB_UNSUPPORTED_CONTENT`【事实】。
- 缓存**无法用于二次发现**：`persistSourceContent` 只写 `content` 文本，`fetchPublicPage` 返回的 `html` 被丢弃【事实】`research/executor.js:127-145`。

### 1.3 缓存记录实测

读取 `agent-core/.data/research-content/*.json`（165 个文件）：字段为 `content/hash/isTruncated/length/origin/savedAt/status/title/url/version`，**无 html**。对 `nodejs.org`、`ibm.com`、`cambridge.org` 三份记录做 `href` 统计，结果均为 0 个链接【事实】——说明即使原始页面里有文档入口，缓存也无法回放。

### 1.4 预算与轮次

| 参数 | 值 | 位置 |
| --- | --- | --- |
| `maxSearchCount` | 3 | `research/executor.js:98` |
| `maxSources` | 默认 50（研究请求实际 5–6） | `research/executor.js:97` |
| `maxToolCalls` | 64（可由 `LKS_RESEARCH_MAX_TOOL_CALLS` 覆盖） | `research/executor.js:96`、`research/service.js:42` |
| 自适应轮次 | 最多 3 轮 × 每轮 3 条查询，总计 6 条新查询 | `exploration/adaptive.js` `ADAPTIVE_LIMITS` |

【推断】在 `maxSources=5~6` 的常规研究里，**首页会先占掉 Web 预留槽位**，而首页在分析阶段才被判不合格 —— 槽位已消耗，无法回补。这一点在真实运行中可观察（见第 3 节 3.3）。

## 2. 四类真实案例完整追踪

### 2.1 案例 A：Node.js 24 官方发布说明

- 任务：`research_959711b8673d43b6b5177232`，`completed / partial`，来源 5 条【事实】。
- 初始 Web 检索：查询 `Node js 24 的官方发布说明与性能基准数 官方 文档`（整形后），Provider Bing，返回 3 条、**added 3**、failed false【事实：`searchAttempts[0]`】。
- 命中 URL 与类型：

| URL | 类型 | 是否首页 | 正文状态 | 长度 | 能否提供逐字证据 |
| --- | --- | --- | --- | --- | --- |
| `https://nodejs.org/zh-cn` | 中文**站点首页** | 是（locale 首页） | `FULL_TEXT` | 3474 | 否（导航文本） |
| `https://node.org.cn/` | 第三方站点首页 | 是 | `SUMMARY_ONLY` | 78 | 否 |
| `https://nodejs.cn/` | 第三方站点首页 | 是 | `SUMMARY_ONLY` | 91 | 否 |
| `https://baike.baidu.com/item/补充/2326085` | 百科词条 | 否 | `SUMMARY_ONLY` | 94 | 否 |
| `https://dictionary.cambridge.org/.../补充` | 词典词条 | 否 | `FULL_TEXT` | 20438 | 否（词义页） |

- 引用结果：`checked 3 / verified 0 / missing_excerpt 3`；证据 `checked 3 / verified 0`【事实】。
- 失败原因（分层）：搜索层把“官方 文档”理解为“官网”→ 返回首页；准入层（B3）会拒首页与词典/百科，但**该任务早于 B3 上线，记录里没有 `contentKind/relevance` 字段**【事实：字段缺失】。
- **`nodejs.org/zh-cn` 被判 `FULL_TEXT` 是一个真实缺口**：`isHomepageUrl` 只识别空路径、`/index.html`、`/index.htm`、`/default.html`，识别不了 locale 首页 `/zh-cn`【事实：`research/executor.js:62` 附近实现 + 该记录 3474 字导航文本被当全文】。

### 2.2 案例 B：AI Agent 架构与局限（IBM 全文成功）

- 任务：`research_c7309865e840431a9710ac46`，`completed / partial`【事实】。
- Web 检索：查询 `AI Agent 的主要技术架构及其局限性 官方 文档`，Bing 返回 3 条、**added 2**、failed false【事实：`searchAttempts[1]`】。
- 命中：

| URL | 类型 | 是否首页 | 正文状态 | 长度 |
| --- | --- | --- | --- | --- |
| `https://ai-bot.cn/` | 工具导航站点首页 | 是 | `SUMMARY_ONLY` | 69 |
| `https://www.ibm.com/think/topics/artificial-intelligence` | 厂商**深度页**（topic 页） | 否 | `FULL_TEXT` | 29928 |

- 引用结果：`checked 5 / verified 0 / excerpt_mismatch 5`；证据 `checked 3 / verified 0`【事实】。
- 含义：**搜索引擎确实能给出深链**（IBM 这条），系统也成功抓到了 29,928 字全文；失败点已经后移到“模型给的摘录与正文不逐字一致”（`excerpt_mismatch`），而不是“拿不到深链”。

### 2.3 案例 C：Cambridge 词典误收

- 记录：同上任务 `research_959711b8673d43b6b5177232` 的第 5 条来源，`dictionary.cambridge.org/.../补充`，`FULL_TEXT 20438`【事实】。
- 词条是「补充」——与“Node.js 24”无关。
- 根因追踪：在历史任务 `research_03ecae6aa93848edbef2f3a0` 的 `gaps[6].queryCandidates[0]` 中找到了字面量 `补充 该子问题 资料`【事实】，该查询被强制 Web 检索直接使用，Bing 对“补充”返回词典与百科页面。
- 现状：`exploration/gaps.js:44-48` 的注释明确记录了这个缺陷，并新增 `GENERIC_QUERY_TOKENS` + `isUsableQuery` 把“只由泛词组成的查询”标为 `query_unavailable`，不再拿去搜索【事实】。因此该问题在当前代码上应已消失，但**本轮没有对同一查询做真实复测**【未验证】。

### 2.4 案例 D：IBM 官方页面成功获取全文

与 2.2 同一任务同一来源，单列结论：
- 深链可抓：是，29,928 字 `FULL_TEXT`，`contentOrigin=web_fetch`、`textScope=page`【事实】。
- 深链可用作证据：**尚未**，5 条引用全部 `excerpt_mismatch`【事实】。
- 因此“深链发现”是必要条件、不是充分条件；拿到深链之后仍需模型按逐字规则给摘录。

## 3. 搜索结果偏向首页的根因

### 3.1 搜索侧

1. **查询整形引入泛词**：`shapeInitialWebQuery` 把长问句改成「主题 + 官方 文档」【事实】。Bing 对“官方/官网”类词倾向返回站点根域【推断：由案例 A 的 3 条结果全部为首页支持，单案例】。
2. **没有路径深度/页面类型特征**：`bingResults` 只取标题与 URL，不做 `/docs|/api|/release|/blog` 之类的路径打分，也不区分首页与内容页【事实】。
3. **搜索期相关性不看正文**：只用 title/snippet/url，首页标题往往正好包含主题词，因此轻松通过【事实】。

### 3.2 抓取与准入侧

4. **首页处理把所有链接丢掉**：命中首页时，`sourceText` 用 `snippet`（78–127 字）替换正文，并直接返回，**不解析 HTML 里的文档入口**【事实】`executor.js:520-545`。而实测 `https://nodejs.org/` 首页 HTML 含 73 个链接，其中就有 `/docs/latest/api/`、`/en/blog`、`/blog/release/v26.13.1`【事实：本次真实抓取】。
5. **locale 首页漏判**：`/zh-cn` 类路径不被识别为首页，导致导航文本被当作全文进入分析【事实：案例 A 记录 + 代码】。
6. **槽位先到先得**：首页在上游占用配额，下游才判不合格，无法回补【推断，基于 1.4 与真实运行的去向统计】。
7. **重定向落库不一致**：`fetchPublicPage` 返回最终 URL（`url: current.toString()`），但 `sourceText` 用 `source.url` 写缓存与判定首页，深链 302 到首页时会被当成内容页【推断，未实测】。
8. **缓存无 HTML**：即使想“事后补发现”，也只能重抓【事实】。

### 3.3 与 B5 真实运行的交叉印证

B5 最后一轮（`tests/p1-6-b5-tech-node.json`）：3 条 Web 全部是首页（`content_kind_homepage`）、均被判不合格，而配额已被占用；同轮知乎来源被 `rejectedByQuota` 挡掉一部分【事实：结果文件统计】。这与 3.2 的第 4、6 条一致。

## 4. 可复用模块

| 模块 | 能力 | 复用于深链发现的方式 |
| --- | --- | --- |
| `web/fetch.js` `fetchPublicPage` | SSRF 防护、大小/超时/重定向限制、**返回 html**、内容类型白名单 | 直接复用抓首页/目录页/文档索引；`html` 字段就是链接来源（当前被丢弃） |
| `web/fetch.js` `assertPublicUrl` | 每跳公网校验 | 新增链接在抓取前逐个校验（不可绕过） |
| `web/search.js` `bingSearch` | HTML 结果解析 | 新增“定向查询”时复用同一解析器 |
| `web/relevance.js` | 主题相关性分层判定 | 用于给候选链接打分（标题 + URL 路径） |
| `exploration/source-insight.js` | 形态/资格判定 | 深链候选在入库前先判首页/目录，避免再次浪费槽位 |
| `research/source-stats.js` | 统一统计 | 新增 `linkDiscovery` 计数（发现/试抓/采纳/拒绝）而不改既有字段语义 |
| `research/executor.js` `persistSourceContent` | 内容落盘 | 需要扩展保存 `links`（少量、已过滤），否则下次仍要重抓 |

## 5. 推荐的最小实施方案

按“成本低 → 收益直接”排序，**本轮不实现**，仅给方案。

### P0（建议先做）：首页/目录页深链解析，并用它替换占位来源

- 触发：来源被判为首页（含 locale 首页）或 `contentKind ∈ {homepage, navigation}`。
- 动作：用 `fetchPublicPage` 的 `html` 抽取同域 `href`（限制 20 个、跳过外域/锚点/javascript:），按路径关键词（`docs|api|reference|guide|manual|release|changelog|blog|paper|pdf`）与标题相关性打分，取前 1–2 条再抓。
- 结果处理：抓到合格内容则用深链**替换**占位来源（不新增槽位）；抓不到则保留原状并记录 `linkDiscovery.failed`。
- 预期效果【假设】：Node.js 案例可从“3 条首页”变为“1 条 `/docs/latest/api/` 或 `/blog/release/...`”，但**不保证** `verified` 一定上升（案例 D 说明还受模型摘录质量限制）。
- 安全：沿用 `assertPublicUrl`；只抓 1 层，不做递归。

### P1（几乎零成本）：locale 首页识别 + 最终 URL 落库

- `isHomepageUrl` 增加 `/zh-cn`、`/zh`、`/en`、`/en-us`、`/cn` 等纯 locale 段。
- `sourceText` 用 `fetchPublicPage` 返回的最终 URL 更新 `source.url`（并记录 `requestedUrl`），避免“重定向到首页却按深链判定”。

### P2（中等）：Sitemap（严格限额）

- 前置：先取 `robots.txt`，确认允许；`sitemap.xml` 大小受限（`maxBytes`）、只解析 `<loc>`、按主题词过滤、上限 200 条、只抓 1–2 条。
- 实测：`https://nodejs.org/sitemap.xml` 返回 `application/xml`、1,670,003 字节【事实】；`https://www.ibm.com/sitemap.xml` 返回 `WEB_HTTP_ERROR`【事实】——说明 **sitemap 不是通用手段**。
- 风险：大站 sitemap 动辄数 MB，必须限制解析量与抓取量，否则等于无边界抓取（违反本次限制）。

### P3（中等）：官方站内搜索

- 只对**已人工核实存在公开搜索页**的站点生效（白名单），不猜测端点；参数拼装后用现有解析器取结果。
- 本轮**未验证**任何站点的站内搜索端点，因此不给具体 URL【未验证】。

### P4（大）：PDF / 原始资料

- 现状：`fetchPublicPage` 直接拒绝 `application/pdf`【事实】。
- 结论：需要真正的 PDF 文本抽取（新依赖或自研解析），且要处理扫描件无文本层。本轮**不实现**，仅记录能力缺口。

### 方案对比（定性，不含编造数字）

| 方案 | 实现成本 | 来源质量 | 网络依赖 | 访问限制 | 安全风险 | 与现有引擎兼容 | 模型调用成本 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 首页/目录深链解析（P0） | 低 | 高（官方文档页） | 中（+1~2 次抓取） | 低 | 低（沿用 SSRF 防护） | 高（复用 fetch/解析） | 不变（仍每来源一次分析） |
| locale 首页识别（P1） | 很低 | 中（修正误判） | 无 | 无 | 无 | 高 | 不变 |
| Sitemap（P2） | 中 | 高（但需过滤） | 高（大文件） | 中（robots） | 中（需限流） | 中（新增模块） | 略增（更多候选→更多抓取） |
| 官方站内搜索（P3） | 中 | 高 | 中 | 视站点 | 中（端点需核实） | 中 | 同上 |
| PDF（P4） | 大 | 高（论文/公告） | 中 | 低 | 低 | 低（需新解析器与内容类型） | 可能上升（长文本分块） |

## 6. 安全与兼容性风险

1. **SSRF**：新增任何抓取都必须走 `assertPublicUrl`，包括重定向后的每一跳；不能因为“候选来自首页”就跳过校验。
2. **抓取放大**：P0 每次只允许 1 层、最多 2 条候选；必须计入 `maxToolCalls` 与 `maxTaskMs`，否则单任务时长与请求量会成倍上升。
3. **robots 合规**：当前代码库**完全没有** robots 处理【事实】；P2 上线前必须先查 `robots.txt`，不允许绕过。
4. **证据标准**：深链解析只改变“抓到什么”，**不得**改变 `verifyEvidence` 的逐字判定；不得因为“是官方页”就把 `unverified` 提级【与既有纪律一致】。
5. **统计与兼容**：`sourceStats` 已有 15 个固定字段，新增发现计数应加 `linkDiscovery` 子对象，避免改变既有字段语义；历史任务不补算。
6. **缓存演进**：若要保存 `links`，需在 contentStore 增加字段并保持旧记录可读（缺字段即视为无链接），不迁移历史。
7. **首页升级守卫**：已有 `pageKind !== "homepage"` 守卫，深链替换时也要沿用，防止“首页摘要被深链正文覆盖”造成状态混乱。

## 7. 测试方案（待实施时执行）

单元测试（不联网）：
1. 链接抽取：给定首页 HTML 片段，能抽出同域 `docs/api/release` 链接，跳过外域、锚点、`javascript:`。
2. 路径打分：`/docs/latest/api/` 排在 `/about` 前。
3. locale 首页识别：`/zh-cn`、`/en`、`/zh`、`/en-us` 判为首页；`/docs`、`/blog/release/v24` 不判。
4. 重定向：深链 302 到首页时，记录最终 URL 且按首页处理。
5. Sitemap：用固定 XML fixture，验证只取 `<loc>`、过滤主题词、上限 200 条；robots 禁止时不请求。
6. 统计：`linkDiscovery` 计数正确，缺失字段为 `null`。
7. 失败隔离：深链抓取失败不影响原有来源与后续分析。

集成/真实：
8. Mock 工具下跑完整研究，断言“首页被替换为深链且槽位数不变”。
9. 真实 Node.js 24 案例：期望 Web 来源出现 `/docs/` 或 `/blog/release/` 路径；无论结果如何都记录 taskId 与结果。
10. 回归：全后端、`stage37`、`stage35`、`functional`；不得放宽既有断言。

## 8. 未验证事项

1. 【未验证】Bing 对「主题 + 官方 文档」是否**普遍**返回首页——目前只有 Node.js 一个案例的 3 条结果全部为首页。
2. 【未验证】其他站点首页的链接抽取是否能稳定命中文档页（只实测了 nodejs.org）。
3. 【未验证】Sitemap 在目标站点群中的可用率（nodejs.org 可用、ibm.com 不可用，样本仅 2）。
4. 【未验证】站内搜索端点（一个都没核实，报告里不给 URL）。
5. 【未验证】PDF 解析可行性与成本（本轮明确不做）。
6. 【未验证】深链正文能否显著提升 `verified`：IBM 案例有 29,928 字全文但 5/5 `excerpt_mismatch`，说明还受模型摘录约束；需要 P0 上线后实测 2–3 个案例才能判断。
7. 【未验证】“首页占槽→不合格”造成的浪费比例（只有单轮观察，未统计全量任务）。

## 9. 结论

- 深链获取失败的**主要结构原因**不是网络，而是：搜索引擎把“官方”理解为站点 → 返回首页；系统拿到首页后**只取摘要、丢弃 HTML 链接**，且首页在上游先占用配额。
- 现有模块（`fetchPublicPage` 返回 html、`assertPublicUrl`、`relevance`、`source-insight`、`source-stats`）已经足以支撑一个**最小深链解析**，无需新依赖、无需改 Schema、无需改验证标准。
- 建议顺序：**P0 深链解析 + P1 locale 首页/最终 URL 修正** 先行；Sitemap 与站内搜索在 P0 验证有效后再考虑；PDF 另立专项。
- 本轮为只读审计，未改任何业务代码、未改历史任务、未改 KB、未改模型路由、未改验证标准、未重建发布包、未进入阶段四十一。

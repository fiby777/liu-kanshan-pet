# Stage 40 P1.6-C 实施报告：首页深链发现与来源 URL 规范化

- 基线提交：`773e6f2`（阶段40 P1.6-B）
- 本轮范围：**P0（首页同域深链发现）** + **P1（locale 首页识别 + 最终 URL 规范化）**
- 未实施：Sitemap、站内搜索、PDF 解析、第二阶段深链递归
- 测试状态用词：PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED

---

## 1. 实际修改文件

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `agent-core/web/deep-link-discovery.js` | 新增 | 从已抓取的首页 HTML 中提取同域候选深链、规则评分、限流返回 |
| `agent-core/web/fetch.js` | 修改 | HTML 复用缓存（避免重复抓首页）、`finalUrl`、`redirectChain` |
| `agent-core/research/executor.js` | 修改 | 首页分支接入深链采纳、locale 首页识别、最终 URL 迁移与去重 |
| `agent-core/research/source-stats.js` | 修改 | 新增 `link*` 六个统计字段与 `recordLinkDiscovery` |
| `agent-core/research/schema.js` | 修改 | 来源持久化新增 `originalUrl/finalUrl/redirectChain/discovery/homepage` |
| `agent-core/agent/tools.js` | 修改 | `web_fetch` 结果补充 `finalUrl`、`redirectChain`（不改参数契约） |
| `agent-core/test/test-deep-link.js` | 新增 | 30 条用例（深链解析 / locale 首页 / URL 规范化 / 执行器级采纳与去重） |
| `agent-core/package.json` | 修改 | test 串加入 `test/test-deep-link.js` |
| `docs/STAGE40_P1_6_C_IMPLEMENTATION_REPORT.md` | 新增 | 本报告 |
| `agent-core/scripts/p1-6-c-real-check.mjs` | 新增 | 受控真实网络验证脚本（不调模型） |

未改动：模型主备路由、GLM Provider、知乎直答、Context Manager、Token Budget、Stage 38 DAG、KB Schema v2、历史研究任务/证据/引用、既有验证标准。

## 2. 深链发现实现逻辑（P0）

1. **数据来源**：只复用已经抓到的首页 HTML。`fetchPublicPage` 在抓到 `text/html` 时把 HTML 放进进程内缓存（按“请求 URL”和“最终 URL”双键保存，TTL 60s，最多 4 条、单条 ≤1MB）；执行器用 `takeCachedHtml(url)` 取用，**不为发现深链再发一次请求**。
2. **链接提取**：正则只认 `<a ... href="...">`，解析相对 URL、去 hash、去重；跳过 `#`、`javascript:`、`mailto:`、`tel:`、`data:`、`file:`、带用户名密码的 URL；同域判定把 `www.` 与原域视为同一站点，其他子域与跨域只计数（`externalCount`），不返回候选。
3. **候选上限**：默认最多提取 20 条候选（`maxCandidates`），最终返回 ≤2 条（`limit`）。
4. **规则评分**（只看路径与锚文本，不看内容）：
   - 路径：`/docs?/` 30、`/documentation/` 30、`/api` 28、`/releases?/` 26、`/reference/` 24、`/changelog/` 24、`/guides?/` 22、`/tutorials?/` 22、`/manual/` 20、`/blog/` 20、`/whitepaper/` 18、`/learn/` 14、`/news/` 12；路径深度 ≥2 再加 ≤6。
   - 锚文本再 +4–8。
   - 噪声路径（登录/账户/购物车/搜索/标签/分类/关于/定价/下载/分页）扣 20 分并标记 `noisy`，`top` 直接过滤。
5. **采纳流程**（`executor.js` 的 `tryDeepLink`）：
   1. 保留原始首页 URL 与首页快照（`source.homepage`，`SUMMARY_ONLY`）。
   2. 从缓存 HTML 取候选；无 HTML → `html_unavailable`，无候选 → `no_same_site_deep_link`。
   3. 逐条用现有 `web_fetch` 抓取（受 `canCall` / `deadlinePassed` / 工具预算约束，每个首页最多 2 次）。
   4. 抓到的页面必须经过现有 `analyzeSource`（内容形态 + 相关性 + 证据资格）检查；不合格写入 `discovery.rejected[{url,reason}]`。
   5. 合格则把**同一条来源记录**改指向深链（`url=深链`、`originalUrl=首页`、`contentStatus=FULL_TEXT`、`textScope=page`），并记 `discovery.acceptedUrl/reason=deep_link_adopted` 与 warning。
   6. 首页与深链不重复计来源：首页只作为 `homepage` 快照存在，深链是唯一被分析的正文。
6. **不越权**：不执行页面脚本、不递归解析第二层链接、不为深链新增搜索槽位或来源配额。

## 3. locale 首页识别逻辑（P1）

`isHomepageUrl(url)` 重写：

- 路径为 `/` → 首页。
- 单段路径且为 `index.html` / `index.htm` / `default.html` → 首页。
- 单段路径命中语言根（`zh`、`zh-cn`、`zh-hans`、`zh-hant`、`zh-tw`、`zh-hk`、`zh-sg`、`en`、`en-us`、`en-gb`、`en-au`、`en-ca`、`ja`、`ja-jp`、`ko`、`ko-kr`、`de`、`de-de`、`fr`、`fr-fr`、`es`、`es-es`、`pt`、`pt-br`、`ru`、`ru-ru`、`it`、`it-it`、`nl`、`pl`、`tr`）→ 首页（含带尾斜杠）。
- `/en/docs/latest/api/`、`/zh-cn/blog/release/` 等语言目录下的深层页面**保持深链**，不误判。
- 语言码开头的业务路径（如 `/en/news/item-1`）不误判为首页。

## 4. 最终 URL 处理方式（P1）

- `fetchPublicPage` 返回 `finalUrl` 与 `redirectChain`（最多 5 跳），跳转过程逐跳执行现有 SSRF 校验。
- `sourceText` 在解析正文前迁移：`source.originalUrl ||= source.url`、`source.url = finalUrl`、`source.finalUrl`、`source.redirectChain`，并用最终 URL 重算来源类型（`classifySourceType`）与 `pageKind`。
- 后续首页识别、资格判断、内容形态、去重、证据来源追踪全部使用最终 URL；`originalUrl` 始终保留，搜索结果来源不丢失。
- 去重：`addSources` 与 `analyzeOneSource` 同时比较 `url / originalUrl / homepage.url` 及规范化形式（`normalizeSourceUrl`：去 hash、去 `www.`、去尾斜杠、保留查询），同一页面被两个搜索 URL 命中时只分析一次并记 `duplicate_url`。

## 5. URL 安全处理

- 深链候选必须与首页同站（`www.` 等价），跨域链接只计数、不抓取。
- 抓取复用 `fetchPublicPage` 的 `assertPublicUrl`：拒绝 localhost、127.0.0.0/8、私有 IPv4/IPv6、非 HTTP(S)、URL 凭据、非法端口、DNS 解析到内网、重定向到不允许地址、跨域重定向、>2MB 响应、15s 超时。
- 未新增任何绕过路径；未引入依赖。

## 6. 预算与配额控制

- 不新增搜索槽位、不提高 `maxSources`。
- 每个首页最多 2 次深链抓取，抓取计入现有工具调用预算与任务时限。
- 不解析第二层链接、不递归。
- 首页与深链共用同一条来源记录，不额外占配额。
- 统计区分“候选（Candidates）≠ 抓取（Fetched）≠ 采纳（Adopted）”：`linkDiscoveryAttemptCount / linkCandidateCount / linkFetchedCount / linkAcceptedCount / linkRejectedCount / linkFailedCount`；历史任务缺字段保持 `null`，不回写。

## 7. 单元测试结果

`agent-core/test/test-deep-link.js`：**30/30 PASS**（已加入 `npm test`）。

| 组 | 覆盖 | 结果 |
| --- | --- | --- |
| A1–A10 深链解析 | docs/api、release/blog、跨域只计数、重复折叠、`javascript:`、`file:`/`mailto:`、无深链、大量链接、候选上限 20、相对路径 | PASS |
| C1–C10 locale 首页 | `/`、`index.html`、`/zh-cn`(±`/`)、`/en`、`/zh`、locale 下深链、语言码业务路径、多语言根、非法 URL、带查询串、`/docs/` 单段、`www.` | PASS |
| D1–D6 URL 规范化 | 尾斜杠/锚点/大小写、`www` 等价、不同路径不等、查询串保留、非法返回空、locale 尾斜杠等价 | PASS |
| E1–E4 执行器级 | 首页→深链采纳且保留首页快照、无合格深链保持 SUMMARY_ONLY、重定向到 `/zh-cn/` 后 finalUrl/originalUrl/redirectChain/pageKind、两个 URL 重定向同一页面只分析一次 | PASS |

Mock 与真实网络分离：以上 30 条全部是本地 fixture / 确定性 Mock，**不代表真实网络结果**。

## 8. 回归测试结果

| 项目 | 结果 | 日志 |
| --- | --- | --- |
| 全后端 `npm test` | **902/902 PASS**（689 主 + 7 knowledge + 4 knowledge-server + 177 KB + 25 learning/agent） | `tests/backend-p16c-final.log` |
| 浏览器 `stage37` | **8/8 PASS** | `tests/browser/result-stage37-p16c.log` |
| 浏览器 `stage35` | **8/8 PASS** | `tests/browser/result-stage35-p16c.log` |
| 浏览器 `functional` | **28/28 PASS** | `tests/browser/result-functional-p16c.log` |

回归前置：先停掉占用 3210 的真实 Agent Core，再跑浏览器用例。

## 9. 真实网络测试结果

脚本：`agent-core/scripts/p1-6-c-real-check.mjs`（受控真实网络，**不调用模型、不创建研究任务、不写历史任务**），输出 `tests/p1-6-c-real.json`、日志 `tests/p1-6-c-real.log`。

### 9.1 Node.js 官网首页 → 深链（P0 主路径）

| 检查项 | 实测 | 结论 |
| --- | --- | --- |
| 首页抓取 | `https://nodejs.org/` → 最终 `https://nodejs.org/en`，HTML 512,416 字符 | PASS |
| 首页识别 | `isHomepageUrl("https://nodejs.org/en")` = true | PASS |
| HTML 复用 | 首页 HTML 进入缓存，按请求 URL 可命中（`cacheHitAfterPriming=true`） | PASS |
| 同域候选 | 48 条链接，Top2：`/docs/latest/api/`（41 分，docs+anchor）、`/blog/release/v26.13.1`（29 分，release） | PASS |
| 深链抓取 | `/docs/latest/api/` → 3,762 字符；`/blog/release/v26.13.1` → 10,674 字符 | PASS |
| 内容形态 | `official_doc` / `article`（未把导航页当全文） | PASS |
| 证据资格 | 两条均 `eligible=true`（`reason=ok`） | PASS |
| 最终 URL | 深链最终 URL 与请求一致，无隐藏跳转 | PASS |
| 来源配额 | 执行器级用例验证首页+深链只占 1 条来源；本轮真实测试不创建任务，未消耗配额 | PASS（单元级） |

### 9.2 其他真实站点

| 目标 | 实测 | 结论 |
| --- | --- | --- |
| `https://nodejs.org/docs/latest/api/`（直抓） | `official_doc`，3,762 字符，eligible | PASS |
| `https://nodejs.org/en/blog/release/v22.11.0` | 8,554 字符，被判 `navigation`（该页是含大量 commit 链接的发布页）→ 不进入证据 | PARTIAL（见 §10） |
| `https://www.ibm.com/` 首页 | `WEB_HTTP_ERROR 404`（站点拒绝非浏览器直接抓取） | FAIL（站点侧限制，非本模块回归） |
| `https://www.ibm.com/think/topics/artificial-intelligence` | `article`，34,253 字符；在 Node.js 主题下 `relevance=uncertain`（主题不匹配，符合预期） | PASS |
| `https://dictionary.cambridge.org/` | 识别为 `homepage`（11,523 字符），不进入证据 | PASS |
| locale 判定 | `/zh-cn`、`/zh-cn/`、`/en` = true；`/zh-cn/blog/release/`、`/en/news/item-1` = false | PASS |

### 9.3 未做（如实标注）

- **真实研究任务全链路（含模型分析/报告）未跑**：为避免消耗模型额度，本轮只验证“获取与分类”；执行器采纳路径由 E1–E4 的确定性用例覆盖 → NOT TESTED（真实模型链路）。
- PDF 论文深链、sitemap、站内搜索 → NOT TESTED（按本轮范围不做）。

## 10. 尚未解决的问题

1. **发布页被判 navigation**：`/en/blog/release/v22.11.0` 这类“发布说明 + 大量 commit 链接”的页面字面链接密度高，被 `classifyContentKind` 判为 navigation，无法进入证据。这是真实的质量取舍（宁可错拒也不把链接页当正文），本轮不改判定规则，记录为待评估项。
2. **IBM 首页 404**：站点对非浏览器 UA 返回 404，深链发现无从展开；属于外部站点限制，不可通过本模块修复。可在后续评估是否需要更完整的 UA/协商策略（本轮未动，避免触发反爬争议）。
3. **HTML 缓存上限**：最初设为 200,000 字符，实测 Node.js 首页 HTML 为 512,416 字符，导致真实场景下“缓存未命中 → 深链发现拿不到 HTML”。本轮已把上限提到 1,000,000、条目降为 4（最坏约 4MB 内存），真实复测已命中。
4. **深链只处理首页**：非首页（如列表页/分类页）暂不做深链发现，避免递归扩大抓取面。
5. **执行器真实链路未跑模型**：真实任务下“首页→深链→分析→证据”的端到端数据未采集（NOT TESTED），仅单元级验证。

## 11. P0 / P1 分别验收

| 项 | 验收标准 | 结论 |
| --- | --- | --- |
| **P0 首页同域深链发现** | 从已抓取首页 HTML 发现同域深链；不重复抓首页；不新增槽位/配额；经现有抓取+分类+相关性+资格检查；不合格不冒充来源；首页保留非证据状态；安全校验不被绕过；候选/抓取/采纳分开统计 | **PASS**（单元 30/30 + 真实 Node.js 首页→docs/api & release 全部命中并通过资格检查；IBM 首页 404 属站点限制，单列为 FAIL 但不由本模块修复） |
| **P1 locale 首页 + 最终 URL** | `/zh-cn`、`/en`、`/zh` 等识别为首页且不误判深层路径；记录 originalUrl/finalUrl/redirectChain；最终 URL 参与首页判断、资格、内容类型、去重、证据追踪；重定向目标仍过安全校验 | **PASS**（C/D 组 16 条 + E3/E4 执行器级 + 真实 `/zh-cn`、`/en`、`/zh-cn/blog/release/` 判定） |

**整体结论：P0 PASS、P1 PASS**；真实模型端到端链路为 NOT TESTED（按本轮范围不消耗模型额度）。

未重建 0.40 发布包，未进入阶段四十一。
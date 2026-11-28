# 阶段四十 P1.6-B 修改前基准报告

- 日期：2026-11-27
- 版本：0.40.0-dev（未重建发布包）
- 性质：**只读基准**。本报告只记录“现有代码对真实样本的判断结果”，未修改任何业务代码、历史任务、KB Schema、模型路由、DAG 或发布包。

## 1. 复现方式

| 项 | 值 |
| --- | --- |
| 基准脚本 | `agent-core/scripts/p1-6-b-baseline.mjs` |
| 运行命令 | `cd agent-core && node scripts/p1-6-b-baseline.mjs` |
| 输出 | `tests/p1-6-b-baseline.json`（含 160 条样本与 6 组查询判定明细） |
| 语料目录 | `agent-core/.data/research-content/*.json`（160 份真实抓取页面） |
| 读取方式 | 每个 JSON 含 `url/title/content/status/isTruncated/contentRef`；脚本只读，不写回 |
| 相关性算法 | 直接调用当前 `agent-core/web/search.js` 的 `isRelevant` |
| 分词算法 | 脚本内**冻结副本** `queryTokensBaseline`，与 `web/search.js:46-65` 逐行等价（避免 B2 改动后基准漂移） |
| 页面类型标签 | 脚本内 `labelKind()` 依 URL/标题的启发式标签，**仅用于统计误收**，不代表产品分类能力 |
| 来源类型 | 直接调用当前 `exploration/sources.js` 的 `classifySourceType({url, provider:"web"})` |

## 2. 语料概况（160 份）

| 维度 | 分布 |
| --- | --- |
| 正文状态 | `PARTIAL_TEXT` 137 / `FULL_TEXT` 16 / `SUMMARY_ONLY` 7 |
| 人工标签（脚本启发式） | article 135 / homepage 11 / documentation 3 / official_product 3 / tool_directory 3 / paper 3 / dictionary 1 / app_store 1 |
| 产品侧 `classifySourceType` | community 131（全部知乎）/ commercial 3 / official 3 / documentation 2 / **unknown 18** |
| `isHomepageUrl` 命中 | 14 |

`unknown` 的 18 份里包含本阶段的关键样本：

- `https://dictionary.cambridge.org/zhs/词典/补充`（词典）
- `https://www.apple.com.cn/iphone/`（官方产品页；`apple.com` 有规则，`apple.com.cn` 没有）
- `https://www.python.org/`、`https://www.python.org/getit/`（官方站与下载页）
- `https://nodejs.cn/`、`https://node.org.cn/`（镜像站）
- `https://ai-bot.cn/`（工具导航）、`https://www.todesk.com/`、`https://sunlogin.oray.com/`（首页）
- `https://v.qq.com/`、`https://mp.v.qq.com/`（首页）

另一个反向例子：`https://apps.apple.com/cn/app/deepseek-ai-...` 被归类为 **official**（App Store 页面继承了 `apple.com` 规则），但它是应用商店页，不是官方文档——说明“按域名归一类”本身也不可靠。

## 3. 七项已确认问题的代码复核

| # | 审计说法 | 当前代码复核 | 结论 |
| --- | --- | --- | --- |
| 1 | `gaps.js` 生成固定占位查询 | `exploration/gaps.js:229-231`：`coverage.missingQueries` 为空时 `queryCandidates` = `["补充 该子问题 资料"]` | 仍存在 |
| 2 | `executor.js` 把它用于强制 Web 检索 | `research/executor.js:870-871`：`forcedQuery = plan.gaps.map(g=>g.queryCandidates[0]).find(Boolean) || ...` | 仍存在 |
| 3 | `search.js` 用 title+snippet+url 的 OR Token 命中 | `web/search.js:67-75`：`haystack = title+snippet+url`，任一 token `includes` 即 true | 仍存在 |
| 4 | Cambridge 因标题含“补充”通过 | 语料中该页标题为「补充 \| 简体中文-英语翻译——剑桥词典」，在 Q1 下 `matched=["title:补充"]` | 可复现 |
| 5 | 抓取成功且未截断即 FULL_TEXT | `research/executor.js:483-489`：`FULL_TEXT = !truncated`（60k/2MB） | 仍存在 |
| 6 | 来源类型未区分词典/百科 | `exploration/sources.js`：`DOMAIN_RULES` 无词典/百科规则，默认 `unknown`（109 行） | 仍存在 |
| 7 | `sourceStats` 未统计自适应轮次 | `research/executor.js:441` 只在 `executeSearch` 末尾写 `current.sourceStats`；自适应轮次只更新 `record`（`adaptiveRounds`），不回写 `sourceStats` | 仍存在 |

## 4. 现有算法的实际判断结果（6 组查询）

| 查询（均来自 P1.5 真实任务） | 命中/160 | 命中构成 |
| --- | --- | --- |
| Q1 `补充 该子问题 资料`（primary 真实占位查询） | **3** | dictionary 1、article 2 |
| Q2 `Node.js 24 的官方发布说明与性能基准数据` | **4** | documentation 1、article 3 |
| Q3 `iPhone 16 与华为 Mate 70 的官方参数、独立评测与用户体验差异` | **7** | official_product 2、article 5 |
| Q4 `AI Agent 的主要技术架构及其局限性` | **116** | article 106、homepage 2、tool_directory 3、app_store 1、documentation 1、paper 2、official_product 1 |
| Q5 `Python 3.13 free-threading 的性能与兼容性` | **6** | article 4、homepage 1、documentation 1 |
| Q6 `远程办公生产力 工具 对比` | **16** | article 11、homepage 2、tool_directory 3 |

Q4 的 116/160 是最直观的信号：只要标题里有 `AI`，页面就通过——包括应用商店页、工具导航页、平台首页和“AI 科研轨迹”类文章。

## 5. 误收案例（逐条可复核）

| # | 查询 | 页面 | 命中证据 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | Q1 占位查询 | `dictionary.cambridge.org/.../补充` 词典释义页 | `title:补充` | **误收**（P1.5 primary 任务实际发生，质量 38→20 的直接来源） |
| 2 | Q1 占位查询 | 知乎《(内含免费资料)2025-2026 AI Agent 技术演进…》 | `title:资料` | **误收**（泛词命中） |
| 3 | Q2 Node.js | 知乎《Gartner 发布 2027 十大技术趋势…》 | `title:发布` | **误收**（泛词命中，与 Node.js 24 无关） |
| 4 | Q3 手机对比 | 知乎《AI Agent 产品评测与应用图谱》 | `title:评测` | **误收**（与手机参数无关） |
| 5 | Q4 AI Agent | `apps.apple.com` DeepSeek 应用商店页 | `title:ai` | **误收**（产品页，非技术架构资料） |
| 6 | Q4 AI Agent | `ai-bot.cn` 工具导航首页（3 份不同抓取快照） | `title:ai` | **误收**（导航页） |
| 7 | Q4 AI Agent | `ai.baidu.com` 平台首页（2 份） | `title:ai` | **误收**（首页，已降级 SUMMARY_ONLY 但仍算“相关”） |
| 8 | Q5 Python | `python.org` 首页 | `title:python` | **边界**：首页已降为 SUMMARY_ONLY，但主题确实相关，不应算误收，只能算“低价值” |

说明：第 8 条与第 5–7 条的区别是“主题相关 vs 主题无关”。本基准把“主题无关但通过”记为误收，“主题相关但价值低”记为边界，不混在一起统计。

## 6. 误拒情况

- 在本语料 + 这 6 组查询下，**未观察到误拒**（不存在“正文高度相关但标题/URL 无任何 token”的样本）。
- 但这不等于不存在：闸门完全不看正文，且已保存样本没有搜索摘要，所以“标题不含主题词、正文高度相关”的页面**必然被拒**。该场景需要单独构造夹具，当前标记 **NOT TESTED**。

## 7. 基准数值快照（B2/B3 的对照基线）

| 指标 | 基线值 |
| --- | --- |
| Q1 命中数 | 3/160 |
| Q2 命中数 | 4/160 |
| Q3 命中数 | 7/160 |
| Q4 命中数 | 116/160 |
| Q5 命中数 | 6/160 |
| Q6 命中数 | 16/160 |
| Cambridge 词典页在 Q1 下 | 通过（`title:补充`） |
| `classifySourceType` 为 `unknown` 的样本 | 18/160 |
| 词典/百科/应用商店是否单独分类 | 否（词典 unknown、App Store 被归 official） |

## 8. 基线局限（必须与结论一起读）

1. **没有搜索摘要**：已保存页面不含 `snippet`，基准里 `snippet` 一律为空字符串，因此 `isRelevant` 实际只用 title + url。真实搜索时 snippet 参与判定，命中率会更高，误收只会更多。
2. **页面类型标签是启发式**：`article` 占 135 份是因为“没命中任何特殊规则时默认 article”；该标签只用于统计误收，不作为产品能力结论。
3. **知乎 `user_experience` 未生效**：`classifySourceType` 需要 `contentType`（answer/article）才能把知乎细分，已保存页面没有该字段，因此 131 份知乎全部显示 `community`。
4. **单查询、无上下文**：基准用整条研究主题当查询，未模拟“子问题级查询”与多轮查询的组合效应。
5. **同一 URL 的多份快照**（如 `ai-bot.cn` 3 份、`ai.baidu.com` 2 份）在语料中分别计数，不做去重——这是有意保留，用于观察同一页在不同抓取结果下的判定一致性。

## 9. 本阶段结论

1. 审计中的 7 项问题在当前代码里**全部仍可复现**，没有“已被后续修改带走”的情况。
2. 现有闸门的主要失效模式是 **OR 式任意 token 命中 + 泛词（补充/资料/发布/评测/工具）+ 短英文词（ai）**，与“词典页”只是其中一种表现。
3. 基线数字（Q1 3、Q2 4、Q3 7、Q4 116、Q5 6、Q6 16、unknown 18/160）将作为 B2/B3 修改后的对照；修改后必须同时给出“误收下降”与“未新增误拒”的证据，不能只看总命中数变化。
4. 下一小步按计划执行 **B1：修复无效查询生成**，完成后停下等待确认。
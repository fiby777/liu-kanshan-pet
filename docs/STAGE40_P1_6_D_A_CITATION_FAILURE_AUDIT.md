# Stage 40 P1.6-D-A：引用失败与证据逐字验证 只读审计

- 审计时间：2026-11-28
- 代码基线：`773e6f2`（阶段40 P1.6-B 提交）+ 工作区中尚未提交的 P1.6-C 改动（`agent-core/{web/fetch.js,research/executor.js,research/schema.js,research/source-stats.js,agent/tools.js,package.json}` 已修改；`web/deep-link-discovery.js`、`test/test-deep-link.js` 为新增）
- 本轮性质：**只读审计**。未修改任何产品代码、未修改历史研究任务、未改动 KB、未放宽验证标准、未重建发布包
- 数据来源：`agent-core/.data/research-tasks/*.json`（66 个真实任务，50 个含引用校验）、`agent-core/.data/research-content/*.json`（165 份正文缓存）、真实页面抓取（只读，2026-11-28）
- 标记约定：**【FACT】** 有代码或数据直接支持；**【INFERENCE】** 依据证据推断；**【NOT TESTED】** 未验证

---

## 1. 总体引用与证据现状（FACT）

| 指标 | 数值 |
| --- | --- |
| 真实任务总数 | 66 |
| 含引用校验的任务 | 50 |
| 参考文献条目（references） | 186 |
| 其中 verified | 73（`exact_excerpt` 55 + 历史 verified 18） |
| 其中 `excerpt_mismatch` | 25 |
| 其中 `missing_excerpt` | 79 |
| 其中 `content_unavailable` | 3 |
| 其中 `missing_source` | 6 |
| 证据条目（evidence） | 144（verified 58、missing_source 6） |
| 零 verified 的任务 | 29 / 50 |

**【FACT】** 引用失败的主因不是“摘录不存在”，而是“根本没有提供摘录”（79/186，42%）与“提供的不是原文”（25/186，13%）。因正文抓取失败导致的 `content_unavailable` 只有 3 条。

**【FACT】** 报告生成方式直接决定失败模式：
- `local_analysis_fallback`（17 个任务）的 references 摘录**全部**来自 `source.snippet`（见 §7.2）；
- GLM 生成报告（33 个任务）的失败以“模型概述”与“留空”为主。

---

## 2. 25 条 excerpt_mismatch 的逐条原因（FACT）

判定方法（只读、离线）：取 `report.references[]` 中 `verificationReason === "excerpt_mismatch"` 的条目 → 用 `sourceId` 找到 `sources[]` 与 `contentRef` → 读取 `.data/research-content/` 中的实际正文 → 依次测试精确 `includes`、NFKC + 空白折叠、去空白/`®`/`・`/零宽后 `includes`、字符二元组覆盖率 → 结合文本形态（“介绍了…”式概述、“2026年5月7日 ·”式搜索摘要前缀）归类。

| 任务 | 报告来源 | 来源状态 | 摘录长度 | 覆盖率 | 判定 | 摘录开头 |
| --- | --- | --- | --- | --- | --- | --- |
| 1336bf25 | glm | PARTIAL_TEXT | 54 | 0.83 | 改写/压缩 | Node.js 是基于 Chrome V8 引擎的 JavaScript 运行环境， |
| 7c2e6be7 | local | FULL_TEXT | 76 | 0.71 | 改写/压缩 | 在 App Store 下载“杭州深度求索人工智能基础技术研究有限公司”的“Deep |
| a7959155 | glm | PARTIAL_TEXT | 26 | 0.72 | 改写/压缩 | ・安全优先・内置工具链・遵循Web标准・简化依赖管理 |
| a7959155 | glm | FULL_TEXT | 127 | 0.80 | 改写/压缩 | Node.js® is a free, open-source, cross-pla |
| d6ce1f79 | local | FULL_TEXT | 127 | 0.80 | 改写/压缩 | Node.js® is a free, open-source, cross-pla |
| 6fcf2102 | glm | PARTIAL_TEXT | 201 | 1.00 | 仅空白/标记差异 | Node.js是一个基于Chrome V8引擎的JavaScript运行环境，它让j |
| a7959155 | glm | PARTIAL_TEXT | 300 | 1.00 | 仅空白/标记差异 | v4 = Argon（氩） v6 = Boron（硼） v8 = Carbon（碳） |
| 3e52b023 | local | FULL_TEXT | 85 | 0.98 | 近似逐字（有删改） | Python 基础教程 Python 是一种解释型、面向对象、动态数据类型的高级程序 |
| e42b76c4 | glm | PARTIAL_TEXT | 83 | 0.99 | 近似逐字（有删改） | 它的用法是拿去对号入座，当 checklist 使，不是排座次。单 Agent 就是 |
| dde44369 | local | FULL_TEXT | 60 | 0.31 | 来源中不存在 | 腾讯视频官方网站，腾讯视频提供最新热门电视剧、电影、综艺、动漫、纪录片等高清正版视频 |
| dde44369 | local | FULL_TEXT | 60 | 0.15 | 来源中不存在 | 腾讯视频创作平台是面向长中短各类视频创作者开放的内容合作平台，平台围绕入驻、上线、运 |
| 1336bf25 | glm | PARTIAL_TEXT | 42 | 0.67 | 模型概述（非引文） | 介绍了 JS 引擎与宿主运行时的分工，以及 Event Loop 与任务队列的来源。 |
| 1336bf25 | glm | PARTIAL_TEXT | 22 | 0.50 | 模型概述（非引文） | 讨论了模块化的概念和规范，以及模块化的好处。 |
| 1336bf25 | glm | PARTIAL_TEXT | 33 | 0.56 | 模型概述（非引文） | 介绍了模块化发展史，包括 CommonJS 规范和 AMD 规范。 |
| 1336bf25 | glm | PARTIAL_TEXT | 33 | 0.54 | 模型概述（非引文） | 讨论了 CommonJS 规范的优缺点，以及 AMD 规范的特点。 |
| c7309865 | glm | PARTIAL_TEXT | 17 | 0.63 | 模型概述（非引文） | 介绍了智能体的基本能力和应用场景。 |
| c7309865 | glm | PARTIAL_TEXT | 19 | 0.67 | 模型概述（非引文） | 介绍了 AI Agent 的主流架构。 |
| c7309865 | glm | PARTIAL_TEXT | 19 | 0.53 | 模型概述（非引文） | 介绍了 AI Agent 的高效架构。 |
| c7309865 | glm | SUMMARY_ONLY | 13 | 0.60 | 模型概述（非引文） | 介绍了 AI 工具集官网。 |
| c7309865 | glm | FULL_TEXT | 13 | 0.00 | 模型概述（非引文） | 介绍了人工智能的基本概念。 |
| 03ecae6a | local | FULL_TEXT | 78 | 0.86 | 搜索摘要文本 | 2026年5月7日 · Node.js® 是一个免费、开源、跨平台的 JavaScr |
| 03ecae6a | local | FULL_TEXT | 89 | 0.46 | 搜索摘要文本 | 2026年11月1日 · Node.js 是一个基于 Chrome V8 引擎的 J |
| 3e52b023 | local | FULL_TEXT | 127 | 0.89 | 搜索摘要文本 | 2011年7月17日 · Starting with the Python 3.11 |
| 7c2e6be7 | local | FULL_TEXT | 69 | 0.90 | 搜索摘要文本 | 2 天之前 · 无论你是AI领域的初学者还是资深用户，相信这篇文章都能为你提供一些有 |
| dde44369 | local | FULL_TEXT | 66 | 0.27 | 搜索摘要文本 | 2025年5月16日 · 腾讯视频体育频道提供最新体育赛事直播、集锦、回放在线观看， |

### 2.1 分类汇总（FACT）

| 类别 | 条数 | 含义 |
| --- | --- | --- |
| 模型概述（非引文） | 9 | 模型把“对来源的概括”写进 excerpt（如“介绍了 AI Agent 的主流架构。”），不是原文片段 |
| 搜索摘要文本 | 5 | 摘录来自搜索结果 snippet（带 `2026年5月7日 ·` 式日期前缀），不是页面正文 |
| 改写/压缩 | 5 | 与原文高度相似但被合并/压缩/跨语言替换 |
| 仅空白/标记差异 | 2 | 原文确实包含该段，仅空格、换行、`®` 等标记不同 |
| 近似逐字（有删改） | 2 | 覆盖率 0.96+，但删掉了一行或替换了标点/词 |
| 来源中不存在 | 2 | 摘录文本在其绑定来源正文里找不到 |

**【FACT】** 只有 **2/25（8%）** 可归因为“格式规范化缺陷”；其余 23 条是内容层面的问题（模型概述、搜索摘要、改写、错绑来源）。把所有 mismatch 归因于空格或标点是错误的。

### 2.2 两条“仅空白/标记差异”的实证（FACT）

| 任务 | 差异 |
| --- | --- |
| `6fcf2102` | 摘录 `Node.js是一个基于Chrome V8引擎的…`，原文 `Node.js是一个基于 Chrome V8引擎的…`——仅少一个空格 |
| `a7959155` | 摘录 `v4 = Argon（氩） v6 = Boron（硼）…`，原文同一内容以换行分隔（`\n` 被模型替换为空格） |

**【FACT】** `normalizeExcerpt`（`agent-core/research/evidence-verify.js:42-44`）只做 `\r\n → \n` 与首尾 `trim`，随后用严格 `content.includes(normalized)`（`:113`）判断。因此单个空格或换行差异即判 mismatch。

### 2.3 一条“改写”实为跨语言错绑（FACT + INFERENCE）

`d6ce1f79`、`a7959155` 的英文摘录 `Node.js® is a free, open-source…` 绑定的是**中文** `nodejs.org/zh-cn` 页面（正文为中文）。覆盖率 0.8 来自品牌名与专有名词。**【INFERENCE】** 该摘录来自英文首页或搜索摘要，被错误绑定到中文来源。

---

## 3. IBM AI Agent 案例（`research_c7309865e840431a9710ac46`）

### 3.1 任务事实（FACT）

| 项 | 值 |
| --- | --- |
| 耗时 | 685s，`completed/partial` |
| 来源 | 5：知乎 3 条 `PARTIAL_TEXT`（1014/1098/1102 字）；`ai-bot.cn` `SUMMARY_ONLY`（69 字）；`ibm.com` `FULL_TEXT`（29639 字） |
| references | 5，全部 `unverified/excerpt_mismatch` |
| evidence | 3，全部 `missing_source/source_missing` |
| 报告生成 | GLM（`modelInfo.mode=default`） |

### 3.2 5 条 mismatch 的具体原因（FACT）

| # | 绑定来源 | 摘录 | 长度 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | 知乎 `…2108579720824…` | “介绍了智能体的基本能力和应用场景。” | 17 | 模型概述 |
| 2 | 知乎 `…2098454301756…` | “介绍了 AI Agent 的主流架构。” | 19 | 模型概述 |
| 3 | 知乎 `…2101608756702…` | “介绍了 AI Agent 的高效架构。” | 19 | 模型概述 |
| 4 | `ai-bot.cn`（仅摘要 69 字） | “介绍了 AI 工具集官网。” | 13 | 模型概述 |
| 5 | `ibm.com/think/topics/artificial-intelligence`（全文 29639 字） | “介绍了人工智能的基本概念。” | 13 | 模型概述 |

**【FACT】** 5 条摘录都不是原文片段，而是“该来源讲了什么”的一句话描述；覆盖率 0–0.67，且均以“介绍了”开头。**IBM 案例的 mismatch 与标点、空格、Unicode、截断、HTML 清洗全部无关。**

### 3.3 evidence 全部 missing_source 的原因（FACT）

3 条 evidence 的 `supportingSourceIds` 都是字面量 `["single_source"]`——模型把证据分类标签当成来源 ID 写进了数组。校验层在 `sourcesById` 中查不到，判 `source_missing`。

**【FACT】** 全库统计：168 个 evidence 来源引用中 8 个无法解析，除 `single_source` 外还有 `source_id_1`…`source_id_4` 这类占位符。`agent-core/knowledge/research-report.js:73-90` 对 `supporting_source_ids` 只做 `text(id, 120)`，**没有任何“ID 必须存在于 sources”的校验**。

---

## 4. Node.js 文档与 release 页面的分类判断（FACT）

### 4.1 实测数据（真实抓取，2026-11-28）

| 页面 | 标题 | 文本长度 | 前 4000 字内 `https://` 数 | 密度（×40/4000） | 实际判定 |
| --- | --- | --- | --- | --- | --- |
| `/docs/latest/api/` | `Index \| Node.js v26.13.1 Documentation` | 3,762 | 0 | 0.000 | `official_doc`（title+path） |
| `/en/blog/release/v26.13.1` | `Node.js — Node.js 26.13.1 (LTS)` | 10,674 | 0 | 0.000 | `article`（long_body） |
| `/en/blog/release/v22.11.0` | `Node.js — Node.js 22.11.0 (LTS)` | 8,554 | 18 | 0.180 | `navigation`（high_link_density） |

### 4.2 判定依据与缺陷（FACT）

- `official_doc` 判定合理：标题含 `Documentation`、路径含 `/docs/`（`exploration/source-insight.js:126-131`）。
- 两个 release 页面**模板相同、内容同类**，却因“前 4000 字里出现的可见 URL 个数不同”被判成两种形态：v26 的 commit 链接出现在 4000 字之后（0 条），v22 的出现在前 4000 字内（18 条）。
- `linkDensity`（`exploration/source-insight.js:71-76`）的实现是“正文中可见 `https://` 字符串数 × 40 ÷ 文本长度”，且只取 `body.slice(0, 4000)`（`:85`），阈值 `> 0.12`（`:104`）。它**不是**真实链接文本密度：
  1. `htmlToText` 已剥离 `<a>` 标签，导航菜单里的链接不可见，真正“链接多”的导航页可能被判低密度；
  2. 反而“release notes 里列出 commit URL”的正文页会被判高密度；
  3. 判定对“URL 落在前 4000 字还是第 4001 字”敏感，**同一页面只改排版就可能改变分类**。

**【FACT】** `/blog/release/v22.11.0` 被判 `navigation` 属阈值与度量方式缺陷，不是“release 页面本来是导航页”。

**【INFERENCE】** 这类误判会让真实证据页被排除（`content_kind_navigation` → 不可作证据），与 P1.6-B 的目标方向一致但实现达不到。

---

## 5. 逐字验证机制的优缺点

### 5.1 优点（FACT）

1. **严格子串匹配**：`evidence-verify.js:113` 用 `content.includes(excerpt)`，不做模糊匹配，不会把“相近内容”误判为逐字命中。
2. **不升级历史状态**：`unifyReportEvidence` 只写本次校验结论；历史 `verified` 若摘录为空会被降级（P0-1 修复）。
3. **原因可区分**：`missing_source / missing_excerpt / excerpt_mismatch / content_unavailable / url_mismatch` 能区分“找不到来源”“没摘录”“摘录不在原文”“正文不可用”。
4. **证据 ID 稳定**：`canonicalEvidenceId` 由来源集合 + 规范化摘录哈希，跨报告可对齐；复用同来源已验证摘录时仍重新校验（`excerpt_borrowed`）。
5. **来源绑定以 ID 为准**：`verifyEvidence` 只认 `sourceIds`，不因 URL 文本相似而误认来源。

### 5.2 缺点与风险

| # | 问题 | 依据 | 标记 |
| --- | --- | --- | --- |
| 1 | 规范化过窄：只处理 CRLF 与首尾空白 | `evidence-verify.js:42-44` | FACT |
| 2 | 未做 Unicode 归一（NFKC/NFD）、未折叠内部空白与换行、未去零宽（U+200B 等）、未统一全/半角标点 | 同上；缓存中 4/165 份正文含零宽字符 | FACT |
| 3 | 未保留“规范化前后”对照（只记录 `excerpt` 与 `excerptLength`） | `applyRecord` | FACT |
| 4 | 报告层 references **没有**逐字闸门：`sanitizeAnalysisQuotes` 只作用于分析阶段（`executor.js:918`），报告只在事后标记，不合法摘录仍留在报告里 | `executor.js:804/918`、`evidence-verify.js:275` | FACT |
| 5 | evidence 层没有 URL 一致性检查（`url_mismatch` 只在 references 分支出现） | `evidence-verify.js:255-274` 对比 evidence 循环 `:188-214` | FACT |
| 6 | 来源 ID 不校验白名单，占位符会原样落库 | `research-report.js:73-90` | FACT |
| 7 | 深链采纳后 `source.id` 仍是首页、`source.url` 是深链 | `executor.js:610-640` | FACT |
| 8 | 因此引用/证据的 `sourceId` 是首页标识，而报告与 UI 展示的链接是深链，二者不再一致 | 同上 | INFERENCE |
| 9 | 只判“是否包含”，未校验摘录是否覆盖足够上下文（13 字短语偶然出现也会 verified） | `evidence-verify.js:113` | INFERENCE |

---

## 6. 格式规范化缺陷（结论）

**【FACT】** 存在，但影响面很小：25 条 mismatch 中只有 2 条（8%）是纯空白/标记差异。

- `6fcf2102`：单空格差异（`基于 Chrome` vs `基于Chrome`）；
- `a7959155`：换行被替换为空格（300 字摘录）；
- 潜在但本轮未触发：`®`/`™` 等符号、零宽字符（缓存中 4 份知乎正文含 U+200B）、全/半角引号括号、HTML 实体残留、不间断空格（U+00A0）。

**【INFERENCE】** 若把规范化扩到 NFKC + 空白折叠 + 零宽清理，预计多救回 2–4 条（8–16%），但**不能**解决剩下 80% 的内容层问题。

---

## 7. Prompt 与生成链路的设计缺陷（FACT）

### 7.1 报告 Prompt 有要求，但没有约束力

`agent-core/knowledge/research-report.js:198` 已写明：

> references 的 excerpt 必须是原文逐字片段；无法提供就留空字符串，禁止用“...”或省略号占位。

`:170-178` 的 `quotablePassages` 会把“已验证且有摘录”的证据整理成白名单交给模型。但：

- 【FACT】白名单为空时（IBM 案例 3 条 evidence 全部 `missing_source`），模型没有任何可复制片段，仍编出 5 条概述；
- 【FACT】报告输出没有 schema 级校验（长度下限、是否来自白名单、禁止“介绍了…”式句式）；
- 【FACT】模型违反要求后，系统只把状态标成 `unverified/excerpt_mismatch`，**摘录文本仍保留**（`applyRecord` 写回 `excerpt`），前端会显示这段“看起来像引用”的文本，仅附“未验证”标记。

### 7.2 本地兜底报告的摘录来自搜索摘要（FACT）

`agent-core/research/executor.js:1489 / 1512 / 1604` 三处：

```js
excerpt: String(source.snippet || "").slice(0, 300)
```

**【FACT】** 逐任务验证：17 个 `local_analysis_fallback` 任务中，所有非空 references 摘录都逐字等于 `source.snippet.slice(0,300)`（15/15 任务满足 `snipEqEx == withEx`），其 `verified` 数量与该摘录是否恰好出现在正文中**完全一致**（`cb52d4e9` 6/6、`3e52b023` 1/3、`dde44369` 3/6 等）。

**【FACT】** 搜索摘要（Bing/DDG 描述）常带 `2026年5月7日 · ` 前缀或来自不同段落，因此“摘要冒充原文”在本地兜底路径上是**结构性**问题。

**【INFERENCE】** 这是 `verified` 比例被压低的主要机制之一。

### 7.3 分析阶段有闸门，报告阶段没有（FACT）

- 分析阶段：`sanitizeAnalysisQuotes`（`executor.js:804-880`）按 `body.includes(quote)` 丢弃非逐字论据/摘录，并记录 `verbatimCheck`；
- 报告阶段：`executeReport`（`executor.js:1446` 附近）只调用 `unifyReportEvidence` 做验证与标记，没有等价闸门。

**【INFERENCE】** “逐字约束”目前只覆盖半个链路：分析阶段强制，报告阶段只事后检查。

---

## 8. 来源绑定缺陷（FACT）

1. **占位符 ID 入库**：168 个 evidence 来源引用里 8 个无法解析（`single_source`、`source_id_1..4`）。
2. **跨语言错绑**：`d6ce1f79`/`a7959155` 的英文摘录绑到中文页面，覆盖率 0.8 来自品牌名与专有名词。
3. **深链采纳后的 ID/URL 分叉**：`executor.js:610-640` 把 `source.url` 改成深链、`originalUrl` 保留首页，但 `source.id`（web 来源 ID 即原 URL 字符串）未更新；证据 `sourceId` 仍是首页标识，报告/UI 展示的是深链。
4. **references 的 `url` 与 `source.url` 不一致才判 `url_mismatch`**，且只在缓存索引未命中时触发（`evidence-verify.js:264-274`）；evidence 层完全没有这层检查。

---

## 9. P1.6-C 是否真正改善了证据获取

**【FACT】** 改善了“来源获取”，未验证“引用生成”：

| 项 | 证据 |
| --- | --- |
| 首页可产出真文档 | 真实抓取 `nodejs.org/`（最终 `/en`，HTML 512,416 字符）→ 深链 `/docs/latest/api/`（3,762 字，`official_doc`，eligible）与 `/blog/release/v26.13.1`（10,674 字，`article`，eligible） |
| 首页不再冒充全文 | 首页快照保留 `SUMMARY_ONLY` + `textScope=homepage`；深链采纳后同一条来源改指向正文，不新增配额 |
| 抓取失败可解释 | IBM 首页 404（站点限制） |
| 引用层是否提升 | **NOT TESTED**：P1.6-C 之后没有新的真实研究任务；仓库最新任务完成于 `2026-11-27 18:15`，早于 C 的实现 |

**【INFERENCE】** 深链只提高“有全文可引”的概率；若模型仍写概述或抄搜索摘要，`verified` 不会自动提升。C 解决“有没有正文”，D 解决“引文是不是原文”，是**两个独立瓶颈**。

---

## 10. 当前证据验证的主要瓶颈与建议

### 10.1 瓶颈排序

1. **报告层没有逐字闸门**（25 条 mismatch 中至少 11 条直接由此产生：9 条模型概述 + 2 条近似删改）。
2. **本地兜底报告用搜索摘要当摘录**（5 条已确认，17 个兜底任务系统性存在）。
3. **来源 ID 无白名单**（8 个占位符 ID；IBM 3 条 evidence 全部 source_missing）。
4. **规范化过窄**（2 条已确认 whitespace-only；另有零宽、全半角等潜在）。
5. **内容形态判定的 linkDensity 失真**（同模板 release 页被判两种形态）。

### 10.2 建议修复项

| 优先级 | 建议 | 预期影响 | 风险 |
| --- | --- | --- | --- |
| P0 | 报告层加逐字闸门：判为 `excerpt_mismatch` 时把原摘录移到 `excerptRaw`、`excerpt` 置空，状态保留；UI 显示“非原文摘录（已隐藏）” | 消除“摘要冒充原文”的展示风险 | 需改 UI/报告渲染；不影响历史数据 |
| P0 | 本地兜底报告不再用 `source.snippet` 当 excerpt：先在正文定位 snippet（命中取正文片段），否则留空 | 兜底任务 mismatch 转为更诚实的 missing_excerpt，可救回少量命中 | 语言不一致时仍会 miss |
| P1 | `normalizeExcerpt` 扩展：NFKC、内部空白折叠、去零宽（U+200B/200C/200D/FEFF）、`®`/`™` 可选、全半角标点统一，并记录 `excerptNormalized` 与 `normalizationVersion` | 多救 2–4 条（8–16%），不放松标准 | 会改变 `canonicalEvidenceId`，需回归 |
| P1 | evidence 来源 ID 白名单校验：不在 `sources` 内则丢弃并记 `source_id_invalid` | 占位符不再假绑定 | evidence 可能变 missing_source（更诚实） |
| P2 | `linkDensity` 改为真实链接度量（`<a>` 文本占比或复用 `deep-link-discovery`），release/changelog 路径优先判 `article`，改用全页而非前 4000 字 | 修正同模板页面分类不一致 | 需重新校准 160 份真实页面 |
| P2 | 深链采纳时增加 `deepLinkUrl` 字段（保持 `id` 稳定），报告/UI 展示 `url`，evidence 记录 `sourceUrlSnapshot` | 消除 ID/URL 分叉 | 需迁移 `normalizeSourceItem` |
| P3 | 报告 prompt 增加“白名单为空则 excerpt 必须为空”的硬性指令 + schema 校验（20–300 字、禁止“介绍了/讨论了”开头） | 从源头减少概述式摘录 | 需 schema 与回归 |
| P3 | 历史任务只读重算工具（输出对比，不回写） | 评估修复收益 | 无 |

### 10.3 明确不建议

- 不用模糊匹配/相似度把 `excerpt_mismatch` 改成 `verified`；
- 不把搜索摘要（snippet）当原文；
- 不为提高 verified 率放宽长度或包含判定。

---

## 附：本轮使用的只读检查（可复现）

```text
1) 遍历 .data/research-tasks/*.json，统计 references/evidence 状态分布
2) 对每条 excerpt_mismatch：按 sourceId 找 contentRef，读 .data/research-content/<ref>.json 的 content
   计算 精确 contains / NFKC+空白折叠 / 去空白与标记 / 二元组覆盖率
3) 对 local_analysis_fallback 任务：比对 ref.excerpt 与 source.snippet.slice(0,300)
4) 真实抓取 nodejs.org 三类页面，计算 classifyContentKind 的信号与链接密度
```

本报告未修改任何产品代码或历史数据。
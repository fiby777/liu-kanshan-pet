# 阶段四十 P1.5 真实研究质量专项：最终报告

> 版本基线：0.40.0-dev（未重建发布包）
> 范围：阶段四十 P1.5 的 A（Web 一手来源）、A-2（三项补充修复）、B（论据/证据覆盖）、C（自适应正向收益）四个部分
> 纪律：不改 KB Schema v2、不改历史任务文件、不改模型路由、未放宽任何验证标准、未伪造来源/正文/论据/证据

## 1. 结论摘要

| 部分 | 目标 | 结果 | 说明 |
| --- | --- | --- | --- |
| A | Web 一手来源稳定进入 Pipeline | **PARTIAL** | 结构性缺陷已修（配额、顺序、参数名、可观测性）；三主题真实验证 Web 均进入，但只有产品主题拿到一手官方全文 |
| A-2 | 检索整形 / 轮次槽位 / 首页识别 | **PASS** | 三处均已生效，并顺带修掉三处真实检索缺陷（两字母词、抓取类型、错误掩盖）；`tech8` 真实拿到 `ibm.com` official FULL_TEXT 29928 字 |
| B | 论据与可验证证据覆盖 | **PARTIAL** | 引用可复用同来源已验证摘录（重放 verified 0→3），报告 prompt 增加逐字条目；但知乎来源仍只有摘要，真实 verified 比例受来源质量限制 |
| C | 自适应正向提升 | **PARTIAL** | 六条判据与 `source_quota_exhausted` 已真实生效；三类真实任务均 `positive:false`，**正向样本仍未出现** |

一句话：**“如实记录”已经建立，“质量提升”只在一部分真实链路上被证明**（一手来源进入、引用可验证摘录借用），而“自适应带来提升”还没有真实证据。

## 2. 真实运行清单

| 编号 | 任务 | 主题 | 用时 | 来源 | 关键结果 |
| --- | --- | --- | --- | --- | --- |
| tech | `research_a8283b22d6a14c249fdbf791` | AI Agent 架构与局限 | 461s | 4 知乎 + 1 Web（`ai-bot.cn` FULL 29998） | 引用 0 verified，V3 52 low |
| debate | `research_56e86ee361324ca0a3827186` | AI 与工作机会 | 632s | 4 知乎 + 1 Web（`ai.baidu.com` FULL 10713） | 引用 0 verified，V3 56 moderate |
| product | `research_dcf23dabe41c47ac9a969de5` | iPhone 16 vs Mate 70 | 406s | 3 Web（含 `apple.com` official FULL 29999）+ 1 知乎 | V3 64 moderate |
| product2 | `research_3a2007c179db4f0db1704ca9` | 同上（A-2 后） | 321s | 3 Web（`apple.com/iphone/` official FULL 29999）+ 1 知乎 | V3 66 moderate |
| tech3 | `research_6011e55009f44fb88eb1c2b4` | AI Agent 架构 | 491s | 3 知乎 + 1 Web（`ai.baidu.com` 首页，SUMMARY_ONLY 62） | 首页识别生效 |
| tech5 | `research_9bcf8aebfd5f43328a7c3b35` | AI Agent 架构 | 427s | Web 4/4 `fetch failed` | 暴露检索缺陷 |
| tech6 | `research_10ff5f727952461daf95a2ee` | AI Agent 架构 | 306s | Web 4/4 `fetch failed` | 暴露检索缺陷 |
| tech7 | `research_b3109ebac7624ceb86db0e9c` | AI Agent 架构 | 506s | Web 4/4 `fetch failed` | 暴露检索缺陷 |
| **tech8** | `research_c7309865e840431a9710ac46` | AI Agent 架构 | 687s | 3 知乎 + 2 Web（`ibm.com` official **FULL 29928**） | `searchTotal 6 / added 5 / webFailed 0` |
| primary | `research_959711b8673d43b6b5177232` | Node.js 24 官方说明 | 185s | 5 Web（`nodejs.org/zh-cn` documentation FULL 3474；含无关词典页 FULL 20438） | `marginal_benefit_low`，质量 38→20 |
| counter | `research_6a1796d2bdad4fc3a5f4f542` | 远程办公生产力 | 316s | 3 知乎 + 2 Web（两款远程桌面产品首页摘要） | **`source_quota_exhausted`** |
| no-new-value | `research_3e52b02388a949df9ace6f7c` | Python 3.13 free-threading | 150s | 3 Web（`python.org` 首页 123；`/getit/` FULL 27928） | **`source_quota_exhausted`** |
| 重放 | `research_aa792b9471b04bd9b4375fc5` | 只读重放 | — | 6 知乎摘要 | 引用 verified **0→3**、missing_excerpt 6→3、借用 3 条、文件未改写 |

## 3. 结构性缺陷与修复

### 3.1 A：Web 来源进不来（已修）

| 缺陷 | 位置 | 修复 |
| --- | --- | --- |
| 单一全局来源上限，知乎先占满 | `agent-core/research/executor.js:142` | `reserveWebSlots()` 为自适应任务预留 Web 槽位（A-2 后为 `min(2, max(1, floor(limit/2)))`） |
| 满额静默丢弃，无法区分“没搜到/没位置” | `executor.js:143` | `rejectedByQuota` 计数 + `sourceStats`/`searchAttempts` 落盘 |
| 全局一次性判断是否搜过 Web | `executor.js:286` | 改成本步骤判断 + 轮次内强制 Web 补救 |
| `count` 参数名错误 | `executor.js:665` | 改为 `limit` |
| 初始只搜知乎 | `executor.js:278-283` | Web 优先/混合顺序 + 回退 |

### 3.2 A-2：三项补充修复（已生效）

1. **轮次预留**：limit 5/6 时知乎最多 3/4 条，保证轮次有 Web 空间。
2. **初始 Web 检索整形**：超过 24 字的整句不再直接进搜索引擎，改为“主题 + 官方 文档”（学术主题用“论文 原文”）。
3. **首页识别**：指向站点首页的 Web 来源按摘要处理（`pageKind="homepage"`、`SUMMARY_ONLY`、`textScope="homepage"`），不再把 1 万字的导航当全文证据；并阻止后续升级覆盖。

### 3.3 A-2 期间发现并修复的检索缺陷

| 缺陷 | 影响 | 修复 |
| --- | --- | --- |
| `queryTokens` 丢弃两字母词（`AI`/`ML`/`UI`） | Bing 9 条结果全判“不相关”→ `WEB_NO_RELEVANT` → DDG 超时 → 对外只剩 `fetch failed` | 正则改为 `{1,}`，新增回归测试 |
| `fetchPublicPage` 只接受 `text/html` | XML/RSS 类官方源直接失败 | 允许 `application/xml`、`text/xml`、`application/rss+xml`，并支持自定义 UA |
| provider 失败原因被上层吞掉 | 排查成本高 | `LKS_SEARCH_DEBUG=1` 输出 provider + code + message，对外语义不变 |

> 曾经尝试 Bing RSS 端点（`format=rss`）失败——在 `redirect:"manual"` 下 302 回 HTML 且挂起，已回退，未保留死代码。

### 3.4 B：引用与证据可验证

- 报告 prompt 增加“可逐字引用的原文片段”（≤12 条，仅 `verified`，格式 `[evidenceId] 来源 sourceId｜摘录`），无可用时明确要求 excerpt 留空。
- 引用摘录为空且**同来源**有已验证摘录时复用，标 `excerptOrigin:"verified_evidence"`，仍走逐字校验；不跨来源、不无依据补写。
- 测试语义同步收紧：没有同来源已验证摘录时仍为 `missing_excerpt`。

### 3.5 C：自适应正向收益

- 新增 `judgePositiveEffect()`：六条判据（有搜索、有新来源或证据、增量明确、缺口消解、来源质量未下降、非重复）→ `{positive, unmet}`。
- 新增停止原因 `source_quota_exhausted`：有相关结果但被来源上限拦下时，不再误报“新搜索无价值”。
- UI 轮次行显示“增量：正向/未满足 …”与配额阻断。

## 4. 测试与回归

| 项 | 结果 | 日志 |
| --- | --- | --- |
| 全后端 | **817/817 PASS** | `tests/backend-c.log` |
| `stage37` 工作台 | 8/8 PASS | `tests/browser/results-stage37.json` |
| `stage35` 知识空间 | 8/8 PASS | `tests/browser/results-stage35.json` |
| 新增单测 | `test-source-acquisition` 17/17、`test-web-search-relevance` 5/5、`test-evidence-coverage` 12/12、`test-adaptive-effect` 8/8、`test-evidence-verify` 17/17 | 各文件 |

全后端分组：573 主 + 7 knowledge + 4 knowledge-server + 177 KB + 25 learning/agent + 8 adaptive-effect = 817。

## 5. 尚未解决的问题（如实列出）

1. **中文检索相关性闸门仍偏松**：`primary` 任务把 `dictionary.cambridge.org` 的 20438 字页面当作 FULL_TEXT 收下，质量因此从 38 掉到 20。闸门只做关键词重叠判断，无法识别“词对但主题无关”。
2. **知乎侧无效搜索偏多**：`primary`/`no-new-value` 各 14 次知乎搜索、0 命中，`rejectedByQuota` 42，说明补充查询策略在低相关主题上消耗预算。
3. **缺口查询模板化**：部分轮次查询是“补充 该子问题 资料”，仍不够具体。
4. **一手来源成功率仍低**：13 个真实任务中只有 4 次拿到 official/documentation 全文（`product`、`product2`、`tech8`，以及 `primary` 的 `nodejs.org/zh-cn` documentation FULL 3474），另有 1 次只读重放不计入分母。
5. **自适应正向样本缺失**：三类缺口任务全部 `positive:false`，质量未提升；`primary` 甚至下降。
6. **token 成本不可得**：GLM 返回未提供 usage，成本只记录耗时与调用次数。
7. **`report.quality` V2 与 `task.quality` 口径差异**（`citationRate` 0 vs 17）未修，属质量体系范围。

## 6. NOT TESTED

- 真实 Bing 不稳定（`fetch failed`）下的自动重试/降级策略专项。
- 一手来源成功率的大样本统计（当前仅 13 个真实任务 + 1 次只读重放）。
- 新 `executeSearch` 顺序下取消/预算/超时的真实回归（仅单测覆盖暂停语义）。
- 大图谱、移动端布局、历史任务批量重算（按要求不做）。
- 真实页面点击“计算跨报告关联”与 `near` 合并效果（P1-5 遗留）。

## 7. 文件变更

**后端**

- `agent-core/research/executor.js`：配额预留、Web 优先/回退、检索整形、首页识别、`searchAttempts`/`sourceStats`、`effect`/`quotaBlocked`。
- `agent-core/research/schema.js`：`searchAttempts`/`sourceStats` 规范化。
- `agent-core/research/evidence-verify.js`：借用同来源已验证摘录（`excerptOrigin`）。
- `agent-core/research/evidence-coverage.js`：新增 10 指标与对比。
- `agent-core/knowledge/research-report.js`：报告 prompt 增加逐字片段段。
- `agent-core/exploration/adaptive.js`：`source_quota_exhausted`、`quotaBlocked`、`judgePositiveEffect`。
- `agent-core/exploration/gaps.js`：`cutAtBoundary`、`topicOf` 导出、缺口去重与上限。
- `agent-core/web/search.js`：两字母词、相关性闸门、`WEB_NO_RELEVANT`、调试日志。
- `agent-core/web/fetch.js`：XML/RSS 与 UA。
- `agent-core/package.json`：注册 `test-source-acquisition`、`test-evidence-coverage`、`test-adaptive-effect`。

**前端**

- `js/knowledge-workspace.js`：停止原因、缺口置信度/依据、轮次增量判定与配额阻断。

**测试**

- `agent-core/test/test-source-acquisition.js`、`test-web-search-relevance.js`、`test-evidence-coverage.js`、`test-adaptive-effect.js`、`test-evidence-verify.js`、`test-p0-research-timeout.js`。
- `tests/browser/mock-agent-core.js`、`tests/browser/stage37.js`。

**文档**

- `docs/STAGE40_P1_5_AUDIT_REPORT.md`、`STAGE40_P1_5_IMPLEMENTATION_PLAN.md`、`STAGE40_P1_5_QUALITY_TEST_REPORT.md`、本文件。

## 8. 建议的下一步（不自动执行）

1. 相关性闸门升级：标题/摘要与主题的**实体或短语**匹配，而不是词重叠；对“词典/百科/首页”类低信息页降低权重。
2. 知乎补搜前先判断“该子问题是否已有覆盖”，减少 14 次 0 命中的空转。
3. 缺口查询模板从“补充 该子问题 资料”改为按缺口类型给具体检索式（一手/反方/价格）。
4. 自适应“正向收益”需要一次可控样本：先固定高质量一手来源，再观察轮次是否只补缺口、不降质量。
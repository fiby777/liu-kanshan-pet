# Stage 40 P1.6-E-A：深链来源身份一致性与证据链完整性只读审计

- 审计日期：2026-11-28
- 审计性质：**只读**。本轮未修改任何产品代码、历史任务文件、知识库数据、模型路由、Context Manager 或 Stage 38 DAG。
- 审计对象：来源身份（sourceId / source.url / originalUrl / finalUrl / deepLinkUrl）、证据身份（evidenceId / canonicalEvidenceId）、知识库节点身份（source / evidence 节点）、跨报告关联身份。
- 基线：HEAD `773e6f2`（阶段40 P1.6-B），工作区包含 P1.6-C 与 P1.6-D-B 的**未提交**改动。
- 标记约定：**FACT** = 有代码或真实数据直接支持；**INFERENCE** = 由证据推断、未直接验证；**NOT TESTED** = 本轮未验证。

---

## 1. Git 与工作区状态

| 项目 | 结果 |
| --- | --- |
| 当前分支 | `main` |
| HEAD | `773e6f2 阶段40 P1.6-B中文相关性闸门与搜索准入修复` |
| 最近提交 | `773e6f2` → `0ad4746` → `b63e3a6` → `6ca5494` → `3987934` |
| 未提交改动 | P1.6-C 与 P1.6-D-B 的产品代码、测试、脚本、文档；另有 `tests/browser/` 下的截图与 `results-*.json` 被浏览器回归重写（非本轮造成） |
| 本轮新增 | 仅本审计文档与两个只读脚本（`agent-core/scripts/p1-6-e-a-identity.mjs`、输出 `tests/p1-6-e-a-identity.json`） |

**FACT**：未执行 `reset` / `checkout` / `clean`，P1.6-C 与 P1.6-D-B 的未提交修改完整保留。
**FACT**：`git status` 中 `agent-core/{agent/tools.js,knowledge/research-report.js,package.json,research/evidence-verify.js,research/executor.js,research/schema.js,research/source-stats.js,web/fetch.js}`、`js/knowledge-workspace.js` 为修改；`agent-core/{web/deep-link-discovery.js,test/test-deep-link.js,test/test-citation-gate.js}` 等为新增。
**推断**：截图与 `results-*.json` 的改动来自回归脚本运行时写入，与身份逻辑无关（**INFERENCE**）。

---

## 2. 当前身份生成规则

### 2.1 source.id

`agent-core/research/executor.js:363`（`addSources` 内）：

```js
id: String(item.id || contentHash || url),
```

- `item.id`：来源适配器给出的 ID。**FACT**：`agent-core/web/search.js:46-63` 的 Bing 结果只构造 `{title,url,snippet}`，没有 `id`；`duckResults` 同样只有 `title/url/snippet`（`web/search.js:65-88`）。
- `contentHash`：`agent-core/research/executor.js:329` 取 `item.contentHash || persisted.contentHash`；`agent-core/research/content-store.js:17`：

```js
sha256(`${url || ""}\n${title || ""}\n${content || ""}`)
```

因此 `contentHash` 是“写入正文那一刻的 URL + 标题 + 正文”的哈希，**含 URL**。
- `url`：搜索返回的原始 URL（此时尚未重定向解析、尚未深链采纳）。

**FACT（真实数据）**：67 个真实任务共 411 条来源记录：

| 形态 | 数量 | 说明 |
| --- | --- | --- |
| 64 位十六进制哈希（contentHash） | 194 | 知乎来源为主（加入来源时已有正文） |
| URL 字符串 | 84 | Web 来源为主（加入来源时只有标题/摘要，未落正文 → `contentHash` 为空） |
| 空字符串 | 133 | 4 个早期任务（来源写入时没有 id，`normalizeSourceItem` 允许空 `id`） |

**结论**：`source.id` 目前是**异构身份**——同一字段在不同 provider、不同时期分别代表“内容哈希”“URL”“空值”。
**FACT**：`contentHash` 包含 URL，所以“同一篇文章被不同 URL 收录”会得到不同 `source.id`；同时“同一 URL 正文变化”也会得到不同 `source.id`。
**FACT**：Web 来源的 `source.id` 等于当时的搜索 URL，正文后来抓取成功也不会改变它（`addSources` 之外没有对已有来源重写 `id` 的代码）。

### 2.2 source.url / originalUrl / finalUrl

- `source.url`：当前参与抓取与展示的 URL；重定向后会被改写成最终 URL（`executor.js:732`），深链采纳后会被改写成深链（`executor.js:678`）。
- `source.originalUrl`：首次被改写时保存的原值——`executor.js:676`（深链采纳：记为首页 URL）、`executor.js:731`（重定向改写：记为改写前的 `source.url`）。
- `source.finalUrl`：重定向后的最终 URL（`executor.js:679`、`733`），由 `web_fetch` 工具透传（`agent/tools.js` 的 `web_fetch` 返回 `finalUrl`、`redirectChain`）。
- `source.homepage`：仅深链采纳时写入的首页快照 `{url,contentStatus:"SUMMARY_ONLY",textScope:"homepage",contentRef,contentLength}`（`executor.js:748-756`）。
- `source.discovery`：深链发现记录，含 `homepageUrl/candidateCount/fetchedCount/acceptedUrl/reason/rejected`。

**FACT**：`agent-core/research/schema.js:224-228` 持久化 `originalUrl/finalUrl/redirectChain(≤5)/discovery/homepage`，白名单长度分别 500/500/5 条。
**FACT**：代码中没有 `deepLinkUrl` 字段——深链地址只存在于 `source.url` 与 `source.discovery.acceptedUrl`。

### 2.3 evidenceId / canonicalEvidenceId

`agent-core/research/evidence-verify.js:84-91`：

```js
export function canonicalEvidenceId({ sourceIds = [], excerpt = "", claim = "" } = {}) {
  const ids = uniqueIds(sourceIds).sort();
  const normalized = normalizeExcerpt(excerpt);
  const payload = normalized ? `${ids.join("|")}\u0000${normalized}` : `${ids.join("|")}\u0000claim:${text(claim, 1500)}`;
  return `ev_${createHash("sha256").update(payload).digest("hex").slice(0, 16)}`;
}
```

- 依赖：**排序后的 sourceIds** + **excerpt 或 claim**。
- `normalizeExcerpt`（`evidence-verify.js:52-54`）只做 `CRLF → LF` 与 `trim`；D-B 新增的 `normalizeForCompare`（NFKC/零宽/空白折叠）**没有**用于 ID 生成。
- **不**依赖：URL、标题、来源 provider、任务 ID。

**FACT（实测）**：同一段文字的不同 Unicode 表示会产生不同 `canonicalEvidenceId`：

| 变体 | evidenceId |
| --- | --- |
| `Node.js 是一个开源的 JavaScript 运行时` | `ev_1947a002a1f05753` |
| 同上，把第一个空格换成全角空格 | `ev_e22b56e3f688b7b1` |
| 同上，在“是”后插入 U+200B | `ev_c9c8e04c5d03733e` |
| `① 版本说明` vs `1 版本说明`（NFKC 等价） | `ev_26726a65bf34c54c` vs `ev_4231e5ceabe14483` |

（内部多空格未单独验证，**NOT TESTED**：`normalizeExcerpt` 只 trim，理论上内部空白差异会产生不同 ID。）

**FACT**：因 `sourceIds` 参与哈希，`source.id` 的异构性直接传导到 `evidenceId`——Web 来源下 evidenceId 实际绑定了“搜索 URL”，知乎来源下绑定了“内容哈希”。

---

## 3. 完整身份流（从搜索到知识库）

```text
搜索结果 item.url
  │  addSources()                      executor.js:296
  ├─ contentHash = sha256(url\ntitle\ncontent)   content-store.js:17（仅当此刻已有正文）
  └─ source.id = item.id || contentHash || url    executor.js:363
       source.url = item.url（搜索 URL）
  │  web_fetch（延迟抓取）
  ├─ finalUrl / redirectChain
  ├─ source.originalUrl ||= 旧 url；source.url = finalUrl    executor.js:731-733
  └─ 若 finalUrl 是首页 → source.homepage 快照、contentStatus=SUMMARY_ONLY
  │  深链发现（仅 homepage）
  ├─ discoverDeepLinks(html, baseUrl) → 候选
  ├─ 逐条抓取 + analyzeSource() 资格检查
  └─ 采纳：source.url = 深链；source.originalUrl = 首页；source.discovery.acceptedUrl = 深链    executor.js:676-701
       ⚠ source.id 不变（仍是首页 URL 或首页内容哈希）
  │  分析阶段
  ├─ viewpoint.evidenceIds ← classifySourceType/evidence 环节产生的本地 id
  └─ report.evidence[].supportingSourceIds = [source.id]（模型输出，经白名单过滤）
  │  unifyReportEvidence()             evidence-verify.js
  ├─ evidenceId = canonicalEvidenceId({sourceIds, excerpt})
  └─ reference.evidenceId 与 evidence.evidenceId 对齐（同来源同摘录）
  │  沉淀 depositResearch()            kb/service.js:640+
  ├─ source 节点 id = graphId("kb", `source|${taskId}|${url}`)     kb/service.js:669
  ├─ evidence 节点 id = graphId("kb", `evidence|${canonicalId}`)   kb/service.js:699
  └─ 节点 metadata 同时存 sourceId（原始 source.id）与 sourceNodeIds
  │  跨报告关联
  └─ reportBundle(state, reportId) 聚合子节点 evidenceIds（canonical）与 URL 集合   kb/graph-links.js:153-172
```

**FACT**：`graphId`（`kb/service.js:79-81`）是 `sha256(key)` 前 24 位；source 节点 key 含 `taskId`，因此**同 URL 在不同任务中是两个节点**；evidence 节点 key 不含 taskId，**同 canonicalId 跨任务复用同一节点**。
**INFERENCE**：这解释了为什么 `crossReportLinks` 只能通过 evidenceId/URL/claim 建立“报告之间”的关系，而不能依赖 source 节点复用。

---

## 4. 深链采纳时的 ID 行为

**FACT（代码）**：`executor.js:676-701` 的采纳分支只改 `originalUrl / url / finalUrl / title / snippet / contentStatus / contentRef / contentHash / sourceType / pageKind / discovery`，**没有修改 `source.id`**。

**FACT（真实数据）**：`research_cf5365256b8e4fb183e45247`（唯一发生过深链采纳的真实任务）中：

| source.id | source.url | originalUrl | discovery.acceptedUrl |
| --- | --- | --- | --- |
| `https://nodejs.org/zh-cn` | `https://nodejs.org/docs/latest/api/` | `https://nodejs.org/zh-cn` | `https://nodejs.org/docs/latest/api/` |
| `https://node.org.cn/` | `https://node.org.cn/docs/latest/api/` | `https://node.org.cn/` | `https://node.org.cn/docs/latest/api/` |

即：**ID 指向首页，URL 指向深链**。同任务内 4 条引用、3 条证据的 `evidenceId` 与其 `sourceIds` 重算结果一致（0 处不一致），说明“不一致”只存在于 ID 的语义层，不影响该任务内的引用闭合。

**FACT**：全库 67 个任务中，`source.id !== source.url` 且带 `originalUrl`/`discovery` 的来源只有 **4 条**（上表 2 条 + 2 条早期 Cambridge 词典页的 URL 文本差异），即当前深链身份问题**样本极少**，但一旦推广到所有首页，会变成系统性问题。

**INFERENCE**：如果将来把 `source.id` 改为“规范化最终 URL”，那么：
- 同一任务内 `report.evidence[].supportingSourceIds` 的历史值（首页 ID）会与新 ID 不再匹配 → 引用追溯断裂；
- 跨任务 `evidenceId` 会整体改变 → KB evidence 节点无法与历史对齐。

---

## 5. evidence 与 source 的关联规则

**FACT**：
- 报告层 `report.evidence[].supportingSourceIds` 来自模型输出，经 `research-report.js` 的 `sanitizeEvidenceSourceIds` 与 `evidence-verify.js` 的 `sanitizeIds` 做**白名单**过滤（只保留本报告 `sources[].id` 中存在的值，不猜测、不按位置替换）。
- `unifyReportEvidence` 用 `canonicalEvidenceId({sourceIds, excerpt})` 建立索引，reference 先按同一算法查索引，查不到才走 URL 一致性兜底（`evidence-verify.js:386-398`）。
- 因此 evidence ↔ source 的绑定**完全依赖 `source.id` 字符串相等**，没有任何 URL 归一化参与。

**FACT（真实数据）**：6 个抽样任务中，`report.references[].sourceId` 全部能在 `task.sources[].id` 中找到（0 处悬空）；`report.evidence[].evidenceId` 与用 `sourceIds + excerpt` 重算的结果 100% 一致。
**FACT（全库）**：169 条 evidence 中 5 条没有任何 `supportingSourceIds`（对应早期无 id 来源），这些 evidence 的 `canonicalEvidenceId` 落入 `claim:` 兜底分支——**同一 claim 文本在不同任务中会得到相同 evidenceId**，存在跨任务误合并风险（**INFERENCE**，尚未发现真实重复）。

---

## 6. canonicalEvidenceId 兼容性评估

| 问题 | 结论 | 依据 |
| --- | --- | --- |
| 旧 ID 是否依赖原始 excerpt | 是（`normalizeExcerpt` 后参与哈希） | `evidence-verify.js:84-91` |
| 新 `normalizeForCompare` 是否改变 ID | **否**，ID 生成仍用旧 `normalizeExcerpt` | 同上 |
| 是否可能两个不同原文被错误合并 | 理论上仅当“claim 兜底”且 claim 相同 | 5 条无来源 evidence |
| 同一原文不同 Unicode 是否产生重复 ID | **是**（全角空格、零宽、NFKC 等价形式） | §2.3 实测 |
| KB evidence 节点是否依赖旧 ID | 是（`evidence|canonicalId` 作为 graphId key） | `kb/service.js:699` |
| 是否需要 `canonicalEvidenceIdVersion` | 建议**只加元数据**，不改算法 | 见 §12 |
| 是否可仅增加版本元数据 | 可以：`evidenceIdVersion` 写入记录与 KB metadata，算法与结果不变 | **INFERENCE**，需单测确认 |

**FACT**：`EVIDENCE_ALGORITHM_VERSION` 已是 `ev-verify-1.1`，但**未参与** ID 计算；KB evidence 节点 metadata 已存 `algorithmVersion`（`kb/service.js:728`）。

---

## 7. KB Schema v2 的节点与关系

**FACT**：
- `KB_SCHEMA_VERSION = 2`（`kb/schema.js`），但**线上 `.data/knowledge-base/state.json` 仍是 `version: 1`**——迁移是惰性的：读时内存升级、下次写入才落盘（`kb/store.js` 的 `read()`）。
- 线上 KB 现有 11 个资产：`research_report` × 5、`card` × 5、`zhihu_article` × 1；**source 节点 0、evidence 节点 0**，关系 2 条。
- 也就是说：**历史报告在 KB 中没有证据图**，P0-5 的 source/evidence 节点只对“迁移后新沉淀的报告”生效（**INFERENCE**，与 `depositResearch` 的写入范围一致）。
- source 节点：`id = graphId("kb", "source|taskId|url")`，`metadata.sourceId` 保存原始 `source.id`，`source.url` 保存当前 URL（深链采纳后即深链）。
- evidence 节点：`id = graphId("kb", "evidence|canonicalId")`，`metadata.sourceIds` 保存 `source.id` 列表，`metadata.sourceNodeIds` 保存节点 id。
- 关系：`contains_claim`（报告→观点）、`cites`（证据→来源）、`evidence_for/evidence_against`、`derived_from`；均带 `method/status/confidenceScore/evidenceIds/explanation`。
- 证据图 API：`GET /kb/evidence-graph`（`kb/service.js:492+` 的 `evidenceGraph`），按 `reportId/assetId/taskId` 无向遍历，返回 `{root,nodes,edges,counts}`。

**FACT**：`kb/graph-links.js` 的跨报告关联使用 `reportBundle` 聚合的 `evidenceIds`（canonical）与 URL 集合；不读取 `source.id`。

---

## 8. 六个真实任务的只读分析

脚本：`agent-core/scripts/p1-6-e-a-identity.mjs`（只读，输出 `tests/p1-6-e-a-identity.json`）。

| 任务 | 场景 | 来源 | ID 形态 | 关键发现 |
| --- | --- | --- | --- | --- |
| `research_cf5365256b8e4fb183e45247` | 深链采纳 + localReport | 4 | 2 URL（深链来源）+ 1 URL + 1 哈希 | 2 条来源 `id=首页 / url=深链`，`originalUrl`、`homepage`、`discovery.acceptedUrl` 齐全；引用 4 条、证据 3 verified + 1 hidden，ID 重算一致 |
| `research_c7309865e840431a9710ac46` | IBM AI Agent | 5 | 3 哈希 + 2 URL | `https://www.ibm.com/` 的 id 是**站点根**、url 是 `/think/topics/artificial-intelligence`（P1.6-C 之前的行为，无 originalUrl）；引用 5 条全为 13–19 字概述（D-B 已能拦截） |
| `research_ad07a32e98294ed49c0db7f4` | Node 文档/tech-node | 3 | 3 哈希 | 全知乎，`source.id` = 内容哈希，无 URL 身份；引用 3 条 |
| `research_959711b8673d43b6b5177232` | Node release notes | 5 | 5 URL | 全 Web，`source.id` = URL；包含 Cambridge 词典页与百度百科“补充”页（P1.6-C 前的搜索词缺陷） |
| `research_aa792b9471b04bd9b4375fc5` | 跨报告 KB 关联样本 | 6 | 3 哈希 + 3 URL | 与 `research_c7309865…` 共享 3 个知乎 `source.id`；报告中 evidenceId 与重算一致 |
| `research_03ecae6aa93848edbef2f3a0` | 多来源 + localReport | 6 | 3 哈希 + 3 URL | `https://nodejs.org/zh-cn` 与 `https://node.org.cn/` 的 id 为 URL；引用 6 条全 missing_excerpt（历史行为） |

**FACT（全库统计，67 任务 / 411 来源 / 169 evidence）**：

| 指标 | 数值 |
| --- | --- |
| 来源总数 | 411 |
| 哈希型 source.id | 194（47%） |
| URL 型 source.id | 84（20%） |
| 空 source.id | 133（32%，集中在 4 个早期任务） |
| `id !== url` 且带深链/重定向证据 | 4 |
| 跨任务复用的 source.id | 51 个（最多 2 个任务） |
| 跨任务复用的 evidenceId | 18 个（最多 5 个任务共享） |
| 跨任务共享的 URL | 84 |
| 无 `supportingSourceIds` 的 evidence | 5 / 169 |
| KB source / evidence 节点（线上） | 0 / 0 |

**FACT**：跨任务共享的 18 个 evidenceId 全部来自同一知乎文章 + 同一摘录的组合（同 `source.id` 内容哈希 + 同摘录），说明 ID 复用目前是**语义正确**的。
**INFERENCE**：一旦把 `source.id` 改为 URL 归一化（知乎改为 URL 型），这 18 条跨任务对齐会全部失效。

---

## 9. 身份冲突与重复风险

| # | 风险 | 状态 | 依据 |
| --- | --- | --- | --- |
| 1 | 同一来源在不同任务使用不同身份（哈希 vs URL） | **已存在** | 194 vs 84 |
| 2 | 深链采纳后 `id`（首页）与 `url`（深链）语义分裂 | **已存在（1 任务）** | §4 |
| 3 | 早期任务 `source.id` 为空 → evidence 落入 claim 兜底 | **已存在（5 条）** | §5 |
| 4 | 同一文章不同 URL → 不同 `contentHash` → 不同 evidenceId | **推断存在** | `contentHash` 含 URL |
| 5 | 同一 URL 正文变化 → 不同 `contentHash` | **推断存在** | 同上 |
| 6 | 同一原文 Unicode 变体 → 不同 evidenceId | **已实测** | §2.3 |
| 7 | 同 URL 跨任务 → KB source 节点重复（key 含 taskId） | **已存在（设计如此）** | `kb/service.js:669` |
| 8 | 历史报告无 KB 证据节点 | **已存在** | §7 |
| 9 | 跨语言改写永远无法 verified | **已存在（设计如此）** | D-B 报告 |
| 10 | `claim:` 兜底 ID 在多任务间碰撞 | **未发现实例** | 5 条无来源 evidence 的 claim 互不相同（**NOT TESTED**：未穷举） |

---

## 10. 迁移风险矩阵

| 修改项 | 历史任务影响 | KB 影响 | 重复数据风险 | 关联断裂风险 |
| --- | --- | --- | --- | --- |
| 新增 `deepLinkUrl` / `identityUrl` 字段（不改 ID） | LOW（只增字段，旧读取逻辑不受影响） | LOW（节点 key 不变） | LOW | LOW |
| 新增 `canonicalSourceId`（不改 `source.id`） | LOW（历史任务无该字段，读取时缺失） | LOW（只写 metadata） | LOW | LOW |
| 修改 `source.id`（改为规范化最终 URL） | **HIGH**（411 条来源、169 条 evidence、84 条跨任务 URL 对齐全部受影响） | **HIGH**（evidence 节点 key 改变） | HIGH | **HIGH** |
| 修改 `canonicalEvidenceId` 算法（引入 NFKC） | **HIGH**（历史 169 条 evidenceId 全部失配；KB evidence 节点无法对齐） | **HIGH** | MEDIUM（可能合并原本不同的摘录） | **HIGH** |
| 修改来源去重规则（按 canonicalSourceId 合并） | MEDIUM（可能把历史“同文不同 URL”合并展示） | LOW | MEDIUM | MEDIUM |
| 修改 KB source 节点 ID（去掉 taskId） | MEDIUM（历史节点无法匹配，需重建） | **HIGH** | MEDIUM | HIGH |

**FACT**：KB 线上 evidence 节点为 0，因此“修改 canonicalEvidenceId”在**当前线上数据**下不会立刻破坏 KB（没有节点可断），但会破坏任务文件内 169 条 evidence 与 18 条跨任务对齐（**INFERENCE**）。
**UNKNOWN**：用户是否在其他机器/备份中已有带 evidence 节点的 KB——本轮只读本机 `.data/knowledge-base/state.json`，未检查备份（**NOT TESTED**）。

---

## 11. 三种设计方案比较

### 方案 A：保持 `source.id`，扩增明确 URL 字段

- 新增 `identityUrl`（= `finalUrl || url` 的规范化形式，用于去重与展示）、`deepLinkUrl`（= 深链采纳地址，未采纳为 null）、`identityVersion`。
- 优点：零迁移；历史 ID、evidenceId、KB 节点全部不动；前端可展示“当前页 / 原始搜索页 / 首页”。
- 缺点：ID 语义仍然异构，`source.id` 依旧可能是 URL/哈希/空；跨任务“同一来源”仍无法统一识别。

### 方案 B：保留 `source.id`，新增 `canonicalSourceId`

- `canonicalSourceId = "src_" + sha256(normalizeSourceUrl(identityUrl)).slice(0,16)`（与 `canonicalEvidenceId` 同风格）。
- 历史任务无该字段 → 读取时按需**惰性计算**（不写回）。
- 优点：兼容历史；为“同一来源跨任务/跨深链”提供稳定身份；可作为未来 KB source 节点去重键。
- 缺点：需要明确“哪个 URL 参与规范化”的规则（深链采纳前后、重定向前后）；需要一份映射说明，避免与 `source.id` 混淆。

### 方案 C：新旧身份双轨

- 历史任务保留旧 `source.id`；新任务直接使用 `canonicalSourceId` 作为 `source.id`。
- 优点：新数据干净。
- 缺点：同一字段在不同任务含义不同，跨任务比对必须先判断“任务版本”；`canonicalEvidenceId` 依赖 `sourceIds`，会使新旧任务的 evidenceId 完全不可比；系统复杂度最高。

### 结论

| 方案 | 兼容性 | 复杂度 | 风险 |
| --- | --- | --- | --- |
| A | 最好 | 低 | LOW |
| B | 好 | 中 | LOW–MEDIUM |
| C | 差 | 高 | HIGH |

**INFERENCE**：A 与 B 可以叠加实施（A 提供展示与追溯字段，B 提供稳定身份），且都不触碰 `source.id` / `canonicalEvidenceId` / KB 节点 key。

---

## 12. 推荐方案（最小风险）

**推荐：A + B 叠加，且本轮不实施**（本轮只读）。

1. **保留** `source.id`、`evidenceId`、`canonicalEvidenceId`、KB 节点 ID 的现有算法（不动一行生成逻辑）。
2. 在来源上新增（仅新任务写入）：
   - `identityUrl`：`normalizeSourceUrl(finalUrl || url)`，用于“同一页面”的语义身份；
   - `deepLinkUrl`：深链采纳地址（未采纳为 `""`）；
   - `canonicalSourceId`：`src_` + `sha256(identityUrl)[0:16]`；
   - `identityVersion: "source-identity-1.0"`。
3. 历史任务读取时**按需计算**上述字段用于展示/比对，**不写回**历史文件。
4. `canonicalEvidenceId` 只新增元数据 `evidenceIdVersion: "canonical-1"`（写入报告与 KB metadata），算法不变；NFKC 规范化继续只用于“验证比较”，不进入 ID。
5. KB：source 节点 key 保持 `source|taskId|url` 不变，只在新沉淀时把 `canonicalSourceId` 写入 `metadata`；evidence 节点 key 不变。
6. 深链采纳时**不修改** `source.id`，但把采纳前的首页 URL 明确写入 `originalUrl`（已实现）与 `homepage.url`（已实现），并新增 `deepLinkUrl` 便于追溯。
7. 若未来要真正统一 `source.id`，必须先写迁移脚本 + 双写期 + 回滚方案，单独作为一次迁移任务（不在本轮）。

**FACT**：当前 `normalizeSourceUrl`（`executor.js:50`）已实现“去 hash / 去 `www.` / 去尾斜杠 / 保留查询串”，可直接复用为 `identityUrl` 的规范化函数。

---

## 13. 需要修改的文件（未来实施时）

| 文件 | 改动 |
| --- | --- |
| `agent-core/research/executor.js` | `addSources` 写 `identityUrl / deepLinkUrl / canonicalSourceId / identityVersion`；深链采纳处补 `deepLinkUrl` |
| `agent-core/research/schema.js` | `normalizeSourceItem` 白名单新增上述 4 字段（长度与格式约束） |
| `agent-core/kb/service.js` | 沉淀时把 `canonicalSourceId` 写入 source 节点 metadata（节点 ID 不变） |
| `agent-core/research/evidence-verify.js` | 只新增 `evidenceIdVersion` 元数据，不改哈希 |
| `js/knowledge-workspace.js` | 来源行可展示“当前页 / 原始页”，不改变现有字段读取 |
| `agent-core/test/test-source-identity.js`（新增） | 见 §14 |
| `docs/STAGE40_P1_6_E_A_SOURCE_IDENTITY_AUDIT.md` | 本文件 |

**不修改**：模型路由、GLM Provider、知乎直答、Context Manager、Token Budget、Stage 38 DAG、KB Schema 版本号。

---

## 14. 测试计划（未来实施时）

| 组 | 用例 | 预期 |
| --- | --- | --- |
| A 身份字段 | A1 搜索 URL=finalUrl 时 `identityUrl` 等于规范化 URL；A2 重定向后 `identityUrl` 用 finalUrl；A3 深链采纳后 `identityUrl` 是深链、`originalUrl` 是首页、`deepLinkUrl` 是深链；A4 未采纳时 `deepLinkUrl=""`；A5 `canonicalSourceId` 对 `www.`/尾斜杠/hash 变体稳定；A6 不同路径不同 ID；A7 查询串保留不合并 | 全部 PASS |
| B 兼容 | B1 历史任务无新字段时读取不报错；B2 惰性计算的 `canonicalSourceId` 与新建任务一致；B3 历史 `source.id` 不被改写；B4 历史 `evidenceId` 不重算 | 全部 PASS |
| C 去重 | C1 同一首页 + 深链只占一条来源；C2 首页与深链不会产生两条 evidence；C3 跨任务同 URL 得到相同 `canonicalSourceId`；C4 同文不同 URL 得到不同 `canonicalSourceId`（不误合并） | 全部 PASS |
| D 证据 | D1 `canonicalEvidenceId` 结果与改动前逐字节一致（回归快照）；D2 `evidenceIdVersion` 写入报告与 KB；D3 深链来源的 evidence 仍绑定原 `source.id` | 全部 PASS |
| E KB | E1 source 节点 ID 不变；E2 metadata 含 `canonicalSourceId`；E3 evidence 节点不重复；E4 旧沉淀不重算 | 全部 PASS |
| F 回归 | 全后端、`stage37`、`stage35`、`functional`、`test-deep-link`、`test-citation-gate` | 全绿 |

**FACT**：本轮未新增任何测试；上表为实施阶段的计划。

---

## 15. 尚未验证的问题

1. **NOT TESTED**：用户是否在其他设备/备份中存在带 source/evidence 节点的 KB（本机为 0）。
2. **NOT TESTED**：`source.id` 为空的历史任务在“引用校验”中是否已经产生过 claim 兜底 ID 碰撞（只统计到 5 条无来源 evidence，未穷举 claim 文本）。
3. **NOT TESTED**：内部多空格/换行差异对 `canonicalEvidenceId` 的影响（`normalizeExcerpt` 只 trim）。
4. **NOT TESTED**：知乎来源的 `item.id` 是否真实存在——现有数据里知乎 id 全是 64 位哈希，推断是“加入时已有正文 → contentHash”（**INFERENCE**）。
5. **NOT TESTED**：`redirectChain` 跨域重定向被拒绝后的身份表现（仅代码路径存在）。
6. **NOT TESTED**：深链采纳后再次重定向（`sourceText` 的 finalUrl 改写）是否会让 `originalUrl` 指向首页而非搜索 URL——代码上 `originalUrl ||= ...` 保留首值，但缺少真实样本。
7. **UNKNOWN**：`canonicalSourceId` 若采用 `identityUrl`，对“同一篇文章的移动端/AMP/打印版 URL”是否应视为同一来源——需要产品定义。
8. **NOT TESTED**：KB `evidenceGraph` 在 2000 资产规模下的性能。

---

## 附：本轮使用的只读脚本

- `agent-core/scripts/p1-6-e-a-identity.mjs`：读取指定任务与线上 KB，输出来源/证据/KB 节点身份字段到 `tests/p1-6-e-a-identity.json`，**不写入任何数据**。
- 统计脚本：对 `.data/research-tasks/*.json` 做只读聚合（ID 形态、跨任务复用、空 ID、无来源 evidence）。

**FACT**：以上脚本均只使用 `fs.readFileSync` 与 `console.log`，无写操作。
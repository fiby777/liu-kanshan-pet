# Stage 40 P1.6-E-B：来源身份双轨制设计审计

- 日期：2026-11-28
- 性质：**只读设计审计**。本轮未修改产品代码、历史任务、知识库、模型配置。
- 上游：`docs/STAGE40_P1_6_E_A_SOURCE_IDENTITY_AUDIT.md`（E-A）
- 证据来源：当前工作区代码（HEAD `773e6f2` + P1.6-C/D-B 未提交改动）、`.data/research-tasks/*.json` 67 个真实任务、`.data/knowledge-base/state.json`、E-A 只读脚本产物 `tests/p1-6-e-a-identity.json`、本轮定向探测脚本输出。
- 标记：**FACT** 代码/数据直接支持；**INFERENCE** 由证据推断；**NOT TESTED** 未验证。

---

## 1. 复核范围与方法

| 复核项 | 方法 | 结论 |
| --- | --- | --- |
| E-A 的 source.id 生成规则 | 重读 `research/executor.js:296-400` | 一致 |
| E-A 的 ID 形态统计（194/84/133） | 重新对 67 个任务做只读聚合 | 一致（194 + 84 + 133 = 411） |
| E-A 的深链身份分裂样本 | 重读 `research_cf5365256b8e4fb183e45247` 与 `executor.js:617-712` | 一致 |
| E-A 的 canonicalEvidenceId 依赖 | 重读 `research/evidence-verify.js:52-91` | 一致 |
| E-A 的 KB 节点 key 与线上资产 | 重读 `kb/service.js:79-81,640-760`、`kb/store.js:30-40`、线上 state | 一致（v1、11 资产、0 source/evidence 节点） |
| E-A 推荐的 `identityUrl` 字段 | 检查 `normalizeSourceUrl` 与 `finalUrl` 语义 | **有差异**：`identityUrl` 与已有 `finalUrl` 语义重叠，本阶段建议不持久化该字段（见 §6） |
| E-A 未覆盖的 URL 规范化细节 | 对 16 个 URL 变体做实测 | **发现 3 个会直接影响 canonicalSourceId 的缺陷**（见 §5） |

**FACT**：E-A 的核心事实结论全部复核通过，未发现与当前代码矛盾之处。
**FACT**：E-A 的“推荐新增 `identityUrl`”一项，经复核属于**概念重复**，本阶段给出替代设计。

---

## 2. 当前身份生成规则（复核后的精确表述）

### 2.1 source.id

`research/executor.js:363`：

```js
id: String(item.id || contentHash || url),
```

- `contentHash` = `sha256(url + "\n" + title + "\n" + content)`（`research/content-store.js:17`），**含 URL**（FACT）。
- `contentHash` 只在 `addSources` 当时正文已存在时才有值；`persistSourceContent` 在正文为空时直接返回空（`executor.js:222-241`）（FACT）。
- Web 搜索适配器不提供 `id`：`web/search.js:46-63`（Bing）与 `:65-88`（DDG）只构造 `{title,url,snippet}`（FACT）。
- 因此 Web 来源在搜索阶段 `id = 搜索 URL`；之后即使抓取到全文，`id` 不变（FACT：代码中除 `addSources` 外没有对已有来源重写 `id` 的位置）。

### 2.2 三个 URL 字段

| 字段 | 写入位置 | 语义（复核） |
| --- | --- | --- |
| `source.url` | `executor.js:364`，并在 `:678`（深链采纳）、`:732`（重定向）改写 | 当前抓取/展示地址 |
| `source.originalUrl` | `:676`、`:731` 用 `||=` 写入 | 首次改写前的地址（搜索 URL 或首页） |
| `source.finalUrl` | `:679`、`:733` | 重定向后的最终地址 |
| `source.homepage` | `:748-756` | 首页快照（仅深链采纳路径） |
| `source.redirectChain` | `:680`、`:734` | 逐跳重定向链（≤5） |

**FACT**：`schema.js:223-231` 已持久化 `originalUrl/finalUrl/redirectChain/discovery/homepage`，字段长度 500/500/5/—/—。
**FACT**：`agent/tools.js:878-884` 的 `web_fetch` 结果已返回 `finalUrl` 与 `redirectChain`，执行器可直接使用，无需新增工具输出。

### 2.3 evidenceId

`evidence-verify.js:84-91`，payload = `排序后的 sourceIds | "\0" | normalizeExcerpt(excerpt)`，空摘录时用 `claim:` 兜底。
`normalizeExcerpt`（`evidence-verify.js:52-54`）仅 `CRLF→LF` + `trim`（FACT）。
D-B 的 `normalizeForCompare`（NFKC/零宽/空白折叠）**不参与** ID 计算（FACT），因此既有 ID 未漂移。

---

## 3. 真实数据复核

| 指标 | E-A | 本轮复核 | 差异 |
| --- | --- | --- | --- |
| 任务数 | 67 | 67 | 无 |
| 来源总数 | 411 | 411 | 无 |
| 哈希型 id | 194 | 194 | 无 |
| URL 型 id | 84 | 84 | 无 |
| 空 id | 133（4 个任务） | 133（4 个任务） | 无 |
| `id !== url` 且有深链/重定向证据 | 4 | 4 | 无 |
| 跨任务复用 source.id | 51 | 51 | 无 |
| 跨任务复用 evidenceId | 18 | 18 | 无 |
| 无 supportingSourceIds 的 evidence | 5 / 169 | 5 / 169 | 无 |
| KB source / evidence 节点 | 0 / 0 | 0 / 0 | 无 |

**FACT**：跨任务复用的 18 个 evidenceId 均为“同一知乎来源（内容哈希 id）+ 同一摘录”的组合，语义正确。
**FACT**：`research_cf5365256b8e4fb183e45247` 的两条深链来源满足 `id=首页`、`url=深链`、`originalUrl=首页`、`discovery.acceptedUrl=深链`，且该任务 4 条引用 / 3 条证据的 evidenceId 与重算结果一致（0 处冲突）。

---

## 4. 深链采纳的代码路径复核

`executor.js:660-712`（`tryDeepLink` 采纳分支）：

- 采纳前校验：`analyzeSource({url: finalUrl, ...})` 必须 `evidenceEligible`（`:662-674`）。
- 采纳时改动：`originalUrl ||= discovered.homepageUrl`、`url = finalUrl`、`finalUrl = finalUrl`、`title`、`snippet`、`contentStatus=FULL_TEXT`、`contentRef/contentHash`、`sourceType`、`pageKind`、`discovery.acceptedUrl`（`:676-700`）。
- **未改动**：`source.id`、`subQuestionIds`、`sourceProvider`（FACT）。

**FACT**：采纳后同一任务内若再次遇到该首页 URL，`addSources` 的 `known` 判定会命中 `originalUrl / homepage.url / normalizeSourceUrl`（`executor.js:304-311`），不会重复记录。
**INFERENCE**：若采纳后同一页面又以深链 URL 出现在搜索结果中，`known` 判定会比较 `source.url`（深链）与新 URL，命中；因此同任务内不会重复。
**NOT TESTED**：同一首页在**后续任务**中被采纳为不同深链时的身份表现（当前只有 1 个深链任务样本）。

---

## 5. URL 规范化实测（本轮新增关键事实）

对 `normalizeSourceUrl`（`executor.js:50-58`）做 16 组输入探测：

| 输入 | 现有输出 | 评价 |
| --- | --- | --- |
| `https://NodeJS.org/zh-cn` | `nodejs.org/zh-cn` | 域名小写（OK） |
| `https://nodejs.org/zh-cn/` | `nodejs.org/zh-cn` | 去尾斜杠（OK） |
| `https://nodejs.org/zh-cn#install` | `nodejs.org/zh-cn` | 去 fragment（OK） |
| `http://nodejs.org/zh-cn` | `nodejs.org/zh-cn` | 忽略协议（判等价） |
| `https://www.nodejs.org/zh-cn` | `nodejs.org/zh-cn` | **强制去 `www.`** |
| `https://nodejs.org/docs/latest/api/?utm_source=x` | `nodejs.org/docs/latest/api?utm_source=x` | **跟踪参数未剥离** |
| `https://nodejs.org/docs/latest/api/?page=2` | 保留 `?page=2` | 业务参数保留（OK） |
| `https://example.com:443/a` | `example.com/a` | 默认端口被 URL 解析器吃掉（OK） |
| `https://example.com:8443/a` | `example.com/a` | **非默认端口被丢弃 → 会把两个不同服务合并** |
| `https://中文.example/路径` | `xn--fiq228c.example/%E8%B7%AF%E5%BE%84` | IDN 转 punycode（OK） |
| `https://example.com/a%2Fb` | `example.com/a%2Fb` | 百分号编码保留原样 |
| `https://xn--fsqu00a.xn--0zwm56d/` | `xn--fsqu00a.xn--0zwm56d/` | **根路径斜杠未剥离（与其它路径规则不一致）** |
| `not a url` / 空串 | `""` | 静默返回空（无错误信号） |

**FACT（3 个会污染 canonicalSourceId 的缺陷）**：
1. **端口丢失**：`hostname` 不含端口，`:8443` 与默认端口被合并为同一身份 → 误合并（HIGH 风险）。
2. **跟踪参数未剥离**：同一页面带不同 `utm_*` 会得到不同身份 → 误分裂（MEDIUM）。
3. **根路径尾斜杠不一致**：`https://site/` 输出 `site/`，而 `https://site/a/` 输出 `site/a` → 同一站点根可能出现两种键（LOW，但破坏“多调用稳定”）。

**FACT**：该函数当前只用于**任务内去重**（`executor.js:306-311`、`331-335`），其“合并偏激进”（http/https、www、端口）在去重场景影响有限，但**不能直接复用于跨任务身份**。

**INFERENCE**：E-A 建议“复用 `normalizeSourceUrl` 作为 identityUrl 规范化函数”，在这个实测结果下**不安全**，必须新写一个更严格的规范化函数。

---

## 6. 字段职责复核：`identityUrl` 是否必要

| 候选字段 | 现有职责 | 若新增 `identityUrl` | 结论 |
| --- | --- | --- | --- |
| `finalUrl` | 重定向后的最终地址 | 与 `identityUrl` 完全重叠 | **不需要新增** |
| `originalUrl` | 首次地址（搜索/首页） | 不重叠 | 保留 |
| `deepLinkUrl` | 无 | 唯一承载“采纳的深链” | **需要新增**（当前只存在 `discovery.acceptedUrl`，语义是“发现结果”，不是“来源地址”） |
| `url` | 当前抓取/展示地址 | 不重叠 | 保留 |
| `homepage.url` | 首页快照地址 | 不重叠 | 保留 |

**FACT**：`discovery.acceptedUrl` 目前只在深链采纳任务里出现，且与 `source.url` 相同（`executor.js:698`）；用它替代 `deepLinkUrl` 会让“发现记录”和“来源身份”耦合，且 `discovery` 可能被裁剪（`schema.js:233-246` 只保留候选计数与至多 2 条 rejected）。

**结论（设计修订）**：不新增 `identityUrl`；canonicalSourceId 以 `finalUrl || url` 计算，`deepLinkUrl` 作为显式字段新增。这样字段集合从 E-A 的 5 个减为 4 个（`deepLinkUrl`、`canonicalSourceId`、`canonicalSourceIdStatus`、`canonicalSourceIdVersion` + 可选 `canonicalSourceIdFlags`）。

---

## 7. KB 侧复核

- `kb/schema.js:238`：`metadata` 为自由对象原样保留（FACT）→ 新增 `metadata.canonicalSourceId` **不需要** Schema 版本升级。
- source 节点 key：`graphId("kb", "source|" + taskId + "|" + url)`（`kb/service.js:669`）→ 含 taskId，跨任务必为不同节点（FACT）。
- evidence 节点 key：`graphId("kb", "evidence|" + canonicalId)`（`kb/service.js:699`）→ 不含 taskId，可跨任务复用（FACT）。
- 迁移：`kb/store.js:30-40` 惰性迁移 + 首次 `.bak` 备份（FACT）。
- 线上：`version: 1`、11 资产（report 5 / card 5 / zhihu_article 1）、relations 2、source/evidence 节点 0（FACT）。

**FACT**：当前 KB 中没有任何 evidence 节点，因此“改 canonicalEvidenceId 会断 KB 关系”在本机数据上暂不成立；但任务文件与 18 条跨任务对齐仍会受影响（INFERENCE）。

---

## 8. 与 E-A 结论的差异汇总

| # | E-A 结论 | 本轮复核 | 处理 |
| --- | --- | --- | --- |
| 1 | `source.id` 异构（哈希/URL/空） | 一致 | 沿用 |
| 2 | 深链采纳不改 `source.id` | 一致 | 沿用 |
| 3 | `canonicalEvidenceId` 依赖 sourceIds + 规范化摘录 | 一致 | 沿用 |
| 4 | 推荐新增 `identityUrl` | **字段重复**（等于 `finalUrl`） | 改为不新增，复用 `finalUrl` |
| 5 | 推荐复用 `normalizeSourceUrl` 做规范化 | **不可直接复用**（端口丢失、utm 未剥离、根斜杠不一致） | 新写 `identityKeyOf` 严格规范化 |
| 6 | 跨任务 source 节点重复（key 含 taskId） | 一致 | 沿用，仅新增 metadata |
| 7 | 历史任务惰性计算 | 一致 | 沿用，纯函数、不写回 |

---

## 9. 待验证事项（本轮未做）

1. **NOT TESTED**：`finalUrl` 在“未重定向”时是否等于 `url`（代码上 `web_fetch` 总是返回 `finalUrl=page.finalUrl||page.url`，推断相等）。
2. **NOT TESTED**：真实深链任务之外，是否存在“同一首页 → 多个深链”的样本（当前 0 例）。
3. **NOT TESTED**：`canonicalSourceId` 对同一站点不同语言的等价性（`/zh-cn` 与 `/en` 是否应同源）——属产品定义，不由算法决定。
4. **NOT TESTED**：KB `metadata` 在上层导入/导出（`exportKB`/`importKB`）时是否完整保留自定义键。
5. **NOT TESTED**：历史 4 个空 id 任务若接入新身份，是否会影响其 evidence 的 `claim:` 兜底 ID（预期不影响，因为新字段不参与旧哈希）。

---

## 10. 设计安全边界（供 E-C 遵守）

1. 任何新字段都只在新任务写入；历史任务读取时惰性计算，**不写回**。
2. `source.id`、`evidenceId`、`canonicalEvidenceId`、KB 节点 key 一律不改。
3. canonicalSourceId **不参与** evidenceId 计算（只做辅助关联）。
4. URL 无法解析 / 非 http(s) / 空 → `canonicalSourceId = null`，并给出 `status`，绝不伪造。
5. 规范化必须**宁可分裂、不可误合并**：端口保留、www 不主动剥离、查询参数只剥已知跟踪参数。
6. 所有规范化函数为纯函数，多次调用返回相同结果，不读取时钟、不读写磁盘。
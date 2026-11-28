# Stage 40 P1.6-E-B：来源身份双轨制实施计划（供 E-C 执行）

- 日期：2026-11-28
- 性质：**设计与计划**。本文件不改变任何现存行为；E-C 才落地代码。
- 依赖文档：`docs/STAGE40_P1_6_E_A_SOURCE_IDENTITY_AUDIT.md`、`docs/STAGE40_P1_6_E_B_DESIGN_AUDIT.md`
- 核心原则：**历史 ID 一个不动，新身份一律旁挂**（`source.id` / `evidenceId` / `canonicalEvidenceId` / KB 节点 key 全部保持原算法）。

---

## 1. 当前代码结构（E-C 的落点）

| 层 | 文件 | 与身份相关的现状 |
| --- | --- | --- |
| 来源写入 | `agent-core/research/executor.js:296-400` | `addSources` 生成 `id = item.id \|\| contentHash \|\| url`；任务内去重用 `normalizeSourceUrl` |
| URL 规范化 | `agent-core/research/executor.js:50-58` | `normalizeSourceUrl`：去协议、去 `www.`、去尾斜杠、去 hash、保留 query；**丢端口** |
| 重定向 | `executor.js:716-760` | `sourceText` 用 `finalUrl` 改写 `url`，`originalUrl ||= 旧值` |
| 深链采纳 | `executor.js:617-712` | 采纳后改 `url/finalUrl/originalUrl/homepage/contentRef`，**不改 `id`** |
| 持久化白名单 | `agent-core/research/schema.js:179-231` | `normalizeSourceItem` 逐字段白名单 |
| 统计 | `agent-core/research/source-stats.js` | 15 个计数 + 6 个深链计数 |
| 证据 | `agent-core/research/evidence-verify.js:52-91,300-470` | `canonicalEvidenceId`；`unifyReportEvidence` 索引与校验 |
| 报告 | `agent-core/knowledge/research-report.js` | `sanitizeEvidenceSourceIds` 白名单；报告字段规范化 |
| 工具输出 | `agent-core/agent/tools.js:878-884` | `web_fetch` 已返回 `finalUrl/redirectChain` |
| KB 沉淀 | `agent-core/kb/service.js:640-760` | source 节点 key 含 taskId；evidence 节点 key 为 canonicalId |
| KB 迁移 | `agent-core/kb/store.js:30-40` | v1→v2 惰性迁移 + 首次 `.bak` |
| 跨报告 | `agent-core/kb/graph-links.js:150-260` | 依据 evidenceId / URL / claim / 概念 |
| 前端 | `js/knowledge-workspace.js` | 来源行、证据行、报告元信息 |

**FACT**：`schema.js` 是白名单式规范化——**任何新增字段若不加进白名单，保存一次就会丢失**（P1.6-B3 已踩过该坑）。

---

## 2. 双轨身份模型

```text
                    ┌──────────────────────────────┐
                    │ source.id（历史轨，永不改动） │
                    │  内容哈希 / URL / 空串        │
                    │  被 evidenceId、KB 节点、历史 │
                    │  引用直接引用                 │
                    └──────────────────────────────┘
                                    ▲  保持不变
 新轨（旁挂，可选、可不写）          │
 ┌──────────────────────────────────┴───────────────────────────┐
 │ canonicalSourceId = "src_" + sha256(identityKey)[0:16]        │
 │ identityKey = 严格规范化(finalUrl || url)                     │
 │ 只用于：跨任务/跨深链的“同一页面”识别、展示、KB metadata      │
 │ 绝不参与：evidenceId / canonicalEvidenceId / KB 节点 key      │
 └───────────────────────────────────────────────────────────────┘
```

**规则**：

1. 同一来源可以同时拥有 `source.id`（历史身份）与 `canonicalSourceId`（稳定身份），二者互不推导。
2. 任何读取路径遇到历史数据（无新字段）时，**不得回填**；需要时用纯函数现算。
3. 新任务写入时两者都写；历史任务只在内存中现算。
4. `source.id` 永远优先用于引用与证据；`canonicalSourceId` 只用于“同一页面”的聚合与提示。

---

## 3. 字段定义与语义表

| 字段 | 语义 | 生成时机 | 持久化 | 历史兼容 |
| --- | --- | --- | --- | --- |
| `source.id` | 历史身份（哈希/URL/空） | `addSources`（不变） | 是 | **完全不变** |
| `source.url` | 当前抓取/展示地址 | `addSources`，重定向/深链采纳改写 | 是 | 不变 |
| `source.originalUrl` | 首次地址（搜索 URL 或首页） | 首次改写时 `||=` | 是 | 不变 |
| `source.finalUrl` | 重定向后的最终地址 | `sourceText` / 深链采纳 | 是 | 不变 |
| `source.redirectChain` | 逐跳重定向（≤5） | `sourceText` / 深链采纳 | 是 | 不变 |
| `source.homepage` | 首页快照（url/摘要 ref/长度） | 深链采纳路径 | 是 | 不变 |
| `source.discovery` | 深链发现记录（计数/接受/拒绝原因） | 深链发现 | 是 | 不变 |
| **`source.deepLinkUrl`** | **被采纳的深链地址**（未采纳为 `""`） | 深链采纳 | **新增** | 历史缺失 → `""` |
| **`source.canonicalSourceId`** | **严格规范化身份**（`src_` + 16 位） | `addSources` 写入；采纳时重算 | **新增** | 历史缺失 → 读取时现算 |
| **`source.canonicalSourceIdStatus`** | `resolved` / `missing_url` / `invalid_url` / `unsupported_scheme` | 同上 | **新增** | 缺失视为 `missing`，展示“未记录” |
| **`source.canonicalSourceIdVersion`** | `"source-identity-1.0"` | 同上 | **新增** | 缺失不推断 |
| **`source.canonicalSourceIdFlags`** | 规范化过程中做过的等价处理（如 `http_scheme`、`tracking_params_removed`） | 同上 | **新增**（≤6） | 缺失为空 |

**不新增 `identityUrl`**：其语义与 `finalUrl` 完全重叠（见 E-B 设计审计 §6）；运行时若需要，用 `finalUrl || url` 现算。

**evidence 侧新增（不参与哈希）**：

| 字段 | 语义 | 位置 |
| --- | --- | --- |
| `evidence.canonicalSourceIds` | 该证据绑定来源的 canonicalSourceId 去重排序列表（≤8） | `report.evidence[]`、`task.evidenceMatrix[]` |
| `evidence.sourceIdentityVersion` | `"source-identity-1.0"` | 同上 |
| `report.evidenceIdVersion` | `"canonical-1"`（说明哈希算法版本，仅为元数据） | 报告顶层 |

---

## 4. URL 规范化规则（新的严格函数）

### 4.1 规则表

| # | 规则 | 处理 | 理由 |
| --- | --- | --- | --- |
| R1 | 协议 | 只接受 `http:` / `https:`；其它（`ftp:`、`file:`、`javascript:`）→ `unsupported_scheme` | 安全边界 |
| R2 | 协议等价 | **不合并** http 与 https（写入 `flags:["http_scheme"]` 供展示） | 不假设升级关系 |
| R3 | 域名 | 小写、去尾点、保留 punycode 形式；**不剥离 `www.`** | 不假设 www 等价 |
| R4 | 端口 | 保留非默认端口（`URL.port` 已把 80/443 归一为空）；默认端口不写 | 修复现函数丢端口导致的误合并 |
| R5 | 路径 | 保留大小写；百分号编码规范化（解码保留字符 `A-Za-z0-9-._~`，其余十六进制转大写）；去尾部 `/`（根路径除外） | 稳定性；`%2F` 与 `/` 不同，不合并 |
| R6 | 查询 | 去掉已知跟踪参数（`utm_*`、`spm`、`from`、`ref`、`share`、`fbclid`、`gclid`、`yclid`、`msclkid`、`_ga`、`mc_cid`、`mc_eid`）；其余参数按 `key` 排序（同 key 按值排序）；空值保留 | 去噪声但保留业务参数 |
| R7 | Fragment | 丢弃 | 不指向不同资源 |
| R8 | 空/非法 URL | 返回 `null` + `status`，**不生成 ID** | 禁止伪造 |
| R9 | 同一 URL 多次调用 | 幂等（纯函数，无时钟/随机） | 可测试 |
| R10 | 空 `source.id` | 不影响身份计算（身份只看 URL）；`source.id` 保持空 | 不虚构历史 ID |

### 4.2 算法

```js
// agent-core/research/source-identity.js（E-C 新增）
export const SOURCE_IDENTITY_VERSION = "source-identity-1.0";
const TRACKING = /^(utm_.*|spm|from|ref|share|fbclid|gclid|yclid|msclkid|_ga|mc_cid|mc_eid)$/i;

export function identityKeyOf(rawUrl) {
  const text = String(rawUrl || "").trim();
  if (!text) return { key: "", status: "missing_url", flags: [] };
  let url;
  try { url = new URL(text); } catch { return { key: "", status: "invalid_url", flags: [] }; }
  if (!/^https?:$/.test(url.protocol)) return { key: "", status: "unsupported_scheme", flags: [] };
  const flags = [];
  if (url.protocol === "http:") flags.push("http_scheme");
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  const port = url.port ? `:${url.port}` : "";
  let path = normalizePercent(url.pathname || "/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  const params = [...url.searchParams.entries()]
    .filter(([k]) => { const drop = TRACKING.test(k); if (drop) flags.push("tracking_removed"); return !drop; })
    .sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : a < b ? -1 : 1));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  return { key: `${url.protocol}//${host}${port}${path}${query}`, status: "resolved", flags: [...new Set(flags)] };
}

export function canonicalSourceIdOf(rawUrl) {
  const { key, status, flags } = identityKeyOf(rawUrl);
  return {
    canonicalSourceId: status === "resolved" ? `src_${sha256(key).slice(0, 16)}` : null,
    identityKey: status === "resolved" ? key : "",
    status, flags, version: SOURCE_IDENTITY_VERSION,
  };
}

// 纯函数：绝不修改入参
export function resolveSourceIdentity(source = {}) {
  const url = source.finalUrl || source.url || "";
  const id = canonicalSourceIdOf(url);
  return {
    legacySourceId: String(source.id || ""),
    canonicalSourceId: id.canonicalSourceId,
    identityKey: id.identityKey,
    identityUrl: id.status === "resolved" ? url : "",
    identityVersion: id.version,
    identityStatus: id.status,
    flags: id.flags,
  };
}
```

**FACT**：`normalizePercent` 需自行实现（`URL` 构造器已对路径做过一次规范化，但仍可能出现 `%2f` 与 `%2F` 差异）；实现只处理十六进制大小写与非保留字符解码，不改变语义。

---

## 5. canonicalSourceId 生成与回退决策表

| 场景 | 输入示例 | canonicalSourceId | status | 理由 |
| --- | --- | --- | --- | --- |
| A 正常 Web 来源 | `https://example.com/a/` | `src_...`（去尾斜杠） | `resolved` | 常规路径 |
| B 知乎来源 | `https://zhuanlan.zhihu.com/p/1916...` | `src_...` | `resolved` | 知乎 URL 稳定且含文章 id；**不假设**不同 question/answer URL 等价 |
| B' 知乎问题页 | `https://www.zhihu.com/question/1999...` | 与专栏页**不同** ID | `resolved` | 不同资源 |
| C 无 URL 来源 | 早期 133 条空 id 来源中部分也无 url | `null` | `missing_url` | 不伪造 |
| D `source.id` 为空但有 URL | 4 个早期任务的来源 | 正常生成 | `resolved` | 身份只看 URL，不依赖历史 id |
| E URL 非法 | `not a url` | `null` | `invalid_url` | 不进入哈希 |
| F1 同页 http/https | `http://a.com/x` vs `https://a.com/x` | **不同** | `resolved` | 不假设等价（flags 标记 `http_scheme`） |
| F2 www / 非 www | `https://www.a.com/x` vs `https://a.com/x` | **不同** | `resolved` | 需真实重定向验证后才等价 |
| F3 首页 vs 深链 | `https://a.com/` vs `https://a.com/docs/x` | **不同** | `resolved` | 首页是入口、深链是内容 |
| F4 重定向前后 | 搜索 URL → 302 → 最终 URL | 以 `finalUrl` 计算 | `resolved` | 真实重定向即“已验证等价” |
| F5 同站不同页 | `https://a.com/a` vs `/b` | **不同** | `resolved` | 域名相同不合并 |
| F6 镜像站 | `a.com/x` vs `mirror.com/x` | **不同** | `resolved` | 不做跨域镜像合并 |
| F7 跟踪参数差异 | `?utm_source=a` vs 无 | **相同** | `resolved` | R6 剥离 |
| F8 业务参数差异 | `?page=1` vs `?page=2` | **不同** | `resolved` | 不删业务参数 |

**关键结论**：`www` 与 `http/https` 的等价性**交由真实重定向验证**——若站点确实把 `www` 302 到裸域，`finalUrl` 会自然统一；若没有重定向，宁可保留两个身份（宁可分裂、不可误合并）。

---

## 6. 深链采纳时的身份处理

采纳时机（`executor.js:676-701`）新增/调整（E-C）：

| 字段 | 采纳前 | 采纳后 | 说明 |
| --- | --- | --- | --- |
| `source.id` | 首页 URL 或哈希 | **不变** | 历史轨 |
| `source.originalUrl` | 空 | 首页 URL（`||=`，已实现） | 追溯 |
| `source.url` | 首页 URL | 深链 URL（已实现） | 当前地址 |
| `source.finalUrl` | 首页最终地址 | 深链最终地址（已实现） | 权威地址 |
| `source.homepage` | 无 | `{url:首页, contentStatus:SUMMARY_ONLY, contentRef, contentLength}`（已实现） | 首页快照 |
| **`source.deepLinkUrl`** | 无 | 深链 URL（**新增**） | 显式记录 |
| **`source.canonicalSourceId`** | 首页的身份 | **按深链重算**（**新增**） | 身份跟随真实内容 |
| **`source.canonicalSourceIdFlags`** | 首页 flags | 深链 flags（**新增**） | 重算覆盖 |

**多深链情况**：
- 采纳只发生 1 次（`discovery.attempted` 短路，`executor.js:618`），因此一条来源只有一个 `deepLinkUrl`。
- 未被采纳的候选只在 `discovery.rejected` 中保留原因（最多 2 条），**不进入身份体系**。
- 同一首页若在不同任务中发现不同深链，各自任务内的来源记录互不影响；`canonicalSourceId` 不同 → 不会被误认为同一页面。
- `source.id` 相同（同一首页）但 `canonicalSourceId` 不同（不同深链）时，UI 需要同时展示“来源历史身份”与“当前页身份”，不得用 id 覆盖显示地址。

---

## 7. 历史数据惰性兼容

`resolveSourceIdentity(source)`（纯函数，§4.2）：

- 输入不可变（不写 `source` 任何字段）。
- 输出固定结构 `{legacySourceId, canonicalSourceId, identityKey, identityUrl, identityVersion, identityStatus, flags}`。
- 无 URL → `identityStatus:"missing_url"`、`canonicalSourceId:null`。
- 非法 URL → `invalid_url`；非 http(s) → `unsupported_scheme`。
- 多次调用结果稳定（无时钟/随机）。

使用点（E-C）：

1. `executor.addSources`：写入新来源时直接落库（新任务）。
2. `knowledge/research-report.js`：为 `report.evidence[]` 补 `canonicalSourceIds`（只读计算，不改 `source.id`）。
3. `kb/service.js`：沉淀时写 `metadata.canonicalSourceId`（新沉淀）。
4. `js/knowledge-workspace.js`：展示时按需计算，缺失显示“未记录”。
5. 历史任务 JSON **永不写回**；任何脚本只读。

**FACT**：`source.id` 为空的历史来源（133 条）不会因此得到假 ID——`legacySourceId` 保持 `""`，`canonicalSourceId` 只取决于 URL。

---

## 8. evidenceId 兼容原则

**原则 1**：`canonicalSourceId` **不参与** `canonicalEvidenceId` 计算。
- 哈希输入仍是 `排序后的 sourceIds + normalizeExcerpt(excerpt)`（或 `claim:` 兜底），一个字节都不变。

**原则 2**：evidence 只**旁挂**身份元数据：

```json
{
  "evidenceId": "ev_xxx",
  "evidenceIdVersion": "canonical-1",
  "supportingSourceIds": ["https://nodejs.org/zh-cn"],
  "canonicalSourceIds": ["src_ab12..."],
  "sourceIdentityVersion": "source-identity-1.0",
  "sourceIdentityStatus": "resolved"
}
```

**原则 3**：持久化与去重：
- `report.evidence[]` / `task.evidenceMatrix[]` 写 `canonicalSourceIds`，但**不**作为 `unifyReportEvidence` 的索引键；索引仍只用 `canonicalEvidenceId`。
- KB evidence 节点 key 仍为 `evidence|<canonicalId>`；`metadata.canonicalSourceIds` 仅记录。

**原则 4**：跨任务比对（只读）：
```text
同一 canonicalSourceId + 同一 normalizeExcerpt(excerpt) → 视为同一证据（仅用于提示/关联）
```
该判断**不写库、不改 ID**，由 `kb/graph-links.js` 或前端按需计算。

**原则 5**：旧 evidenceId 绝不被新算法覆盖：
- 任何重算路径（`stage40-reverify`、KB 认领）继续用旧算法；
- 新字段缺失不影响渲染与校验。

**FACT**：这样做的直接后果是——同一篇知乎文章（哈希 id）与同一篇 Web 文章（URL id）在跨任务时仍可能得到不同 evidenceId，但可以通过 `canonicalSourceIds + 摘录` 比对得到“疑似同一证据”，作为**候选**而非 verified。

---

## 9. KB Schema v2 兼容

| 项 | 结论 |
| --- | --- |
| Schema 版本 | **不升**（继续 v2；`metadata` 是自由对象，`kb/schema.js:238`） |
| source 节点 key | 不变（`source\|taskId\|url`） |
| evidence 节点 key | 不变（`evidence\|canonicalId`） |
| 历史节点 | 不重写、不删除、不批量迁移 |
| 新增 metadata | source 节点：`canonicalSourceId`、`canonicalSourceIdStatus`、`canonicalSourceIdVersion`、`deepLinkUrl`；evidence 节点：`canonicalSourceIds`、`sourceIdentityVersion` |
| 重复节点 | 跨任务同 URL 仍会产生不同 source 节点（key 含 taskId，**设计如此**）；不通过改 key 去重，只在 `metadata` 提供聚合键 |
| 线上 11 资产 | 不受影响（无 source/evidence 节点） |
| 读取 | `store.read()` 惰性迁移逻辑不变；不写回 |

**可选增强（E-C 第六步，需单独开关）**：`kb/graph-links.js` 的 `reportBundle` 增加 `canonicalSourceIds` 集合；当两份报告共享 `canonicalSourceId` 但无共同 evidenceId 时，生成 `related_to` 且 `status:"candidate"`、`method:"rule"`、`confidenceScore ≤ 0.5`、`evidenceIds: []`（不冒充验证）。此项必须配测试，且默认不影响现有 candidate 数量阈值。

---

## 10. 新增文件清单

| 文件 | 作用 |
| --- | --- |
| `agent-core/research/source-identity.js` | `SOURCE_IDENTITY_VERSION`、`identityKeyOf`、`canonicalSourceIdOf`、`resolveSourceIdentity`、`normalizePercent`、`TRACKING_PARAM_PATTERN` |
| `agent-core/test/test-source-identity.js` | A–F 六组（约 34 条）单元测试 |
| `agent-core/scripts/p1-6-e-c-verify.mjs`（E-C 验证用，只读） | 对 67 个任务与 KB 做“新字段计算但不写回”的兼容性核对 |

## 11. 修改文件清单

| 文件 | 具体改动 | 风险 |
| --- | --- | --- |
| `agent-core/research/executor.js` | import 身份模块；`addSources` 写 4 个新字段；深链采纳分支写 `deepLinkUrl` 并重算 `canonicalSourceId*` | LOW（纯新增字段） |
| `agent-core/research/schema.js` | `normalizeSourceItem` 白名单新增 `deepLinkUrl/canonicalSourceId/canonicalSourceIdStatus/canonicalSourceIdVersion/canonicalSourceIdFlags` | LOW（不改旧字段） |
| `agent-core/knowledge/research-report.js` | `normalizeResearchReport` 为 evidence 补 `canonicalSourceIds/sourceIdentityVersion`；报告顶层补 `evidenceIdVersion` | LOW |
| `agent-core/kb/service.js` | source 节点 metadata 增 4 个身份键；evidence 节点 metadata 增 `canonicalSourceIds` | LOW |
| `js/knowledge-workspace.js` | 来源行显示 canonical 短码（`来源 src_ab12`）与深链标记；缺失显示“未记录” | LOW（纯展示） |
| `agent-core/kb/graph-links.js`（可选） | 共享 canonicalSourceId 的 `candidate` 关系 | MEDIUM（会影响跨报告候选数量，需开关与测试） |
| `agent-core/package.json` | test 串加入 `test/test-source-identity.js` | LOW |

**不修改**：`source.id` 生成、`canonicalEvidenceId`、`normalizeExcerpt`、KB 节点 key、模型路由、Context Manager、Stage 38 DAG。

---

## 12. 数据迁移风险

| 风险 | 等级 | 缓解 |
| --- | --- | --- |
| 新字段写入导致任务文件变大 | LOW | 每来源 ≤ 5 个短字段；canonical 16 字符 |
| 白名单遗漏导致字段丢失 | MEDIUM | 先写 schema 再写 executor；测试“保存后回读” |
| 规范化误合并（端口/www/http） | LOW（设计已避免） | 保留端口、不剥 www、不合并协议 |
| 规范化误分裂（跟踪参数） | LOW | R6 剥离已知跟踪参数 |
| evidenceId 漂移 | 无（不参与哈希） | 快照测试 D1 对比 |
| KB 节点变化 | 无（key 不变） | E 组测试 |
| 历史文件被写回 | 无（只读脚本） | 脚本只 `readFileSync`；验证 SHA256 |

**回滚**：删除新增字段的写入与白名单（一次提交即可）；已写入的新字段对旧代码透明（`normalizeSourceItem` 白名单会忽略未知字段，读取不报错）。

---

## 13. 安全边界

1. 只接受 `http/https`；拒绝凭据、`javascript:`、`file:`、`data:`。
2. 规范化阶段**不发起任何网络请求**（不做 DNS、不做重定向验证）；等价性只依赖已抓取的 `finalUrl`。
3. 不把 `canonicalSourceId` 用于权限、去重删除或证据升级。
4. 不在渲染层用字段值拼 HTML（沿用现有 `textContent` 模式）。
5. 不把 `source.id` 空值当合法身份写入 `canonicalSourceId`。

---

## 14. 测试方案（E-C 必做）

### A. 历史数据（只读）

| 用例 | 断言 |
| --- | --- |
| A1 | 67 个任务文件 SHA256 在全程不变 |
| A2 | 411 条来源的 `id` 不变 |
| A3 | 169 条 evidence 的 `evidenceId` 不变 |
| A4 | 18 条跨任务 evidenceId 对齐不变 |
| A5 | KB `state.json` SHA256 不变 |
| A6 | 惰性计算不产生写操作（mtime 不变） |

### B. 新来源（单测，约 20 条）

B1 正常 URL；B2 重定向 URL（用 finalUrl）；B3 首页 + 深链分别身份；B4 同页不同 URL（尾斜杠、大小写 host）；B5 同站不同页不同身份；B6 查询参数保留；B7 跟踪参数剥离；B8 fragment 丢弃；B9 无效 URL → null/invalid；B10 空 source.id 但有效 URL → 正常；B11 空 URL → missing；B12 非 http(s) → unsupported；B13 端口保留（`:8443` 不合并）；B14 www 与裸域不同；B15 http 与 https 不同 + flag；B16 IDN punycode；B17 百分号编码规范化；B18 幂等（两次调用相同）；B19 输入对象不变（深比较）；B20 超长 URL 截断安全。

### C. 深链采纳（执行器级，确定性 Mock）

C1 采纳后 `id` 不变、`deepLinkUrl` = 深链、`canonicalSourceId` 按深链；C2 首页快照仍在 `homepage`；C3 未采纳时 `deepLinkUrl=""`、身份按首页；C4 两个候选只采纳 1 个；C5 同一首页不同深链得到不同 canonicalSourceId；C6 采纳后不重复计来源（沿用现有断言）。

### D. 证据兼容（单测 + 只读重放）

D1 `canonicalEvidenceId` 对固定输入逐字节不变（快照）；D2 新字段不进入哈希（改 `canonicalSourceIds` 后 evidenceId 不变）；D3 引用校验结果不变；D4 重放 `research_cf5365256b8e4fb183e45247` 与 `research_7309865…` 结果一致。

### E. KB 兼容（服务级）

E1 source/evidence 节点 key 不变；E2 metadata 含新键；E3 重复沉淀幂等；E4 旧资产读取正常；E5 `evidenceGraph` 结果结构不变；E6 不写回历史（mtime/SHA 对比）。

### F. 回归

`test-citation-gate`、`test-evidence-verify`、`test-citation-verification`、`test-source-acquisition`、`test-deep-link`、`test-source-stats`、`test-report-trace`、`test-kb-evidence-graph`、全后端、`stage37`、`stage35`、`functional`、`stage38-lifecycle`。

**统计目标**：新增约 **50–60 条**测试；全后端从 936 增至约 990；浏览器四个套件全绿。

---

## 15. E-C 实施顺序

1. 新增 `source-identity.js` + `test-source-identity.js`（不接任何调用方，先跑通 B 组）。
2. `schema.js` 白名单加字段（先加白名单，避免字段被丢弃）。
3. `executor.addSources` 写入身份字段（A 组回归：历史文件不变）。
4. `executor.tryDeepLink` 写 `deepLinkUrl` 并重算身份（C 组）。
5. `research-report.js` 补 evidence 的 `canonicalSourceIds` 与 `evidenceIdVersion`（D 组）。
6. `kb/service.js` 写 metadata（E 组）。
7. `js/knowledge-workspace.js` 展示（stage37 断言 + 截图）。
8. （可选，单独开关）`kb/graph-links.js` 的 canonical 共享候选。
9. 只读兼容脚本 + 全后端 + 浏览器回归 + 一份真实研究抽样。
10. 输出 `docs/STAGE40_P1_6_E_C_IMPLEMENTATION_REPORT.md`。

---

## 16. 回滚方案

| 阶段 | 回滚动作 | 影响 |
| --- | --- | --- |
| 步骤 1–2 后 | 删除新文件与白名单字段 | 无（无调用方） |
| 步骤 3–6 后 | 移除写入与 metadata 写入 | 已写字段被白名单忽略，不影响读取 |
| 步骤 7 后 | 移除 UI 展示 | 无数据影响 |
| 步骤 8 后 | 关闭开关 / 删除候选生成 | 跨报告候选数恢复 |

**FACT**：因新字段全部旁挂且不参与哈希与节点 key，回滚**不需要数据迁移**。

---

## 17. 未解决问题

1. **产品定义**：同一页面不同语言版本（`/zh-cn` 与 `/en`）是否算同一来源——算法层不合并。
2. **产品定义**：`www` 与裸域在**未发生重定向**时是否合并——当前设计不合并。
3. **NOT TESTED**：KB 导出/导入是否完整保留新增 metadata 键。
4. **NOT TESTED**：`canonicalSourceId` 在 2000 资产规模下的聚合性能。
5. **待定**：是否需要在 KB 增加 `sourceIdentity` 索引接口（E-C 暂不做）。
6. **待定**：`evidence.canonicalSourceIds` 是否需要参与前端“同页证据”提示（E-C 先展示，不做聚合判定）。

---

## 18. 交付与验收判据

E-C 完成的判据：

| 判据 | 要求 | 当前 |
| --- | --- | --- |
| 历史 source.id 不变 | 411/411 | NOT TESTED（E-B 未实施） |
| 历史 evidenceId 不变 | 169/169 | NOT TESTED |
| 历史任务文件 SHA 不变 | 67/67 | NOT TESTED |
| KB state SHA 不变 | 1/1 | NOT TESTED |
| 新身份规则可测 | ≥50 条新测试 | NOT TESTED |
| 深链身份清晰 | id/url/deepLinkUrl/finalUrl 四者语义可辨 | NOT TESTED |
| 回归全绿 | 全后端 + 四套浏览器 | NOT TESTED |

**E-B 自身结论**：设计已完成核验，未发现阻断性兼容障碍；建议批准 E-C 按 §15 顺序实施，但 **E-B 不实施任何代码**。
---

## 附录：P1.6-E-C 实施状态（2026-11-28）

> 本附录只记录实际实施状态，不改动上文设计历史。

| 批次 | 计划项 | 实施状态 | 结果 |
| --- | --- | --- | --- |
| 0 | 基线记录 | 已完成 `docs/STAGE40_P1_6_E_C_BASELINE.md` | PASS |
| 1 | 身份核心模块 `research/source-identity.js` | 已实现（`normalizePercentEncoding`、`identityKeyOf`、`canonicalSourceIdOf`、`resolveSourceIdentity`、`identityFieldsOf`、`canonicalSourceIdsOfSources`、`sourceIdentityMetadata`） | PASS（30/30） |
| 2 | Schema 白名单 | 已实现 `deepLinkUrl` / `canonicalSourceId` / `canonicalSourceIdStatus` / `identityVersion` / `identityFlags` | PASS（6/6） |
| 3 | 深链接入 | 已实现：采纳后写 `deepLinkUrl` 并按内容页重算身份，`source.id` 不变 | PASS（C 组 4/4） |
| 4 | Evidence 旁挂 | 已实现 `canonicalSourceIds` / `sourceIdentityVersion`，不参与哈希 | PASS（6/6） |
| 5 | KB 旁路 | source/evidence 节点 metadata 增加身份字段，key 与 schema 未变 | PASS（5/5） |
| 6 | 历史惰性兼容 | 只读脚本完成，67 任务/411 来源全部可解析，0 写回 | PASS |
| 7 | UI 展示 | 来源评估行显示“来源 xxxxxxxx”“深链 …” | PASS（stage37 8/8） |
| 8 | 完整回归 | 全后端 987/987；stage37/35/functional/stage38-lifecycle 全 PASS | PASS |
| 9 | 文档 | `STAGE40_P1_6_E_C_IMPLEMENTATION_REPORT.md`、`STAGE40_P1_6_E_C_TEST_REPORT.md` | PASS |

与 E-B 设计的差异：
1. **未新增 `identityUrl`**（与既有 `finalUrl` 语义重复），改为复用 `finalUrl` + 新增 `deepLinkUrl`。
2. **未复用 `normalizeSourceUrl`**（会丢端口、不剥跟踪参数），改为独立的 `identityKeyOf`。
3. 新增导出 `sourceIdentityMetadata(source)`，把 KB 侧需要的身份字段集中在一处生成。

未实施：跨任务“同一来源”聚合视图、万级规模压测、历史非 canonical evidenceId 迁移（设计上不做）。

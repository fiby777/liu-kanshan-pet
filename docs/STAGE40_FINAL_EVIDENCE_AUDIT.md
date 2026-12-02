# 阶段四十最终收尾：引用与证据验证统一审计

日期：2026-11-26
审计对象：真实任务 `research_aa792b9471b04bd9b4375fc5`（3 知乎 + 3 Web，6/6 分析，报告已生成）
结论：**不是两套算法，而是三套证据命名空间 + 一个生成缺陷**，导致同一来源在报告引用层、报告证据层、知识图谱层的判断无法互相追溯。

## 1. 唯一验证入口

引用与证据都由同一个函数验证：

- `agent-core/research/executor.js:629` `validateReportCitations(report, sources)`
- references 循环：`executor.js:651-700`
- evidence 循环：`executor.js:702-759`

判定规则都是 `contentStore.get(source.contentRef)` 后 `content.includes(excerpt)`（精确子串，不模糊）。因此**算法一致**，差异来自输入对象。

## 2. 真实数据对比（只读）

| 层 | 对象 | 条数 | 摘录长度 | verified | 未通过原因 |
| --- | --- | --- | --- | --- | --- |
| 报告引用层 | `report.references` | 6 | **全部 0** | **0** | 6 × missing_excerpt |
| 报告证据层 | `report.evidence` / `task.evidenceMatrix` | 6 | 300/300/300/69/131/124 | **3** | 3 × excerpt_mismatch |
| 探索证据链 | `task.evidenceChain` | 5 | 41/500/0/0/57 | 0（状态词是 `single_source`/`insufficient`） | 与上两层无共享 ID |
| 知识图谱（P0-5） | KB `evidence` 节点 | 6 | 同上 300/300/300/69/131/124 | **3** | 3 × excerpt_mismatch |

`task.citationChecks`（`executor.js:760`）实测：

```
checked 6, verified 0, missing_excerpt 6, excerpt_mismatch 3,
evidence_checked 6, evidence_verified 3, evidence_unverified 3
```

注意 `missing_excerpt 6` 与 `excerpt_mismatch 3` 之和为 9：前者只统计引用层，后者来自证据层复用同一计数器（引用层 6 条全部缺摘录，没有进入 mismatch 分支）。这本身是**计数器语义混淆**。

## 3. 根因（按代码位置）

### 3.1 报告为什么 0 条 verified：`localReport` 生成的引用没有摘录

- `agent-core/research/executor.js:827-836`（`localReport` 的 `references`）：
  ```js
  references: sources.map((source) => ({
    sourceId: source.id,
    title: source.title,
    url: source.url,
    ...
    excerpt: "",     // ← 永远为空
  })),
  ```
- 该任务 `report.generationMethod === "local_analysis_fallback"`（模型报告 JSON 不可解析，warnings 含“报告模型不可用，已基于逐篇分析生成本地综合报告”“模型没有返回可解析的知识库 JSON”）。
- 于是 6 条引用 excerpt 全空 → `validateReportCitations` 在 `executor.js:679-682` 直接 `missing_excerpt`，**没有任何一条有机会被验证**。
- 同一批来源在 `localReport` 的 `evidence`（`executor.js:800-813`）却有 `String(source.snippet).slice(0,300)`，其中 3 条知乎来源能在 contentStore 中精确命中 → 3 条 verified。

**这是“0 vs 3”的直接原因：同一来源的两份拷贝，一份带真实摘录、一份是空字符串。**

### 3.2 证据层为什么 3 条 verified

- `executor.js:702-759`：证据的 `supportingSourceIds` 命中 6 个来源，`contentRef` 都存在；
- 3 条知乎证据摘录是 300 字正文片段 → `content.includes()` 命中 → verified；
- 3 条 Web 证据摘录是模型/本地拼出的 69/131/124 字文本 → 不在 `web_fetch` 抓到的正文里 → excerpt_mismatch。

验证本身没有问题，问题是没有把“这 3 条证据已验证”传导给引用层。

### 3.3 三套 evidenceId 命名空间

| 生成处 | ID 形式 | 用途 |
| --- | --- | --- |
| `executor.js:800` / `:908`（本地/兜底证据） | `ev_<sourceId>`（含 URL，如 `ev_https://ai-bot.cn/`） | `report.evidence`、`task.evidenceMatrix` |
| `agent-core/knowledge/research-report.js:82` | `ev_1 … ev_n`（位置序号，模型未给 id 时） | 模型生成报告时 |
| `agent-core/exploration/evidence.js:70`（`normalizeEvidence`） | `ev_<8位随机>`，例如 `ev_12z8o80` | `task.evidenceChain`、P0-4 `viewpointRelations[].evidenceIds` |

后果：

1. `viewpointRelations[].evidenceIds`（如 `["ev_12z8o80","ev_596y2p"]`）指向证据链 ID，**在 `report.evidence` / KB 证据节点里根本不存在**；
2. KB `depositResearch`（`agent-core/kb/service.js:691`）用 `evidence.evidenceId`（`ev_<sourceId>`）建节点，于是 P0-4 关系里的 evidenceIds 无法解析到 KB 节点 —— 可追溯链断裂；
3. 位置序号 `ev_1…ev_n` 在重新生成报告时会漂移，同一证据换报告就换 ID。

### 3.4 其它发现

- **KB 只做降级、不做复算**：`kb/service.js:696-697` 读取 `evidence.verificationStatus`，仅当 `verified && !excerpt` 时降级为 `unverified`。方向正确，但它与报告层不是共享记录，只是复制字段。
- **质量层有第二套判定**：`agent-core/exploration/quality.js:104`：
  ```js
  const evidenceVerified = evidence.filter((row) => row.verificationStatus === "verified"
    || ["multiple_sources","single_source"].includes(row.status)).length;
  ```
  把 P0-4 的 `single_source/multiple_sources` 当作“已验证”，**属于无依据升级**。
- **UI 层**：`js/knowledge-workspace.js:1087 citationCheckOf` 只看 `verificationStatus/excerpt`，`evidenceCheckOf`（:1101）却用 `row.status` 的另一套词表；两个列表各自渲染，不显示 evidenceId，用户无法判断“引用”和“证据”是否同一实体。
- **文本清洗**：`executor.js:625 citationExcerpt` 只做 CRLF→LF + trim，报告层与 KB 层一致；`knowledge/research-report.js:13 text()` 额外 `slice(0,max)`，引用 300 字、证据 400 字上限不同，会产生“同一摘录在不同层被截成不同长度”的隐患。本任务未触发（摘录都短于上限）。

## 4. 结论

| 问题 | 判定 |
| --- | --- |
| 是否存在两套验证算法 | **否**，只有 `validateReportCitations` 一处 |
| 报告引用 0 verified 的直接原因 | `localReport` 引用摘录恒为空；模型报告缺失时必然 0 |
| 证据 3 条 verified | 同一 contentStore 精确命中，结果正确 |
| 用户看到的“矛盾”本质 | 引用与证据是两份独立拷贝，无共享 ID，且引用侧取不到摘录 |
| 深层缺陷 | 三套 evidenceId 命名空间 + 质量层用 `status` 升级 + UI 不展示关联 |

## 5. 修复方向（不改 schema 版本）

1. 新增统一验证模块 `agent-core/research/evidence-verify.js`：规范化摘录、稳定 `evidenceId`、精确匹配验证，一处产出 `verificationStatus/Reason/sourceId/verifiedAt/algorithmVersion`。
2. `executor` 用它同时处理 references 与 evidence；引用通过 `evidenceId` 引用证据记录，**状态只从记录读取**。
3. `localReport` 的引用改为复用真实证据摘录（来自已保存正文/snippet），不再写空字符串；无摘录时保持 `missing_excerpt`。
4. `evidenceChain` 挂接同一 `evidenceId` 与 `verificationStatus`；P0-4 关系的 `evidenceIds` 同步映射为统一 ID，并保留 `legacyEvidenceIds`。
5. KB `depositResearch` 读取统一 `evidenceId` 与验证字段，不自行复算；仅在 `verified && !excerpt` 时降级，并记录 `verificationSource: "report"`。
6. 质量层只认 `verificationStatus === "verified"`；旧数据无该字段时记 `legacy_unverified`，不得升级。
7. UI 引用行与证据行都显示统一状态与 evidenceId 短码，便于人工对账。

## 6. 数据安全

- 本次审计**只读**：未修改 `research_aa792...json`、未修改 KB `state.json`、未重建发布包。
- 后续重新验证写入独立文件 `tests/stage40-reverify-aa792.json`，保留原始报告。
# P0-5 知识库证据图谱实施说明

版本：0.40.x（P0-5）
范围：只改知识库（`agent-core/kb/*`）、`GET /kb/evidence-graph`、知识空间前端证据链、测试与文档；不改模型链、Research Executor、不新增数据库或第三方依赖。

## 1. 目标

把研究报告沉淀为可追溯的证据图谱：

```
research_report ──contains_claim──> claim(viewpoint)
        │                                  │
        └──cites──> source          evidence_for / evidence_against
                                           │
                                        evidence ──cites──> source
```

每条关系都保留 `method`（推断方法）、`status`（验证状态）、`confidence`、`evidenceIds`、`explanation`；证据节点保留 P0-1 的验证结果，不复制全文。

## 2. 数据模型（KB schema v2）

`agent-core/kb/schema.js`：

- `KB_SCHEMA_VERSION = 2`。
- `ASSET_TYPES` 新增 `source`（标签“来源”）；此前已有 `research_report`、`viewpoint`、`evidence`、`card`。
- `RELATION_TYPES` 新增 `contains_claim`、`contradicts`、`related_to`；此前已有 `evidence_for/evidence_against/cites/derived_from/supports/opposes`。
- `normalizeRelation` 新增：
  - `method`：`rule | model | manual | import`；
  - `status`：`verified | inferred | candidate | unsupported`；
  - `confidenceScore`：0–1（由 high/medium/low 映射 0.85/0.6/0.3）；
  - `evidenceIds`：最多 50 个；
  - `explanation`：最多 1000 字符。
- 新增 `migrateState(raw, now)`：v1 → v2 时给旧关系补 `method/status/confidenceScore/explanation`，给已存在的证据资产补 `metadata.schemaVersion = 2`；`normalizeState` 返回 `migratedFrom`。

节点字段（均由沉淀器写入 `metadata`，不复制正文）：

| 节点 | 关键字段 |
| --- | --- |
| `research_report` | `researchTaskId`、`report`、`partial`、`quality`、`viewpointCount`、`evidenceCount` |
| `viewpoint`（claim） | `researchTaskId`、`claimKey`（`sha256` 稳定键）、`sourceIds`、`premiseCount`、`scopeCount` |
| `evidence` | `evidenceId`、`claim`、`excerptLength`、`verificationStatus`、`reason`、`sourceIds`、`sourceNodeIds`、`createdAt`；`content` 仅为摘录（≤2000 字符） |
| `source` | `sourceId`、`sourceType/sourceTypeLabel`、`contentType`、`contentStatus`、`contentOrigin`、`contentRef`、`url`；`content` 为空 |

## 3. 迁移、备份与回滚

`agent-core/kb/store.js`：

1. 读取 `state.json`；
2. 若 `version < 2`，先复制一份 `state.v{旧版本}-{时间戳}.bak` 到同目录（只做一次、不覆盖）；
3. 用 `migrateState` 在内存中升级（惰性迁移），返回带 `migratedFrom` 的 v2 状态；下一次写操作时以 v2 原子写回（临时文件 + rename）；
4. 失败时保留原文件与 `.bak`，读取流程继续返回升级后的内存状态，不丢数据。

约束：不删除旧节点、不清空、不覆盖用户数据；迁移只补字段。

## 4. 沉淀器（`kb/service.js`）

`depositResearch(task, { topicId, autoConfirm })` 重写要点：

- `taskId = task.taskId || task.task_id || task.id`（兼容不同字段名）。
- 报告与卡片 upsert（同 `researchTaskId` 幂等），重复沉淀不新增节点，只更新标题/摘要/标签/专题。
- 每条观点生成 `claim` 节点，`claimKey = sha256(taskId|观点文本)` 作为稳定去重键；报告 → 观点建立 `contains_claim`。
- 每个来源生成 `source` 节点，去重键 `source|taskId|url`；报告/证据 → 来源建立 `cites`。
- 每条证据生成 `evidence` 节点：`content` 只存摘录，保留 P0-1 的 `verificationStatus/reason`；观点 → 证据按支持/反对建立 `evidence_for`/`evidence_against`。
- 关系写入统一走 `graphRelation()`：按 `fromId+toId+type` 去重，重复时合并 `evidenceIds` 并提升置信度。
- 验证约束：
  - `verificationStatus === "verified"` 但摘录为空 → 强制 `unverified`，`reason = "missing_excerpt"`；
  - `method === "rule"` 的关系只有 `evidenceIds` 非空且全部指向已验证证据时才允许 `verified`，否则 `inferred`；
  - 模型推断关系记为 `method: "model"`、`status: "inferred"`，不冒充已验证。

## 5. 查询接口

### 服务层

`kb.evidenceGraph({ reportId | assetId | taskId, depth })`：

- `depth` 默认 2，上限 4；
- 无向遍历（正向/反向都跟进），只走 `contains_claim/evidence_for/evidence_against/cites/derived_from/supports/opposes/contradicts/related_to`；
- 返回 `{ root, nodes, edges, counts: { claims, evidence, sources } }`；
- 根节点不存在抛 `KB_GRAPH_ROOT_MISSING`（HTTP 404）。

### HTTP

```
GET /kb/evidence-graph?reportId=<assetId>&depth=2
GET /kb/evidence-graph?assetId=<assetId>
```

错误结构与其它 `/kb/*` 一致：`{ success: false, error: { code, message } }`。

## 6. 前端证据链（知识空间）

`js/knowledge-space.js`：报告/观点/证据/来源详情页新增“证据链”区块：

- 按钮“展开证据链 / 重新加载证据链”，调用 `kbRequest("/kb/evidence-graph?assetId=...")`；
- 顶部统计：观点数 · 证据数 · 来源数；
- 每条观点一张卡片，下面列支持/反对证据：
  - 徽章区分 `已验证 / 未验证 / 有争议 / 推断`；
  - 徽章标注“支持 / 反对”、推断方法（规则推断/模型推断/人工建立/导入）与置信度（高/中/低）；
  - 显示摘录、未验证原因、来源标题与“查看来源”链接；
- 无观点/证据时明确提示“这条报告还没有可追溯的观点与证据”；
- 不复制正文，不引入可视化库。

样式在 `css/knowledge-space.css`（`.lks-kb-chain`、`.lks-kb-claim`、`.lks-kb-evidence`、`.lks-kb-badge-*`）。

## 7. 测试

| 测试 | 结果 |
| --- | --- |
| `agent-core/test/test-kb-evidence-graph.js` | 25/25 PASS（A–Y，覆盖真实 URL、不复制正文、P0-1 状态保留、空摘录不得 verified、无来源不伪造关系、关系 provenance、规则关系验证约束、幂等、同/不同 URL 去重、迁移与 `.bak`、图边 provenance、404、摘录截断、不改原任务、删除后不可见、未完成拒绝、导出导入） |
| `agent-core/test/test-kb-service.js` | 7/7 PASS |
| `agent-core/test/test-kb-server.js` | 4/4 PASS（新增证据链 HTTP 路由与 404） |
| 浏览器 `tests/browser/stage35.js` | 7/7 PASS（新增“研究报告详情可展开证据链并区分验证状态”） |

真实数据验证（隔离临时 KB，不污染用户知识库）：

- 输入：真实研究报告任务 `research_aa792b9471b04bd9b4375fc5`（P0-3 的 3 知乎 + 3 Web 研究）。
- 结果：5 个观点、6 条证据、6 个来源；重复沉淀 `duplicate: true`，第二次沉淀后计数不变。
- 证据状态：3 条 `verified / exact_excerpt`，3 条 `unverified / excerpt_mismatch`（正确保留 P0-1 结论）。
- 空摘录冒充验证：0；证据正文超过 2000 字符：0。
- 关系类型：`contains_claim`、`cites`、`derived_from`、`evidence_for`；方法均为 `rule`；状态 `inferred/verified`。

## 8. 已知限制

- 未做 KB 与研究报告的双向同步编辑；报告更新后需重新沉淀才能刷新图谱。
- `evidence_against` 只在研究报告本身有反对来源时出现，本次真实任务全部为支持证据。
- 迁移只做 v1 → v2，没有更早版本；`.bak` 需手工恢复。
- 证据摘录匹配依赖 P0-1 的正文缓存，摘要来源仍只能 `unverified`。
- 未做大图谱（>500 节点）性能压测。

## 9. 结论

P0-5 后端（schema v2、迁移/备份、沉淀图谱、查询接口）、前端证据链与测试均已完成；真实报告可沉淀出可追溯的“报告 → 观点 → 证据 → 来源”链路，且不复制全文、不伪造验证状态。
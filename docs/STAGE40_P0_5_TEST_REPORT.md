# P0-5 证据图谱测试报告

日期：2026-11-26
范围：知识库证据图谱（KB schema v2、迁移、沉淀、查询、前端证据链）。不涉及 P1。

## 1. 结论

| 项目 | 结论 |
| --- | --- |
| 单元测试 `test-kb-evidence-graph` | **PASS** 25/25 |
| 知识库服务 `test-kb-service` | **PASS** 7/7 |
| HTTP 路由 `test-kb-server` | **PASS** 4/4（新增 `/kb/evidence-graph`） |
| 浏览器 `stage35` | **PASS** 7/7（新增证据链展开） |
| 全后端 `npm test` | **PASS** 614/614 |
| 真实研究报告沉淀（隔离临时 KB） | **PASS** |
| 线上旧数据迁移 | **PASS（无完整证据链）** |
| 0.40 发布包重建 | **NOT DONE** |

全后端分组：542 主 + 7 knowledge + 4 knowledge-server + 36 KB（kb-service 7 + kb-server 4 + evidence-graph 25）+ 25 learning/agent = **614**。
日志：`tests/backend-p05-final.log`（EXIT=0）。

## 2. 单元测试（`agent-core/test/test-kb-evidence-graph.js`，25/25）

覆盖 A–Y：

- A：真实 URL 与标题进入来源节点，报告正文不被复制到证据节点。
- B：观点节点生成，`contains_claim` 指向报告；同一观点重复沉淀不重复。
- C：P0-1 的 `verificationStatus/reason` 原样保留。
- D：空摘录即使标 `verified` 也降级为 `unverified/missing_excerpt`。
- E：没有来源时不伪造 `cites`。
- F：关系带 `method/status/confidence/confidenceScore/explanation`。
- G：规则关系没有已验证 `evidenceIds` 时只能 `inferred`。
- H：重复沉淀幂等（`duplicate: true`，计数不变）。
- I：同 URL 来源去重。
- J：不同 URL 不按相似标题合并。
- K：重复沉淀更新标题/摘要而非新增节点。
- L：v1 → v2 迁移生成 `.bak`，旧字段补齐。
- M：图边携带 provenance。
- N：`evidenceGraph` 可从报告导航到观点/证据/来源。
- O：根节点不存在抛 `KB_GRAPH_ROOT_MISSING`。
- P：超长摘录截断到 2000 字符。
- Q：沉淀不修改原研究任务对象。
- R：删除报告后图查询不可见。
- S：关系去重合并 `evidenceIds`。
- T：未完成研究拒绝沉淀（409）。
- U：导出/导入后图谱保持。
- V–Y：来源状态、观点关系类型、深链深度、`counts` 统计正确。

## 3. HTTP 测试（`agent-core/test/test-kb-server.js`，4/4）

新增用例：先通过真实 KB service 沉淀一个含 1 观点/2 证据/1 来源的任务，再：

- `GET /kb/evidence-graph?reportId=...&depth=2` → 200，`counts = {claims:1, evidence:2, sources:1}`；
- 空摘录证据在返回中为 `unverified`，`verified` 只有 1 条；
- 所有边都有字符串 `method/status`；
- `GET /kb/evidence-graph?reportId=kb_missing` → 404，`KB_GRAPH_ROOT_MISSING`。

## 4. 浏览器测试（`tests/browser/stage35.js`，7/7）

新增用例“研究报告详情可展开证据链并区分验证状态”：

- 打开研究报告详情，点击“展开证据链”；
- 断言统计“观点 1 / 证据 1 / 来源 1”；
- 断言观点标题、`已验证` 徽章、`规则推断` 方法与来源标题；
- 断言证据链不复制整篇正文；
- 截图：`tests/browser/shots/35-evidence-chain.png`。

同轮回归：`stage37` 8/8、`functional` 28/28、`edge-cases` 7/7。
`stage34` 首次运行因 P0-2 质量卡改版后断言过旧（`质量分 72`）失败，已更新为 v2 断言（`综合质量：`、`72/100`、维度标签），复跑 3/3 PASS。

## 5. 真实数据验证（隔离临时 KB）

脚本：`agent-core/scripts/p05-real-check.mjs`（仅本地一次性校验，不写入用户知识库）。

输入：真实任务 `research_aa792b9471b04bd9b4375fc5`（P0-3 的 3 知乎 + 3 Web 研究，completed/partial）。

结果：

```
duplicate: false, secondDuplicate: true
counts: { claims: 5, evidence: 6, sources: 6 }
countsAfterSecond: { claims: 5, evidence: 6, sources: 6 }
证据状态: 3× verified/exact_excerpt(300 字), 3× unverified/excerpt_mismatch
verifiedWithoutExcerpt: 0
evidenceOver2000: 0
relationKinds: contains_claim, cites, derived_from, evidence_for
methods: rule    statuses: inferred, verified
来源标题: 3 条知乎 + IBM + Google AI + AI 工具集
```

说明：该任务真实报告全部为支持类证据，因此未出现 `evidence_against`；引用验证结果与 P0-1 一致（3 条精确匹配、3 条不匹配），未伪造任何 `verified`。

## 6. 线上旧数据迁移

线真实知识库（`agent-core/.data/knowledge-base`）在 P0-5 之前已有 2 份研究报告 + 2 张卡片：

- 启动后读取触发 v1 → v2 迁移与 `.bak` 备份；
- `GET /kb/evidence-graph?assetId=kb_b78c285aa1534558addff133&depth=2` 返回 200，节点 2（报告 + 卡片）、边 2（`derived_from`，method `rule`、status `candidate`）；
- `counts = {claims:0, evidence:0, sources:0}` —— 旧沉淀没有观点/证据/来源节点，属于预期，不伪造；
- `GET /kb/evidence-graph?reportId=kb_missing` → 404。

结论：迁移不破坏旧数据，但旧报告需重新沉淀才能获得完整证据链。

## 7. 未测试 / 限制

- **NOT TESTED**：知识空间 UI 在超过 200 条知识 / 大型图谱（>500 节点）下的渲染性能。
- **NOT TESTED**：`.bak` 手工回滚流程（只验证备份文件生成）。
- **NOT TESTED**：证据链在移动端 360 宽下的完整截图（stage35 只覆盖桌面视口）。
- **PARTIAL**：报告更新后图谱不会自动刷新，需要再次沉淀。
- **NOT DONE**：0.40 桌面安装包 / 扩展发布包未重建（P0-1~P0-5 均未重建）。

## 8. 复现命令

```bash
cd agent-core
node --test test/test-kb-evidence-graph.js
node --test test/test-kb-service.js test/test-kb-server.js
node scripts/p05-real-check.mjs
npm test
cd ..
node tests/browser/stage35.js
node tests/browser/stage34.js
```
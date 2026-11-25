# 升级差距分析：阶段四十之后

> 基线：0.40.0。本文只分析差距与优先级，不实施代码改动。
> 判断标准：能否让用户更信任研究结论、更快判断完整性、更容易复用；不是“功能数量”。

## 1. 结论摘要

| 等级 | 差距 | 为什么是这一级 |
| --- | --- | --- |
| P0 | 空摘录自动 verified | 直接制造“假引用”，破坏研究可信度 |
| P0 | 质量分语义混乱 | 0 全文仍 66 分，用户会误判 |
| P0 | 自适应仅知乎/无跨源 | 来源池枯竭，研究容易停在单一平台 |
| P0 | 观点关系无 provenance | 规则推断被当成事实关系 |
| P0 | KB 无 source/evidence 节点 | 结论无法沿证据回到原文 |
| P1 | 报告追问/版本/重跑 | 成果不可持续迭代 |
| P1 | 子问题—来源—章节弱绑定 | 报告结构有，但研究过程不可审计 |
| P1 | 测试工件/文档版本不一致 | 证据链本身不干净（pingpong.json、0.39 审计头） |
| P2 | 工作台信息密度/成本/筛选 | 影响体验，但不先影响正确性 |

## 2. P0：核心可靠性

### P0-1 引用验证把“空摘录”当“已验证”

**证据**

- `agent-core/research/executor.js` 的 `validateReportCitations`（约 550-556 行）对空 excerpt 直接标记 verified，只要 sourceId/URL 存在。
- 真实任务 `research_a9ffc...` 显示 6 条引用 verified、citationRate 100；已核对其 6 条 references 的 excerpt 全部为空，却仍被标 verified——这是已发生的假阳性，不只是理论风险。
- 阶段四十测试报告因此高估了引用可信度。

**影响**

- 用户看到“引用已验证”但点进去没有原文摘录；研究可信度被夸大。
- 质量分、报告结论、KB 沉淀都继承这个错误。

**修复方向**

- 空摘录必须是 `unverified` 或 `missing_excerpt`，不能 verified。
- 每条 claim/evidence 需要 `evidenceId → sourceId`；验证时要求摘录非空且 URL/来源匹配。
- UI 分开显示“有摘录已验证/无摘录未验证/来源缺失”。
- 兼容旧报告：不重写历史，显示“历史报告未提供摘录”。

**影响文件**

- `agent-core/research/executor.js`
- `agent-core/exploration/evidence.js`
- `agent-core/knowledge/research-report.js`
- `js/knowledge-workspace.js`
- `agent-core/test/test-research-executor.js`、`test-knowledge-engine.js`

**风险**

- 现有 Demo 的 citationRate 会下降；这是正确修正，不是回归。需要更新测试期望与报告样例。

### P0-2 质量分把“完成度”与“可信度”混在一起

**证据**

- `executor.qualityOf` 当前 score 是启发式；真实 Demo：fullTextRate=0、analysisRate=83、citationRate=100、score=66。
- 0 全文仍 66 分；用户会理解为“66% 可信”。
- `summaryOnly=false` 与 fullTextRate=0 并存，语义容易误读。

**修复方向**

- 拆成三个指标：
  - 完成度（是否生成报告/覆盖子问题）
  - 证据可信度（全文率、verified 引用率、摘录覆盖）
  - 覆盖度（来源/观点/证据数量）
- 0 全文时证据可信度必须低于阈值；不要用一个总分代替解释。
- 报告中显示“未验证结论数/无全文来源数/被阻断项”。

**影响文件**

- `agent-core/research/executor.js`
- `js/knowledge-workspace.js`
- `STAGE40_TEST_REPORT` 与 Demo 文档

**风险**

- Demo 分数下降；比赛材料要重写，但更诚实。

### P0-3 自适应探索只搜知乎，来源池容易枯竭

**证据**

- `adaptiveExplore` 每轮只调用 `zhihu_search`。
- 真实 Demo 2 轮后 `no_new_sources`；6 来源全 PARTIAL。
- Web 搜索已存在，但未进入研究主链路。

**修复方向**

- gap 按类型路由来源：概念/社区观点→知乎；技术/官方→Web；商品参数→商品来源（若无 API 标 BLOCKED）。
- 每轮记录来源组合；无跨源能力时明确“仅知乎”。
- 保持 3 轮/3 查询/总 6 的预算，不做无限搜索。

**影响文件**

- `agent-core/research/executor.js`
- `agent-core/exploration/adaptive.js`
- `agent-core/exploration/gaps.js`
- `agent-core/web/search.js`
- UI 轮次展示

**风险**

- 更多 Web 来源增加抓取失败/SSRF 面；`web/fetch.js` 防护需继续使用，不能为速度绕过。

### P0-4 多观点关系是规则推断，却没有标注 provenance

**证据**

- `relations.js` 基于 scope/premise/矛盾词/bigram；`test-exploration` 8/8 只证明规则符合样例。
- UI 展示“前提不同/范围不同/支持/反对”，但用户看不出是规则推断还是人工确认。
- 观点本身来自单次模型分析，可能有误。

**修复方向**

- 关系边增加 `method: rule|model|manual`、`confidence`、`evidenceIds`。
- 规则关系标“推断”，不显示为“事实”。
- 有冲突但无证据时，降级为“未知/证据不足”。

**影响文件**

- `agent-core/exploration/relations.js`
- `agent-core/exploration/schema.js`
- `js/knowledge-workspace.js`
- `test-exploration.js`

### P0-5 KB 只有 report/card/viewpoint，没有 source/evidence 节点

**证据**

- `kb/service.depositResearch` 生成报告/卡片/观点与 derived_from 等关系。
- `research/evidence.js` 有 claim→evidence→source 结构，但沉淀时没有把 source/evidence 建成 KB 资产。
- 用户在工作台可以看报告证据，但到 KB 里无法沿“结论→证据→原文”导航。

**修复方向**

- 新增 KB 资产类型（或内部节点）：source、evidence、claim；用 evidence_for/derived_from/cites 连接。
- 保持现有 12 类资产兼容；不要重建数据库。
- 需要数据迁移时用现有 migrations manager，先备份。

**影响文件**

- `agent-core/kb/schema.js`
- `agent-core/kb/service.js`
- `agent-core/research/executor.js`
- `js/knowledge-workspace.js`、`js/knowledge-space.js`
- 迁移/测试

**风险**

- KB 数据量增长；需要限制 evidence/source 数量与去重。

## 3. P1：研究体验与可复用性

### P1-1 报告没有版本、追问、重跑

- 现状：报告存在 task 内，regenerate 可能覆盖；无“基于旧报告继续追问/更新”的入口。
- 方向：报告版本号/差异；追问基于报告+证据；重跑保留旧版本；UI 显示变更。
- 文件：`research/schema.js`、`research/service.js`、`knowledge-workspace.js`。

### P1-2 子问题—来源—章节弱绑定

- 现状：研究 plan 有子问题，报告有章节/引用，但两者没有显式映射。
- 方向：每个子问题保存 sourceIds/analysisIds/章节；报告生成时按映射引用。
- 文件：`research/schema.js`、`executor.js`、`research-report.js`、UI。

### P1-3 测试工件与文档版本不一致

- 现状：`tests/stage40-pingpong.json` 显示 0 观点/0 轮，与 live task 不一致；`STAGE40_AUDIT_REPORT` 头写 0.39。
- 方向：修正文档版本；删除/重建过期工件；测试报告只引用可复现命令与 live task。
- 文件：`docs/STAGE40_AUDIT_REPORT.md`、`tests/stage40-pingpong.json`、`STAGE40_TEST_REPORT.md`。

## 4. P2：产品体验/成本

- 工作台报告页信息密度高：多观点、证据、轮次、引用堆叠；需要折叠/分层。
- 成本/耗时没有显示；研究前没有预算提示。
- 搜索结果筛选维度少（类型之外）。
- 大报告导出/打印/分享格式仍基础。
- 没有真实用户可用性测试；性能只在小样本上验证。

## 5. 复用评估

| 升级 | 可复用现有代码 | 是否新增依赖 | 是否改业务架构 |
| --- | --- | --- | --- |
| P0-1 引用真实性 | executor/evidence/UI | 否 | 否 |
| P0-2 质量分拆解 | executor/UI | 否 | 否 |
| P0-3 自适应跨源 | adaptive/executor/web | 否 | 局部 |
| P0-4 关系 provenance | relations/schema/UI | 否 | 否 |
| P0-5 KB 证据图 | kb/service/schema | 否 | 局部，需迁移 |
| P1 报告版本/追问 | research service/UI | 否 | 局部 |
| P1 子问题映射 | research schema/report | 否 | 局部 |

## 6. 优先级结论

**先修 5 个 P0，不要先做 UI 美化或增加来源。**

理由：

1. 当前“看起来有证据链”比“没有证据链”更危险，因为用户会相信它。
2. 质量分 66 与全文率 0 的矛盾会直接破坏信任。
3. 自适应只搜知乎限制了“通用主题”的真实能力。
4. 规则关系没有 provenance，会让用户把推断当事实。
5. KB 不存 source/evidence，研究成果无法复用为可审计知识。

P1/P2 在 P0 稳定后再做，否则会把不可信的数据做得更漂亮。

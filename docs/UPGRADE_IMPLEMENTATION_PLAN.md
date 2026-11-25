# 升级实施计划：从“可演示”到“可信知识探索”

> 本文件是计划，不代表功能已完成。
> 本轮不修改业务代码、不升级依赖、不更换模型；等待确认后按 P0 → P1 → P2 实施。
> 基线：0.40.0；后端 518/518；真实 Demo 为 `research_a9ffc02e11734f4781e185c4`。

## 1. 升级目标

不是增加更多按钮/来源，而是让用户能够回答三个问题：

1. **这条结论有没有原文支持？**
2. **这份研究到底完成到什么程度？**
3. **我能不能沿着证据继续追问、复用、更新？**

因此优先级固定为：

```
可信度（P0）
  > 可理解/可复用（P1）
  > 性能/视觉（P2）
```

## 2. P0：核心可靠性（必须先做）

### P0-1 建立真实引用/证据验证

**为什么**

- 当前空 excerpt 直接 verified，可能制造假引用。
- 用户看到“1 引用 verified”不等于“这句话有原文”。

**方案**

1. `validateReportCitations`：
   - excerpt 为空 → `unverified` + `reason:"missing_excerpt"`。
   - excerpt 非空 → 要求 sourceId 存在、URL 匹配、原文包含该摘录（现有逻辑保留）。
   - 每条引用记录 `excerptLength/verifiedReason`。
2. 报告/证据链：
   - 每个 `claim` 必须有 `evidenceIds`；无 evidence 的 claim 标 `unverified`。
   - `evidence` 必须有 `sourceId`；无 source 标 `source_missing`。
3. UI：
   - 报告顶部显示“已验证/未验证/无摘录/来源缺失”四类计数。
   - 无摘录引用不能显示绿色“已验证”。

**复用**

- 现有 `validateReportCitations`、`evidence.js`、`research-report.js`、UI 引用列表。

**预计修改文件**

- `agent-core/research/executor.js`
- `agent-core/exploration/evidence.js`
- `agent-core/knowledge/research-report.js`
- `js/knowledge-workspace.js`
- `agent-core/test/test-research-executor.js`
- `agent-core/test/test-knowledge-engine.js`

**影响**

- 旧报告 citationRate 可能下降；这是正确修正。
- 需要更新 Demo/测试报告的“6 verified”表述。

**测试**

- 空 excerpt → 0 verified。
- 部分摘录匹配 → verified。
- 摘录不匹配 → unverified。
- 没有 sourceId → missing_source。
- 历史报告不崩溃，显示“历史未提供摘录”。

**依赖/成本**：无新依赖，无模型费用。

---

### P0-2 拆分质量指标，禁止误导性总分

**为什么**

- 0 全文仍 66 分，用户会误以为“66% 可信”。

**方案**

报告 quality 改为：

```json
{
  "completeness": { "report": true, "analyzedSources": 5, "totalSources": 6, "subquestionsCovered": 3, "subquestionsTotal": 4 },
  "evidence": { "fullTextRate": 0, "verifiedCitationRate": 0, "excerptCoverage": 0, "unverifiedClaims": 4 },
  "coverage": { "sourceCount": 6, "viewpointCount": 4, "contradictionCount": 1, "sourceTypes": { "zhihu": 6, "web": 0 } },
  "score": { "value": 42, "meaning": "综合启发式，不是概率" }
}
```

- 0 全文时 `evidence.score` 必须有上限（例如 30/100），不能与全文研究同档。
- `score` 标注“启发式完成度”，不写“可信度 66%”。

**复用**

- `qualityOf`、报告页 quality 卡、Markdown 导出。

**预计修改文件**

- `agent-core/research/executor.js`
- `agent-core/research/schema.js`
- `js/knowledge-workspace.js`
- `agent-core/test/test-research-executor.js`
- `docs/STAGE40_TEST_REPORT.md` / `DEMO.md`

**测试**

- 0 全文 → evidence 分数低、UI 显示“无全文，结论仅作参考”。
- 6 全文 → 分数提高但仍有“启发式”说明。
- 旧报告字段兼容。

**风险**：Demo 分数下降；比赛材料需更新。正确性优先。

---

### P0-3 自适应探索支持跨来源，并加强停止条件

**为什么**

- 当前只搜知乎，2 轮后来源池枯竭。
- “通用知识探索”不能只在一个平台循环。

**方案**

1. `planNextRound` 输出 query + preferredSource（zhihu/web/any）。
2. executor 按 gap 类型路由：
   - 社区经验/观点 → 知乎。
   - 官方/技术/产品规格 → Web。
   - 价格 → 无电商 API 时直接 BLOCKED，不生成假价格。
3. 每轮记录来源组合；无 Web 能力时显示“仅知乎探索”。
4. 停止条件保留 3 轮/3 查询/总 6，新增“新增有效来源为 0 连续 2 轮”与“gap 无变化”。
5. 用户可手动“继续探索此缺口”；不自动无限。

**复用**

- 现有 `adaptive.js`、`executor.adaptiveExplore`、`web/search.js`、`web/fetch.js`、`gaps.js`。

**预计修改文件**

- `agent-core/exploration/adaptive.js`
- `agent-core/exploration/gaps.js`
- `agent-core/research/executor.js`
- `agent-core/web/search.js`（仅接入，不改防护）
- UI 轮次/缺口展示

**测试**

- 知乎+Web 混合来源研究。
- Web 失败 → 不伪造，标 partial。
- 两轮无新增 → 停止。
- 总预算不超过 6 次搜索。
- 价格 gap → BLOCKED。

**风险**：Web 抓取失败/SSRF 面增加；必须复用现有 fetch 防护。

---

### P0-4 观点关系增加 provenance 与验证

**为什么**

- 规则关系被 UI 呈现为“事实关系”，用户不知道是推断。

**方案**

- 关系边增加：
  - `method`: `rule|model|manual`
  - `confidence`: 0–1
  - `evidenceIds`: string[]
  - `explanation`: 规则/模型给出的简短理由
- 规则关系默认 `method:"rule"`；无证据时 `confidence<=0.4`，UI 显示“推断”。
- 冲突关系必须至少有一条摘录；否则降级为“证据不足”。

**预计修改文件**

- `exploration/schema.js`
- `exploration/relations.js`
- `js/knowledge-workspace.js`
- `test-exploration.js`

**测试**

- scope 不同 vs premise 不同 vs 矛盾词 vs 证据不足。
- 无证据冲突 → 不显示“已证实冲突”。
- UI 标签“规则推断/模型判断/人工确认”。

---

### P0-5 KB 证据图最小闭环

**为什么**

- 当前 KB 只有 report/card/viewpoint，无法沿结论回到来源。

**方案**

- 在现有 KB 内新增内部节点（不必新数据库）：
  - `source`：URL/title/platform/contentStatus/contentRef
  - `evidence`：claim、excerpt、sourceId、status
  - `claim`：viewpoint/结论
- 关系：`evidence_for/evidence_against/cites/derived_from`。
- `depositResearch` 幂等写入；去重按 `taskId+sourceId+claimHash`。
- 不复制正文，只存引用/短摘录；正文留在 research content store。

**预计修改文件**

- `agent-core/kb/schema.js`
- `agent-core/kb/service.js`
- `agent-core/research/executor.js`
- `js/knowledge-workspace.js` / `knowledge-space.js`
- migrations（若新增 schema 字段）
- `test-kb-service.js`

**测试**

- 一次沉淀后：report→evidence→source 可查。
- 重复沉淀不重复节点。
- 无证据 claim 不生成 evidence 边。
- 删除报告不级联删除来源（或明确策略）。
- 旧 KB 数据加载不崩溃。

**风险**：KB 数据量增长；必须限制节点数、去重、可回滚。

## 3. P1：研究体验

### P1-1 报告版本化、追问、继续研究

- 报告保存 `reportVersion`、`parentReportId`、`generatedAt`、`diffSummary`。
- UI 提供“基于此报告追问/更新研究”；追问只引用报告+证据，不重跑全研究。
- 重跑生成新版本，不覆盖旧版本。
- 文件：`research/schema.js`、`service.js`、`knowledge-workspace.js`。

### P1-2 子问题—来源—章节映射

- plan 的每个子问题保存 `sourceIds/analysisIds/reportSection`。
- 报告生成时按映射引用；UI 可展开“这个章节用了哪些来源”。
- 文件：`research/schema.js`、`executor.js`、`research-report.js`、UI。

### P1-3 清理测试工件与文档版本

- 修正 `docs/STAGE40_AUDIT_REPORT.md` 的 0.39.0 版本头。
- 重建 `tests/stage40-pingpong.json` 或删除过期字段；测试报告只引用 live task/可复现命令。
- 文件：`docs/STAGE40_AUDIT_REPORT.md`、`tests/stage40-pingpong.json`、`STAGE40_TEST_REPORT.md`。

## 4. P2：性能与体验

- 报告页分层：摘要/章节/证据折叠，避免一屏堆满。
- 研究前显示预计时间/搜索次数/模型调用；研究后显示实际成本。
- 发现页增加“有原文/有冲突/仅摘要/来源类型”筛选。
- 大报告导出 Markdown/JSON，支持打印。
- 性能基准：6/12/24 来源、3 轮自适应、报告生成时间；当前只有单例 6 来源。

## 5. 实施顺序（建议）

```
Step 0  审计确认：本文件与 5 份审计文档，不改代码
Step 1  P0-1 引用/证据真实性 + 测试
Step 2  P0-2 质量指标拆分 + UI 文案
Step 3  P0-3 自适应跨源 + 停止条件
Step 4  P0-4 关系 provenance
Step 5  P0-5 KB 证据图 + 迁移/回滚
Step 6  P1-1/P1-2 报告版本/子问题映射
Step 7  P1-3 文档/工件清理
Step 8  P2 体验/成本/筛选
```

每一步都必须：

- 先写/改测试，再改实现；
- Mock 与真实测试分开；
- 不降低旧测试断言；
- 数据迁移先备份、失败回滚；
- 不改变 GLM→知乎直答→本地降级主链；
- 不新增依赖，除非单独批准。

## 6. 预计文件影响面

| 模块 | 文件 | P0/P1 |
| --- | --- | --- |
| 引用/证据 | `research/executor.js`、`exploration/evidence.js`、`research-report.js` | P0 |
| 质量 | `research/executor.js`、`research/schema.js`、`knowledge-workspace.js` | P0 |
| 自适应 | `adaptive.js`、`gaps.js`、`executor.js`、`web/search.js` | P0 |
| 关系 | `relations.js`、`schema.js`、`knowledge-workspace.js` | P0 |
| KB | `kb/schema.js`、`kb/service.js`、UI、迁移 | P0 |
| 报告版本 | `research/schema.js`、`service.js`、UI | P1 |
| 文档/工件 | `STAGE40_AUDIT_REPORT.md`、`tests/stage40-pingpong.json` | P1 |

## 7. 风险与防护

| 风险 | 影响 | 防护 |
| --- | --- | --- |
| 引用验证变严导致旧报告分数下降 | 用户以为功能退化 | 解释“修复假阳性”，保留历史报告只读 |
| 质量分重构改变 Demo 叙事 | 比赛材料需重写 | 以“诚实指标”为卖点，不掩盖 |
| 自适应跨 Web 增加失败/SSRF | 稳定性/安全 | 复用 fetch 防护、超时、预算、失败降级 |
| KB 新增节点导致数据量/迁移问题 | 启动失败 | migrations 先备份、节点上限、去重、回滚测试 |
| 关系 provenance 改动 UI 复杂 | 体验下降 | 默认折叠“推断说明”，不增加主视觉负担 |
| 旧报告/旧 KB 不兼容 | 用户数据丢失 | 兼容默认值、不删未知字段、迁移演练 |

## 8. 验收标准（P0 完成）

- [ ] 空 excerpt 不再 verified；报告页四类引用计数一致。
- [ ] 0 全文研究报告不再显示高分“可信”；UI 明确“无全文/仅参考”。
- [ ] 至少一个真实跨源（知乎+Web）研究完成，gap/轮次/停止原因可追溯。
- [ ] 规则关系有 provenance，UI 不把推断当事实。
- [ ] KB 中可从 report→evidence→source 导航；重复沉淀幂等。
- [ ] 全后端、关键浏览器、旧功能回归通过；新测试不降低旧断言。
- [ ] 文档更新实际状态，Mock/真实/未测分开。

## 9. 本轮不做

- 不修改业务代码、不升级依赖、不换模型。
- 不引入 GraphRAG/LangGraph/MCP 运行时。
- 不做自动发布、自动提交比赛、云端服务。
- 不承诺“通用研究已达到生产级”；本计划是把“可演示”推进到“可信”。

> 等待用户确认后，从 P0-1 开始实施。

# 阶段四十三 · 实施计划（STAGE43_IMPLEMENTATION_PLAN）

## 原则
- 增量修复，不重写阶段九/二十三/二十四/三十五/三十七/四十/四十一/四十二的既有结构。
- 只改审计确认有问题的模块；研究 Agent 中已被测试证明正常的模块（证据校验、引用闸门、质量评分、预算/冷却）不做无依据改动。
- 全程不做 Git 写操作；不改历史任务、历史报告、知识库、长期记忆、用户配置。

## 第一批：审计与计划（已完成）
1. 基线：分支/HEAD/工作区/服务/Node 版本记录。
2. 代码取证：报告定位链路、观点卡片渲染、关系分类器、研究执行链。
3. 产出：`STAGE43_PRE_AUDIT_REPORT.md`、本计划。

## 第二批：UI 遗留问题（已实施，待回归收尾）
### 2.1 报告点击定位（`js/knowledge-workspace.js`）
- 新增状态：`state.reportRequestSeq`、`state.reportHighlightTimer`。
- 列表行：`row.dataset.reportId`、激活态 `.is-active`。
- 点击流程：序号自增 → 请求详情 → 序号过期则丢弃 → 失败提示 → `await focusReportDetail(taskId, seq)`。
- `focusReportDetail()`：最多 6 帧等待 `#lks-ws-report-detail` 可见、有高度、`dataset.reportId` 匹配；相对 `.lks-ws-main` 计算偏移并 `scrollTo({behavior:"smooth"})`；加 `.lks-ws-report-focus` 高亮 1600ms。
- 不变量：不改变报告原始数据、不重复创建报告、不影响其他 tab。
### 2.2 观点卡片层级（`js/knowledge-workspace.js` + `css/knowledge-workspace.css`）
- 常显：核心观点、来源链接、证据状态摘要（已验证/候选·推断/关系数）、`conflicts`/`opposes` 关系（最多 2 条）。
- 折叠：`supplements`/`different_scope`/`different_premises` 等次要关系、`explanation`、`premises`、`scope` → `<details class="lks-ws-viewpoint-more"><summary>其他关系与补充说明（N）</summary>`。
- 语义不丢：关系标签、状态（verified/inferred/candidate…）、nuance、置信度、对方来源、按关系状态显示“查看依据”。
### 2.3 测试
- 新增 `tests/browser/stage43.js`：多份真实报告（mock 生成 3 份）验证首/中/末点击定位、快速连点、高亮、激活态、冲突常显、次要折叠与展开、证据状态、来源链接。
- 回归：`stage37`、`stage35`、`stage38`。

## 第三批：研究 Agent 强化（按审计结果最小修改）
### 3.1 关系分类（唯一确认缺口，已实施）
- 新增辅助（`agent-core/exploration/relations.js`）：`leadingScopePhrase()`（句首“在X市场/行业，”与“适合/适用于X”）、`isConditionalClaim()`（如果/若/假如/假设/一旦/倘若）、`latinSubjects()`（Node.js/Python 等拉丁主体）、`leadingVerbObject()`（提升团队效率 vs 提升服务器效率）、`similarObjectHead()`。
- 判定顺序（在既有 `coreRatio` 之前）：跨领域主体 → `unrelated`；动词开头对象不同 → `unrelated`；单侧条件句 → `different_premises(depends_on)`；句首/句末范围不同 → `different_scope(qualifies)`；其余沿用既有顺序。
- 目标：基准 `relations.json` 由 9/15 提升到 15/15，且不破坏 17 条冲突单测。
### 3.2 不做无依据改动的模块
- 搜索：`web/search.js`、`web/relevance.js`、`query-templates.js` 在阶段四十一已通过基准（sources 20/20）；本轮仅复核。
- 证据/引用：`evidence-verify.js`、`report-references.js`、`citationAllowed` 已通过阶段四十/四十一测试；本轮仅复跑。
- 自适应：机制完整、预算受控；真实正向增益在历史任务上为 0，属数据与配额限制，本轮不调整停止策略（避免为分数放宽）。
- 质量评分：不修改权重与公式。

## 第四批：测试
- 单元：`node --test`（关系、冲突、证据、引用、质量、冷却等）。
- 集成/Mock：浏览器 stage43（Mock）、stage37/35/38（Mock）。
- 本地真实：Agent Core + 真实 GLM 单次低成本探针；真实搜索/真实知乎标注为未覆盖范围。
- 全量后端：`npm test`。
- 基准：`stage41-benchmark --label=post`（sources/citations/relations 三组 + 生产快照）。

## 第五批：文档与交付
- `STAGE43_UI_FIX_REPORT.md`、`STAGE43_RESEARCH_QUALITY_REPORT.md`、`STAGE43_SECURITY_REPORT.md`、`STAGE43_TEST_REPORT.md`、`STAGE43_IMPLEMENTATION_REPORT.md`。
- 所有状态只用 PASS / MOCK PASS / LOCAL FIXTURE PASS / PARTIAL / FAIL / NOT TESTED / BLOCKED。

## 风险与回滚
- 关系规则变更影响面：冲突/溯源/探索/论点四套测试 + 基准 15 条；失败则回退到本轮新增的四段判定（保留既有顺序）。
- UI 变更影响面：stage37 报告/观点断言；失败则回退 `renderReports` 点击处理器与 `renderViewpoints` 分层（CSS 可独立保留）。
- 数据风险：本阶段不写历史任务/KB；仅读取。
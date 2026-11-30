# Stage 41 实施报告与最终结论

## 1. 范围与纪律

- 按用户要求完成 Stage 41 的第 2–8 小阶段，**不进入阶段 42**；
- 全程未做任何 Git 写操作（无 add/commit/push/reset/clean/stash/checkout），未重建 0.40 发布包，未修改历史任务、历史报告、KB 与 KB Schema；
- 每个阶段先审计、再最小实现、再跑测试；无法验证的部分一律标 NOT TESTED/PARTIAL，不把 Mock 当真实。

## 2. 各阶段结果

| 阶段 | 内容 | 结论 |
| --- | --- | --- |
| 第二 | 研究质量基准集（20 来源 / 20 引用 / 15 关系标注）与 pre/post 指标 | PASS（关系 9/15 有已知缺口） |
| 第三 | 来源分类 v2（`source-classification-2.0`）+ 查询模板 + 有界 Web 回退 | PASS（真实复盘 9 条 unknown→documentation） |
| 第四 | 引用许可与相关性拆分（`quoteEligible` / `citationAllowed` / `citationReason`）+ 报告提示词硬约束 + UI 标注 | PASS |
| 第五 | Web 预留槽位 2→3（`ceil(limit/2)`，上限 4）+ 满额时仅摘要来源让位给 Web 全文 + 指标 | PASS（真实任务增量 NOT TESTED） |
| 第六 | 真实 Provider 解析 + 真实 Manager + 本地 HTTP 的故障注入（429/1113/401/500/断网/半开） | MOCK PASS |
| 第七 | 工作台来源行展示「可逐字引用 / 仅作背景（原因）」，不隐藏限制 | PASS |
| 第八 | 文档与结论 | PASS |

## 3. 关键数字

- 基准（离线 fixtures）：sources pre 15/20 → post **20/20**；citations 20/20；relations 9/15；
- 生产快照（只读）：68 任务、414 来源、一手 24（5.8%）、引用 verified 76/193（39.4%）；
- 全量后端 **1337/1337 PASS**；
- 浏览器：stage37 8/8、stage35 8/8、stage38 3/3、stage38-lifecycle PASS；
- 真实 GLM 探针：`finish_reason="stop"`、available、0 重试。

## 4. 改动文件

新增：
- `agent-core/exploration/query-templates.js`
- `agent-core/scripts/stage41-benchmark.mjs`、`agent-core/scripts/stage41-replay-classification.mjs`
- `agent-core/test/fixtures/stage41/{sources,citations,relations}.json`
- `agent-core/test/test-citation-layers.js`、`test/test-quota-replacement.js`、`test/test-fault-injection-e2e.js`、`test/test-source-classification-v2.js`、`test/test-query-templates.js`、`test/test-stage41-web-discovery.js`、`test/test-stage41-benchmark.js`
- `docs/STAGE41_PRE_AUDIT_REPORT.md`、`STAGE41_BENCHMARK.md`、`STAGE41_SOURCE_DISCOVERY.md`、`STAGE41_CITATION_EVIDENCE.md`、`STAGE41_ADAPTIVE_RESEARCH.md`、`STAGE41_PROVIDER_RELIABILITY.md`、`STAGE41_TEST_REPORT.md`、本文件

修改：
- `agent-core/exploration/sources.js`（分类 v2、`classifySource`）
- `agent-core/exploration/source-insight.js`（`evaluateQuoteEligibility`、三个引用字段）
- `agent-core/research/executor.js`（模板查询、Web 预算、失败重试、替换策略、引用字段落盘）
- `agent-core/research/schema.js`（新字段白名单）
- `agent-core/knowledge/research-report.js`（引用许可提示词与来源行）
- `agent-core/package.json`（注册 10 个新测试）
- `js/knowledge-workspace.js`（引用许可徽标）
- `tests/browser/mock-agent-core.js`、`tests/browser/stage37.js`（Mock 字段与断言）

## 5. 最终结论：**B — PARTIAL**

理由：

- 达标：基准集可复现；来源分类与发现真实改善（sources 20/20、真实复盘 9 条 unknown→documentation）；引用层把“相关/可引用/可验证”彻底分开并有测试；配额替换与 Web 预留有明确规则；Provider 故障注入在真实解析链路上通过；全量与浏览器回归全绿；历史数据零改动。
- 未达标（如实保留）：
  1. 关系识别仍 9/15，`different_scope` 与 `supplements` 的边界在行业/市场范围与条件句上仍有 6 条缺口；
  2. 真实任务的一手来源比例、配额替换与新来源增量 **NOT TESTED**（本轮不新建真实任务）；
  3. 真实 429 / 欠费 / SW 断连 / 跨进程冷却 **NOT TESTED**；
  4. 200 字可引用阈值未做敏感性分析；
  5. 前端只做最小展示，未做完整引用治理面板。

## 6. 若要转为 A（建议顺序）

1. 用 2–3 个真实研究任务验证配额替换与一手比例（成本可控，半天）；
2. 修关系识别 6 条缺口（优先行业范围 vs 产品范围的边界判定）；
3. 对 `quoteEligible` 长度阈值做 150/200/300 三档离线对比；
4. 前端补“引用受限来源”的汇总计数与筛选；
5. 用真实 429（或测试环境）验证一次冷却恢复路径。

以上均属 Stage 41 余项，不涉及阶段 42。
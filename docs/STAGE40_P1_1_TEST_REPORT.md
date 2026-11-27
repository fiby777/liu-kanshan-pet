# P1-1 跨来源质量增强：测试报告

- 执行时间：2026-11-26
- 版本：0.40.0（未重建发布包）
- 结论：单元/回归/真实任务均通过；真实“知乎 + Web 混合来源”未发生，整体 PARTIAL

## 1. 测试范围

| 层级 | 内容 | 是否真实 |
| --- | --- | --- |
| 单元 | `source-quality` 评分、元数据规范化、独立性、覆盖度、缺口 | 真实断言 |
| 后端集成 | 研究任务 schema 持久化、执行器评估写入、探索缺口合并 | 真实断言 |
| 浏览器（Mock） | 来源评估区块渲染、历史无评估提示、不确定对展示 | Mock 后端，真实 DOM |
| 浏览器（真实） | 连接真实 Agent Core，列表/详情读取真实任务 | 真实 |
| 真实研究 | 真实 GLM + 真实知乎 CLI 生成的研究任务 | 真实 |

Mock 与真实分开记录；Mock 结果不作为真实来源质量结论。

## 2. 单元测试

### `agent-core/test/test-source-quality.js` — 27/27 PASS

| 分组 | 覆盖 |
| --- | --- |
| 元数据（A） | URL 规范化、`[object Object]` 作者、缺失作者/时间 |
| 评分（B） | 7 维权重、缺失维度重归一、可用维度 <3 → unavailable |
| 类型（C） | primary/documentation/personal 分类，原有类型不漂移 |
| 独立性（D） | 同 URL 去重、高相似同作者 duplicate、0.6–0.85 有转载声明 derived、无依据 uncertain 不合并、低相似 independent、短文本 uncertain |
| 覆盖度（E） | 子问题覆盖、类型多样性、可核验比例、requiredMissing |
| 整体（F） | summary 统计、averageScore 仅统计可评估、typeDistribution |
| 缺口（G） | missing_primary_source、incomplete_coverage、去重 |

### 研究任务/执行器/服务

`node --test test/test-research-task.js test/test-research-executor.js test/test-research-server.js` → **20/20 PASS**（含 `sourceAssessment` 经 `normalizeResearchTask` 保留与回读）。

## 3. 全套后端

`cd agent-core && npm test` → **661/661 PASS，EXIT=0**，日志 `tests/backend-p1-1-final.log`。

| 分组 | 数量 |
| --- | --- |
| 主测试 | 559 |
| knowledge | 7 |
| knowledge-server（HTTP） | 4 |
| KB（kb-service 7 + kb-server 4 + evidence-graph 28 + source-quality 27） | 66 |
| learning/agent | 25 |
| 合计 | 661 |

关键相邻回归：`test-adaptive-source-routing` 19/19、`test-quality-v2` 15/15、`test-evidence-verify` 16/16、`test-citation-verification` 12/12、`test-kb-evidence-graph` 28/28。

## 4. 浏览器测试

| 测试 | 结果 | 说明 |
| --- | --- | --- |
| `tests/browser/stage37.js` | **8/8 PASS** | 新增“来源评估”断言：来源/独立/已评估/覆盖度/不确定对；截图 `37-workspace-source-assessment.png` |
| `tests/browser/stage35.js` | **7/7 PASS** | 证据链与知识空间未回归 |
| `tests/browser/stage37-real.js` | **1/1 PASS** | 真实 Agent Core（3210），真实任务列表与详情可打开 |

历史数据兼容：Mock 中不含 `sourceAssessment` 的旧报告显示“历史数据无来源评估”，未推断分数。

## 5. 真实研究任务

### 5.1 修复前发现（`research_618ee6dd9b9a490f93802200`）

- 3 来源完成，作者已规范化（吴怼怼 / Leon / Fonda），无 `[object Object]`。
- `publishedAt` 全为 null。
- `sourceAssessment` 为 null：证明后端写入后**未被 schema 保留**，是真实缺陷而非 UI 问题。

修复：`research/schema.js` 新增 `normalizeSourceAssessment` 并在 `normalizeResearchTask` 中保留；补 `normalizeGap` 引用。

### 5.2 修复后（`research_994b2b7db94e44bb9dbc4fad`）

任务：真实 GLM + 真实知乎 CLI，目标“对比 AI Agent 框架在企业落地中的成本结构与适用场景，至少使用 3 个来源”。
原始输出：`tests/p1-1-real.json`（脚本 `agent-core/scripts/p1-1-real-check.mjs`）。

| 项目 | 实测 |
| --- | --- |
| 状态 | completed / partial |
| 耗时 | 212,755 ms |
| 来源 / 分析 | 3 / 3 |
| 类型 | community ×2、user_experience ×1 |
| 作者 | 吴怼怼、Leon、Fonda；`badAuthors=0`、`missingAuthors=0`、`missingDates=3` |
| sourceAssessment.version | `source-quality-1.0` |
| summary | total 3、assessed 3、averageScore 60、independentCount 3、typeDistribution `{community:2,user_experience:1}` |
| coverage | score 48、subQuestionCoverage 0.13、verifiableRatio 1、requiredMissing `["documentation","official"]` |
| independence | independentCount 3、uncertain 0、clusters 0 |
| 评估缺口 | `missing_primary_source(web)`、`incomplete_coverage(mixed)` |
| 探索缺口类型 | `single_source`、`missing_primary_source`、`incomplete_coverage` |

磁盘复核：`.data/research-tasks/research_994b2b7db94e44bb9dbc4fad.json` 已持久化 `sourceAssessment`（version、summary、coverage、gaps），首条来源 `author="吴怼怼"`、`sourceType="community"`、`publishedAt` 缺失。

## 6. 逐项验收

| 要求 | 结果 | 证据 |
| --- | --- | --- |
| 来源元数据规范化（作者/时间/URL） | PASS | 真实任务无 `[object Object]`；`normalizeSourceMeta` 测试 |
| 7 维评分与缺失维度处理 | PASS | 27/27；真实平均分 60 |
| 独立性判定（含 uncertain 不合并） | PASS | 单测 D 组；Mock UI 显示不确定对 |
| 覆盖度与必需来源类型 | PASS | 真实 requiredMissing `documentation/official`，覆盖 48 |
| 评估进入任务并持久化 | PASS | 修复 schema 后磁盘可读回 |
| 评估进入 UI | PASS（Mock + 真实读取） | stage37 8/8、stage37-real 1/1 |
| 评估缺口进入探索 | PASS | `explorationGapTypes` 含评估缺口 |
| 历史任务只读兼容 | PASS | 无评估显示“历史数据无来源评估”，未改写 |
| 不降低 P0 验证标准 | PASS | `test-evidence-verify` 16/16、`test-citation-verification` 12/12 |
| 不升级 KB Schema | PASS | 仍为 v2，KB 测试 66/66 |
| 真实混合来源（知乎 + Web） | NOT TESTED | 本轮路由只返回知乎来源 |
| 发布包重建 | 未做（按任务书禁止） | — |

## 7. 未测试 / 已知限制

- 真实“知乎 + Web 混合”研究未发生：Web 来源评分、跨类型独立性与必需类型补齐仅在单测/Mock 验证。
- 发布时间缺失导致 recency 维度不可用（知乎 CLI 不返回时间）。
- 来源数 > 12 的评分性能未压测。
- 历史任务未逐个人工截图复核（逻辑只读，但未做视觉抽检）。
- 0.40 发布包未重建，安装包内仍是 P0 版本代码。

## 8. 复现命令

```bash
cd agent-core && npm test
node --test test/test-source-quality.js
cd .. && node tests/browser/stage37.js && node tests/browser/stage35.js
node tests/browser/stage37-real.js
cd agent-core && node scripts/p1-1-real-check.mjs "对比 AI Agent 框架在企业落地中的成本结构与适用场景，至少使用 3 个来源"
```
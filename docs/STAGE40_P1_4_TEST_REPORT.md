# P1-4 自适应研究优化 —— 测试报告

测试日期：2026-11-27
版本：`0.40.0-dev`
环境：Windows + Node 24，真实 Agent Core 运行在 `127.0.0.1:3210`，真实 GLM（`glm-4-flash`）+ 真实知乎搜索 + 真实 Bing Web 搜索。

## 1. 结论速览

| 项目 | 结果 |
| --- | --- |
| 全后端测试 | **758 / 758 PASS**（0 fail） |
| `test/test-adaptive-v2.js`（P1-4 专项） | **27 / 27 PASS** |
| `test/test-research-executor.js` | **23 / 23 PASS**（含新增预算/超时/回退用例） |
| `test/test-web-search-relevance.js` | **4 / 4 PASS** |
| `test/test-exploration.js` | 9 / 9 PASS（旧接口兼容） |
| 浏览器 `stage37`（工作台 8 项） | **8 / 8 PASS** |
| 浏览器 `stage35`（知识库 7 项） | **7 / 7 PASS** |
| 真实完整研究（无预算限制） | 4 次，均 completed/partial，停止原因 `no_new_value` |
| 真实预算耗尽 | 1 次，`budget_exhausted`，PASS |
| 真实超时 | 1 次，`timeout`，PASS |
| 真实取消 | 2 次，`cancelled` + `completion=partial`，PASS |
| 真实“新增来源→质量提升”轮次 | **NOT TESTED**（检索侧未产生新来源） |
| 真实冲突/缺反方驱动轮次 | **NOT TESTED** |

## 2. 后端测试

```bash
cd agent-core
npm test    # 日志：../tests/backend-p1-4-final.log
```

结果（5 个测试进程汇总）：`tests 758 / pass 758 / fail 0`。

各进程：主套件 559+、knowledge 7、knowledge-server 4、KB 系列（含 P1-4 新增）、learning/agent 25。

P1-4 新增/修改的测试：

- `agent-core/test/test-adaptive-v2.js`（27 条）：
  - 缺口：`missing_evidence`（confidence 0.9、observed、basis“绑定证据 0 条”、relatedClaimIds）、`single_source`、`missing_counterargument`（依据“反对关系 0 条”）、`unresolved_conflict`（basis `vp_1↔vp_2`）、`missing_primary_source`（已有 official 时不报）、`missing_source`（technology 要求 documentation+official）、`insufficient_context`（有 FULL_TEXT 时不报）、`outdated_information`（observed=false，confidence ≤0.5）、`incomplete_coverage`（basis 含 `coverage=`）、`missing_price`（blockedReason 含“不可伪造价格”）。
  - 规划：provider/gapId 正确、近义查询去重、相似度阈值、`budget_exhausted`、`timeout`/`cancelled`/`tool_unavailable`、`max_rounds`、`only_blocked_gaps`、`STOP_REASONS` 全覆盖。
  - 决策：`no_new_value`、`marginal_benefit_low`、`key_evidence_sufficient`、仍有高优先级缺口继续、预算优先于轮次。
  - 账本：`evaluateRound` 全字段、无新增时 `marginalBenefit=0` 且 `qualityDelta=0`。
  - 回归：旧 `planNextRound` / `shouldStopAfterRound` 仍可用；缺口查询以研究主题为主。
- `agent-core/test/test-research-executor.js`（23 条，新增 3 条）：
  - 工具预算耗尽 → `completion=partial`、`stopReason=研究工具调用达到本次预算`、`adaptiveStopReason=budget_exhausted`、带“预算耗尽”警告。
  - 超出时间预算 → `completion=partial`、`stopReason=研究超出时间预算`、`adaptiveStopReason=timeout`。
  - 主来源检索失败 → 同一查询回退另一来源并记录 `fallbackSearches`。
- `agent-core/test/test-web-search-relevance.js`（4 条）：无关页丢弃、关键词保留、英文按词匹配、空查询不误伤。

## 3. 浏览器测试

```bash
node tests/browser/stage37.js   # 8/8
node tests/browser/stage35.js   # 7/7
```

`stage37` 新增断言与截图：

- 轮次行显示 `新增独立来源`、`新证据`、`质量 40→47`、`变化 +7`、`边际收益 62%`、`消解缺口 1`、`剩余缺口 1`、`本轮失败：…`。
- 缺口行显示 `仅单一来源`、`置信度 80%`、`观测到`、`依据：…`；推测缺口显示 `规则推测`、`置信度 50%`。
- 停止原因显示中文（“无新增来源”）。
- 截图：`tests/browser/shots/37-workspace-rounds-p1-4.png`。

## 4. 真实运行

脚本：`agent-core/scripts/p1-4-real-check.mjs <goal> <maxSources> [full|cancel] [out]`

```bash
cd agent-core
node scripts/p1-4-real-check.mjs "比较 Node.js 与 Deno 在模块解析和权限模型上的差异，并说明各自适用场景" 6 full ../tests/p1-4-real-final.json
LKS_RESEARCH_MAX_TOOL_CALLS=3 npm start   # 另起服务后跑同一脚本 → 预算耗尽
LKS_RESEARCH_MAX_MS=20000 npm start       # 另起服务后跑同一脚本 → 超时
node scripts/p1-4-real-check.mjs "<goal>" 6 cancel ../tests/p1-4-real-cancel.json
```

| 任务 ID | 配置 | 结果 | 关键数据 |
| --- | --- | --- | --- |
| `research_cb52d4e94b774cb7b82f37aa` | 默认 | completed/partial，`no_new_value` | 6 来源全知乎 PARTIAL_TEXT；1 轮（web 1 次 + 知乎回退 1 次，0 失败，newSources 0）；缺口 10 条；质量 64 |
| `research_03ecae6aa93848edbef2f3a0` | 默认 | completed/partial，`no_new_value` | 3 知乎 + 3 Web；缺口 8 条（single_source×4、missing_counterargument、missing_source official、incomplete_coverage coverage=56、missing_primary_source 0.5）；质量 45 |
| `research_ae38f520c3a74489befcb0b2` | `MAX_TOOL_CALLS=3` | completed/partial，`budget_exhausted` | `toolCalls=3`、6 来源、0 轮；`stopReason=研究工具调用达到本次预算`；警告“工具调用预算耗尽，研究按部分完成结束。” |
| `research_c44229fea896424c96001152` | `MAX_MS=20000` | completed/partial，`timeout` | 约 30s 停止、`toolCalls=8`、6 来源、0 轮；`stopReason=研究超出时间预算` |
| `research_8a83a43ebff14ef5868726f9` | `cancel` | cancelled/partial | 192s 时第 1 篇分析完成后取消；`stopReason=用户取消`；6 来源、`toolCalls=11`，未启动新的分析 |

真实运行暴露并已修复的问题：

1. 账本质量分恒为 `null`（读了不存在的 `qualityOf().overall`）→ 改用 `qualityScoreOf()`，并在无 v2 分时回落 v3。
2. 搜索词是整句主张，Bing 返回无关页 → 缺口查询改为以研究主题为主。
3. Web 结果无相关性判断 → 新增 `isRelevant()` 关键词闸门与 `WEB_NO_RELEVANT`。
4. 缺口重复（16 条 `single_source` + 与 `sourceAssessment.gaps` 重复的 0.5 条目）→ 去重 + 同类上限 4 + 只补缺失类型。
5. 工具预算耗尽/超时只写警告、不写停止原因 → 以任务状态判定并写入 `stopReason` / `adaptiveStopReason` / `completion=partial`。
6. 时间预算只在步骤之间检查，单篇分析会一直跑到结束 → 增加 `deadlineAt`，逐篇分析之间也检查。
7. 取消任务仍显示 `completion=complete` → 取消时写 `completion=partial` 与 `cancelledAt`。

## 5. 未测 / 受限

- **真实“新增来源并提升质量”的轮次：NOT TESTED**。4 次完整真实研究中，第 2 轮都没有新来源（Web 检索失败或返回无关页，知乎条数固定），因此全部停在 `no_new_value`，没有可展示的质量提升样本。
- **冲突/缺反方驱动检索：NOT TESTED**。真实样本未产生 `unresolved_conflict` 或 `missing_counterargument` 触发的新轮次。
- **`outdated_information` 真实触发：NOT TESTED**。知乎来源无 `publishedAt`。
- **报告层 `partialReasons`**：预算/超时/取消时报告尚未生成，`partialReasons` 为空，以 `stopReason` 为准；这是现状限制，不是伪造。
- **`cancelledAt` 持久化**：服务层已写入，但后续执行链保存可能覆盖；停止原因与 `completion` 可靠，`cancelledAt` 仅作辅助。
- 未重建 0.40 发布包，未做安装包验证。

## 6. 复现命令汇总

```bash
cd agent-core && npm test                      # 758/758
cd agent-core && node --test test/test-adaptive-v2.js
cd .. && node tests/browser/stage37.js         # 8/8
cd .. && node tests/browser/stage35.js         # 7/7
```
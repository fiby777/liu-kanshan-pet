# P1-2 全文来源补充验证：测试报告

日期：2026-11-26
被测版本：0.40.0-dev（P1-2 已实现，未重建发布包）
环境：Windows / Node.js 24.22.1 / Agent Core `127.0.0.1:3210` / 真实 GLM（provider `glm`）/ 真实知乎 + 真实 Web

---

## 1. 自动化测试（Mock，不调用模型）

| 套件 | 结果 | 说明 |
| --- | --- | --- |
| `node --test test/test-research-executor.js` | **18/18 PASS** | 含 4 条逐字闸门用例（保留逐字、丢弃改写、`source.excerpt` 逐字提升、非逐字不得提升）；web 截断用例同步 | 新增「Web 正文达到抓取上限时降级为 PARTIAL_TEXT 并标记截断」；原跨来源用例改为断言未截断 Web 来源为 `FULL_TEXT` + `textScope=page` |
| `node --test test/test-arguments.js` | **34/34 PASS** | P1-2 论据/风险/强度/冲突/关系 nuance |
| 全后端 `npm test` | **700/700 PASS**（exit 0） | 559 主 + 7 knowledge + 4 knowledge-server + 105 KB + 25 learning/agent；日志 `tests/backend-p1-2-quote2.log` |

## 2. 浏览器测试（Mock Agent Core，不调用真实模型）

| 用例 | 结果 | 说明 |
| --- | --- | --- |
| `node tests/browser/stage37.js` | **8/8 PASS** | 工作台六 tab、证据链、来源评估、论据/风险/冲突展示 |
| `node tests/browser/stage35.js` | **7/7 PASS** | 知识空间、证据链导航、专题/标签/图谱 |

日志：`tests/browser/result-p1-2-fulltext-stage37.log`、`tests/browser/result-p1-2-fulltext-stage35.log`。

## 3. 真实来源获取（真实网络，不调用模型）

修复后直接验证 Web 全文抓取链路：

- `https://nodejs.org/zh-cn` → `FULL_TEXT`，`textScope=page`，正文 3,474 字，`isTruncated=false`，已落盘。
- `https://node.org.cn/` → `FULL_TEXT`，正文 883 字，已落盘。
- `https://nodejs.cn/` → `FULL_TEXT`，正文 1,676 字，已落盘。
- 截断路径由单测覆盖（60,000 字符 → `PARTIAL_TEXT` + `isTruncated=true`），本轮真实抓取未命中截断。

## 4. 真实端到端研究（真实知乎搜索 + 真实 Web 搜索 + 真实 GLM）

任务：`research_6fcf2102310241d38e3408b4`
目标：对比 Node.js 官方文档与浏览器规范在事件循环与微任务调度上的差异，给出依据与常见误解
参数：`maxSources=6`；状态 `completed / partial`；耗时约 345s；工具调用 16；自适应 1 轮（`no_new_sources`）。

| 指标 | 实测 |
| --- | --- |
| 来源总数 / Web / 知乎 | 6 / 3 / 3 |
| 正文状态 | FULL_TEXT 3、PARTIAL_TEXT 3、SUMMARY_ONLY 0、FAILED 0 |
| 正文落盘 | 6/6（长度与 `contentLength` 一致） |
| 来源类型 | community 3、documentation 1、unknown 2 |
| 逐篇分析 | 6/6 成功 |
| 观点 | 7（全部 `opinion`；7/7 带 `claimId`；跨来源重复 0） |
| 论据 | **0**（premise/data/example/counterexample 均为 0） |
| 风险 | 1（`hasty_generalization`，suspected） |
| 证据强度 | 7 条观点分别 70 / 50 / 70 / 70 / 30 / 70 / 78 |
| 冲突解释 | 0（无对立主张，未触发） |
| 观点关系 | 21 条，全部绑定证据；supplements 15、unrelated 6；nuance extends 6、unrelated 6、无 9 |
| 引用校验 | checked 2、verified 1、excerpt_mismatch 1；evidence_checked 2、verified 0 |
| 报告 | 已生成；GLM 79.8s，`degraded=false`；报告 `partial=true` |
| 来源评估 | `source-quality-1.0`，平均 63，独立 6，覆盖度 75 |

落盘数据：`tests/p1-2-fulltext-real.json`、`tests/p1-2-fulltext-run1.log`、任务文件
`agent-core/.data/research-tasks/research_6fcf2102310241d38e3408b4.json`（只读校验，未修改历史任务）。

### 逐字校验抽样（P0-1 标准未放宽）

| 来源 | 模型引文 | 正文最长公共前缀 | 判定 |
| --- | --- | --- | --- |
| https://nodejs.org/zh-cn | Node.js是一个免费、开源、跨平台的JavaScript运行时环境，它让开发人员能够创建服务器… | 7/65 | `excerpt_mismatch` |
| https://nodejs.cn/ | Node.js 中文网是一个开源的、跨平台的 JavaScript 运行时环境。 | 11/40 | `excerpt_mismatch` |

正文实际为「Node.js® 是一个免费、开源、跨平台的 JavaScri…」「Node.js 是一个开源…」，引文属模型改写。

## 5. 失败项

| # | 失败项 | 原因 | 处置 |
| --- | --- | --- | --- |
| 1 | 论据数 0 | 真实 GLM 的 `supporting_arguments` / `original_evidence` 为空；`source.excerpt` 为改写 | 未伪造、未放宽；等待最小修复方案确认 |
| 2 | 冲突解释 0 | 本次 7 条观点同向，无对立主张 | NOT TESTED（缺少输入，非实现错误） |
| 3 | 跨来源 claimId 对齐 | 本次无同一主张跨来源重复 | PARTIAL / NOT TESTED |
| 4 | 报告质量字段不一致 | `report.quality.citationRate=0` 与 `task.quality.citationRate=17` 口径不同 | 记录为观察项，本轮不修改质量体系 |

## 6. 未测试（NOT TESTED）

- 真实模型返回逐字论据后的完整链路（风险 confirmed、冲突 explainConflict、报告论据段落非空）——需先执行修复方案。
- 采集到含明确价格/规格受限页面时的 BLOCKED 分支（本轮目标无价格缺口）。
- >24 观点的关系截断、超大图谱、移动端。

## 7. 复现命令

```bash
cd agent-core
node --test test/test-research-executor.js
node --test test/test-arguments.js
npm test                                            # 700/700
node scripts/p1-2-fulltext-check.mjs "<研究目标>" 6  # 真实运行（需 3210 上 Agent Core）
node scripts/p1-2-fulltext-check.mjs "<研究目标>" 6 research_6fcf2102310241d38e3408b4  # 只读汇总已完成任务
```
---

## 方案 A 追加验证（2026-11-26）

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| `test/test-research-executor.js` | **18/18 PASS** | 新增 4 条：逐字保留/改写丢弃并记 `verbatimCheck`、正文中不存在的引文清空、`source.excerpt` 逐字可提升为论据、非逐字不得提升 |
| 全后端 `npm test` | **700/700 PASS**（exit 0） | 日志 `tests/backend-p1-2-quote2.log` |
| `tests/browser/stage37.js` | **8/8 PASS** | Mock 工作台/报告/证据链未回归 |
| `tests/browser/stage35.js` | **7/7 PASS** | 知识空间证据链未回归 |
| 真实任务 A（方案 A 前）`research_6fcf2102310241d38e3408b4` | 论据 0 / 风险 1（suspected） | 6 来源、6/6 分析 |
| 真实任务 B（方案 A 后）`research_10e2a87c87734623b3487cde` | 论据 **4**（3 条带逐字摘录）/ 风险 **2**（suspected）/ 冲突 0 | 6 来源（3 FULL_TEXT + 3 PARTIAL_TEXT）、6/6 分析、17 观点全带 claimId、60 关系全绑定证据 |
| 闸门真实丢弃 | 3 条非逐字摘录 | `excerptDropped=3`，改写引文未进入论据 |

真实任务 B 的 `verbatimCheck` 合计：`checked=4, kept=4, dropped=0, promoted=4`。

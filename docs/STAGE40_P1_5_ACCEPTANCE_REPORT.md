# 阶段四十 P1.5 最终冻结与验收报告

> 验收类型：只读验收（未修改业务代码、未改历史任务、未改模型配置、未改知识库数据、未重建发布包）
> 验收时间：2026-11-27
> 版本基线：0.40.0-dev（`manifest.json` / `agent-core/package.json` 均为 0.40.0，未变更）
> 结论口径：PASS / PARTIAL / FAIL / BLOCKED / NOT TESTED 逐项标注，Mock 与真实分离。

## 0. 总体结论

**P1.5 可以冻结，但冻结状态是 PARTIAL**：A-2、B、C 的代码与真实记录可追溯；A 的一手来源成功率仍低；自适应正向收益**没有被真实数据证明**；同时发现 **4 处文档与真实记录不一致**（见第 8 节），只报告不修复。

| 阶段 | 冻结判定 | 依据 |
| --- | --- | --- |
| A 一手来源进入 | PARTIAL | 结构性缺陷已修；13 个真实任务中 **4 个**拿到 official/documentation 全文（`product`、`product2`、`tech8`、`primary` 的 `nodejs.org/zh-cn`）；1 次只读重放不计入分母 |
| A-2 三项补充修复 | PASS | 整形、轮次槽位、首页识别均真实生效（tech5–8 / tech3 / product2） |
| B 证据覆盖与引用 | PARTIAL | 重放 verified 0→3 真实成立；真实知乎来源仍只有摘要 |
| C 自适应正向收益 | PARTIAL | 判定与配额停止真实生效；三例 `positive:false`，无正向样本 |

## 1. 代码变更核对

以 `git diff --ignore-space-at-eol` 为准（仓库工作区为 CRLF，未加该参数会把整文件算成改写）：

```
agent-core/exploration/adaptive.js         |  22 +
agent-core/exploration/gaps.js             |  29 +-
agent-core/knowledge/research-report.js    |  12 +
agent-core/package.json                    |   2 +-
agent-core/research/evidence-verify.js     |  19 +-
agent-core/research/executor.js            | 255 +++++++++++++++++--
agent-core/research/schema.js              |  22 +
agent-core/test/test-evidence-verify.js    |  27 +-
agent-core/test/test-p0-research-timeout.js|   7 +-
agent-core/test/test-web-search-relevance.js | 10 +
agent-core/web/fetch.js                    |   9 +
agent-core/web/search.js                   |  15 +-
css/knowledge-workspace.css                |  11 +
js/knowledge-workspace.js                  |  20 +-
```

新增文件：

- `agent-core/research/evidence-coverage.js`
- `agent-core/test/test-source-acquisition.js`、`test-evidence-coverage.js`、`test-adaptive-effect.js`
- `agent-core/scripts/p1-5-a-real-check.mjs`、`p1-5-b-replay.mjs`、`p1-5-c-real.mjs`

逐条核对结果：

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| A：配额预留 `reserveWebSlots` | PASS | `executor.js` 中存在，注释说明 non-adaptive 返回 0 |
| A：`rejectedByQuota` / `sourceStats` / `searchAttempts` | PASS | 真实任务 `research_959711b...` 有 `rejectedByQuota: 42` |
| A：Web 优先/回退 + `limit` 参数名 | PASS | 单测 `test-source-acquisition` 覆盖 |
| A-2：`shapeInitialWebQuery` | PASS | tech5–8 检索词均为“主题 官方 文档” |
| A-2：`isHomepageUrl` + `pageKind` | PASS | `ai.baidu.com`（62 字）、`python.org`（123 字）均 SUMMARY_ONLY |
| A-2：首页不被后续升级覆盖 | PASS | `shouldUpgrade` 含 `pageKind !== "homepage"` |
| 检索缺陷：两字母词 | PASS | `queryTokens` 正则 `{1,}`；`test-web-search-relevance` 5/5 |
| 检索缺陷：XML/RSS 与 UA | PASS | `fetch.js` 允许三种文本类型 + `userAgent` |
| B：引用借用已验证摘录 | PASS | 重放 `research_aa792b...` verified 0→3，`excerpt_borrowed: 3` |
| B：报告 prompt 逐字片段 | PASS | `research-report.js` 的 `quotablePassages` |
| C：`judgePositiveEffect` 六条判据 | PASS | `adaptive.js` 导出，单测 8/8 |
| C：`source_quota_exhausted` | PASS | 真实任务 `research_6a1796d...`、`research_3e52b02...` 均触发 |
| C：UI 增量/配额展示 | PASS | `js/knowledge-workspace.js` + `.lks-ws-round` 样式，截图 `37-workspace-rounds-p1-4.png` |

## 2. 文档核对

| 文档 | 存在 | 内容与实现一致 | 说明 |
| --- | --- | --- | --- |
| `docs/STAGE40_P1_5_QUALITY_TEST_REPORT.md` | PASS | PARTIAL | 第 12.3 节“缺反方”一行搜索次数与任务级 `sourceStats` 不一致（见 D3） |
| `docs/STAGE40_P1_5_FINAL_REPORT.md` | PASS | PARTIAL | tech5–7 用时与“10 次真实运行”计数不准确（见 D1、D2、D4） |
| `docs/STAGE40_P1_5_IMPLEMENTATION_PLAN.md` | PASS | PASS | 含 A / B / C 三段“实施状态” |
| `docs/STAGE40_IMPLEMENTATION_REPORT.md` | PASS | PASS | 已追加 P1.5 章节与文档索引 |
| `docs/STAGE40_P1_5_AUDIT_REPORT.md` | PASS | PASS | 第一阶段审计原文保留 |
| `docs/STAGE40_P1_5_TEST_REPORT.md` | PASS | PASS | 已加命名说明，指向知识图谱版，避免与质量专项混淆 |

## 3. 真实研究任务核对（任务文件只读）

| # | 任务 ID | 状态 | 用时 | 来源数 | 文件 mtime |
| --- | --- | --- | --- | --- | --- |
| 1 | `research_a8283b22d6a14c249fdbf791` | completed/partial | 461s | 5 | 11-27 11:48 |
| 2 | `research_56e86ee361324ca0a3827186` | completed/partial | 632s | 5 | 11-27 11:59 |
| 3 | `research_dcf23dabe41c47ac9a969de5` | completed/partial | 406s | 4 | 11-27 12:05 |
| 4 | `research_3a2007c179db4f0db1704ca9` | completed/partial | 321s | 4 | 11-27 13:15 |
| 5 | `research_6011e55009f44fb88eb1c2b4` | completed/partial | 491s | 4 | 11-27 13:10 |
| 6 | `research_c7309865e840431a9710ac46` | completed/partial | 687s | 5 | 11-27 14:20 |
| 7 | `research_959711b8673d43b6b5177232` | completed/partial | 185s | 5 | 11-27 15:12 |
| 8 | `research_6a1796d2bdad4fc3a5f4f542` | completed/partial | 316s | 5 | 11-27 15:17 |
| 9 | `research_3e52b02388a949df9ace6f7c` | completed/partial | 150s | 3 | 11-27 15:20 |
| 10 | `research_aa792b9471b04bd9b4375fc5` | completed/partial | —（只读重放） | 6 | **11-26 13:45（未变）** |

补充说明：P1.5 期间还产生 4 个同族任务（`research_3a4612a...`、`research_9bcf8ae...`、`research_10ff5f7...`、`research_b3109eb...`），对应 tech2 与 tech5–7；因此最终报告里“10 次真实运行”的计数不准确（见 D2）。

- 历史任务未被改写：`research_aa792b...` 的 mtime 仍是 11-26 13:45；`research_38dc2bce...` 为 13:28（早于 B5 重放 14:37）；`research_7c2e6be...` 为 10:03。**PASS**。

## 4. 测试记录核对

| 项 | 声明 | 实际核对 | 结果 |
| --- | --- | --- | --- |
| 全后端 | 817/817 | `tests/backend-c.log`：`tests 817 / pass 817 / fail 0`，EXIT=0 | PASS |
| 新单测注册 | 4 个新文件 | 命令行含 `test-source-acquisition.js`、`test-evidence-coverage.js`、`test-adaptive-effect.js`；`test-evidence-verify.js` 已在内 | PASS |
| `stage37` | 8/8 | `tests/browser/results-stage37.json` 8 行全 PASS | PASS |
| `stage35` | 8/8 | `tests/browser/results-stage35.json` 8 行全 PASS | PASS |
| 失败记录保留 | 不允许删除 | `tests/backend-*.log`、`tests/p1-5-*`、旧 `p1-5-a-tech2..7.json` 均在 | PASS |
| Mock 与真实分离 | 必须区分 | 文档中 Mock（stage37 的 `effect`/`quotaBlocked`）与真实任务分列 | PASS |

## 5. 未改动项核对

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 知识库 Schema v2 | PASS | `git status -- agent-core/kb` 为空；`KB_SCHEMA_VERSION` 未改 |
| 模型路由 / Provider | PASS | `agent-core/providers/*`、`model-center.js` 无改动；`.data/models.json` mtime 11-19、`credentials.json` 11-21 |
| 上下文系统 | PASS | `agent-core/context/*` 无改动 |
| 阶段 38 DAG 执行机制 | PASS | `agent-core/agent/*` 无改动；`test-agent-dag` 在 817 中通过 |
| 0.40 发布包 | PASS | `release/*.zip` mtime 为 11-22；“未重建”成立 |
| 阶段四十一 | PASS | 未创建任何阶段 41 文档或代码 |

## 6. 必须保留的真实结论（逐条复核）

| 结论 | 是否成立 | 证据 |
| --- | --- | --- |
| C 三类真实缺口任务均未达正向收益 | 成立 | 三例 `effect.positive === false` |
| 未放宽 `judgePositiveEffect()` | 成立 | 六条判据未改；三例均被如实判 false |
| 未把新增来源数量等同研究收益 | 成立 | `primary` 新增 2 来源但质量 38→20、判定 false |
| 未把 Mock 写成真实模型 | 成立 | stage37 Mock 与真实任务分节记录 |
| 未把未消解缺口写成正向成功 | 成立 | 三例 `resolvedGapIds` 均 0，判定 false |
| 保留三个遗留问题 | 成立 | 相关性闸门偏松、知乎空转、查询模板化均在最终报告第 5 节 |

## 7. 遗留问题（保留，不修）

1. **中文相关性闸门偏松**：`dictionary.cambridge.org` 20438 字页面被当作 FULL_TEXT 收下，质量 38→20。
2. **知乎搜索空转**：两例各 14 次知乎检索 0 命中，`rejectedByQuota` 42。
3. **缺口查询模板化**：部分轮次查询仍为“补充 该子问题 资料”。
4. 一手来源成功率低（13 个真实任务中 4 个拿到 official/documentation 全文；1 次只读重放不计入分母）。
5. Token 成本不可得（GLM 无 usage），仅记录耗时与调用次数。

## 8. 文档与真实记录的差异（只报告，未修改）

| 编号 | 位置 | 文档值 | 实际值 | 影响 |
| --- | --- | --- | --- | --- |
| D1 | `STAGE40_P1_5_FINAL_REPORT.md` §2 | “tech5–7 各 427s” | 427s / **306s** / **506s**（`research_9bcf8ae…`、`research_10ff5f7…`、`research_b3109eb…`） | 时间数字不准，不影响结论 |
| D2 | `STAGE40_P1_5_FINAL_REPORT.md` §2、§5 | “10 次真实运行” | P1.5 实际产生 **13 个真实任务** + 1 次只读重放 | 计数偏少；“拿到一手全文”的次数应为 4 次，分母 13（见 D4） |
| D3 | `STAGE40_P1_5_QUALITY_TEST_REPORT.md` §12.3 | 缺反方例“4 次（知乎 1、Web 2、失败 1）” | 任务级 `sourceStats`：`searchTotal 4 / zhihuSearches 3 / webSearches 1 / failedSearches 0`；1/2/1 是**轮次级**数字 | 混淆了任务级与轮次级计数 |
| D4 | `STAGE40_P1_5_FINAL_REPORT.md` §5 | “10 次真实运行中只有 3 次” | 真实比例 **4/13**：`product`、`product2`、`tech8`、`primary`（`nodejs.org/zh-cn` documentation FULL 3474）；初次判断漏掉 `primary`，已在修正中补上 | 结论方向正确，计数与样本都不准 |

以上差异均为文档表述问题，**未修改任何文档或代码**，按验收要求只报告。

## 9. 最终回答

1. **P1.5 是否可以冻结？**
   可以冻结，状态为 **PARTIAL**。代码、测试与真实任务可追溯；但需在下一轮开始时先修正 D1–D4 四处文档计数（纯文档修改），并在冻结说明中保留“自适应正向收益未证明”。

2. **哪些能力已经得到真实验证？**
   - 来源配额预留与“没位置/搜不到”区分（`rejectedByQuota` 3/42，两例 `source_quota_exhausted`）。
   - 初始 Web 检索整形（tech5–8 检索词均为“主题 官方 文档”）。
   - 站点首页识别（`ai.baidu.com` 62 字、`python.org` 123 字 SUMMARY_ONLY，且不被升级覆盖）。
   - Web 一手来源可进入 Pipeline（tech8 `ibm.com` official FULL 29928 字；product/product2 `apple.com` official）。
   - 引用可复用同来源已验证摘录并重新逐字校验（重放 verified 0→3，原任务文件未改写）。
   - 停止原因如实记录（`marginal_benefit_low`、`source_quota_exhausted`）。

3. **哪些能力只有代码或 Mock 测试支持？**
   - UI 的“增量：正向（六条判据全部满足）”绿态（仅 Mock 数据触发，真实任务全是未满足）。
   - `quotaBlocked` 的前端展示（真实任务有数据，但 UI 断言来自 Mock）。
   - 首页“不被后续升级覆盖”的对抗场景（仅单测）。
   - XML/RSS 抓取分支与自定义 UA（仅单测）。
   - `sourceStats`/`searchAttempts` 的完整字段消费（真实任务只验证了部分计数）。

4. **自适应研究正向收益是否已经得到证明？**
   **没有。** 三类真实缺口任务全部 `positive: false`；`primary` 甚至出现质量下降（38→20）。当前结论是“能如实判定没有收益”，不是“产生了收益”。

5. **相关性闸门是否需要进入下一轮专项优化？**
   **需要。** 中文长词/词典类页面误收已造成真实质量下降（38→20），建议作为下一轮专项，而不是继续在 P1.5 内调整阈值。

6. **是否建议进入阶段四十一？**
   **不建议。** 建议先完成两件事：① 修正 D1–D4 文档计数并补一份冻结说明；② 做“相关性闸门”专项。之后再评估是否进入阶段四十一。

---

验收人：自动化只读核对（未改代码/文档/数据/发布包）
证据文件：`tests/backend-c.log`、`tests/browser/results-stage37.json`、`tests/browser/results-stage35.json`、`tests/p1-5-a-*.json`、`tests/p1-5-c-*.json`、`tests/p1-5-b-replay.json`、`agent-core/.data/research-tasks/*.json`
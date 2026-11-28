# 阶段四十 P1.5 文档统计修正报告

- 版本：0.40.0-dev（未重建发布包）
- 日期：2026-11-27
- 范围：仅修正文档中的统计数字与计数口径，**未修改业务代码、历史研究任务、KB Schema、模型路由、发布包**
- 依据：`agent-core/.data/research-tasks/*.json`（13 个 P1.5 真实任务）、`tests/p1-5-a-*.json`（脚本侧实测）、`tests/p1-5-b-replay.json`（只读重放）

## 1. 核对方法

1. 先按时间与任务 ID 从 `.data/research-tasks/` 列出 P1.5 期间产生的全部任务文件（mtime 2026-11-27 11:00 之后），得到 13 个真实任务。
2. 用时以脚本输出（`tests/p1-5-a-tech5..7.json` 的 `elapsedMs`）为准；同时读任务文件 `timings.request_received → timings.completed` 交叉核对。
3. `sourceStats` 直接读任务文件的 `sourceStats` 字段（任务级）；轮次级数字读 `adaptiveRounds[].zhihuSearches/webSearches/failedSearches`。
4. 一手全文按“任务 sources 中 `sourceType ∈ {official, documentation, academic, primary}` 且 `contentStatus === "FULL_TEXT"`”逐任务枚举，不以记忆或标题判断。
5. 只读重放（`research_aa792b9471b04bd9b4375fc5`）不计入真实运行分母。

## 2. 四项差异的核对结果

| 编号 | 原文档写法 | 核对结果 | 证据 |
| --- | --- | --- | --- |
| D1 | tech5–7 “各 427s” | **427s / 306s / 506s**（脚本实测）；任务文件 `timings` 为 425s / 305s / 503s，差值来自脚本创建任务与收尾开销 | `research_9bcf8aebfd5f43328a7c3b35`、`research_10ff5f727952461daf95a2ee`、`research_b3109ebac7624ceb86db0e9c` |
| D2 | “10 次真实运行” | **13 个真实任务 + 1 次只读重放** | 13 个任务文件：`a8283b22`、`56e86ee3`、`dcf23dab`、`3a2007c1`、`3a4612a6`、`6011e550`、`9bcf8aeb`、`10ff5f72`、`b3109eba`、`c7309865`、`959711b8`、`6a1796d2`、`3e52b023` |
| D3 | 缺反方例 “4 次（知乎 1、Web 2、失败 1）” | 任务级 `sourceStats`：`searchTotal 4 / zhihuSearches 3 / webSearches 1 / webFailed 0`；**轮次级**才是知乎 1、Web 2、失败 1 | `research_6a1796d2bdad4fc3a5f4f542.json` 的 `sourceStats` 与 `adaptiveRounds[0]`；`searchAttempts` 四条为 zhihu(+3)、web(+2)、zhihu(+0)、zhihu(+0) |
| D4 | “10 次真实运行中只有 3 次拿到一手全文”（3/13） | **4/13**：`product`（`apple.com/iphone/` official FULL 29999）、`product2`（同一来源）、`tech8`（`ibm.com` official FULL 29928）、**`primary`（`nodejs.org/zh-cn` documentation FULL 3474）** | 逐任务枚举结果；`primary` 的该来源在初次判断中被漏掉，本次补上 |

D4 的修正说明：原判断只提到 product、product2、tech8 三个任务；按“official/documentation/academic/primary 且 FULL_TEXT”条件重新枚举后，`research_959711b8673d43b6b5177232` 的 `https://nodejs.org/zh-cn`（`sourceType=documentation`、`contentStatus=FULL_TEXT`、`contentLength=3474`）同样满足条件，因此真实比例是 **4/13**，不是 3/13。

## 3. 逐文件修改

| 文件 | 位置 | 原文 → 修正 |
| --- | --- | --- |
| `docs/STAGE40_P1_5_FINAL_REPORT.md` | §2 运行清单 | 合并行“tech5–7 / 三次复跑 / 各 427s” → 拆成 tech5 427s、tech6 306s、tech7 506s 三行，并补齐三个任务 ID |
| `docs/STAGE40_P1_5_FINAL_REPORT.md` | §5 第 4 条 | “10 次真实运行中只有 3 次”（tech8、product、product2）→ “13 个真实任务中只有 4 次”（product、product2、tech8、primary 的 `nodejs.org/zh-cn`），并注明 1 次只读重放不计入分母 |
| `docs/STAGE40_P1_5_FINAL_REPORT.md` | §6 NOT TESTED | “当前仅 10 次真实运行” → “当前仅 13 个真实任务 + 1 次只读重放” |
| `docs/STAGE40_P1_5_QUALITY_TEST_REPORT.md` | §12.3 缺反方观点行 | “4 次（知乎 1、Web 2、失败 1）” → 明确区分任务级（知乎 3、Web 1、失败 0）与轮次级（知乎 1、Web 2、失败 1） |
| `docs/STAGE40_P1_5_ACCEPTANCE_REPORT.md` | §1 结论表 A 行 | “13 次真实运行中 3 次” → “13 个真实任务中 4 个”（列出四个任务） |
| `docs/STAGE40_P1_5_ACCEPTANCE_REPORT.md` | §9 第 4 条 | 同步为 4/13 |
| `docs/STAGE40_P1_5_ACCEPTANCE_REPORT.md` | §13 D4 行 | 结论由“3/13（product、product2、tech8）”修正为“4/13（+ primary）”，并注明初次判断漏项 |
| `docs/STAGE40_IMPLEMENTATION_REPORT.md` | P1.5 章节末 | “10 次真实研究（含 tech8…）” → “13 个真实任务 + 1 次只读重放（含 tech8…、primary 的 `nodejs.org/zh-cn` documentation 全文 3474 字…）” |

`docs/STAGE40_P1_5_IMPLEMENTATION_PLAN.md` 中没有出现 D1–D4 涉及的计数（只有测试条数与实施状态），核对后**无需修改**。

## 4. 跨文档一致性核对

| 事实 | FINAL_REPORT | QUALITY_TEST_REPORT | IMPLEMENTATION_REPORT | ACCEPTANCE_REPORT | 一致 |
| --- | --- | --- | --- | --- | --- |
| tech5/6/7 用时 | 427/306/506s | 未列（只列结果） | 未列 | 427/306/506s | 是 |
| 真实任务数 | 13 + 1 重放 | 13（§12.3 三例为其中缺口任务） | 13 + 1 重放 | 13 + 1 重放 | 是 |
| 一手全文比例 | 4/13 | 未给比例（只列来源） | 4 次（列出任务） | 4/13 | 是 |
| 缺反方 sourceStats | 未列 | 任务级 3/1/0，轮次级 1/2/1 | 未列 | D3 行已说明 | 是 |
| 全后端测试 | 817/817 | 817/817 | 817/817 | 817/817 | 是 |

## 5. 未改动项（按约束）

- 业务代码：未改（`git status` 仅包含本报告与上述 5 份文档的文本修改）。
- 历史研究任务文件：未改（`research_aa792b9471b04bd9b4375fc5.json` 等 mtime 保持原值）。
- 知识库 Schema v2、模型路由、上下文系统、阶段 38 DAG：未触碰。
- 0.40 发布包：未重建（`release/*.zip` mtime 仍为 11-22）。
- 阶段四十一：未进入。

## 6. 结论

D1–D4 已按原始任务记录逐项核对并修正；其中 D4 的结论从 3/13 修正为 4/13（新增 `primary` 的 `nodejs.org/zh-cn` documentation 全文样本）。修正后五份文档在用时、任务数、一手全文比例、`sourceStats` 口径与测试计数上互相一致，且未改动任何业务代码、历史数据或发布产物。
# Stage 41 · 研究质量评估基准（评估基准集与指标定义）

本文件记录 Stage 41 第二阶段建立的**可复核评估基准**：三组人工标注集、指标公式与分母、真实数据快照，
以及 pre / post 对比结果。基准集只用于判断“改动是否让质量变好”，不用于宣称真实抓取能力。

- 阶段基准版本：`stage41-benchmark-1.0`
- 生成脚本：`agent-core/scripts/stage41-benchmark.mjs`（只读，不写任何历史任务/KB）
- 基准数据：`agent-core/test/fixtures/stage41/{sources,citations,relations}.json`
- 输出：`tests/stage41-benchmark-pre.json`、`tests/stage41-benchmark-post.json`
- 完整性测试：`agent-core/test/test-stage41-benchmark.js`（F1–F5）

## 1. 基准集构成

| 组 | 文件 | 数量 | 标注内容 |
| --- | --- | --- | --- |
| 来源质量 | `sources.json` | 20 | `sourceType`、`authority`（primary/secondary/community/unknown）、`eligible` |
| 引用验证 | `citations.json` | 20 | 期望 `reviewStatus`、`verificationReason`、`evidenceEligible` |
| 观点关系 | `relations.json` | 15 | 期望关系类型（conflicts / different_scope / different_premises / supplements / unrelated） |

所有样本的 `labels` 均为**人工标注**，`description` 中已声明：来源正文为“人工参考样本”，不是生产抓取快照；
因此这组数字衡量的是**判定逻辑**（分类、验证、关系），不是真实抓取成功率。真实抓取能力另由
`tests/stage41-audit.json` 的 68 个历史任务统计（第三阶段报告中引用）。

### 1.1 来源基准（20 条）

覆盖类别：`documentation`（docs.python.org、docs.rs、pkg.go.dev…）、`official`（developer.mozilla.org、
learn.microsoft.com、platform.openai.com/docs、api-docs.deepseek.com 等官方子站）、`academic`（arxiv、nature）、
`primary`（官方仓库 README、官方发布说明）、`community`（Stack Overflow、GitHub Issue、知乎）、
`user_experience`（个人博客/论坛）、`commercial`（电商/厂商营销页）、`news`、`unknown`。

标注口径（与既有 taxonomy 一致）：

- 官方品牌子站（`developer.mozilla.org`、`learn.microsoft.com`、`platform.openai.com/docs`、
  `api-docs.deepseek.com`）归 **official**；`documentation` 指纯文档站（docs.python.org、docs.rs、docs.npmjs.com 等）。
- 官方仓库的 README / 发布说明归 **primary**（一手工程事实），博客教程归 **user_experience**。
- 仅凭标题无法判断时必须标 `unknown`，不允许“猜”。

### 1.2 引用基准（20 条）

覆盖六类结果：`exact_excerpt`、`excerpt_mismatch`、`missing_excerpt`、`content_unavailable`、`source_missing`、
`missing_evidence`。样本包含：逐字一致、仅空白/换行差异、零宽字符、NFKC 等价（① vs 1）、NBSP/全角空格、
模型概述（非原文）、摘要冒充原文、多来源中部分缺失、`cacheMissing`（无法读到正文）。

### 1.3 关系基准（15 条）

| 期望类型 | 条数 | 代表样本 |
| --- | --- | --- |
| conflicts | 4 | 同对象同范围反向结论；同动词模态对立（“可以取代” vs “不会取代”） |
| different_scope | 3 | 行业不同、团队阶段不同、市场不同 |
| different_premises | 2 | 条件句前提不同、门槛限定 |
| supplements | 5 | 互补/扩展/同向补充 |
| unrelated | 1 | 讨论对象不同（不同语言、不同系统） |

## 2. 指标定义与分母

### 2.1 来源指标

- `sourceAccuracy = 类型与标注一致的条数 / 20`（分母固定为 20，缺样本即 fail）
- `typedCoverage = 非 unknown 条数 / 20`（衡量“能不能判定”，不是准确率）
- `primaryPrecision = 判为一手的条数中标注确实为一手的比例`
- `primaryRecall = 标注一手的条数中被判出一手的比例`
- `eligibleAgreement = eligible 判定与标注一致的比例`

### 2.2 引用指标

- `citationAccuracy = 状态与理由都一致的条数 / 20`
- 分组：`verified`（`reviewStatus=verified`）、`failed`（带失败理由）、`hidden`（摘录被隐藏）
- 每条同时校验 `evidenceEligible`，避免“来源不可用却算通过”

### 2.3 关系指标

- `relationAccuracy = 关系类型与标注一致的条数 / 15`
- 只比较类型，不比较 nuance/置信度（后者在观点阶段单独统计）

### 2.4 生产快照（只读）

每次运行同时统计当前 `.data` 的真实分布，用于确认“改动没有改变历史数据”：
任务数、来源数、一手来源比例、引用 verified 比例、自适应轮次正向数。历史任务只读，任何写入都视为异常。

## 3. pre / post 对比（HEAD `71adba0`）

| 指标 | pre（审计基线） | post（第二、三阶段后） | 说明 |
| --- | --- | --- | --- |
| sources accuracy | 15/20 = 0.750 | **20/20 = 1.000** | 靠域名扩展 + `contentKind` 兜底 + 标注口径统一 |
| sources typed coverage | 0.850 | 0.900 | 仍有 2 条 `unknown`，属“证据不足保持 unknown” |
| primary precision | 1.000 | 1.000 | |
| primary recall | 0.923 | **1.000** | |
| citations accuracy | 20/20 = 1.000 | 20/20 = 1.000 | 第二阶段未改引用逻辑，保持不变 |
| relations accuracy | 9/15 = 0.600 | 9/15 = 0.600 | 属第五阶段（多观点）范围，本阶段未动 |
| 生产：68 任务一手来源 | 24/414 = 0.058 | 24/414 = 0.058 | 历史数据只读，不应变化 |
| 生产：引用 verified | 76/193 = 0.394 | 76/193 = 0.394 | 同上 |
| 生产：自适应正向 | 0/51 | 0/51 | 同上 |

### 3.1 关系基准的 6 条失败（真实缺口，留待第五阶段）

| 样本 | 标注 | 当前判定 | 缺口 |
| --- | --- | --- | --- |
| r05 | different_scope | conflicts | “在制造业 / 在软件开发行业”这类行业范围限定未被识别 |
| r06 | different_scope | conflicts | “成熟团队 / 初创团队”这类对象阶段限定未被识别 |
| r07 | different_scope | conflicts | “在中国市场 / 在欧洲市场”这类市场范围限定未被识别 |
| r09 | different_premises | conflicts | “如果算力成本持续下降”条件句未被当作前提 |
| r13 | unrelated | supplements | 仅共享“模块解析”领域词，讨论对象不同 |
| r14 | unrelated | supplements | 仅共享“效率”泛词 |

结论：关系判定仍是“同对象 + 反向”优先，缺少**范围/前提抽取**。这不是基准集标注错误，`relations.json`
的 `note` 已写明预期；第五阶段需要加入范围限定与前提抽取，而不是放宽基准。

## 4. 使用方式

```bash
cd agent-core
node scripts/stage41-benchmark.mjs --label=pre    # 或 --label=post / --label=<自定义>
```

脚本同时输出控制台摘要与 JSON；`production` 段包含真实任务统计，`fixtures` 段包含三组标注集明细
（每条都带 `passed` 与 `actual`，便于定位）。阶段验收时要求：**来源与引用指标不得回退**，关系指标只允许
在“判定逻辑有对应修改 + 人工抽检假阳性”的前提下变化。

## 5. 限制

- 标注集规模小（20/20/15），只适合回归对比，不能代表全领域准确率；报告中使用“小样本”表述。
- 来源标注中的正文是人工参考样本，不代表真实抓取文本；真实一手来源比例仍以 68 个历史任务统计为准。
- 关系基准未覆盖英文、跨语言、长文多跳；后续阶段继续扩充。
- 生产快照的分母随任务增长而变，跨版本比较必须使用同一 dump 时间点（本文件的两列均为 `71adba0` 的只读快照）。
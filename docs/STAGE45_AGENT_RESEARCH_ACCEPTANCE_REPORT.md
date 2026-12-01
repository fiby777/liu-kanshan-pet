# 阶段四十五：Agent 研究端到端验收报告

测试日期：2026-12-01
环境：真实 Agent Core 0.40.0 + 真实 GLM-4-Flash + 真实搜索（知乎 / Bing）
结论：**PARTIAL**（三类任务全部真实执行并产出报告，但每个任务仅 2 个来源，深度不足）

## 1. 测试任务

| 类型 | 任务 ID | 问题 |
| --- | --- | --- |
| 基础研究 | `research_81b154c73dbe4964962c9210` | Agent 的基本概念、核心技术与主要应用 |
| 多观点 | `research_2405f742e1664d6c8d16346d` | AI Agent 是否改变软件开发模式，支持/反对及依据 |
| 深度探索 | `research_0a25924a385447f589336e57` | 工具调用、上下文管理、任务规划之间的关系与学习点 |

数据源：`tests/stage45-research-acceptance.json`（只读汇总，任务由真实 `/research` 执行生成，未触发新模型调用）。

## 2. 结果

| 指标 | 基础 | 多观点 | 深度 |
| --- | --- | --- | --- |
| 状态 | completed | completed | completed |
| 完整性 | **partial** | **partial** | **partial** |
| 耗时 | 542 s | 755 s | 189 s |
| 来源数 | 2 | 2 | 2 |
| 引用逐字校验 | 2/2 verified | 2/2 verified | **0/2 verified** |
| 证据条目 | 2（2 verified） | 2（2 verified） | 1（1 verified） |
| 质量分 | 65 | 74 | 54 |
| 观点数 | 4 | 8 | 3 |
| 关系数 | 6 | 28 | 3 |
| 知识缺口 | 9 | 12 | 7 |
| 停止原因 | `no_new_queries` | `no_new_queries` | `no_new_queries` |

平均耗时 **495 s**，全部 `completion=partial`（未把“生成了报告”当作 completed）。

## 3. 真实性核对

- 来源保留真实 URL、标题、`provider`（zhihu / web）与获取状态；
- 2 条来源均为“部分正文/摘要”（`source_partial`），与检测到的来源能力一致；
- 未发现编造作者、编造引用或把模型文本冒充原文；
- 深度任务的 2 条引用未通过逐字校验（`citations_unverified`），报告如实标记 partial。

## 4. 完整性判断

partial 原因（真实）：
- `source_partial`：每任务仅 2 条来源且只有部分正文（medium）；
- `sections_optional_insufficient`：可选章节（unsolved / limitations）内容不足（low）；
- 深度任务额外：`citations_unverified`、`evidence_insufficient`（证据可信度 < 40）。

## 5. 已知限制与风险

1. **来源产出偏低（P1）**：自适应探索 3 轮后 `no_new_queries`，每任务仅 2 个来源，研究深度不足以支撑竞赛级“多来源交叉验证”展示。
2. **任务耗时波动大**：189–755 s；期间 GLM 出现 `TIMEOUT`/`QUEUE_TIMEOUT` 并降级知乎直答，说明并发研究 + 聊天会互相挤压（并发闸门为 1）。
3. **知识缺口多**：9–12 个未解决缺口，报告可读但对“深度探索”演示不够充分。
4. 价格型/受限站点任务：BLOCKED（历史已验证，本阶段未重复）。

## 6. 结论

主流程真实可执行（创建 → 拆解 → 计划 → 执行 → 分析 → 报告 → 观点/关系/缺口），PASS 的环节是“真实性与诚实标注”；**PARTIAL 的是来源数量与研究深度**。建议阶段四十六前把“每任务目标来源数 ≥ 4、全文获取率”作为 P1 改进项。

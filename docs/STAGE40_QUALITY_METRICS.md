# 阶段四十 P0-2：研究质量指标（v2）

版本：0.40.0  
状态：核心实现与单测 PASS；历史报告兼容 PASS；真实新报告端到端 NOT TESTED。

## 1. 修复目标

修复“0 全文仍 66 分”“空摘录仍提高可信度”“来源数量替代主题覆盖”的误导。质量不再由一个总分代表全部事实，拆为三个独立维度，并保留启发式综合分。

## 2. 三维度

实现：`agent-core/exploration/quality.js` 的 `buildQuality(task)`，由 `research/executor.js` 的 `evaluate()` 调用。

### completeness（内容完整度）

- 输入：full/partial/summary/failed 来源数、截断、分析失败。
- 权重：full=1、partial=0.6、summary=0.25；失败、截断、分析失败扣分。
- 限制：0 全文封顶 64；只有摘要封顶 30。
- 状态：good / partial / low / unavailable。
- `PARTIAL_TEXT` 不按全文计；标题/摘要不按正文计。

### evidenceReliability（证据可信度）

- 复用 P0-1 的 `verificationStatus`：`verified` 才算有效。
- 引用 verified 65% + evidence verified 35%；空摘录、缺来源、无正文、未验证分别计入负项。
- 引用/证据全部未验证时封顶 25/20；没有可检查对象时返回 `unavailable`，不伪造 0 或 100。
- 引用数量增加不会提高可信度，除非逐条通过真实正文验证。

### topicCoverage（主题覆盖度）

- 按计划子问题逐项计算四个阶段：有来源 25%、有内容 25%、有分析 25%、有证据 25%。
- 得分是子问题平均值；没有子问题返回 `unavailable`。
- 只找到大量来源但未分析/无证据，不会高覆盖。

## 3. 综合分

- overall 权重：completeness 0.35、evidenceReliability 0.45、topicCoverage 0.20。
- 证据不可用 → `overall.score = null`，状态 `insufficient_evidence`。
- evidenceReliability < 30 → overall 封顶 40。
- 0 全文不能得到 `good`。
- 明确标记 `scoreVersion: "2.0"`、`scoreHeuristic: true`；不是统计校准概率。

## 4. 历史数据兼容

- 保留旧扁平字段 `fullSources/partialSources/summarySources/failedSources/fullTextRate/effectiveTextRate/analysisRate/citationRate/evidenceCount/summaryOnly/partial`。
- 旧报告无 `dimensions` 时，前端显示“旧算法 / 未按新三维度评估”，不重新解释旧总分。
- `legacyScore` 仅用于旧值兼容，不参与新维度。

## 5. UI

- `js/knowledge-workspace.js` 报告详情质量卡显示：内容完整度、证据可信度、主题覆盖度、综合质量、警告；同时显示“启发式，不是概率”。
- `js/research.js` 旧研究覆盖层展示新三维度；无新字段时回退旧扁平字段。
- 状态除颜色外均有文字：良好/部分完成/证据不足/无法评估。

## 6. 测试

- `agent-core/test/test-quality-v2.js` **14/14 PASS**：全全文、部分、摘要、无来源、截断/失败、无引用/证据、空摘录、混合、缺来源、只有来源、部分子问题、无子问题、低证据封顶、旧字段兼容。
- `test-research-executor.js` 19/19；`test-knowledge-engine.js` 7/7。
- 全后端最终：**519 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent = 565/565 PASS**。
- 工作台 Mock：stage37 8/8；真实历史报告：stage37-real 1/1。
- 真实模型新报告：NOT TESTED（未重新生成真实报告）。

## 7. 限制

- 质量分是启发式，不是统计概率；不同任务间不宜直接比较。
- 主题覆盖依赖研究计划的子问题质量；计划本身缺失时 coverage=unavailable。
- 证据可信度依赖 P0-1 验证结果；无正文的来源只能降级，不能补全。

# Stage 41 第五阶段：来源配额与自适应替换

## 1. 背景

Stage 40 P1.7-B 的 14 次真实 A/B 里，自适应 7/7 轮新增来源为 0，其中 5 轮的直接原因是 `source_quota_exhausted`：初始检索先用知乎摘要填满 6 条来源，后续 Web 全文没有位置，也没有替换权。

## 2. 两处改动

### 2.1 Web 预留槽位

`agent-core/research/executor.js`：

```js
function reserveWebSlots(limit) {
  if (limit < 4) return 0;
  return Math.min(4, Math.max(1, Math.ceil(limit / 2)));
}
```

- `maxSources=6` 时 Web 预留由 2 升到 3，给官方文档/一手资料留出确定性位置；
- 上限 4，避免 Web 独占导致知乎社区视角完全缺失；
- `limit<4` 仍为 0，保持小预算任务的行为不变。

### 2.2 满额时的受控替换

新增 `isEvictableSource(source)`：`contentStatus === "SUMMARY_ONLY"` 且没有 `contentRef` 且 `evidenceEligible !== true`。

`addSources` 的总配额分支：

- 来源仍来自 Web（`sourceProvider === "web"`）且存在可替换的仅摘要来源 → `splice` 掉最早一条仅摘要来源，再放入新来源，`acquisitionMetrics.replacedSources += 1`；
- 其他 provider 一律 `rejectedByQuota += 1` 后 `break`，知乎不能挤掉 Web 全文；
- 有正文（`contentRef` 存在）或已经合格（`evidenceEligible === true`）的来源永不替换。

早期版本曾额外限制 `contentKind ∈ {homepage, navigation, unknown, commercial}`，实测知乎 question 页 `contentKind=forum_answer` 无法让位，仍会堵死配额，因此改为“仅摘要 + 无正文 + 未合格”这一更窄且可解释的集合，并在代码注释说明取舍：仅摘要来源让位给 Web 全文，对证据可验证率的收益高于保留摘要。

## 3. 指标

`sourceStats` 新增/沿用：`replacedSources`（被替换条数）、`rejectedByQuota`、`newSources`、`newIndependentSources`、`newEvidence`。替换不改变总来源数，`sources.length` 仍受 `maxSources` 约束。

## 4. 测试

`agent-core/test/test-quota-replacement.js` — 4/4 PASS：

- Q1 配额满时 Web 全文替换仅摘要来源，总数不变；
- Q2 有正文来源不被替换，Web 结果被配额拒绝；
- Q3 只有 Web 有替换权，知乎无法挤掉 Web 全文；
- Q4 非 Web provider 无替换权，仅摘要来源满了直接拒绝。

关联回归：`test-source-acquisition` 21/21、`test-adaptive-source-routing` 19/19。

## 5. 与基准的关系

`agent-core/scripts/stage41-benchmark.mjs` 的 fixtures 不经过执行器配额逻辑，因此本阶段改动不改变 sources/citations/relations 的离线分数（post 仍为 sources 20/20、citations 20/20、relations 9/15）。真实任务层面的替换率与新来源增量 **NOT TESTED**：本轮未新建真实研究任务，不做无额度消耗的推断。

## 6. 仍未解决

- Web 仍只占 3/6 槽位，首页 `SUMMARY_ONLY` 长页仍可能占用一条并挤出正文来源（PARTIAL）；
- 替换策略是“最早一条仅摘要”，没有按相关性/权威性排序挑选牺牲者（可后续优化）；
- 自适应轮次的正向增益仍取决于缺口查询是否真的产出新 URL，本阶段只解决“有位置可放”，未解决“能否找到”（PARTIAL）。
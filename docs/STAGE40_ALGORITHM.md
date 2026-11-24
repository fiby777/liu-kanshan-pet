# 阶段四十算法说明：观点、缺口、证据与自适应

## 1. 观点提取

输入：研究任务 `sources[]` 与 `sourceAnalyses{sourceId}`。

1. 只接受 `analysis.viewpoints[]`；不从标题或摘要凭空生成。
2. 每个 viewpoint 规范化为：
   - `claim`：主张
   - `arguments[]`：论据
   - `premises[]`：前提
   - `scope[]`：适用范围
   - `sourceIds[]`：来源
   - `confidence`：high/medium/low
   - `limitations[]`
3. 相同 claim（规范化空白/标点）合并；来源取并集，置信度取最高，局限去重。
4. ID：`vp_<FNV1a(claim|scope)>`，稳定可复现。

## 2. 观点关系

按优先级依次判断：

1. 双方 `scope` 非空且不相同 → `different_scope`；
2. 双方 `premises` 非空且不相同 → `different_premises`；
3. 同来源且论据重叠 → `supplements`；
4. 同主题且存在相反词（支持/反对、有效/无效、应该/不应该等） → `conflicts`；
5. 同主题但无对立 → `supplements`；
6. 来源不足或 claim 无法比较 → `insufficient_evidence`；
7. 其余 → `unknown`。

中文关系判断使用两字 bigram 相似度，避免中文不分词导致完全无法匹配；规则分类不宣称是逻辑蕴含。

## 3. 证据链

对每个观点生成 evidence：

- `claim`：观点主张；
- `sourceId/sourceTitle/url`：追溯来源；
- `excerpt`：来源摘要/分析中的原句（可空）；
- `status`：
  - `multiple`：≥2 独立来源支持；
  - `single`：单一来源；
  - `contested`：存在冲突观点；
  - `insufficient`：无足够证据；
  - `unverified`：来源省略/不可验证；
  - `source_unavailable`：来源缺失。
- `sourceGroup`：按来源分组，供 UI 统计。

## 4. 缺口

`detectGaps` 产生：

- `missing_evidence`：观点没有来源/证据；
- `single_source`：只有单一来源；
- `unresolved_conflict`：存在冲突但没有更多来源；
- `missing_price`：商品研究缺价格；`blockedReason` 明确无可靠价格 API。

缺口是**查询建议**，不是自动事实；搜索不到就保留缺口。

## 5. 自适应探索

`planNextRound({ round, gaps, history })`：

- 每轮最多 3 个查询；
- 总搜索最多 6；
- 去重查询；
- 优先 unresolved_conflict / missing_evidence；
- 仅 `missing_price` 时停止，不反复搜索价格；
- 达到 `maxRounds`、预算耗尽、无新查询、连续低收益停止。

执行：

1. 搜索 → `addSources`
2. 新增来源逐篇分析（≤4/轮）
3. 重新计算 viewpoints/evidence/gaps
4. 记录 round 结果
5. 判断停止

`adaptiveStopReason` 可为：`max_rounds`、`budget_exhausted`、`no_new_queries`、`low_return`、`conflicts_resolved_or_absent`。

## 6. 报告与本地综合

- 报告模型输入包含 `sources`、逐篇 `analyses`、已识别 viewpoints/evidence 和 quality；
- 模型不允许创建新观点/来源；
- 模型失败/超时：`localReport` 基于逐篇分析生成，`generationMethod=local_analysis_fallback`，不得伪装模型二次综合；
- 摘要来源只生成摘要级报告，`summaryOnly=true`；
- 引用校验：sourceId/URL 存在 + 摘录匹配；占位/省略号不验证；未验证不计入已验证引用率。

## 7. 商品/价格演示

对乒乓球拍：

- 分类：`product`，维度：`price/structure/rubber/weight/skill/style/durability/evidence`；
- 价格：无公开稳定 API → `missing_price`，标 `BLOCKED`；
- 其余维度依据搜索来源和逐篇分析；
- 不把电商页面抓取变成价格事实，除非页面正文被合法缓存且可追溯。

## 8. 测试要求

- 纯函数：观点去重、关系优先级、缺口、证据状态、预算/停止；
- executor：自适应真实调用（mock 工具）、轮次保存、无新来源停止；
- KB：观点关系落库/幂等；
- UI：多观点/证据链/轮次显示；
- 真实：至少一个主题研究；乒乓 Demo 价格明确 BLOCKED。

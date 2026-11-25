# 阶段四十 P0 第二批测试报告（P0-2 + P0-4）

版本：0.40.0  
范围：研究质量三维度、观点关系 provenance。未包含 P0-3 自适应跨源、P0-5 KB 证据图。

## 1. 结论

- P0-1 兼容性复核：PASS。
- P0-2 实现：PASS（单测/UI Mock）；真实新报告 NOT TESTED。
- P0-4 实现：PASS（单测/UI Mock）；真实新模型关系 NOT TESTED。
- 历史报告兼容：PASS（stage37-real 1/1）。
- 全后端：**565/565 PASS**（519 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent）。
- 未修改模型链、Runtime/DAG、工具权限；未开始 P0-3/P0-5。

## 2. P0-1 复核

| 检查 | 结果 |
| --- | --- |
| 空 excerpt 不再 verified | PASS |
| 空格/省略号按缺失 | PASS |
| sourceId / URL 校验 | PASS |
| 正文匹配才 verified | PASS |
| excerptLength / verifiedReason / verifiedAgainst | PASS |
| claim→evidence→source 字段 | PASS |
| UI 区分无摘录/未验证/来源缺失 | PASS |
| 历史报告兼容 | PASS |

证据：`test/test-citation-verification.js` 12/12；`test/test-research-executor.js` 19/19；stage37-real 1/1。

## 3. P0-2 测试

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 全全文完整度良好 | PASS | test-quality-v2 |
| 部分正文 / 0 全文受限 | PASS | test-quality-v2 |
| 只有摘要完整度低 | PASS | test-quality-v2 |
| 无来源 unavailable | PASS | test-quality-v2 |
| 截断/失败分析降分 | PASS | test-quality-v2 |
| 无引用/证据 → evidence unavailable、overall null | PASS | test-quality-v2 |
| 空摘录不增加可信度 | PASS | test-quality-v2 |
| verified/unverified 混合分计 | PASS | test-quality-v2 |
| 缺来源单独计数 | PASS | test-quality-v2 |
| 只有来源覆盖度不高 | PASS | test-quality-v2 |
| 部分/无子问题覆盖 | PASS | test-quality-v2 |
| 低证据综合分不高 | PASS | test-quality-v2 |
| 旧扁平 quality 兼容 | PASS | test-quality-v2 |

总计：`test-quality-v2.js` **14/14 PASS**。

## 4. P0-4 测试

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 旧关系字段兼容并补 provenance | PASS | test-relation-provenance |
| 无证据不 verified | PASS | 同上 |
| 有证据规则关系最多 candidate | PASS | 同上 |
| 无证据规则关系 inferred | PASS | 同上 |
| 不存在的 evidenceId 丢弃 | PASS | 同上 |
| 同来源补充仍规则推断 | PASS | 同上 |
| scope 关系 inferred、confidence 启发式 | PASS | 同上 |
| model 方法不高于 inferred/candidate | PASS | 同上 |
| manual verified 有证据保留 | PASS | 同上 |
| confidenceScore 0–1 | PASS | 同上 |
| explanation 可展开 | PASS | 同上 |
| 无证据不伪造 evidenceIds | PASS | 同上 |

总计：`test-relation-provenance.js` **12/12 PASS**；`test-exploration.js` 9/9。

## 5. 集成与 UI

- `test-research-executor.js` 19/19（质量接入、关系回填、报告链路）。
- `test-knowledge-engine.js` 7/7（报告 JSON、引用）。
- `stage37` 8/8：Mock 报告展示三维质量、规则推断/关系状态/证据数；截图 `37-workspace-quality.png`、`37-workspace-exploration.png`。
- `stage37-real` 1/1：真实历史报告可打开，无 console error；旧扁平质量回退“旧算法”，旧关系不冒充 verified。

## 6. 未测试/限制

- 真实模型重新生成报告（带 P0-2/P0-4 新字段）：**NOT TESTED**；未重新调用模型。
- 真实外部网页/知乎新报告：NOT TESTED；沿用历史 Demo（0.40.0）。
- 关系语义验证仍依赖规则/模型分析，不能视为逻辑证明。
- KB 证据图、跨源 Web 自适应属于 P0-3/P0-5，未实施。
- 0.40.0 安装器本轮未重建；源码/文档变更未进入安装包。

## 7. 结论

P0-2/P0-4 在代码、单测、Mock UI、历史兼容层面 PASS；真实新报告生成与安装包为 NOT TESTED。未开始下一批。

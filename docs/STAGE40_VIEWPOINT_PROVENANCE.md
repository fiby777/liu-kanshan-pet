# 阶段四十 P0-4：观点关系 Provenance（来源与推断依据）

版本：0.40.0  
状态：核心实现与单测 PASS；Mock UI PASS；真实新模型关系 NOT TESTED。

## 1. 修复目标

不再把规则匹配出的观点关系展示成客观事实。每条关系必须有生成方法、状态、置信度、解释，并在有证据时关联真实 evidenceIds；没有证据时明确标为推断/候选/证据不足。

## 2. 统一关系结构

实现：`agent-core/exploration/schema.js` 的 `normalizeViewpointRelation`；兼容旧字段。

新字段：

- relationId（兼容旧 id）
- sourceViewpointId（旧 from）
- targetViewpointId（旧 to）
- relationType（旧 type）
- method：rule / model / manual
- status：verified / inferred / candidate / unsupported / rejected
- confidenceScore：null 或 0–1（启发式）
- confidence：旧 high/medium/low 标签
- evidenceIds：仅真实存在的 evidence id
- explanation（旧 rationale）
- evidenceScope：证据仅支持观点主张，不证明关系本身
- createdAt

## 3. 状态规则

- 规则关系默认为 `inferred` 或 `candidate`，绝不自动 `verified`。
- 有真实 evidenceIds 时，规则关系最高为 `candidate`；仍不能证明关系本身。
- 无证据规则关系为 `inferred`；无来源/无效证据为 `unsupported`。
- `verified` 仅用于人工/后续明确的验证路径；本批次不伪造。
- `confidenceScore` 是启发式，不是概率；不同方法不能直接横向比较。

## 4. 证据回填

实现：`agent-core/exploration/relations.js` 的 `attachRelationEvidence(relations, viewpoints, evidence)`。

- 仅保留 `buildEvidenceChain` 实际生成的 evidence id。
- 不存在的 evidenceId 被丢弃。
- 证据来自 viewpoints 的 sourceIds；只支持“观点主张有来源”，不自动证明关系。
- `executor.buildExploration` 顺序：观点 → 规则关系 → 证据链 → 关系证据回填。

## 5. UI

- `js/knowledge-workspace.js` 观点卡关系行显示：
  - 关系类型 + 对象；
  - “规则推断 / 模型推断”；
  - status；
  - 置信度%（启发式）；
  - 证据数；
  - 可展开“查看依据” explanation 与 evidence 标题。
- 不再把全部关系画成同等可信的线；无证据关系明确显示证据不足。

## 6. 测试

- `agent-core/test/test-relation-provenance.js` **12/12 PASS**：旧字段兼容、无证据不 verified、有证据规则关系最多 candidate、无证据 inferred、无效 evidenceId 丢弃、同来源补充、scope 关系、model 不高于 inferred/candidate、manual verified 保留、confidence 0–1、explanation、无证据不伪造。
- `test-exploration.js` 9/9；`test-research-executor.js` 19/19；`test-knowledge-engine.js` 7/7。
- 全后端最终：**565/565 PASS**（519 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent）。
- UI：stage37 8/8（质量三维、规则推断、证据数）；截图 `37-workspace-exploration.png`。
- 真实新模型关系：NOT TESTED；旧历史报告关系兼容由 stage37-real 1/1 覆盖。

## 7. 限制

- 规则关系仍是启发式，不是逻辑蕴含证明。
- 观点/前提由模型分析生成，可能本身有误；关系可信度不能高于其观点质量。
- KB 中关系资产仍以观点关系为主，完整 claim→evidence→source 图留待 P0-5。

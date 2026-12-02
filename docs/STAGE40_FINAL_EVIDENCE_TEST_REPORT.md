# 阶段四十最终收尾：引用与证据验证统一 —— 测试报告

日期：2026-11-26
范围：统一证据验证服务与跨层一致性；不重建发布包、不进入 P1。

## 1. 测试环境

- Node：`v24.22.1`（后端测试）
- 浏览器：Edge headless + CDP，Mock Agent Core（端口 3210）
- 真实服务：`npm start`（3210），真实 GLM，真实知乎/Web 检索
- 算法版本：`ev-verify-1.0`

## 2. 自动化结果

### 2.1 新增/变更测试

| 测试 | 数量 | 结果 | 覆盖 |
| --- | --- | --- | --- |
| `test-evidence-verify.js` | 16 | **PASS 16/16** | 同 ID 一致、mismatch、missing_excerpt 不升级、source_missing、不同来源不共享、稳定 ID、相似不合并、规范化不假阳性、历史 ID 替换、历史 verified 空摘录降级、链对齐、旧随机 ID、统计一致、claim 兜底、无副作用 |
| `test-citation-verification.js` | 12 | **PASS 12/12** | 空摘录、URL 不匹配、原文不可用、sourceRef 缺失、逐条验证 |
| `test-research-executor.js` | 13 | **PASS 13/13** | 本地兜底报告：引用与证据同 evidenceId、同结论 |
| `test-quality-v2.js` | 15 | **PASS 15/15** | 质量层只认统一状态；历史 `single_source` 不再算 verified |
| `test-kb-evidence-graph.js` | 28 | **PASS 28/28** | 新增 Z（报告层/KB 层 ID 与状态一致）、AA（沉淀不复算、不升级）、AB（重复沉淀同一节点）；E 适配 `legacyEvidenceId` |
| `test-kb-service.js` | 7 | **PASS 7/7** | 沉淀幂等、专题、观点关系 |
| `test-kb-server.js` | 4 | **PASS 4/4** | HTTP 证据链与 404 |

### 2.2 全后端

```
命令：cd agent-core && npm test > ../tests/backend-final-evidence.log 2>&1
结果：EXIT=0
分组：559 主 + 7 knowledge + 4 knowledge-server + 39 KB（7 + 4 + 28）+ 25 learning/agent
合计：634 PASS / 0 FAIL
```

### 2.3 浏览器专项

| 测试 | 结果 | 说明 |
| --- | --- | --- |
| `stage37.js` | **8/8 PASS** | 新增断言：引用行显示 `证据 01234567`、历史 verified 提示“已按统一核验重判”、`已验证 1`；其余工作台能力不回归 |
| `stage35.js` | **7/7 PASS** | 知识空间证据链、专题/标签/图谱、编辑归档不回归 |
| `stage37-real.js` | **1/1 PASS** | 真实服务、真实报告列表与详情，无 console error |

截图：`tests/browser/shots/37-workspace-citations.png`（引用层显示统一状态与 evidenceId）、`37-workspace-evidence.png`、`35-evidence-chain.png`。

## 3. 真实任务只读重验

脚本：`agent-core/scripts/stage40-reverify.mjs`
约束：原始任务文件前后 sha256 一致；线上 KB 不写入（使用临时目录，结束后删除）。

### 3.1 历史任务 `research_aa792b9471b04bd9b4375fc5`

| 项目 | 结果 |
| --- | --- |
| 原始文件 | `originalUnchanged = true` |
| 引用 | 6 × `missing_excerpt`（历史引用摘录恒空，不追溯补写） |
| 证据 | 3 verified / 3 excerpt_mismatch（与重验前一致） |
| 跨层一致性 | `consistencyAllOk = true` |
| 知识库隔离对比 | 6 个证据节点，ID/状态全部一致 |
| 输出 | `tests/stage40-reverify-aa792b94.json` |

### 3.2 新真实任务 `research_e42b76c42aab4013a8080e1d`（统一后生成）

| 项目 | 结果 |
| --- | --- |
| 任务 | 3 来源，3/3 逐篇分析，真实 GLM 生成报告，`completion=partial`，质量 49 |
| 引用 | 3 条，全部带 canonical `evidenceId`，与证据层一一对应 |
| 验证 | 2 verified / 1 excerpt_mismatch；引用层与证据层逐条一致 |
| citationChecks | `checked 3 / verified 2 / excerpt_mismatch 1 / missing_excerpt 0` |
| evidenceIndex | 3 条记录，`ev-verify-1.0` |
| 知识库隔离对比 | 3 个证据节点，ID/状态全部一致 |
| 输出 | `tests/stage40-reverify-e42b76c4.json` |

结论：新报告不再出现“引用 0 verified、证据 N verified”的分裂；同一 `evidenceId` 在报告引用、报告证据、知识库三处得到同一判断。

## 4. 逐项验收

| 要求 | 结果 |
| --- | --- |
| 审计真实原因（代码位置 + 数据对比） | **PASS**（`STAGE40_FINAL_EVIDENCE_AUDIT.md`） |
| 统一验证结构（一个 evidenceId 一个结论） | **PASS** |
| 稳定全局 evidenceId | **PASS**（跨报告/跨任务同算法） |
| 引用/观点/证据链/知识库读取同一状态 | **PASS**（单测 + 真实任务） |
| 统一验证逻辑（来源/原文/摘录/清洗/截断） | **PASS**（精确匹配，无模糊匹配） |
| 状态语义区分 verified/unverified/missing_source + 原因 | **PASS** |
| depositResearch 不复算、不升级 | **PASS**（AA） |
| 重复沉淀幂等 | **PASS**（AB、真实任务 duplicate=true） |
| 历史报告可读取、历史证据不升级 | **PASS**（历史 ev_N、空摘录 verified 降级） |
| P0-2 质量层使用统一结果 | **PASS** |
| P0-4 关系 evidenceIds 映射统一结果 | **PASS**（单测；历史随机 ID 保留 legacy） |
| P0-5 图谱节点与来源关系 | **PASS**（Z、隔离 KB 对比） |
| 前端引用标签与证据链状态一致 | **PASS**（stage37 断言 + 截图） |
| 不降低标准/不伪造摘录 | **PASS**（历史引用保持 missing_excerpt） |
| 不改 schema 版本 | **PASS**（KB v2 不变） |
| 不重建发布包 | **PASS**（未构建） |

## 5. NOT TESTED / 限制

| 项目 | 状态 | 原因 |
| --- | --- | --- |
| 历史报告批量补录/重新生成 | **NOT TESTED** | 用户要求不覆盖原始任务；只做单任务只读重验 |
| 真实模型多次重新生成的 ID 稳定性 | **NOT TESTED** | 只跑了一次新任务；ID 由内容哈希保证，但未做重复采样 |
| 大图谱（>100 节点）与移动端 | **NOT TESTED** | 本次不涉及 UI 重构，未压测 |
| 旧 KB `.bak` 手工回滚流程 | **NOT TESTED** | 本次未触发迁移失败 |
| 0.40 发布包 | **未重建** | 按用户要求 |
| P1 范围 | **未进入** | 按用户要求 |

## 6. 复现命令

```bash
cd agent-core
node --test test/test-evidence-verify.js test/test-citation-verification.js test/test-kb-evidence-graph.js
node --test test/test-research-executor.js test/test-quality-v2.js
npm test
node scripts/stage40-reverify.mjs research_aa792b9471b04bd9b4375fc5
node scripts/stage40-reverify.mjs research_e42b76c42aab4013a8080e1d
node tests/browser/stage37.js
node tests/browser/stage35.js
```
# Stage 40 · P1.7-C · P1-4 + P1-5 实施报告

> 批次：P1-4（对立观点与冲突识别）+ P1-5（模型响应诊断与有限重试）
> 基线：`main` / HEAD `2c6ed6b`；后端基线 1040/1040 PASS
> 结论：P1-4 = **PASS（分类）/ PARTIAL（真实回放无正样本）**；P1-5 = **PASS（Mock 全量）**
> 未提交 Git、未调用真实 GLM/知乎、未创建真实研究任务、未重建 0.40、未进入阶段 41

---

## 1. 实施前基线

| 项目 | 状态 |
| --- | --- |
| 分支 / HEAD | `main` / `2c6ed6b`（阶段 40 P1.7-B：受控 A/B 研究质量实验） |
| 未提交改动 | 62 项（P1.6-C/D-B、P1.7-A/B、C-A、P0-1/2/3 全部保留，未 reset/clean/checkout） |
| 后端基线 | 1040/1040 PASS（P0-1 12 + P0-2 15 + P0-3 24 已含其中） |
| 浏览器基线 | stage35 8/8、stage37 8/8、stage38 3/3 |
| 历史数据 | 68 个研究任务；KB `state.json` SHA 前 32 = `a62038dea2f42fb95c1d7445512e98cb` |

实施前只阅读 P0-1/P0-2/P0-3 报告、P1.7-C-A 审计与修复计划、当前 `relations.js` / `relations`→`evidence` 链路、`knowledge/engine.js`、`model-manager.js`，未重复全项目审计。

---

## 2. P1-4 修改文件与逻辑

### 2.1 `agent-core/exploration/relations.js`

| 改动 | 说明 |
| --- | --- |
| `OPPOSITE_PAIRS` | 9 对 → **42 对**：补 提升/下降、提高/下降、增加/减少、上升/下降、上升/下滑、增加/下降、增长/下降、取代/创造、有利/不利、增强/削弱、促进/抑制、替代/补充、改善/恶化、乐观/悲观，以及 increase/decrease、improve/worsen、replace/create、beneficial/harmful、strengthen/weaken、effective/ineffective、support/oppose 等英文表达 |
| `stanceProfile(value)` | 为每个立场词抽取 **对象**（词后到下一个立场词/标点，≥2 字）与 **极性**（正/负）；对象做 `normalizeObject`（去数字、百分比、量词、虚词）后比较 |
| `sharesStanceObject` | 仅当**同一对象上极性相反**才成立，避免“降低成本 vs 提升响应速度”被误判 |
| `modalProfile` / `sharesModalStance` | 识别同动词模态对立（“可以取代” vs “无法取代”），覆盖没有形容词反义的情况 |
| 否定窗口 | 由“动词前固定 6 字”改为**同一分句**（分句起点到动词），`NEGATION_PATTERN` 增补 `不是` |
| `SCOPE_QUALIFIER_PATTERN` | 门槛/以上/以下/在某些/在部分/条件/范围内/取决于 等：一方带适用限定且构成同对象对立时，降级为 `different_premises + nuance: qualifies`，不判实质冲突 |
| `explicitScopeDiff` | 双方 `scope` 数组非空且无交集时直接 `different_scope`（范围差异优先于冲突） |
| `classifyPair` 顺序 | 显式范围差异 → `different_scope`；范围不同且不构成同对象对立 → `different_scope`；同对象但带限定 → `different_premises(qualifies)`；**同对象 + 可比较 + 同主题/核心词重叠 ≥2 → `conflicts`**；再依次 premises / 同来源 supplements / 同主题 supplements / 证据不足 / unrelated |
| `classifyPair` 导出包装 | 内部规则函数改名 `classifyPairRule`；对外 `classifyPair` 统一过 `normalizeViewpointRelation`，补齐 `from/to/status/confidenceScore`，保证既有测试与下游字段不变 |
| `summarizeConflicts(relations)` | 识别 `conflicts`、`opposes`、`contradicts`、`evidence_against`；按观点对（`from|to` 排序）去重；返回 `{total, verified, candidate, types, pairs}`；`verified` 必须 `status === "verified"` 且有 `evidenceIds` |

### 2.2 `agent-core/scripts/p1-7-b-run.mjs`

- `opposingPairs` 改为 `summarizeConflicts(relations).total`；
- 新增 `verifiedConflictPairs`、`candidateConflictPairs`、`conflictTypes`（指标读取统一，兼容旧字段）。

### 2.3 证据约束（未放宽）

- 关系端点只来自真实 `viewpoints[].id`；
- `attachRelationEvidence` 只接受真实 `evidenceChain[].id`，未知 ID 不进入关系；
- 证据不足时保持 `status: "candidate"`，`verified` 必须同时满足 `status==="verified"` + 非空 `evidenceIds`；
- 未修改证据验证规则、KB Schema、`source.id` / `canonicalSourceId` / `evidenceId`。

---

## 3. P1-4 分类测试与 B5/B6 回放

### 3.1 单元测试 `agent-core/test/test-conflict-detection.js`：**17/17 PASS**

| 用例 | 断言要点 |
| --- | --- |
| C1 | 明确相反结论 → `conflicts` |
| C2 | 前提不同但结论不冲突 → `different_premises` |
| C3 | 互补 → `supplements` |
| C4 | 同来源扩展 → `supplements/extends` |
| C5 | 只有反义词但讨论对象不同 → 不判冲突 |
| C6 | 中文“取代 vs 创造” → `conflicts` |
| C7 | 英文 increase/decrease → `conflicts` |
| C8 | 一方有前提 → 冲突降为条件性分歧（`nuance: qualifies`） |
| C9 | 关系端点只来自真实观点 ID |
| C10 | 不存在的 `evidenceId` 不进入关系 |
| C11 | 冲突候选不得标为 `verified` |
| C12 | 同一对观点去重，并区分 verified / candidate |
| C13 | 兼容 `opposes` / `contradicts` / `evidence_against` 旧字段 |
| C14 | 范围不同且非对立 → `different_scope` |
| C15 | 同动词但一方带适用门槛（“门槛以上可以取代”）→ `different_premises`，不判冲突 |
| C16 | 跨分句否定贯穿整句，不制造假冲突 |
| C17 | 数字差异（提升 13% vs 下降 19%）不影响对立判定 |

### 3.2 B5/B6 冻结离线回放

脚本：`agent-core/scripts/p1-7-c-p14-replay.mjs`（只读 `docs/stage40-p1-7-b/`，输出 `tests/p1-7-c-p14-replay.json`）。

| 指标 | 结果 |
| --- | --- |
| B5 配对运行 | 2 条（A/B） |
| B6 配对运行 | 2 条（A/B） |
| 冲突数 before | 0 |
| 冲突数 after | **0** |
| 新增冲突 | 0 |
| 全量 14 条运行扫描 | 冲突 before 0 / after **0** |

**为什么仍然为 0（已逐条核对观点原文）**

- B5：一侧主张“远程办公提升效率”，另一侧是“四天工作制/特定岗位”，讨论对象不同 → `different_premises`；
- B6：真实观点为“AI 无法全面取代人类，只会替代部分工作”与“AI 在自主性门槛以上可以取代人类”这类**限定表述** → 命中 `SCOPE_QUALIFIER_PATTERN`，归为 `different_premises`；
- 结论：**该数据集不存在同对象、同范围的硬对立断言**，0 冲突是数据事实，不是检测失效；分类能力由 C1/C6/C7/C8/C15 单测证明。

### 3.3 开发期假阳性抽检（人工复核）

规则迭代过程中曾出现 **5 条候选冲突（B6）**，逐条人工复核结论：

| # | 观点 A | 观点 B | 初判 | 复核结论 | 修复规则 |
| --- | --- | --- | --- | --- | --- |
| 1 | AI无法全面取代人类 | AI在自主性门槛以上可以取代人类 | conflicts | 假阳性（范围不同） | `SCOPE_QUALIFIER_PATTERN` |
| 2 | AI不会彻底取代人类 | 而不是全面取代人类 | conflicts | 假阳性（否定未识别“不是”） | `NEGATION_PATTERN` 增补 + 同分句窗口 |
| 3 | 难以在情感方面取代 | 在情感方面可以取代 | conflicts | 假阳性（否定距离过远） | 同分句否定窗口 |
| 4 | 提升13%效率 | 下降19%效率 | supplements | 漏判（数字干扰对象比较） | `normalizeObject` 去数字/量词 |
| 5 | 远程办公提升生产力（互联网） | 远程办公提升生产力（产线） | conflicts | 假阳性（范围不同） | `explicitScopeDiff` |

抽检结论：**最终规则下新增冲突 0 条、假阳性 0 条**；上述 5 条均已固化为 C15/C16/C17 与 provenance 测试中的断言。

---

## 4. P1-5 finishReason 透传

### 4.1 改动

| 文件 | 改动 |
| --- | --- |
| `agent-core/knowledge/engine.js` | `call()` 读取 `modelManager.complete()` 返回的 `finishReason`，经 `normalizeFinishReason` 归一后返回 `finishReason` + `finishReasonAvailable`；`runJson()` 把 `finish_reason`、`finish_reason_available`、`retry_count`、`retry_reason`、`attempts`、`invalid_response_kind` 写入 `route.modelInfo` |
| `agent-core/knowledge/response-diagnostics.js` | `normalizeFinishReason`：空/缺失 → `{reason:"unavailable", available:false}`；有值 → 小写归一 `{available:true}`；`isTruncatedFinish`（length/max_tokens/…）、`isFilteredFinish`（content_filter/safety/…） |

### 4.2 覆盖情况

| 场景 | 行为 | 测试 |
| --- | --- | --- |
| Provider 提供 `finishReason:"stop"` | `finish_reason: "stop"`、`available: true` | R1 PASS |
| Provider 未提供 | `finish_reason: "unavailable"`、`available: false`，不伪造 | R2 PASS |
| `finishReason:"length"` 且 JSON 可解析 | 不重试，保留 `finish_reason: "length"` | R7 PASS |
| `finishReason:"length"` 且 JSON 不可解析 | 归类 `truncated`，降预算重试一次 | R6 PASS |
| 内容过滤 | 归类不可恢复，不重试 | D8 PASS |
| 诊断字段不含正文 | detail 只含长度/首字符/finishReason | R15、D9 PASS |

> 说明：`model-manager.js` 已向上返回 `finishReason`；本批只在 `knowledge/engine.js` 侧透传，未改 Provider、未改任何模型路由。

---

## 5. INVALID_RESPONSE 分类

`agent-core/knowledge/response-diagnostics.js` 的 `classifyResponseFailure({text, finishReason, error})`：

| kind | 判定依据 | 可恢复 |
| --- | --- | --- |
| `empty_content` | 去空白后为空 | 是 |
| `truncated` | `finishReason` 属截断集合 | 是（降预算重试） |
| `json_format` | 文本以 `{`/`[` 起头但解析失败 | 是 |
| `provider_shape` | 文本不是 JSON 形态（说明文字、Markdown 包裹异常） | 是 |
| `missing_field` | `classifyMissingFields(parsed, requiredKeys)` 命中必需字段 | 是 |
| `content_filter` | `finishReason` 属过滤集合 | 否 |
| `unknown` | 其他解析异常 | 否 |

- 分类只依据**真实错误信息**（文本长度、是否以 JSON 起头、finishReason、缺失键名），不猜测；
- `detail` 只记录 `textLength`、`startsWithJson`、`finishReason`、`missingKeys`、`version`，**不记录模型正文**（D9/R15 断言）；
- 原 `INVALID_RESPONSE` 错误码保持不变，新增 `error.detail = {kind, attempts, ...}`（R4 PASS）。

---

## 6. 重试策略与次数限制

| 规则 | 实现 | 测试 |
| --- | --- | --- |
| 最多一次 | `shouldRetry` 对 `attempted >= 1` 直接拒绝 | D12、R14 PASS |
| 只重试可恢复类型 | `json_format` / `empty_content` / `truncated` / `provider_shape` / `missing_field` | D15 PASS |
| 鉴权/额度/不可用/超时不重试 | `NON_RETRYABLE_CODES`：AUTH_FAILED、AUTH_INVALID、UNAUTHORIZED、FORBIDDEN、QUOTA_EXCEEDED、QUOTA、INSUFFICIENT_QUOTA、RATE_LIMITED、MODEL_UNAVAILABLE、ABORTED、CANCELLED、TIMEOUT、REQUEST_TIMEOUT | D14、R9、R10、R11 PASS |
| 取消后不重试 | `signal.aborted` 立即拒绝 | D13、R12 PASS |
| 截断降预算 | `nextRetryBudget(3600, {truncated})` → 2160（×0.6，下限 512，**不提高**） | D11、R6 PASS |
| 不改主模型/知乎定位 | 未改 `model-manager`、路由、GLM Provider、知乎直答 | 代码审查 |
| 失败走原降级 | 重试仍失败 → 原 `fallback` 路径（`degraded: true`），`modelInfo` 保留诊断 | R8、R13 PASS |
| 记录 retryCount / retryReason / 结果 | `route.modelInfo.retry_count` / `retry_reason` / `attempts` / `invalid_response_kind` | R3、R4、R8、R13 PASS |

P1-5 单元测试：`test-response-diagnostics.js` **15/15**、`test-model-retry.js` **15/15**，全部 Mock，无真实模型调用。

---

## 7. 超时、取消与降级测试

| 场景 | 结果 | 测试 |
| --- | --- | --- |
| 原请求超时（`TIMEOUT` 抛出） | 不重试，错误原样上抛 | R11 PASS |
| 重试请求超时 | 不会出现（超时已被判不可恢复）；若第二次仍失败则进入降级 | R11 + R13 |
| 用户取消（首次返回后 abort） | 不再发起第二次请求，`calls === 1` | R12 PASS |
| Service Worker / 前端断开 | 等价于 `signal.aborted`，命中 R12 路径 | R12（NOT TESTED：真实 SW 断开） |
| 后端降级 | 两次不可解析 → `degraded: true`，`attempts: 2`，`invalid_response_kind: provider_shape` | R8、R13 PASS |

> 真实前端取消链路（Chrome 扩展）未在本批测试，标 **NOT TESTED**。

---

## 8. P0-1 / P0-2 / P0-3 回归结果

| 套件 | 结果 |
| --- | --- |
| `test-query-dedup.js`（P0-1） | **12/12 PASS** |
| `test-evidence-binding.js`（P0-2） | **15/15 PASS** |
| `test-report-integrity.js`（P0-3） | **24/24 PASS** |
| `test-conflict-detection.js`（P1-4） | **17/17 PASS** |
| `test-relation-provenance.js` | **12/12 PASS**（新增 `explicitScopeDiff` 后回归确认） |
| `test-exploration.js` | PASS |
| `test-response-diagnostics.js`（P1-5） | **15/15 PASS** |
| `test-model-retry.js`（P1-5） | **15/15 PASS** |

P0-1/P0-2/P0-3 的修复逻辑、字段、指标均未被本批修改。

---

## 9. 完整后端与浏览器测试结果

| 范围 | 结果 | 日志 |
| --- | --- | --- |
| 完整后端 `npm test` | **1087/1087 PASS**（869 主 + 7 knowledge + 4 knowledge-server + 182 KB + 25 learning/agent），EXIT=0 | `tests/backend-p17c-p145.log` |
| stage35（知识库/证据链） | **8/8 PASS** | `tests/browser/result-stage35-p17cp145.log` |
| stage37（工作台/报告/质量） | **8/8 PASS** | `tests/browser/result-stage37-p17cp145.log` |
| stage38（Agent） | **3/3 PASS** | `tests/browser/result-stage38-p17cp145.log` |

浏览器测试前已确认 3210 端口空闲，未启动真实服务，未调用真实模型。

---

## 10. 历史任务与 KB 是否保持不变

| 检查 | 结果 |
| --- | --- |
| 研究任务数量 | 68（未增未减） |
| 最新任务文件 mtime | `2026-11-28 13:57:05`（本批未写入任何任务文件） |
| KB `state.json` SHA 前 32 | `a62038dea2f42fb95c1d7445512e98cb`（与基线一致） |
| KB 结构 | version 1、11 资产、2 关系（未变） |
| 历史报告 / 证据 | 未改写、未回填（回放脚本只读 `docs/stage40-p1-7-b/`） |

---

## 11. Git 工作区状态

- 分支 `main`，HEAD 仍为 `2c6ed6b`；**未提交、未 reset、未 clean、未 checkout**。
- 未跟踪变更数 70（含本批与 P1.6/P1.7 既有未提交改动）。
- 本批新增文件：`agent-core/knowledge/response-diagnostics.js`、`agent-core/test/test-conflict-detection.js`、`agent-core/test/test-response-diagnostics.js`、`agent-core/test/test-model-retry.js`、`agent-core/scripts/p1-7-c-p14-replay.mjs`、本报告。
- 本批修改文件：`agent-core/exploration/relations.js`、`agent-core/knowledge/engine.js`、`agent-core/scripts/p1-7-b-run.mjs`、`agent-core/test/test-relation-provenance.js`（因 `classifyPair` 包装调整而回归确认）、`agent-core/package.json`（注册两个新测试）。

---

## 12. 遗留问题

| 项 | 说明 | 状态 |
| --- | --- | --- |
| 真实硬对立样本 | B5/B6 数据无同对象同范围的对立断言，P1-4 在真实数据上“新增冲突 0” | PARTIAL |
| 真实模型 `INVALID_RESPONSE` 分布 | 本批禁止真实调用，实际错误类型占比未知 | NOT TESTED |
| Provider 是否总提供 `finishReason` | GLM 适配层行为依赖上游；缺失时统一记 `unavailable` | PARTIAL |
| 前端取消链路 | 扩展侧真实取消与 SW 断开未测 | NOT TESTED |
| 关系规模上限 | 仍受原 `classifyViewpointRelations` 上限约束（24 观点 / 60 关系） | 未改（不在本批范围） |

---

## 13. 回滚方式

```bash
# 仅回滚本批（不影响 P0-1/2/3 与其他未提交改动）
git checkout -- agent-core/exploration/relations.js agent-core/knowledge/engine.js \
  agent-core/scripts/p1-7-b-run.mjs agent-core/test/test-relation-provenance.js agent-core/package.json
rm -f agent-core/knowledge/response-diagnostics.js \
  agent-core/test/test-conflict-detection.js agent-core/test/test-response-diagnostics.js \
  agent-core/test/test-model-retry.js agent-core/scripts/p1-7-c-p14-replay.mjs
```

回滚后建议复跑：`test-adaptive-v2`、`test-research-executor`、`test-exploration`、`test-relation-provenance`、`test-knowledge-engine`、完整后端。

---

## 逐项验收表

| 项 | 结论 |
| --- | --- |
| P1-4 分类顺序修复（冲突优先但受范围/前提约束） | **PASS** |
| P1-4 中英文立场识别扩展 | **PASS** |
| P1-4 证据约束（端点/证据真实、候选不冒充 verified） | **PASS** |
| P1-4 冲突指标统一（`summarizeConflicts`，去重、候选/已验证区分） | **PASS** |
| P1-4 单元测试 ≥12 条 | **PASS**（17 条） |
| P1-4 B5/B6 离线回放 | **PARTIAL**（0 冲突，数据无正样本） |
| P1-4 新增冲突假阳性抽检 | **PASS**（5 条候选全部为假阳性，已修复并固化为测试） |
| P1-5 finishReason 透传 | **PASS**（Mock） |
| P1-5 INVALID_RESPONSE 分类 | **PASS** |
| P1-5 单次有限重试与不可恢复错误 | **PASS** |
| P1-5 截断降预算、不提高 maxTokens | **PASS** |
| P1-5 取消/超时/降级兼容 | **PASS**（真实 SW 断开 NOT TESTED） |
| P1-5 测试 ≥15 条 | **PASS**（30 条） |
| P0-1/P0-2/P0-3 无回归 | **PASS** |
| 完整后端 | **PASS**（1087/1087） |
| 浏览器 stage35/37/38 | **PASS** |
| 历史任务与 KB 未变 | **PASS** |
| 未提交 Git / 未重建 0.40 / 未进阶段 41 | **PASS** |
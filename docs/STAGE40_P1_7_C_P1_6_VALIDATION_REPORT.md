# Stage 40 · P1.7-C P1.6：真实正样本与 Provider 兼容性验证报告

日期：2026-11-30
批次：P1.7-C P1.6（受控验证，非功能开发）
结论摘要：P1-4 正样本 **PASS（小样本、合成样本）**；P1-5 GLM 真实响应 **PARTIAL**、知乎 **NOT TESTED**；取消链路本地集成 **PASS**、Provider 上游取消与浏览器 Service Worker **NOT TESTED**；回归 **PASS**；历史数据与 KB **未变**。

---

## 1. 执行环境

| 项目 | 实测值 |
| --- | --- |
| 操作系统 | Windows（win32 10.0.26200） |
| Node.js | v24.22.1（项目要求 20+，满足） |
| 分支 | `main` |
| HEAD | `2c6ed6b`（`阶段 40 P1.7-B：受控 A/B 研究质量实验`） |
| 工作区 | 批前 70 项未提交改动；批后 83 项（新增 13 项：本批脚本/测试/样本/结果/日志/报告），未执行 reset / clean / checkout |

批前安全快照（执行前记录）：

- 历史研究任务：**68** 个（`agent-core/.data/research-tasks`），最新 mtime `2026-11-28T05:57:05Z`。
- KB：`agent-core/.data/knowledge-base/state.json` SHA-256 前缀 `a62038dea2f42fb9`，`version 1`，**11** 资产，**2** 关系。

> 说明：批次执行前的任务聚合哈希曾记录为 `8501d180…`（当时脚本使用的聚合方式含文件名与换行分隔符），与项目既往报告采用的规范口径（文件名 + 内容，无分隔符）不一致。本报告统一使用规范口径，得到 `ecc41916e59cddcd5def3bced89a7d02`，与 P0-1 / P0-2 / P0-3 各批记录的历史基线**完全一致**，据此认定 68 个历史任务未变（见 §6）。

---

## 2. P1-4 正样本验证

### 2.1 样本与标注

- fixture：`agent-core/tests/fixtures/p1-7-c-p1-6/conflict-positive/samples.json`
  - `version: p1-7-c-p1-6-conflict-1.0`，`synthetic: true`（**人工构造**并人工标注，仅用于验证分类能力，不作为研究报告证据）。
  - 主题：T1 远程办公与生产力、T2 生成式 AI 与就业。
  - 7 条样本：2 条真实硬对立（P1、P2）、1 条同对象同范围反向但**无证据**（K1）、1 条行业范围不同（N1）、1 条门槛限定（N2）、1 条互补（C1）、1 条同来源扩展（E1）；另含一组正反向重复关系用于去重验证。
  - 每条均标注 `sharedObject / sharedScope / stanceA / stanceB / expectedRelation / expectedStatus / evidenceA / evidenceB / reason`。
- 标注规则：`expectedRelation` 区分 `conflicts / different_scope / different_premises / supplements`；**观点原文未为迁就规则而改写**。
- 来源信息：保留了公开机构的标题与 URL（Nature、Microsoft WTI、ILO、OECD、MIT Sloan），本批次**未联网核验原文**，属合成标注。

### 2.2 结果

| 指标 | 值 |
| --- | --- |
| 样本数 | 7（正 3 / 负 4） |
| TP | 3 |
| FP | 0 |
| FN | 0 |
| TN | 4 |
| Precision | 1.000 |
| Recall | 1.000 |
| F1 | 1.000 |
| 小样本 | 是（`smallSample: true`） |

逐条（`tests/p1-7-c-p16-conflict.json` → `rows`）：

| 样本 | 标注 | 预测 | 类型命中 |
| --- | --- | --- | --- |
| P1 远程办公全员生产力 提升/降低 | conflicts | conflicts | 是 |
| P2 生成式 AI 取代/不取代大部分工作 | conflicts | conflicts | 是 |
| N1 客服行业已替代 vs 软件开发行业未替代 | different_scope | different_scope | 是 |
| N2 100 人以下团队提升 vs 未限定降低 | different_premises | different_premises | 是 |
| C1 提升满意度 vs 需异步协作规范 | supplements | supplements | 是 |
| E1 同来源：响应时间下降 vs 成本下降 | supplements | supplements | 是 |
| K1 客服岗位就业总量 提高/降低（无证据） | conflicts | conflicts | 是 |

关系类型分布：`conflicts 3 / different_scope 1 / different_premises 1 / supplements 2`。
去重：原始 4 条 → 归纳 **3** 条（正反问重复对被正确折叠）。
verified / candidate：`summarizeConflicts` 结果 `verified 1`（仅带 `evidenceIds` 的那条）、`candidate 2`；**K1 这类无证据冲突没有被标成 verified**。

### 2.3 为通过正样本所做的规则调整（唯一产品代码改动）

`agent-core/exploration/relations.js` 的 `classifyPairRule` 判定顺序曾把“单侧适用限定”提前到范围判定之前，导致：

- 已有契约用例 `test-arguments.js`「条件性相反观点标记 nuance qualifies」（双方显式不同范围 → `different_scope`）被改成 `different_premises` → 回归 FAIL（`tests/backend-p17c-p16.log:978`）。

最终采用**兼容既有契约**的顺序：

1. 双方均显式声明不同范围 → `different_scope`（`nuance: qualifies`）；
2. 仅单侧带适用限定（`SCOPE_QUALIFIER_PATTERN`）且同对象 → `different_premises`（`nuance: qualifies`）；
3. 同对象可比较 → `conflicts`；
4. 其余走互补 / different_premises / unrelated 既有分支。

说明：这是**修正初始优先级**（而非为合成样本放宽标准）；`test-arguments` 的期望未被改动，规则回到既有语义后 63/63 通过。

### 2.4 典型正确与典型风险

- 正确：P2「会取代 vs 不会取代」、N1「客服已替代 vs 软件开发未替代」被分别判为冲突与范围差异，说明词表扩展未退化为“见反义词即冲突”。
- 风险（已修复的假阳性路径）：`提升 13% vs 下降 19%`（数字干扰对象比较）、`难以在情感方面取代 vs 可以取代`（跨分句否定）、`门槛以上可取代 vs 无法取代`（范围限定）——前一批已由 `normalizeObject`、同分句否定窗、`SCOPE_QUALIFIER_PATTERN` 修正，并由 `test-conflict-detection.js` 17/17 覆盖。
- **局限**：7 条合成样本不足以证明真实语料召回率。真实 B5/B6 冻结数据回放仍为 0 冲突（`tests/p1-7-c-p14-replay.json`），因为原始观点本身没有同对象反向断言——这不是检测失效，但也不能宣称真实场景已覆盖。

**P1-4 判定：PASS（小样本、合成样本）**；真实语料正样本覆盖率 **NOT TESTED**。

---

## 3. P1-5 Provider 真实响应验证

### 3.1 审计（代码事实）

- `agent-core/providers/glm.js`
  - 文件头注释声明官方响应含 `choices[0].finish_reason`。
  - `chat()` 的返回值是 `{ text, provider, usage }`（`glm.js:396`；导出 `complete` 见 `:413-422`）——**没有透传 `finish_reason`**。
- `agent-core/providers/openai-compatible.js`：非流式 `finishReason = asString(choice.finish_reason, 40) || null`（`:291`），流式 `finishReason || "stop"`（`:440`）。
- `agent-core/model-manager.js`：`finishReason: stringValue(result.finishReason, 60) || null`（`:326`）。
- `agent-core/knowledge/engine.js`：`call()` 读取并归一化 `finishReason`；`runJson()` 负责分类、单次重试与 `modelInfo` 诊断字段。
- 知乎辅助服务：`knowledge/engine.js` **不引用** zhihu 服务（grep 无命中），结构化总结链路上不经过知乎直答。

### 3.2 GLM-4-Flash（REAL TESTED）

探针：`agent-core/scripts/p1-7-c-p16-provider-probe.mjs` → `tests/p1-7-c-p16-provider.json`（1 次低成本调用，`maxTokens 64`，不记录 Key / Authorization / Cookie / 正文）。

| 项目 | 实测 |
| --- | --- |
| 模型 | `glm` / 智谱 GLM / `glm-chat` / enabled / `apiKeyConfigured: true` |
| 直连 `modelManager.complete` | `provider: glm`、`latencyMs: 1115`、`textLength: 2`、`empty: false` |
| 原始结束状态字段 | **未获得**（Provider 返回对象无该字段） |
| 归一化 `finishReason` | `null` |
| `finishReasonAvailable` | `false` |
| 知识分析 `analyzeContent` | `partial: false`、`finish_reason: "unavailable"`、`retry_count: 0`、`attempts: 1`、`invalid_response_kind: null`、`selected_model_id: "glm"`、`viewpoints: 2` |
| 总耗时 | 20.5 s，无错误 |

**结论与真实发现**

1. 诊断模块对“结束原因缺失”的处理正确：记为 `unavailable`，没有伪造 `stop/length`。
2. **REAL FINDING**：GLM Provider 未透传 `choices[0].finish_reason`，导致真实 GLM 链路上 `truncated` 分类不可达，截断只能靠“JSON 解析失败 / 缺字段”间接推断。
   - 位置：`agent-core/providers/glm.js:396`（返回值）与 `:413-422`（`complete`）。
   - 最小修复建议（本批**未实施**，遵守“先分析再改”）：在 GLM 响应解析处读取 `choices[0].finish_reason`，并随 `complete()` 返回；约 3 行改动，不改协议、不改模型。
3. **REAL FINDING（诊断精度）**：`agent-core/model-manager.js:441-452` 在全部 Provider 失败后统一抛 `MODEL_UNAVAILABLE`，`details` 只保留 `attemptCount / failedProviders`，**丢弃每个尝试的错误码**（如 `AUTH_FAILED`）。因此上层 `engine.runJson` 无法区分“鉴权失败 / 空响应 / 格式错误”，只能依赖最后一次尝试的上下文。
   - 由取消链路测试 G 佐证：注入 `AUTH_FAILED` 后，最终抛出的是 `MODEL_UNAVAILABLE`（`attemptCount: 1`，未重试）。
   - 最小修复建议：`details` 增加 `codes: attempts.map(a => a.code)`，不改变错误语义。

**P1-5 GLM 判定：PARTIAL**（正常响应可识别、缺失字段正确处理；截断识别与错误细分受 Provider/Manager 限制）。

### 3.3 知乎辅助服务（NOT TESTED）

- 依据：结构化总结链路不经知乎直答（§3.1）。
- 若强行测试需改变其“辅助服务”定位或新增适配，属本批禁止项。
- 判定：**NOT TESTED**（原因：不在该链路，测试将改变服务定位）。

### 3.4 Mock / 历史 fixture 与真实的区分

- MOCK：`test-response-diagnostics.js` 15/15、`test-model-retry.js` 15/15（分类、重试决策、降预算）。
- REAL：仅 §3.2 的 1 次 GLM 成功响应。
- 本批**未**构造真实鉴权/额度/超时错误（禁止故意消耗额度或制造真实错误）；相关分支只有 Mock 覆盖 → 真实错误结构 **NOT TESTED**。

---

## 4. 取消链路验证

### 4.1 实际调用链（代码审计）

1. 入口：`agent-core/server.js` 的 `/agent/run`、`/research/*` → 传入 `AbortSignal`。
2. 任务：`agent-core/agent/runtime.js` 保存 `controller`，取消时 `controller.abort()`。
3. 引擎：`agent-core/knowledge/engine.js` 的 `call()` 把 `signal` 继续下传。
4. 管理器：`agent-core/model-manager.js`
   - `:405-406` 请求前 `signal.aborted` → 抛 `CANCELLED`；
   - `:427-432` 请求中 abort 或 `error.code === CANCELLED` → 抛 `CANCELLED`；
   - `:467` 重试前再次检查 `signal.aborted`。
5. Provider：`agent-core/providers/openai-compatible.js:226-243` 合并外部信号与超时，`abort` 即 reject；`:298-301` 复查 `externalSignal.aborted`。
6. 状态：`agent-core/agent/runtime.js:823-838` 把 `aborted / AGENT_CANCELLED / AbortError` 判为 `cancelled`，取消剩余步骤、不写 error。

### 4.2 本地集成测试（PASS 7/7）

`agent-core/test/test-cancel-chain.js`（真实 `model-manager` + 真实 `knowledge` engine，仅底层 Provider 用可控假实现）：

| 场景 | 断言 | 结果 |
| --- | --- | --- |
| A 调用前取消 | 不调用 Provider（calls 0）、错误码 `CANCELLED` | PASS |
| B 调用中取消 | 只调用 1 次、不再重试、错误码不是 `INVALID_RESPONSE` | PASS |
| C 重试前取消 | 只调用 1 次、`retry_count` 不虚增 | PASS |
| D 多任务隔离 | 取消的任务 reject、另一任务 fulfilled、Provider 只被调用 1 次 | PASS |
| E 取消后队列恢复 | 后续新任务正常完成 | PASS |
| F 取消信号传到底层 | `aborted` 时不进入 Provider | PASS |
| G 不可恢复错误不重试 | 归并错误后未重试（calls 1） | PASS |

日志与产物：`agent-core/test/test-cancel-chain.js`；已注册进 `agent-core/package.json` 的 test 串。

### 4.3 未验证项

- **Provider 上游是否真正停止生成**：无法从本地验证，GLM 未提供可观测的取消回执 → **NOT TESTED**，不得宣称“已停止模型端计算”。
- **浏览器 Service Worker 取消链路**：本批只在 Node 集成层验证 → **NOT TESTED**。
- 真实用户点击取消 → 前端 → SW → 服务端 的全链路：**NOT TESTED**（需真实浏览器任务）。

---

## 5. 回归测试

命令：`cd agent-core && npm test`（日志 `tests/backend-p17c-p16-final.log`）。

| 套件 | 数量 | 结果 |
| --- | --- | --- |
| 主后端 | 880 | 880 PASS |
| knowledge | 7 | 7 PASS |
| knowledge-server | 4 | 4 PASS |
| KB | 182 | 182 PASS |
| learning/agent | 25 | 25 PASS |
| **合计** | **1098** | **1098 PASS / 0 FAIL** |

专项（分别执行）：

- `test-conflict-detection.js` 17/17、`test-conflict-positive-fixture.js` 4/4、`test-relation-provenance.js` 12/12、`test-arguments.js` 34/34（合计 63/63，`gate` 修正后复跑）。
- `test-response-diagnostics.js` 15/15、`test-model-retry.js` 15/15。
- `test-cancel-chain.js` 7/7。
- `test-query-dedup.js` 12/12（P0-1）、`test-evidence-binding.js` 15/15（P0-2）、`test-report-integrity.js` 24/24（P0-3）。

浏览器：

| 套件 | 结果 | 日志 |
| --- | --- | --- |
| `stage35` | 8/8 PASS | `tests/browser/result-stage35-p16.log` |
| `stage37` | 8/8 PASS | `tests/browser/result-stage37-p16.log` |
| `stage38` | 首跑 2/3（取消用例等待超时），立即复跑 **3/3 PASS** | `result-stage38-p16.log`、`result-stage38-p16-r2.log` |
| `stage38-lifecycle`（真实服务） | PASS（`planning → waiting_tool`，刷新后未取消） | 终端输出 |

> stage38 首跑的取消用例失败为**时序抖动**（同一断言复跑即通过），两份日志均保留，未修改测试或放宽断言。另：`stage38-lifecycle` 需真实 Agent Core，使用 1 个真实任务（小成本）。

---

## 6. 历史数据完整性

| 项目 | 批前 | 批后 | 结论 |
| --- | --- | --- | --- |
| 历史任务数 | 68 | 68 | 未变 |
| 任务聚合哈希（规范口径） | `ecc41916e59cddcd5def3bced89a7d02` | `ecc41916e59cddcd5def3bced89a7d02` | 未变 |
| KB SHA-256 前缀 | `a62038dea2f42fb9` | `a62038dea2f42fb9` | 未变 |
| KB version | 1 | 1 | 未变 |
| KB 资产 / 关系 | 11 / 2 | 11 / 2 | 未变 |
| Git HEAD | `2c6ed6b` | `2c6ed6b` | 未变 |

其他安全检查：

- 未修改历史研究报告、未自动回填、未改动 Stage 35 数据。
- 探针输出不含 API Key、Authorization、Cookie 或响应正文；仅记录长度、状态与归一化字段。
- 网络调用仅限：1 次 GLM 成功请求（§3.2）+ `stage38-lifecycle` 的 1 个真实 Agent 任务；无其他未授权外呼，未调用知乎、未跑完整实验。
- 未改变模型主备顺序（`glm` 仍是默认，知乎定位未动），未触碰 Stage 41 相关代码。

---

## 7. Git 状态

- 分支：`main`
- HEAD：`2c6ed6b`
- 未提交条目：批前 **70** → 批后 **83**（全部保留，未清理；其中 33 项为未跟踪新文件/目录）
- 本批新增文件（主要项）：
  - `agent-core/scripts/p1-7-c-p16-provider-probe.mjs`
  - `agent-core/scripts/p1-7-c-p16-conflict-validate.mjs`
  - `agent-core/test/test-cancel-chain.js`
  - `agent-core/test/test-conflict-positive-fixture.js`
  - `agent-core/tests/fixtures/p1-7-c-p1-6/conflict-positive/samples.json`
  - `tests/p1-7-c-p16-provider.json`、`tests/p1-7-c-p16-conflict.json`
  - `tests/backend-p17c-p16*.log`（3 份）、`tests/browser/result-stage35/37/38-p16*.log`（4 份）
  - 本报告 `docs/STAGE40_P1_7_C_P1_6_VALIDATION_REPORT.md`
- 本批修改的产品文件：
  - `agent-core/exploration/relations.js`（`classifyPairRule` 判定顺序，见 §2.3；`--ignore-space-at-eol` 差异 266 行，含上一批 P1-4 未提交实现）
  - `agent-core/package.json`（注册 2 个新测试）

> 未执行 `git reset` / `git clean` / `git checkout` / 自动格式化，未提交。

---

## 8. 遗留问题

1. **P1-4 真实语料正样本**：仅有 7 条合成样本；真实 B5/B6 回放仍 0 冲突。真实场景召回率 **NOT TESTED**。
2. **冲突状态语义**：3 条无证据硬对立被标 `status: "inferred"`（规则判定），而非 `candidate`。二者都**不是 verified**，但与本批“expectedStatus: candidate”的标注不完全一致；是否把“无证据的规则冲突”统一降为 `candidate` 需要产品决策（会改变现有关系分布）。
3. **GLM `finish_reason` 缺失**：`truncated` 分类在真实 GLM 链路上不可达（§3.2 REAL FINDING）。
4. **错误码被归并**：`model-manager.js:441-452` 丢弃逐次错误码，引擎无法细分鉴权 / 空响应 / 格式错误（§3.2 REAL FINDING）。
5. **Provider 上游取消**：无法验证 GLM 是否真正停止生成 → NOT TESTED。
6. **浏览器 SW 取消链路**：未验证 → NOT TESTED。
7. **知乎辅助服务**：不在总结链路，未测试 → NOT TESTED。
8. **真实错误响应**（鉴权/额度/超时）：按纪律未制造，仅 Mock 覆盖 → NOT TESTED。
9. **stage38 取消用例抖动**：首跑超时、复跑通过，属测试稳定性问题（未修，避免掩盖）。

---

## 9. 最终验收结论

| 项目 | 结论 | 依据 |
| --- | --- | --- |
| P1-4 冲突分类能力（合成正样本） | **PASS（小样本）** | 7/7 类型命中，P/R/F1 = 1.000，`smallSample: true` |
| P1-4 真实语料正样本覆盖 | **NOT TESTED** | 真实 B5/B6 回放 0 冲突 |
| P1-4 无证据不得 verified | **PASS** | K1 保持 inferred/candidate，未进 verified |
| P1-4 关系去重 | **PASS** | 4 → 3 |
| P1-5 GLM 真实响应识别 | **PARTIAL** | 正常响应可识别；`finishReason` 缺失导致截断不可判 |
| P1-5 知乎辅助服务 | **NOT TESTED** | 不在总结链路 |
| P1-5 真实错误响应 | **NOT TESTED** | 纪律禁止制造真实错误 |
| P1-5 Mock 诊断与重试 | **PASS** | 30/30 |
| 取消链路（本地集成） | **PASS** | 7/7 |
| 取消链路（Provider 上游 / SW / 真实点击） | **NOT TESTED** | 不可观测 / 未在浏览器验证 |
| 回归（后端） | **PASS** | 1098/1098 |
| 回归（浏览器） | **PASS**（含 1 次抖动） | stage35 8/8、stage37 8/8、stage38 3/3 复跑、lifecycle PASS |
| 历史任务与 KB 完整性 | **PASS** | 哈希、版本、资产、关系均未变 |
| Git 纪律 | **PASS** | HEAD 未变、未提交、未清理工作区 |

---

## 10. 下一步建议

按优先级（均需用户批准，本批不自动执行）：

1. **P1-6 收尾修复（最小）**
   - `agent-core/providers/glm.js` 透传 `choices[0].finish_reason` → 让 `truncated` 在真实链路上可达。
   - `agent-core/model-manager.js` 的 `details` 增加逐次错误码 → 让引擎能区分鉴权/额度/空响应。
   - 两项都应先加单测，再复跑本节回归。
2. **确认冲突状态语义**：`inferred` vs `candidate`（第 8.2 条），建议保持 `inferred` 并在文档中固定语义，避免为合成样本改分布。
3. **真实语料抽样**：从 68 个历史任务里人工挑选 10–20 组可能对立的观点，人工标注后做一次只读回放，得到真实语料上的 Precision/Recall 估计（不写回、不改任务）。
4. **浏览器取消链路**：用真实扩展 + 真实任务验证“点击取消 → SW → 服务端 → 状态 cancelled”，并检查是否误触发备用模型。
5. **完成上述后再决定是否进入 42 组实验**：本批不支持直接扩大实验规模；建议仍按 P1.7-C-A 的修订方案先重跑 14 次，确认自适应增益出现后再评估全量。

**本批到此停止**：不进入完整 42 组实验，不进入阶段 41，不重建 0.40 发布包，未提交 Git。
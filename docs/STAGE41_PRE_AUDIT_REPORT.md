# Stage 41 预审计报告（Pre-Audit Report）

- 项目：`liu-kanshan-pet/`，后端 `agent-core/`
- 审计日期：2026-11-30
- 审计性质：**只读**（新增的 `agent-core/scripts/stage41-audit.mjs` 仅统计本地数据，不写历史数据、不调用模型与网络）
- 本报告不修改任何产品代码；实施阶段将按第 10 节顺序推进

## 1. 当前项目基线（本轮实测）

| 项 | 实测值 | 与 Stage 40 末对比 |
| --- | --- | --- |
| 分支 | `main` | 一致 |
| HEAD | `71adba0`（`阶段40持续修复升级最终阶段`） | **已变化**（Stage 40 末为 `2c6ed6b`，用户已完成一次提交） |
| 未提交改动 | **0**（工作区干净） | **已变化**（Stage 40 末为 137 项） |
| 历史研究任务 | 68 个 | 一致 |
| 任务聚合哈希 | `ecc41916e59cddcd5def3bced89a7d02` | 一致 |
| 任务最新 mtime | `2026-11-28T05:57:05.107Z` | 一致 |
| KB SHA-256（前 16 位） | `a62038dea2f42fb9` | 一致 |
| KB Schema / 资产 / 关系 | v1 / 11 / 2 | 一致 |
| Agent Core | 3210 运行中，`/health` = `{"ok":true}` | 一致 |
| Node.js | `v24.22.1` | 一致 |
| 全量后端 | 1289/1289 PASS（本轮重跑） | 一致 |

结论：Stage 40 的成果已经落地为提交 `71adba0`，工作区干净，Stage 41 的任何改动都会形成新的可审阅 diff；历史任务与 KB 未被这次提交改动。

## 2. 当前研究引擎架构

```
POST /research/tasks
  └─ research/executor.js
       ├─ planning：createPlan(task) → explorationPlan（含拆解、子问题、步骤依赖）
       ├─ sources：addSources() + zhihu_search / web_search
       │    ├─ exploration/sources.js      来源类型（classifySourceType）、provider 配额、查询去重
       │    ├─ web/search.js               Bing 主 / DDG 备、HTML 解码
       │    ├─ web/fetch.js                抓取、SSRF 防护、HTML 缓存、深链（web/deep-link-discovery.js）
       │    ├─ exploration/source-insight.js  contentKind、evidenceEligible、链接密度
       │    ├─ exploration/source-quality.js  七维评分、独立性
       │    └─ research/content-store.js     正文缓存（contentRef）
       ├─ analysis：knowledge/engine.js analyzeContent（逐来源）
       │    └─ exploration/evidence.js / relations.js  观点、证据、关系
       ├─ 自适应：exploration/gaps.js + adaptive.js + executor.adaptiveExplore()
       ├─ 报告：knowledge/research-report.js + explorer/report-sections.js
       │    ├─ research/report-references.js  确定性 references
       │    └─ research/evidence-verify.js    逐字校验 + 报告层闸门
       ├─ 质量：exploration/quality.js（v2）+ knowledge/report-quality-v3.js
       └─ 持久化：.data/research-tasks/<taskId>.json + .data/content
```

## 3. 一手来源问题分析（为什么只有 24/414）

### 3.1 口径

P1.7-A 与 `stage41-audit.mjs` 的“一手来源”分母/分子定义：

- 分子：`sourceType ∈ {primary, official, documentation, academic}`
- 分母：任务 `sources[]` 总数
- 类型来源：`exploration/sources.js` 的 `DOMAIN_RULES`（域名规则）+ 知乎 provider 归 `community` / `user_experience`

### 3.2 实测

| 样本 | 来源数 | 已标注类型 | 一手（4 类） | 占全部 | 占已标注 |
| --- | --- | --- | --- | --- | --- |
| 68 个历史任务 | 414 | 251（60.6%） | 24 | 5.8% | 9.6% |
| P1.7-B 16 个新任务 | 78 | 78（100%） | 6 | 7.7% | 7.7% |

历史任务的 163 条来源 **没有 sourceType 字段**（分类在 P1.6-C 之后才落地），因此 5.8% 同时受“旧数据无标注”和“新任务一手占比低”两个因素影响；只取新任务口径，一手占比也只有 7.7%。

类型分布（68 任务）：`community 148 / user_experience 17 / unknown 58 / documentation 16 / official 8 / commercial 4 / primary 0`。
P1.7-B 16 任务：`community 40 / user_experience 18 / unknown 14 / documentation 6 / official 0 / primary 0`。

### 3.3 根因（按影响排序）

1. **提供方配额结构决定一手占比上限**：`reserveWebSlots(limit)` 只给 Web 预留 `min(2, max(1, floor(limit/2)))`，`maxSources=6` 时 Web 最多 2 条、知乎 4 条（`research/executor.js:287-295`）。而知乎来源一律归 `community`/`user_experience`，因此一手占比天然被压在 ~33% 以下，实测新任务 Web 只占 20/78（25.6%）。
2. **域名表覆盖面窄**：`DOMAIN_RULES` 的 `documentation` 只有 12 个域名、`official` 约 25 个；不在表内的真实官方站点（如 `todesk.com`、`runoob.com`、国内厂商文档、标准组织子域）全部落入 `unknown`，即使 `contentKind` 已判为 `official_doc`。
   - 实测佐证：P1.7-B 中 `contentKind=official_doc` 有 **15** 条，但 `sourceType=documentation/official` 只有 **6** 条 → 至少 9 条一手页面被类型规则漏判。
3. **内容形态与“一手”混淆**：来源类型只看域名，不看发布主体；`contentKind`（homepage/official_doc/article/forum_answer）才是内容形态。反过来，`unknown` 里既有真正的一手，也有商业首页（如 `todesk.com` 首页被判 `unknown` + `SUMMARY_ONLY` + relevance 20）。
4. **搜索词没有指向一手**：初始 Web 查询由 `shapeInitialWebQuery()` 追加“官方 文档”一类后缀（P1.7-B 的 140 条查询中可见），但没有 `site:` 限定、没有按主题类型（技术/学术/产品/历史）切换候选目标列表，也没有“先找官方仓库/规范/论文再找社区”的次序。
5. **首页占位**：首页快照（`contentKind=homepage`）会占用来源槽位并以 `SUMMARY_ONLY` 入库，P1.7-B 有 2 条；深链采纳只解决“能否继续抓”，没有解决“首页是否该占槽”。
6. **相关性与内容完整度被混用**：`relevance.verdict` 直接决定 `evidenceEligible`（实测 accept 46 = eligible 46，degrade 24 + reject 8 = ineligible 32），而“权威性/一手性”没有参与 eligibility，导致一手页面若被判 degrade 也无法成为证据。

### 3.4 结论

24/414 不是识别“过于严格”，而是**发现能力不足 + 分类覆盖不足 + 配额结构偏向知乎**三者叠加：

- 发现：查询不针对官方/论文/规范；
- 分类：域名规则漏判（至少 9/15 的官方页面被判 unknown）；
- 结构：Web 槽位 ≤ 1/3，知乎天然非一手。

## 4. 引用验证问题分析（为什么只有 76/193）

### 4.1 实测

| 指标 | 68 任务（52 份带 citationChecks 的报告） |
| --- | --- |
| checked | **193** |
| verified | **76（39.4%）** |
| missing_excerpt | **85（44.0%）** |
| excerpt_mismatch | 28（14.5%） |
| content_unavailable | 3（1.6%） |
| unsupported_content_type | 1（0.5%） |
| summary_only_source / invalid_source_id | 0 |

新任务（P1.7-B 16 个）单独看：

| 指标 | 值 |
| --- | --- |
| checked | 71 |
| verified | 19（26.8%） |
| missing_excerpt | 23（32.4%） |
| excerpt_mismatch | 0 |
| unsupported_content_type | **29（40.8%）** |

### 4.2 失败类别解释

1. **missing_excerpt（85 + 23）**：模型报告只写了“结论/概括”，没有给出可在正文中逐字定位的句子。P0-3 的确定性 references 会在有已验证证据时补摘录，但历史报告（P0-3 之前）与没有 verified evidence 的报告仍为空 → 引用只能判 missing_excerpt。
2. **excerpt_mismatch（28）**：模型给出的“引文”是改写、翻译或跨段拼接（P1.6-D-A 审计：25 条中模型概述 9、搜索摘要 5、改写 5）。闸门按设计把非逐字摘录移入 `excerptRaw` 并清空 `excerpt`，因此这些引用**不能**被计为 verified。
3. **unsupported_content_type（新任务 29，占 40.8%）**：报告引用了 `evidenceEligible=false` 的来源（`degrade`/`reject`，如首页或被判低相关的知乎回答）。这暴露一个真实问题：**低相关来源仍留在 `sources` 并进入了模型上下文**，模型自然会引用它们，最后由闸门拒绝。
4. **content_unavailable（3）**：来源正文抓取失败或未缓存，属正常降级。
5. **证据侧**：`evidenceChain` 共 345 条，`verified` 仅 5 条（1.4%），另有 208 条 `unverified_unified`（P0-2 绑定阶段生成、仅代表“关联”不代验证）与 101 条 `missing_excerpt`。因此“引用验证率”和“证据验证率”是两个不同分母，不能互相替代。

### 4.3 结论

76/193 的主因不是“验证标准太严”，而是：

- 报告里的引用缺少可逐字定位的原文（模型写摘要，不写引文）；
- 低相关/首页来源留在候选集中，诱导模型引用不可用来源；
- 历史报告没有确定性 references 兜底（新任务已有，但新任务被 `unsupported_content_type` 拉低）。

提升方向应是“让可引用材料更可用 + 减少不可引用材料进入上下文”，而不是放宽闸门。

## 5. 自适应研究问题分析（为什么 0/14）

### 5.1 历史 68 任务（51 轮）

| 项 | 值 |
| --- | --- |
| 有轮次的任务 | 49 |
| 轮次数 | 51 |
| 停止原因 | `no_new_value 19`、`no_new_sources 16`、`source_quota_exhausted 14`、`marginal_benefit_low 2` |
| 新增来源 / 独立来源 / 新增证据 | 6 / 4 / **0** |
| 消解缺口（resolvedGapIds） | **0** |
| 质量变化 | 正 0 / 零 31 / 负 2 / 缺失 18 |
| `judgePositiveEffect` 判定 | 0 正向（33 条有 effect 的轮次） |

### 5.2 P1.7-B 14 次真实 A/B（7 个 B 轮次）

| 项 | 值 |
| --- | --- |
| B 轮次 | 7（每任务 1 轮） |
| 停止原因 | `source_quota_exhausted 5`、`no_new_queries 1`、`budget_exhausted 1` |
| 新增来源 / 新增证据 | 0 / 0 |
| 消解缺口 | 0 |
| `judgePositiveEffect` unmet | `no_new_source_or_evidence 7`、`no_clear_increment 7`、`no_gap_resolved 7` |

### 5.3 因果链（按轮次拆解）

1. **配额饱和（5/7）**：初始轮已用 4–6 个来源槽位（`maxSources=6`），自适应轮即使搜到新结果也无处安放，`decideAfterRound` 返回 `source_quota_exhausted`。这是结构性问题，不是搜索问题。
2. **查询重复（1/7）**：P1.7-B 运行时还是旧代码，缺口查询 `"<topic> 不同观点"` 经 `normalizeQuery()` 去掉后缀后与初始查询等价 → 同一查询重复提交或直接 `no_new_queries`。P1.7-C 的 P0-1（`initialQueries` 去重 + 前缀式缺口查询）已修复该缺陷，离线回放显示旧第 1 轮 7 条查询中 6 条会被判近重复。
3. **预算耗尽（1/7）**：`maxToolCalls=32`，初始轮检索 + 分析已接近上限。
4. **新增证据恒为 0**：即使搜到新来源，也多为 `PARTIAL_TEXT`（知乎）或 `degrade`（首页），无法产生 verified evidence；`resolvedGapIds` 依赖证据消解 → 恒 0 → `judgePositiveEffect` 的 `no_gap_resolved` 永不满足。
5. **停止条件评估**：`decideAfterRound` 在“无新独立来源且无新证据”时先判 `source_quota_exhausted`/`no_new_value`，语义正确；但停止原因是**结果**，根因在配额与来源质量。

### 5.4 结论

0/14 不是“自适应算法没生效”，而是：

- 5/7 轮在**配额层面**被阻断（需要“替换低质量来源”而不是“增加来源”）；
- 1/7 轮被**重复查询**浪费（P0-1 已修）；
- 1/7 轮被**工具预算**阻断；
- 即使在可搜索的情况下，新来源也**难以产生可验证证据**，导致 `resolvedGapIds` 结构性为 0。

因此优化重点不是“再多搜一轮”，而是：配额替换机制、缺口→定向检索（官方/原文）、新来源的证据可用性（正文获取与摘录）。

## 6. 模型可靠性架构审计

### 6.1 调用链总表（本轮 grep 全仓，排除 `test/`）

| 位置 | 调用方式 | 是否经共享冷却 | 说明 |
| --- | --- | --- | --- |
| `server.js:502`（/chat 路由主模型） | `modelManager.chat` | **是**（Stage 40 最终验收修复） | 失败写冷却、取消释放 |
| `server.js:1471`（/learn 路由主模型） | `modelManager.chat` | **是**（同上） | 同上 |
| `fallback.js:261` | `providers[x].chat` | **是** | `beginCall/endCall/record` |
| `summary/complete.js:44` | `provider.complete` | **是**（P1.11） | 分块逐 Provider 许可 |
| `knowledge/engine.js:173` | `modelManager.complete` | **是** | 含限流等待后受控重试 |
| `reading-engine.js:282` | `modelManager.complete` | 是 | — |
| `context/context-summary.js:248` | `modelManager.complete` | 是 | — |
| `agent/completer.js:37` | `manager.complete` | 是 | 生产路径 |
| `agent/completer.js:58` | `provider.complete` | **否**（注入 provider 兜底） | 仅测试/显式注入，生产 manager 恒存在 → PARTIAL |
| `model-center.js:285` | `manager.complete` | 是 | 模型测试（受控） |
| `model-center.js:131/305/345` | `adapter/provider.complete` | **否**（设计如此） | 保存前连通性测试，不应污染冷却 |
| `providers/zhihu.js` | 由知乎服务直接调用 | 独立 | 知乎直答是独立辅助服务 |

### 6.2 已确认的可靠性属性

- 半开许可在成功、失败、超时、取消、异常五种出口均释放（`test-provider-permit-release.js`、`test-half-open-lifecycle.js`）。
- 普通请求不会释放他人探测许可；`recordSeq` 阻止探测成功清除期间新写入的更长冷却。
- 未知 Provider 不进入冷却表（白名单 `glm`/`zhihu`），自定义模型路径按设计不受冷却约束（`modelManager.chat` 修复后仍遵守白名单语义）。
- 取消不重试、不降级、不写冷却（`test-chat-cancel-semantics.js`）。
- 无无限重试：知识分析单次重试、限流至多一次受控等待、Provider 切换受候选数限制。

### 6.3 本轮重跑的基线测试

- 全量后端：**1289/1289 PASS**（774 + 297 + 7 + 4 + 182 + 25，EXIT=0），日志 `tests/backend-stage41-audit.log`。
- Stage 40 最终验收时为 1289/1289（内容与提交 `71adba0` 相同）；本次审计在该提交上复跑仍为 1289/1289，确认提交后无回归。

### 6.4 可靠性缺口

| 缺口 | 等级 | 说明 |
| --- | --- | --- |
| 真实 429/欠费未演练 | 中 | 本地 HTTP 故障模拟已覆盖，真实账户未制造限流 |
| `agent/completer.js` 注入路径 | 低 | 仅测试/显式注入 |
| 冷却为进程内存 | 中 | 重启清空，多实例不共享 |
| 请求级等待上限 8s | 低 | 超出即跳过等待 |
| 跨进程/跨实例 | — | 单机单进程，NOT TESTED |

## 7. 可复用模块（Stage 41 直接使用，不重写）

| 模块 | 用途 |
| --- | --- |
| `research/executor.js` | 编排、配额、深链采纳、自适应、报告生成 |
| `exploration/sources.js` | 来源类型、provider 偏好、查询去重 |
| `exploration/source-insight.js` | contentKind、eligibility、链接密度 |
| `exploration/source-quality.js` | 七维质量、独立性 |
| `web/fetch.js` / `web/deep-link-discovery.js` | 抓取、缓存、深链 |
| `web/relevance.js` | 搜索结果与页面相关性闸门 |
| `research/evidence-verify.js` | 逐字校验、canonical ID、报告闸门 |
| `research/report-references.js` | 确定性 references |
| `exploration/relations.js` | 冲突/限定/互补判定 |
| `exploration/adaptive.js` | 轮次规划、停止条件、效果判定 |
| `provider-cooldown.js` / `rate-limit-recovery.js` | 冷却、半开、许可 |
| `knowledge/engine.js` | 分析调用、诊断字段 |

## 8. 需要修改的模块（建议，按批次）

| 批次 | 模块 | 改动意图 |
| --- | --- | --- |
| Q1 来源发现 | `exploration/sources.js`、`research/executor.js`、`web/search.js` | 主题化查询模板（官方站点/仓库/规范/论文）、`site:` 限定、按主题类型选择首选来源、Web 槽位与来源偏好解耦 |
| Q2 来源分类 | `exploration/sources.js`、`exploration/source-insight.js` | 域名表扩展 + `contentKind=official_doc`/发布主体兜底；一手性单独字段，不与 relevance 混用 |
| Q3 引用质量 | `research/report-references.js`、`knowledge/engine.js` 的引用提示、`research/executor.js` | 报告层优先给“已验证摘录”，降级来源不进入引用上下文或标注不可引用；减少 `unsupported_content_type` |
| Q4 证据质量 | `research/evidence-verify.js`、`exploration/evidence.js` | 摘录来源标注（`excerptOrigin`）补齐、绑定与验证分离的可解释字段 |
| Q5 自适应 | `exploration/gaps.js`、`adaptive.js`、`research/executor.js` | 缺口→定向查询（官方/原文），配额饱和时的“替换低质量来源”策略，`resolvedGapIds` 依据可验证证据 |
| Q6 可靠性 | 不改架构 | 本地 HTTP 故障注入测试 + 共享冷却验证；真实 429 仅只读日志分析 |
| Q7 前端 | `js/knowledge-workspace.js` | 必要显示：一手标记、引用状态、不可引用原因、自适应停止原因（不重做 UI） |

## 9. 风险清单

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 提高一手占比时引入低相关官方首页 | 引用质量下降 | 相关性闸门不放宽；一手性作为独立维度；homepage 不占证据槽 |
| `site:` 查询导致搜索结果为空 | 来源数量下降 | 每个主题保留通用查询兜底；失败可回退 |
| 配额替换策略导致来源抖动 | 报告不稳定 | 只替换“低相关 + 摘要”来源，保留已有 verified evidence 来源 |
| 报告层强制使用已验证摘录 | 报告文风变化、模型输出冲突 | 模型仍写论证，摘录由确定性逻辑注入；冲突时保留双方 |
| 故障注入测试污染真实冷却状态 | 影响用户请求 | 测试使用独立注册表/临时端口，不写 `sharedCooldownRegistry` 之外的全局状态 |
| 历史数据被误写 | 验收失败 | 全部新代码只读历史任务；fixture 放 `agent-core/tests/fixtures/stage41/` |
| 真实额度限制 | 无法验证真实 429 | 本地 HTTP 模拟 + 只读日志；真实项标 NOT TESTED |

## 10. 推荐实施顺序

1. **建立评估基准**（先于算法改动）：fixture + 人工标注（20 来源 / 20 引用 / 15 关系）+ `scripts/stage41-benchmark.mjs`，输出统一指标与分母。
2. **Q2 来源分类**（低风险、可量化）：域名表扩展 + `contentKind` 兜底 + 一手性字段，先让指标看清真实水平。
3. **Q1 来源发现**：主题化查询模板、官方/仓库/论文优先、Web 槽位与偏好解耦；用基准集对比准确率/召回/相关性。
4. **Q3 引用质量**：降级来源不进入引用上下文、确定性 references 优先已验证摘录、失败原因可视化。
5. **Q5 自适应**：缺口定向查询 + 配额替换 + `resolvedGapIds` 证据化；如实报告是否产生正向样本。
6. **Q4/Q6 可靠性与证据补充**：故障注入、共享冷却、许可释放回归。
7. **Q7 前端最小显示修复**。
8. **验收与七份文档**（`STAGE41_*`）。

阶段判定预期：研究质量若只能做到“分类更准、引用失败可解释、自适应可解释但仍无正向样本”，最终应为 **PARTIAL**，不得为凑 PASS 调整判定标准。

## 11. 审计产物

- `agent-core/scripts/stage41-audit.mjs`（只读统计脚本）
- `tests/stage41-audit.json`（本轮统计结果：任务/来源/证据/引用/自适应/P1.7-B 明细）
- `tests/backend-stage41-audit.log`（基线全量后端复跑日志）
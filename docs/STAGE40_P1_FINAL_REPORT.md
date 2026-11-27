# 阶段四十 P1 最终报告

> 阶段四十 P1「通用知识探索引擎质量增强」收尾报告。
> 一句话结论：**跨来源质量、多观点分析、报告可信度、自适应探索、知识图谱五项能力全部落地并有真实运行数据，但整体为 PARTIAL —— 真实来源结构仍偏向知乎，Web 一手来源与“新增来源带来质量提升”的自适应轮次尚未稳定出现。**

日期：2026-11-27
版本：`0.40.0-dev`（未重建安装包）
后端测试：**778/778 PASS**
浏览器回归：functional + stage9–38 + edge-cases 全部 PASS（两处环境性失败已隔离复跑）
真实研究：3 例（技术 / 争议 / 产品），均 `completed / partial`

---

## 一、完成情况

| 子任务 | 状态 | 说明 |
| --- | --- | --- |
| P1 审计与计划 | PASS | `docs/STAGE40_P1_AUDIT_REPORT.md`、`docs/STAGE40_P1_IMPLEMENTATION_PLAN.md` |
| P1-1 跨来源研究质量 | PARTIAL | 来源类型/质量/独立性/覆盖度全部实现并测试；真实研究仍以知乎为主，Web 一手来源不稳定 |
| P1-2 多观点分析增强 | PARTIAL | claimId、论据、风险、冲突解释、证据强度全部实现；真实模型论据稀疏（3 例共 8/5/15 条，部分为程序检索所得） |
| P1-3 研究报告质量 | PASS | 14 章节、追溯五态、质量 V3、partial 原因、等级封顶全部实现；真实报告可追溯 |
| P1-4 自适应研究优化 | PARTIAL | 缺口检测/规划/去重/预算/停止全部实现并有真实停止记录；真实“新增来源提升质量”的轮次未出现 |
| P1-5 知识图谱质量增强 | PASS（部分真实样本未覆盖） | 跨报告关联、去重分级、时效标记、幂等沉淀、UI 全部实现；真实 KB 仅有 1 条 candidate 关系 |
| P1 集成与回归 | PASS | 778 后端 + 全浏览器回归 |

---

## 二、真实研究案例

三例均使用真实知乎搜索、真实 Web 搜索（Bing）与真实 GLM-4-Flash。

| 维度 | 技术 tech | 争议 debate | 产品 product |
| --- | --- | --- | --- |
| 主题 | AI Agent 主要技术架构及局限 | AI 取代工作还是创造工作 | iPhone 16 vs 华为 Mate 70 |
| 耗时 | 517s | 808s | 1125s |
| 工具调用 | 18 | 38 | 19 |
| 来源数 | 5（知乎 4 / Web 1） | 5（全知乎） | 6（知乎 4 / Web 2） |
| 来源类型 | community 4 / unknown 1 | user_experience 4 / community 1 | official 1 / user_experience 3 / community 1 / unknown 1 |
| 全文状态 | PARTIAL_TEXT 4 / SUMMARY_ONLY 1 | PARTIAL_TEXT 5 | FULL_TEXT 2 / PARTIAL_TEXT 4 |
| 覆盖度 | 62 | 49 | 100 |
| 分析成功 | 4/5 | 4/5 | 4/6 |
| 观点数 | 11 | 9 | 28 |
| 论据数 | 8 | 5 | 15 |
| 风险数 | 0 | 0 | 3（全 suspected） |
| 冲突解释 | 0 | 0 | 1 |
| 证据 verified | 4/5 | 0/2 | 4/6 |
| 引用 verified | 4/5 | 0/5 | 4/6 |
| 追溯 | 4 supported / 1 partial / 5 unverifiable | 2 partial | 4 supported / 2 partial / 7 unverifiable |
| 章节 | 13/14 | 14/14 | 14/14 |
| 质量 V2 | 58 | 18 | 72 |
| 质量 V3 | 68 moderate | 52 low | 84 high → **moderate**（等级封顶） |
| 自适应 | 1 轮，no_new_value | 1 轮，no_new_value | 1 轮，no_new_value |
| 状态 | completed/partial | completed/partial | completed/partial |

**共同点**：三例都在首轮后因“没有新增来源”停止；`partial` 原因均为 `source_partial` + `analysis_failed`（真实 GLM 偶发“当前没有可用模型”或输出无法解析）。

**质量等级校验**：product 案例原始 V3 为 84/high，但在 2 篇分析失败的情况下 high 会误导用户，因此新增“存在高严重度部分完成原因时 high→moderate”的规则，重放后为 moderate，且不改子指标分数、不改历史文件。

---

## 三、测试结果

| 项目 | 结果 |
| --- | --- |
| 后端全量 | 778/778 PASS（573 主 + 7 knowledge + 4 knowledge-server + 169 KB + 25 learning/agent） |
| 浏览器 | functional 28/28、stage9–38 全 PASS、edge-cases 7/7 |
| P1 新增单测 | source-quality 27、arguments 34、report-trace 23、adaptive-v2 27、kb-cross-report 19、web-search-relevance 4 |
| 真实检索 | Bing 搜索与网页抓取可用；无关结果被相关性闸门丢弃 |
| 真实模型 | 三例研究均真实调用 GLM，存在偶发失败 |
| 真实浏览器 | stage37-real、stage38-lifecycle PASS |

详细数据与复现命令见 `docs/STAGE40_P1_TEST_REPORT.md`。

---

## 四、成本与性能

| 项目 | 实测 |
| --- | --- |
| 单例研究耗时 | 517s / 808s / 1125s |
| 工具调用 | 18 / 38 / 19 |
| 来源分析 | 5 / 5 / 6（成功 4 / 4 / 4） |
| 自适应轮次 | 1 / 1 / 1 |
| GLM Token 用量 | **unavailable**（Provider 未返回 usage，未用字符数替代） |

未做无限重试；模型失败后按 `analysis_failed` 记录并进入报告降级路径。

---

## 五、数据与兼容性

- KB Schema 保持 **v2**，本阶段无迁移、无版本升级。
- 历史报告不补写新字段：无 `traceability/sections/quality.v3` 的报告按“历史数据”展示。
- evidenceId 统一算法在 P0 收尾已落地，P1 复用；旧 ID 通过 `legacyEvidenceId` 保留，历史验证状态未被升级。
- P1-5 冒烟使用线上 KB 的副本，未写入用户数据；`linkReports` 幂等已验证（关系数 2→3→3）。
- 备份/恢复未在本阶段重新测试（P0-5 已有 `.bak` 惰性迁移机制）；标 NOT TESTED。

---

## 六、最终结论（逐项回答）

1. **跨来源研究质量是否提升？**
   PARTIAL。来源类型、质量评分、独立性、覆盖度、相关性闸门都已生效，并修复了 `author: "[object Object]"` 与“Web 永远 PARTIAL_TEXT”两个真实缺陷；但三例真实研究仍以知乎为主，Web 一手来源只在产品案例稳定进入 2 条，覆盖率分别为 62/49/100。

2. **多观点分析是否更可靠？**
   PARTIAL。claimId 跨来源稳定、论据逐字校验、风险三态、冲突七维解释、证据强度六维均已实现并测试；真实模型的 `supporting_arguments` 仍然稀疏，三例论据数为 8/5/15，其中部分靠正文检索补齐，尚未达到“每个观点都有可核验论据”。

3. **研究报告是否更可信？**
   PASS。14 章节完整性（13–14/14）、结论→证据追溯五态、质量 V3 四维与不可计算项、partial 原因、等级封顶全部生效；争议案例 5 条引用 0 verified 被如实降为 low，没有被包装成高质量报告。

4. **自适应研究是否真正有效？**
   PARTIAL。缺口检测、规划、近义去重、预算/超时/取消、11 类停止原因、每轮账本都有真实运行记录；但三例真实研究均在首轮 `no_new_value` 停止，“新增独立来源→质量提升”的正向样本尚未出现。

5. **知识图谱是否具备跨报告关联能力？**
   PASS（有限样本）。跨报告关联按共同证据/来源/观点/概念分级建立，`candidate` 不冒充 `verified`，时效标记与历史只读均实现；真实线上仅有 1 条 candidate 关系，`verified`/`contradicts` 真实样本 NOT TESTED。

6. **P0 是否完整保留？**
   PASS。引用层与证据层仍使用统一验证结果（`consistencyAllOk=true`），`missing_excerpt`/`excerpt_mismatch` 未被升级为 verified，历史文件未被覆盖，KB Schema 仍为 v2。

7. **是否达到 P1 验收标准？**
   **部分达到**。功能与测试层面全部落地，真实运行层面有三项未达成：Web 一手来源稳定进入、真实论据覆盖度、真实“自适应带来质量提升”。因此整体判定 **PARTIAL**，不建议据此宣称 P1 完全通过。

---

## 七、遗留问题与建议

| 问题 | 影响 | 建议 |
| --- | --- | --- |
| 知乎结果先占满来源配额 | 技术/争议案例缺 documentation/official | 在 `addSources` 阶段按 `sourcePlanFor` 预留一手来源配额，或在 `maxSources≥5` 时强制至少 1 条 Web |
| 真实论据稀疏 | 多观点分析价值被削弱 | 继续使用正文检索补齐（已实现），并在分析 prompt 中把“逐字论据”设为可选项而非必填，避免模型编造 |
| GLM 偶发无可用模型 | 分析失败→`analysis_failed(high)`→质量封顶 | 已有降级与记录；如需提升成功率，需要模型侧配额或重试策略（本轮未放宽） |
| 自适应正向样本缺失 | 无法证明“探索提升质量” | 需要更易产生新来源的主题（如产品/价格类）或允许跨 provider 配额调整后重跑 |
| 真实 Token 统计缺失 | 成本无法精确核算 | 需要 Provider 返回 usage 或本地记账 |

---

## 八、交付与状态

- 工作区：`C:\Users\郑铄林\Desktop\liu-kanshan-pet`，版本 `0.40.0-dev`。
- 未重建 0.40 安装包、未发布、未进入阶段四十一。
- Agent Core 可在 `agent-core` 下 `npm start` 启动（3210）。
- 文档：本报告、`STAGE40_P1_TEST_REPORT.md`、`STAGE40_P1_IMPLEMENTATION_REPORT.md`，以及 P1-1..P1-5 各子任务报告与设计文档。

**等待用户验收与下一步指令。**
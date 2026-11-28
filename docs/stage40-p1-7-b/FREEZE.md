# P1.7-B 实验冻结记录

> 目的：在 14 次试运行开始前，固定版本、参数与随机化，确保 A/B 仅差“是否开启自适应轮次”。
> 冻结时间：2026-11-28（Asia/Shanghai）
> 状态：冻结完成，试运行已完成（14/14），报告见 `docs/STAGE40_P1_7_B_PILOT_REPORT.md`。

---

## 1. 版本冻结

| 项 | 值 |
| --- | --- |
| Git 分支 | `main` |
| HEAD | `773e6f2 阶段40 P1.6-B中文相关性闸门与搜索准入修复` |
| 工作区未提交改动 | 89 项（P1.6-C / D-B / E-C 成果 + P1.7-A 文档），**全部保留，未提交、未重置** |
| Evidence Verify 算法 | `ev-verify-1.1` |
| 证据规范化 | `norm-2.0` |
| Source Identity | `version 1`（`src_<16hex>`） |
| 质量评分 | V2 `2.0`；V3 `quality-v3.0`（含 `capQualityGrade` 封顶） |
| 自适应预算 | `ADAPTIVE_LIMITS`：3 轮 / 每轮 3 查询 / 总计 6 搜索 |
| 工具注册表 | 与生产一致（`createToolRegistry`，含知乎 CLI、Web 搜索/抓取、知识分析、报告生成） |
| 模型路由 | 默认 `glm` / `glm-4-flash`（真实调用，`/models/glm/test` → CONNECTED，1113 ms） |
| 知乎辅助 | 通过 `zhihu_search` 实际调用；每次运行的成功/失败记入 `sourceStats.zhihuSearchCount` 与 `searchAttempts` |
| 本地预设降级 | 只在模型不可用时发生；`local_analysis_fallback` 记录在 `F_reportQuality.localFallback` |

## 2. 本轮唯一的实验性代码改动（已获批准）

问题：原实现把“是否搜索 Web”和“是否开启自适应”绑在同一开关（`executor.js:472`），导致 A 组拿不到任何 Web 来源，A/B 混入第二个变量。

修复（最小、默认行为不变）：

| 文件 | 改动 |
| --- | --- |
| `agent-core/research/executor.js` | 新增选项 `initialWebSearch = adaptive`；`reserveWebSlots` 与 `executeSearch` 的 Web 门控改用该选项；`preference` 计算不再依赖 `adaptive` |
| `agent-core/test/test-source-acquisition.js` | 新增 2 条测试：① `adaptive:false + initialWebSearch:true` 仍有 Web 来源且不进入自适应轮次；② 不传新参数时行为与旧版一致 |

- 生产调用方（`research/service.js`）不传 `initialWebSearch` → 取值等于 `adaptive`，线上行为零变化。
- 验证：`test-source-acquisition` 21/21；全后端 **989/989 PASS**（771 + 7 + 4 + 182 + 25）。

## 3. A/B 变量定义

| 项 | A 组（对照） | B 组（实验） |
| --- | --- | --- |
| `adaptive` | false | true |
| `initialWebSearch` | **true** | true |
| 初始检索 | 知乎 + Web（同一套偏好规则） | 知乎 + Web（同一套规则） |
| 自适应轮次 | 无 | ≤3 轮 |
| 其余 | 完全一致 | 完全一致 |

**唯一差异**：B 组会在初始检索后，依据知识缺口再做 1–3 轮检索。

## 4. 冻结参数

| 参数 | 值 |
| --- | --- |
| `maxSources` | 6 |
| `maxSearchCount` | 3 |
| `maxToolCalls` | 32 |
| `maxTaskMs` | 600000 ms（10 分钟） |
| 每主题每组次数（试运行） | 1 |
| 试运行总数 | 14 |

## 5. 随机化

- 种子：`P17B_SEED=20261128`
- 规则：`sha256("<seed>:<topic>")` 首字节奇偶决定 A/B 先后。
- 实际顺序（由脚本 `pilot-plan.json` 记录）：

| 主题 | 顺序 |
| --- | --- |
| B1 | A → B |
| B2 | B → A |
| B3 | A → B |
| B4 | B → A |
| B5 | B → A |
| B6 | B → A |
| B7 | B → A |

## 6. 实验隔离

| 项 | 位置 |
| --- | --- |
| 实验任务存储 | `docs/stage40-p1-7-b/data/tasks/<arm>/` |
| 实验正文缓存 | `docs/stage40-p1-7-b/data/content/<arm>/` |
| 每次运行原始记录 | `docs/stage40-p1-7-b/runs/<experimentId>.json` |
| 运行清单 | `docs/stage40-p1-7-b/manifest.json` |
| 每对质量闸门 | `docs/stage40-p1-7-b/gate-<topic>.json` |
| 运行日志 | `docs/stage40-p1-7-b/logs/<topic>-<arm>.log` |

**不写入**：`.data/research-tasks`、`.data/research-content`、`.data/knowledge-base`、历史报告、评分数据、P1.7-A 基线文件。

## 7. 每次运行记录的字段

`experimentId / benchmarkId / arm / repeatIndex / taskId / codeVersions(含 git) / startedAt / finishedAt / executionStatus / completion` +
`A_sourceQuality`（16 项）+ `B_evidenceQuality`（9 项）+ `C_citationQuality`（10 项）+ `D_viewpointQuality`（10 项）+ `E_adaptive`（逐轮 17 项 + `judgePositiveEffect` 判定）+ `F_reportQuality`（15 项）+ `G_cost`（9 项，Token 不可得记 `unavailable`）。

## 8. 质量闸门（每对运行后自动检查）

| 检查 | 判定 |
| --- | --- |
| 参数一致 | `maxSources=6`、`maxToolCalls=32`、`maxTaskMs=600000`，否则 FAIL |
| 工具预算 | `toolCalls ≤ 32`，否则 FAIL |
| 轮次 | B 组 ≤3；A 组必须为 0，否则 FAIL |
| 历史任务 | `.data/research-tasks` 目录哈希不变，否则 FAIL |
| 知识库 | `.data/knowledge-base/state.json` 哈希不变，否则 FAIL |
| 兜底报告/超时 | 记为 WARNING，不掩盖 |

任一主题 FAIL → 立即停止后续主题并报告。

## 9. 已知限制（写入试运行报告）

- 每主题仅 1 次配对，样本量不足以做统计推断；
- 真实搜索与模型输出存在时间波动；
- 知乎配额、Bing 可用性会随时刻变化；
- 14 次试运行结论不能外推为 42 次完整实验结论。

---

## 10. 执行后修订记录（不改 A/B 变量）

1. **运行器缺陷（实验层）**：`scripts/p1-7-b-run.mjs` 初版未 `import "../env.js"`，导致首次 B1 配对 6/6 单篇分析失败于“当前没有可用模型”。修法为补一行环境加载；该配对整体移入 `runs-invalid/`，不参与统计。产品代码、评分规则、证据规则均未改动。
2. **A/B 变量收敛**：按用户批准的方案 1，`initialWebSearch` 与 `adaptive` 解耦；两组均 `initialWebSearch=true`，唯一差异为 `adaptive`。生产调用方不传该选项，行为不变（全后端 989/989）。
3. **作废样本处理**：作废运行不删除、不覆盖，保留在 `runs-invalid/`；有效样本 14 条，7 个闸门全部 PASS。

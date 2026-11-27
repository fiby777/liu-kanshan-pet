# 阶段四十 P1-3 测试报告：研究报告质量提升

日期：2026-11-27
被测版本：0.40.0-dev（manifest 0.40.0，不重建发布包）
环境：Windows + Edge headless（CDP）、Node 24、Agent Core `127.0.0.1:3210`、真实 GLM 与真实知乎、真实 Web 抓取

## 1. 结论

| 项目 | 结果 |
| --- | --- |
| P1-3 单元测试（`test-report-trace.js`） | **PASS（22/22）** |
| 全后端回归 | **PASS（724/724，0 fail）** |
| Mock 浏览器 `stage37.js` | **PASS（8/8）** |
| Mock 浏览器 `stage35.js` | **PASS（7/7）** |
| 真实服务 UI `stage37-real.js` | **PASS（1/1）** |
| 真实研究报告抽查 | **PARTIAL**（结构/追溯/评分/partial 原因落盘一致；无 `supported` 结论） |
| P1-3 整体 | **PARTIAL** |

PARTIAL 的原因：真实运行的 2 条证据都没有通过逐字校验（`evidence_verified 0`），按设计结论只能到 `partial`，不能升为 `supported`；这不是测试失败，而是“不降标准”的结果。

## 2. 单元测试

命令：`cd agent-core && node --test test/test-report-trace.js` → **22/22 PASS**。

覆盖（A–W）：

| 编号 | 用例 | 结果 |
| --- | --- | --- |
| A | claimId 稳定且与观点同算法 | PASS |
| B | 有逐字证据且有摘录 → `supported` | PASS |
| C | 有证据无摘录 → `partial` | PASS |
| D | 只有观点来源 → `insufficient` | PASS |
| E | 无证据无来源 → `unverifiable` | PASS |
| F | 存在反向来源 / contradicts → `countered` | PASS |
| G | 文本相近但不对应 → 仅候选，不升级 | PASS |
| H | 报告无 `traceability` 时 V2 字段保留 | PASS |
| I–L | 14 章节识别、空章节标“资料不足”、缺失列表、覆盖率 | PASS |
| M | 部分完成原因：来源失败 high | PASS |
| N | 引用未验证 medium、自适应已覆盖不记 | PASS |
| O | V3 四维权重与总分 | PASS |
| P | `grade` 不虚高（证据 0 → 强制 low） | PASS |
| Q | `unavailable` 指标不参与归一 | PASS |
| R | 不修改传入的 report/task | PASS |
| S | 空报告返回结构完整、不抛错 | PASS |
| T | 章节质量段优先 V3 标签 | PASS |
| U | partial 最高严重度决定 `partial=true` | PASS |
| V | V3 与 V2 分数同时存在、互不覆盖 | PASS |
| W | 同一主张重复出现按 claimId 合并 | PASS |

## 3. 全后端回归

命令：`cd agent-core && npm test`，日志 `tests/backend-p1-3-final.log`，`EXIT=0`。

| 分组 | 数量 | 结果 |
| --- | --- | --- |
| 主测试 | 559 | PASS |
| knowledge | 7 | PASS |
| knowledge-server | 4 | PASS |
| KB 组（kb-service / kb-server / 证据图谱 / 来源质量 / 论据 / 追溯） | 129 | PASS |
| learning / agent | 25 | PASS |
| 合计 | **724** | **PASS，0 fail** |

说明：P1-2 结束时为 695；新增 `test-arguments`（34）、`test-report-trace`（22）后为 724（另有 KB 组内 `test-source-quality` 27 已在 P1-1 计入）。以日志实际汇总为准。

## 4. 浏览器测试

| 文件 | 结果 | 关键断言 |
| --- | --- | --- |
| `tests/browser/stage37.js` | 8/8 PASS | “结论与证据”“有证据”“证据不足”“证据 01234567”“仅存在模型推断的相近证据”“章节完整性 13/14”“资料不足：没有识别到相互支持或反对的关系。”“质量评价 V3”“基本可用”“完整度 62/证据可信度 55/分析深度 60/来源覆盖 50”“部分完成原因”；截图 `37-workspace-quality-v3.png` |
| `tests/browser/stage35.js` | 7/7 PASS | 证据链、编辑、专题/标签、删除不受影响 |
| `tests/browser/stage37-real.js` | 1/1 PASS | 真实服务下列表/详情渲染无 console error |

说明：stage37 使用 Mock Agent Core，Mock 报告中的追溯/章节/V3/partial 数据为人工构造的用例，与真实研究结果分开记录。

## 5. 真实研究报告抽查

脚本：`agent-core/scripts/p1-3-real-check.mjs "<目标>" <maxSources> [已有 taskId]`
输出：`tests/p1-3-real.json`

任务 `research_a795915571044eb3a5939fd1`：

| 指标 | 值 |
| --- | --- |
| 目标 | 比较 Node.js 与 Deno 在模块解析和权限模型上的差异，并说明各自适用场景 |
| 状态 | `completed` / `completion=partial`，约 758 秒 |
| 来源 | 5 条（community 3、documentation 1、unknown 1；`PARTIAL_TEXT` 3、`FULL_TEXT` 2） |
| 分析 | 5 条，成功 4、失败 1（`当前没有可用模型`） |
| 引用校验 | checked 5、verified 2、excerpt_mismatch 3、missing_excerpt 0、evidence_verified 0、evidence_missing_evidence 1 |
| 追溯 | 修复前 5 条（1 条重复）；修复后 **4 条**：`partial` 2、`unverifiable` 2、`supported` 0、`countered` 0；有证据 2 条（50%）、有摘录 0 条（0%） |
| 结论示例 | `clm_e20bd0b7aade` → `ev_264319c893f2a8c8`（`partial`）；`clm_509fc92dba50` → 无证据（`unverifiable`） |
| 章节 | 14/14 存在；`supportOppose` 内容为“反向证据 0 条” |
| 质量 V3 | 总分 56、`moderate`/基本可用；完整度 46、证据可信度 47、分析深度 92、来源覆盖 62 |
| 质量 V2 | 同时保留（`scoreVersion 2.0`），与 V3 并列 |
| 部分完成原因 | `source_partial`（medium，3 条只有摘要）、`analysis_failed`（high，1 条分析失败）；`partial=true`、最高严重度 high |

### 5.1 修复前后重放对比（同一报告，只读）

| 项目 | 修复前 | 修复后 |
| --- | --- | --- |
| 追溯条数 | 5（`clm_e20bd0b7aade` 重复） | 4 |
| 统计 | total 5 | total 4、partial 2、unverifiable 2 |
| “质量评价”章节 | 质量偏低（50）（V2） | 基本可用（56）（V3） |

重放命令（不修改任务文件）：

```bash
cd agent-core
node -e "const fs=require('fs');(async()=>{const t=JSON.parse(fs.readFileSync('.data/research-tasks/research_a795915571044eb3a5939fd1.json','utf8'));const {buildClaimTraces}=await import('./research/claim-trace.js');const {buildReportSections}=await import('./research/report-sections.js');const traces=buildClaimTraces({report:t.report,task:t});console.log(traces.counts);console.log(buildReportSections(t.report,{task:t,traces,quality:t.report.quality}).sections.find(s=>s.key==='quality').items[0]);})()"
```

## 6. 未验证项（NOT TESTED）

| 项目 | 原因 |
| --- | --- |
| 真实 `supported` 结论 | 本次证据层 0 条通过逐字校验，属数据条件不足 |
| 真实 `countered` 结论 | 本次未产生对立来源/关系 |
| `high` 等级真实出现 | 需要引用通过率与全文来源占比同时达标 |
| 历史报告追溯回填 | 未实现（设计上不回填历史报告） |
| 人工质量通读 | 只做了结构与一致性抽查 |
| 移动端/超长报告 | 只验证 1246×703 与 360 宽工作台 |

## 7. 复现命令

```bash
# 单元测试
cd agent-core && node --test test/test-report-trace.js

# 全后端
cd agent-core && npm test

# 浏览器（需 3210 空出）
node tests/browser/stage37.js
node tests/browser/stage35.js

# 真实服务 UI
cd agent-core && npm start   # 另开终端
node tests/browser/stage37-real.js

# 真实研究抽查
cd agent-core && node scripts/p1-3-real-check.mjs "比较 Node.js 与 Deno 在模块解析和权限模型上的差异，并说明各自适用场景" 5
```

## 8. 结论

P1-3 的追溯、章节完整性、质量 V3、部分完成原因四项能力均按真实数据落盘且可解释，自动化测试全绿（724/724、22/22、8/8、7/7、1/1）。真实样本因证据逐字校验未通过而未产生 `supported`，如实标为 PARTIAL。未进入 P1-4，未重建发布包。
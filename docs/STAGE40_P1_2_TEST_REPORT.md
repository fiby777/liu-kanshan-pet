# 阶段四十 P1-2 测试报告：多观点分析增强

日期：2026-11-26
被测版本：0.40.0-dev（manifest 0.40.0，不重建发布包）
环境：Windows + Edge headless（Playwright/CDP 等价流程）、Node 24、Agent Core 3210 本机回环、真实 GLM 与真实知乎

## 1. 结论

| 项目 | 结论 |
| --- | --- |
| 单元测试（P1-2 新增） | PASS（34/34） |
| 全后端回归 | PASS（695/695） |
| Mock 浏览器（stage37 / stage35） | PASS（8/8、7/7） |
| 真实服务 UI（stage37-real） | PASS（1/1） |
| 真实研究（知乎 + GLM） | **PARTIAL**：claimId、argumentAnalysis、关系证据落盘 PASS；论证风险 0、冲突 0、论据 0 |
| P1-2 整体 | **PARTIAL** |

PARTIAL 的原因不是代码未生效，而是真实数据输入不足：两次真实研究的分析结果 `supportingArguments` 均为空数组，知乎来源为 `PARTIAL_TEXT`（`content` 长度 0、仅约 500 字摘要），因此没有可核验论据去触发风险规则。按“不伪造、不降标准”的要求，没有放宽规则或补造论据。

## 2. 单元测试

命令：`cd agent-core && node --test test/test-arguments.js`

结果：**34/34 PASS**。覆盖：

1. claimId：同文本稳定、跨来源一致、格式 `clm_`+12 位十六进制；
2. 论据抽取：premise/data/example/counterexample 四类判定，无法匹配摘录时留空；
3. 论证风险：绝对化无证据 → confirmed；单来源 → suspected；因果无数据 → suspected；多证据同源 → cherry_picking；缺前提 → confirmed；无输入 → `score:null` + `unavailable`；
4. 证据强度：直接/一手/可核验/有数据/反证/交叉确认六维，反证扣分，不按条数累加；
5. 冲突解释：7 个维度、范围差异与前提差异判定、双方无来源时 `factualConflict=unknown`；
6. 关系细化：范围/前提不同 → `different_scope`/`different_premises` 与 nuance；双方有证据但对象不同 → `unrelated`；一方缺证据 → 仍 `insufficient_evidence`。

同时运行 `test/test-exploration.js`（原有观点/关系/缺口测试）全部通过（43/43 合计该批）。

## 3. 全后端回归

命令：`cd agent-core && npm test`，日志 `tests/backend-p1-2-final.log`。

| 分组 | 数量 | 结果 |
| --- | --- | --- |
| 主测试 | 559 | PASS |
| knowledge | 7 | PASS |
| knowledge-server | 4 | PASS |
| KB 组（含 kb-service/kb-server/证据图谱/论据） | 100 | PASS |
| learning / agent | 25 | PASS |
| 合计 | **695** | **PASS，0 fail** |

## 4. 浏览器测试

| 文件 | 结果 | 说明 |
| --- | --- | --- |
| `tests/browser/stage37.js` | 8/8 PASS | 新增断言：`观点 clm_0123456789ab`、`论据 2 条`、`证据强度 62/100`、`过度概括：存疑`、`选择性取材：确认`、`条件性分歧`、`冲突解释`、`范围差异（确认）`、`属于范围差异`；截图 `37-workspace-arguments.png` |
| `tests/browser/stage35.js` | 7/7 PASS | 证据链、编辑、专题标签不受影响 |
| `tests/browser/stage37-real.js` | 1/1 PASS | 真实服务下列表与详情渲染正常，无 console error |

说明：浏览器测试使用 Mock Agent Core（真实服务占用 3210 时先停止），Mock 数据中 `argumentAnalysis` 为人工构造的用例数据，与真实研究结果分开记录。

## 5. 真实研究验证

脚本：`agent-core/scripts/p1-2-real-check.mjs`（创建 → 拆解 → 计划 → 执行 → 轮询 → 只读检查）。

### 5.1 第一次（改动前的关系分类）

- 任务：`research_000dcd3dd73f4fa789dce744`
- 3 来源（community×2、user_experience×1）、3/3 分析、5 观点、260.7s、completed/partial
- 5/5 观点带合规 claimId；`argumentAnalysis.version="arguments-1.0"`，5 claims
- 证据强度：70/70/70/30/70
- 论据 0、风险 0、冲突 0；关系 10 条（当时全部 `insufficient_evidence`）
- 报告 `citationChecks`：3 checked / 0 verified / 3 missing_excerpt（摘要无正文，符合 P0-1）

### 5.2 只读重放（关系重判验证）

脚本：`agent-core/scripts/p1-2-replay.mjs research_000dcd3dd73f4fa789dce744`，任务文件只读：

- `fileUnchanged: true`
- 关系 10 条全部绑定证据；类型由 10×`insufficient_evidence` 变为 **9×`unrelated` + 1×`supplements`**，nuance 相应为 `unrelated`
- 仍为论据 0 / 风险 0 / 冲突 0（原因同上）

### 5.3 第二次（改动后的新研究）

- 任务：`research_1db1557c2d6942659c2dc780`
- 3 来源、3/3 分析、**1 观点**（跨来源 claim 去重后只剩 1 条）、215.6s、completed/partial
- 1/1 观点带 claimId；`argumentAnalysis` 落盘，1 claim；证据强度 70
- 论据 0、风险 0、冲突 0；关系 0（单观点无可比对象）

## 6. 未测试 / 已知限制

- 未验证“真实模型返回 supportingArguments 非空”时的风险链路（当前真实模型两次都返回空数组）；规则链路只有单元与 Mock 覆盖 → NOT TESTED。
- 未做 24 观点以上的关系截断与性能测试 → NOT TESTED。
- 未做移动端/窄屏下“冲突解释”区块的专项截图 → NOT TESTED。
- 未重建 0.40 发布包，发布包内仍是 P1-2 之前的代码。
- 历史报告没有 `argumentAnalysis`，前端不显示该区块，不做回填。

## 7. 复现命令

```bash
cd agent-core
node --test test/test-arguments.js
npm test
node scripts/p1-2-real-check.mjs          # 需 3210 真实服务
node scripts/p1-2-replay.mjs <taskId>     # 只读重放
cd ..
node tests/browser/stage37.js
node tests/browser/stage35.js
netstat -ano | findstr :3210              # 浏览器 Mock 测试前需释放 3210
```
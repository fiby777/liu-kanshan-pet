# 阶段四十五 P1：测试报告

- 日期：2026-12-01
- 环境：Windows 10.0.26200.9974 / Node v24.22.1 / Edge 158.0.4370.45
- 原则：真实与 Mock 分开统计；未测项标 NOT TESTED；不删除失败用例、不改断言迁就实现。

## 1. 后端（真实进程与真实网络，非 Mock 模型）

命令：`cd agent-core && npm test`（日志 `tests/backend-stage45p1.log`）

| 套件 | 结果 |
| --- | --- |
| 主服务、研究、KB、Agent、学习（790 用例） | 789 pass / 1 skip / 0 fail |
| knowledge（5 + 5 + 326） | 全部 pass |
| KB 服务 / HTTP（6 + 7 + 4） | 全部 pass |
| 学习 / Agent（182 + 43） | 全部 pass |
| **合计** | **1367 pass / 1 skip / 0 fail（1368 用例）** |

跳过项为 `test-token-acl.js` 的“非 Windows 分支”，属环境分支预期跳过。

本轮新增并通过的 P1 用例：
- `test-cors-extension-trust.js` 7/7（TOFU、白名单、OPTIONS、重启持久）
- `test-token-acl.js` 2 pass + 1 skip（创建即收口、宽松文件可识别）
- `test-data-dir.js` 1/1（`LKS_DATA_DIR` 隔离、真实 `.data` 未变）
- `test-stage45p1-sources.js` 6/6（查询整形、字典识别、重试、来源不足、URL 去重、无全文提示）

首轮 1346 → 本轮 1368，新增 22 个用例；首轮暴露的 4 个失败（R8/R10/I22/混合偏好）已通过修正实现语义解决，**没有修改断言去迁就实现**：
- R8/R10：恢复“已验证摘录”语义（仅当证据链已 verified 时预标 verified）。
- I22：`source_insufficient` 只在任务带真实 `sourceAssessment` 时判定，避免合成报告被误标 partial。
- 混合偏好：Web 兜底检索只在“纯知乎偏好”时触发，混合偏好保持知乎优先。

## 2. 真实浏览器（真实扩展 + 真实 Agent Core + 真实 Key）

| 脚本 | 结果 | 说明 |
| --- | --- | --- |
| `stage45p1-real-firstrun.js` | **5/5 PASS** | 干净配置 → 引导 → 真实 Key → 连接 → 真实 GLM 聊天 → SW 重启恢复 |
| `stage45p1-real-demo.js` | **PASS** | 真实报告列表 → 详情 → 质量卡；断言引导遮罩已消失；无控制台异常 |

真实首启使用独立数据目录（`.data-p1b`）+ 独立 cwd，确保读不到本机 `.env`。

## 3. 浏览器 Mock 回归

日志：`tests/browser/stage45p1-regression.log`

| 套件 | 结果 |
| --- | --- |
| `stage44`（首启/配置引导） | 11/11 |
| `stage37`（工作台全流程） | 8/8 |
| `stage35`（知识空间） | 8/8 |
| `stage38`（Agent 工作台） | 3/3 |
| `stage45-demo`（12 步演示排练） | 6/6 |
| `functional`（功能总表） | 28/28 |
| `edge-cases`（边界/小窗口） | 7/7 |

## 4. 真实研究（真实模型与真实搜索）

| 任务 | 来源 | Web | 引用 verified | 质量 | 结论 |
| --- | --- | --- | --- | --- | --- |
| `research_81b154…`（修复前） | 2 | 0 | 0/2 | 65 | 来源不足 |
| `research_2405f…`（修复前） | 2 | 0 | 0/2 | 74 | 来源不足 |
| `research_0a259…`（修复前） | 2 | 3 | 0/7 | 58 | 摘要型来源 |
| `research_59abc…`（配额+补 Web 后） | 6 | 3 | 0/6 | — | 引用仍缺摘录（已修） |
| `research_b22a6…`（本轮最终） | 6 | 3 | **1/6** | 24 | 全文来源可核实，其余为摘要型 |

## 5. 未测项（NOT TESTED / BLOCKED）

- Chrome 浏览器：未安装 → **BLOCKED**。
- 安装包真实安装/升级/卸载：按要求未构建 → **NOT TESTED**。
- 浏览器/系统主动回收 Service Worker（非扩展重载）：**PARTIAL**。
- 数据备份回滚演练：**NOT TESTED**（不制造真实损坏）。
- 完全由 UI 点击创建研究（0.40）：**PARTIAL**（0.37 曾 PASS；本轮用 API 创建 + UI 浏览）。

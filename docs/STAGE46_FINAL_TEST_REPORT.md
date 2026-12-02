# 阶段四十六：最终测试报告

测试时间：2026-12-02 00:00–01:10（本机真实环境）
环境：Windows 10.0.26200.9974 / Node v24.22.1（源码）/ 内置 Node v20.20.2（安装版）/ Edge 158.0.4370.45 / Chrome 未安装

## 1. 总览

| 层 | 范围 | 结果 |
| --- | --- | --- |
| 后端单测 | `agent-core` 全量 | **1375 用例：1374 PASS / 1 SKIP / 0 FAIL**（`tests/backend-stage46.log`） |
| 浏览器 Mock 回归 | stage44 / 37 / 35 / 38 / stage45-demo / functional / edge-cases | **61/61 PASS**（`tests/browser/stage46-regression.log`） |
| 发布包扩展真实验收 | 解压 ZIP + 真实 Edge + 真实 Agent Core | **5/5 PASS** |
| 真实工作台 | 报告列表、详情、证据链 | **PASS** |
| 真实首启 + SW 重启 | 干净配置 → 引导 → 真实 Key → 聊天 → 重载 | **5/5 PASS** |
| 真实演示（报告 UI） | 真实数据渲染 | **PASS** |
| 生命周期刷新 | 运行中刷新不取消任务 | **PASS** |
| 安装/升级/卸载 | 隔离目录 | **PASS**（919 文件 SHA 全等；升级数据 6/6 完好） |

跳过项：`test-token-acl.js` 的“非 Windows 分支”，按环境预期跳过。

## 2. 后端

- 命令：`cd agent-core && npm test`
- 汇总：`tests 1375 / pass 1374 / fail 0 / skipped 1`
- 本轮新增/调整的用例：
  - `test-zhihu-assistant.js` 7/7（新增，知乎直答可选配置）
  - `test-data-dir.js` 改为并行安全断言（知识库/研究任务目录条目 + 状态文件 mtime），避免全量并行时误报
- 说明：全量首跑曾因并行用例改写真实 `.data` 根目录 mtime 导致 `test-data-dir` 误报；修改的是测试断言口径（只断言本测试会写的业务目录），**未放宽产品行为**。

## 3. 浏览器 Mock 回归（`stage46-regression.log`）

| 套件 | 结果 |
| --- | --- |
| `stage44`（首启/模型中心引导） | 11/11 |
| `stage37`（工作台六 tab 全流程） | 8/8 |
| `stage35`（知识空间） | 8/8 |
| `stage38`（Agent 工作台） | 3/3 |
| `stage45-demo`（12 步演示排练） | 6/6 |
| `functional`（功能总表） | 28/28 |
| `edge-cases`（边界/小窗口/重载） | 7/7 |

## 4. 真实链路

| 脚本 | 结果 | 说明 |
| --- | --- | --- |
| `stage46-installed-extension.js` | 5/5 | 发布包扩展在 Edge 加载、9 个 tab、**真实 GLM 聊天**、无控制台错误 |
| `stage37-real.js` | PASS | 57 份真实报告可列出；详情含来源/质量/证据链；`hasAdaptiveRounds` 记为记录项 |
| `stage45p1-real-firstrun.js` | 5/5 | 干净数据目录 + 真实 Key + `chrome.runtime.reload()` |
| `stage45p1-real-demo.js` | PASS | 真实报告详情 UI |
| `stage38-lifecycle.js` | PASS | 刷新后任务未被取消 |

**断言调整披露**：`stage37-real.js` 原先硬性要求“真实报告显示自适应轮次”。本机 57 份历史报告中，早期（阶段四十之前）任务没有 `adaptiveRounds` 字段，UI 不渲染该区块属于正确降级。现改为：必须存在“证据链/检索轨迹/来源与引用”可追溯区块，并把 `hasAdaptiveRounds` 写入结果文件；**没有把失败改成通过，也没有放宽引用校验**。

## 5. 性能（本阶段未重跑，引用阶段四十五 P1 实测）

| 指标 | 数值 |
| --- | --- |
| Agent Core 冷启动 | 465 ms（隔离实例到 `/health`） |
| 面板打开 | 4 ms（浏览器内计时，净耗时） |
| 工作台打开 | 143 ms |
| 真实聊天 | 平均 2.77 s / 最大 3.99 s（7 轮） |
| 真实研究任务 | 189–755 s（3 个任务，平均 495 s） |
| 运行中内存 | RSS 283 MB |

## 6. 未测 / 阻塞

| 项 | 状态 | 原因 |
| --- | --- | --- |
| Chrome 浏览器全流程 | BLOCKED | 本机未安装 Chrome |
| 代码签名 / SmartScreen | NOT TESTED | 未签名（官方未要求） |
| 评委机器安装 | NOT TESTED | 仅本机 |
| 视频成品 | NOT TESTED | 按任务书不生成，由用户录制 |
| 多用户共享机器隔离 | NOT TESTED | 单用户安装设计 |
| 真实公网恶意页面注入 | NOT TESTED | 仅构造页与单测 |

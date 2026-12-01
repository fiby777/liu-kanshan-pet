# 阶段四十五 · 阶段四十四成果预审计报告

审计时间：2026-12-01。审计方式：只读代码与文档核对、运行既有测试、核对真实数据，不做破坏性操作。

## 1. 审计环境

| 项 | 实际值 |
| --- | --- |
| Windows | 10.0.26200.9974（Windows 11 内核版本号） |
| Node.js | v24.22.1（项目声明 Node 20+） |
| Edge | 158.0.4370.45（已安装，浏览器测试实际运行的浏览器） |
| Chrome | **未安装**（Program Files 与用户目录均无 `chrome.exe`） |
| 扩展版本 | `manifest.json` 0.40.0 |
| Agent Core 版本 | `agent-core/package.json` 0.40.0 |
| 安装包 | `release/LiuKanshan-Setup-0.40.0-x64.exe`（阶段四十产物，保留未动） |
| 扩展包 | `release/LiuKanshan-Extension-0.40.0.zip`、`release/liu-kanshan-2.0-personal-release.zip`（SHA `d7ca26d3…`） |
| 文档 | `docs/` 共 315 个文件，其中 `STAGE44_*.md` 13 份 |

## 2. 阶段四十四完成情况

| 交付项 | 文档 | 代码/测试证据 | 判定 |
| --- | --- | --- | --- |
| 首启模型配置引导 | `STAGE44_FIRST_RUN_MODEL_SETUP_REPORT.md` | `js/first-run.js`、`js/content.js:2035/8325`、`tests/browser/stage44.js` 11/11 | PASS（Mock + 隔离真实链路） |
| 真实链路（隔离数据目录 + 真实 GLM） | 同上 | `agent-core/scripts/stage44-first-run-check.mjs`，`tests/stage44-first-run-real.json`：`CONNECTED`、`provider=glm`、`healthLeaksKey=false` | PASS |
| 产品架构 / 导航 | `STAGE44_PRODUCT_ARCHITECTURE_REPORT.md` 等 | 对话工具栏 `#lks-chat-research` → 工作台 Agent | PASS（入口） |
| 研究工作流 / 知识库衔接 | `STAGE44_RESEARCH_WORKFLOW_REPORT.md` 等 | 报告「存入知识库」按钮存在；stage37/35 通过 | PASS（既有能力回归） |
| 桌宠交互 / UI 一致性 / 安全 | 对应 3 份报告 | 研究 chip、设计 token、诊断脱敏 | PASS（范围内） |
| 测试 / 实施记录 | `STAGE44_TEST_REPORT.md`、`STAGE44_IMPLEMENTATION_REPORT.md` | 后端 1346/1346；stage44 11/11；stage37 8/8；stage35 8/8；stage38 3/3；lifecycle 1/1 | PASS |

## 3. 首次配置调用链审计（重点）

### 3.1 实际链路

```
点击桌宠
  js/content.js:8325  LiuKanshanFirstRun.ensureBeforeOpen()
  js/first-run.js:484 ensureBeforeOpen()
    ├─ loadSetup() → chrome.storage.local[lks_model_setup_v1]
    ├─ refreshStatus() → checkStatus() → agent-api.listModels() → background "models-list"
    │                                        → Agent Core GET /models
    ├─ classifyModels(models)（first-run.js:149）
    │    ├─ 无模型 / disabled / !apiKeyConfigured → UNCONFIGURED
    │    ├─ status CONNECTED → READY
    │    ├─ status FAILED → FAILED（错误已脱敏 sk-***）
    │    └─ 其余 → UNTESTED
    ├─ READY → 关闭引导（老用户静默 completed）
    ├─ UNTESTED → 顶部提示条（不打断）
    ├─ skippedAt 且未打开引导 → 提示条（不重复弹窗）
    └─ 其余 → openGuide(status)
保存：saveGlmKey(key) → background "models-glm-key" → POST /models/glm-key
      → model-center → ModelManager/GLM Provider 真实调用校验
测试：testModel("glm") → POST /models/test → 真实连接测试
完成：patchSetup({completed:true}) → chrome.storage.local
```

### 3.2 逐项结论

| 检查 | 结论 | 证据 |
| --- | --- | --- |
| 点击是否真实触发状态检查 | PASS | `content.js:8325` 调用 `ensureBeforeOpen` |
| 未配置是否直接显示配置页 | PASS | stage44 场景 1；`openGuide` |
| 是否仍需进入知识工作台 | **否** | 引导层挂在面板内 `#lks-firstrun` |
| 是否复用 Model Manager | PASS | `/models/glm-key` → `model-center` → ModelManager |
| 是否复用 GLM Provider | PASS | 保存时真实调用 GLM 校验（隔离脚本 `CONNECTED`） |
| 是否真实连接测试 | PASS | `testModel` 调用 `/models/test` |
| 失败错误展示 | PASS | 分类错误文案 + `sk-***` 脱敏（first-run.js:181） |
| 老用户是否无需重配 | PASS | stage44 场景 7；`completed` 后仅轻量复核 |
| 扩展刷新是否保留 | PASS | 状态在 `chrome.storage.local`（stage44 场景 4） |
| Service Worker 重启是否保留 | PARTIAL | 存储层保证保留；**未构造 SW 强制停止后重开的测试** |
| Agent Core 未启动提示 | PASS | stage44 场景 11（“未连接”） |
| 取消后能否稍后继续 | PASS | stage44 场景 5/6（`skippedAt` + 提示条入口） |

## 4. 其他入口审计

| 检查 | 结论 | 说明 |
| --- | --- | --- |
| 普通聊天与 Agent 研究是否分离 | PASS（设计） | 聊天走 `/chat`，研究走 `/research/*` + 工作台 Agent；`mode` 字段显式 |
| 研究能否从桌宠进入 | PASS | 对话工具栏「深度研究」→ `open({tab:"agent"})` |
| 研究状态是否同步 | PASS | `lks-workspace-task-status` → `#lks-research-chip` |
| 报告是否可查看 | PASS | 工作台「报告」标签（stage37 8/8） |
| 报告能否存知识库 | PASS | 报告详情「存入知识库」（stage35 8/8） |
| 知识条目能否追溯任务 | PASS | 资产 metadata `taskId`（阶段三十五实现，阶段四十证据图） |
| 来源是否真实 | PASS（既有样本） | 阶段四十/四十一真实任务有真实 URL；本轮将在真实任务中复核 |
| 桌宠状态与任务一致 | PASS | 同一任务 ID/状态枚举 |
| 无效按钮 | 未发现明显空按钮 | 阶段四十四新增按钮均有行为 |
| 重复配置入口 | 存在（3 处） | 更多/模型中心/工作台设置，属不同场景入口，非缺陷 |
| 使用流程断点 | 未发现阻断 | 首次配置、研究、沉淀路径闭合 |

## 5. 当前测试覆盖

| 层 | 覆盖 | 数量 |
| --- | --- | --- |
| 后端单元/集成 | agent-core/test | 1346 项（全绿，阶段四十四末） |
| 浏览器（Edge + Mock Agent Core） | stage9–stage44 | 全绿（最近一轮 stage44 11/11、stage37 8/8、stage35 8/8、stage38 3/3） |
| 真实服务 | stage38-lifecycle | 1/1 |
| 真实模型 | 首次配置隔离链路 | PASS |
| 真实研究 | 阶段四十/四十一历史样本 | 有样本，非本轮 |

## 6. 尚未解决的问题（进入阶段四十五）

| # | 问题 | 等级 | 状态 |
| --- | --- | --- | --- |
| 1 | Chrome 未安装，无法声明 Chrome 兼容 | P1（环境） | NOT TESTED |
| 2 | Service Worker 被动暂停后首启状态恢复 | P2 | NOT TESTED |
| 3 | 多用户/多浏览器配置隔离 | P1 | NOT TESTED |
| 4 | Prompt Injection（网页/搜索结果指令）专项 | P1 | 无专项测试 |
| 5 | 真实研究质量（本轮三类任务） | P0（验收） | 进行中 |
| 6 | 性能数据（启动/首字/研究耗时/内存） | P1 | 未系统测量 |
| 7 | 演示流程重复 3 次稳定性 | P1 | 未排练 |
| 8 | 安装包升级/卸载（0.40） | P2 | 阶段四十验证过，此后未复测 |
| 9 | 真实 429/欠费降级 | P2 | NOT TESTED（不主动制造限流） |
| 10 | 深色模式 | P3 | 未实现（不属本阶段） |

## 7. 本阶段测试重点

1. 首次配置：隔离环境真实链路复验 + 异常分类（Core 离线、Key 错、超时、禁用、保存失败）。
2. 普通聊天：真实 GLM 多轮、长文本、学习/数学/编程、记忆注入、降级。
3. Agent 研究：基础 / 多观点 / 深度三类真实任务，记录真实来源、证据、质量、完成度。
4. 证据质量：逐字引用校验、跨来源借用、无证据结论、PARTIAL 判定。
5. DAG：顺序、依赖、失败、取消、重试、重启、并发、持久化。
6. 知识库/记忆：写入失败不破坏、去重、关系、重启恢复、历史数据未动。
7. 模型与上下文：降级、冷却、Token 预算、滚动摘要、指令优先级。
8. 兼容性：Edge 全量、Chrome NOT TESTED、中文用户名路径、SW 重启。
9. 性能与安全：真实耗时、内存、诊断脱敏、注入测试。
10. 演示：标准流程 3 次，记录成功率与耗时。

## 8. 风险评级

- **高风险**：真实研究质量与证据可信度（直接决定竞赛说服力）；首次配置在真实新环境的稳定性。
- **中风险**：Chrome 未测、多用户隔离未测、注入未测、性能未量化。
- **低风险**：UI 一致性、文案、非核心入口。

## 9. 结论

阶段四十四 **PASS（其声明范围内）**：首次配置链路真实可用，Mock 与隔离真实环境均有证据；
其余成果为“既有能力的入口整合”，未夸大。进入阶段四十五后优先验证真实研究质量、
证据可信度与异常分类，并对 Chrome/多用户/注入/性能等未覆盖项如实标记 NOT TESTED。
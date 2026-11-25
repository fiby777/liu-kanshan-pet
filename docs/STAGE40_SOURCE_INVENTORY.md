# 阶段四十源码与文档收集清单

> 审计对象：`C:\Users\郑铄林\Desktop\liu-kanshan-pet`
> 审计方式：只读检查文件、源码、测试记录；本轮未修改业务代码。
> 当前版本：`version.json` = 0.40.0；`manifest.json` = 0.40.0；`agent-core/package.json` = 0.40.0；dataSchemaVersion = 1。
> 说明：本清单只记录实际存在的内容。缺失的文档不会被补写成“已完成”。

## 1. 版本与发布文件

| 文件 | 实际内容 / 用途 | 状态 |
| --- | --- | --- |
| `version.json` | software/agentCore/extension/installer = 0.40.0，dataSchemaVersion 1 | 存在 |
| `manifest.json` | MV3 扩展版本 0.40.0，content scripts 32 个（stage18 断言） | 存在 |
| `agent-core/package.json` / `package-lock.json` | Agent Core 版本 0.40.0 | 存在 |
| `release/liu-kanshan-2.0-personal-release.zip` | 0.40.0 开发者发布包，3,474,011 B | 存在 |
| `release/LiuKanshan-Setup-0.40.0-x64.exe` | 0.40.0 Windows 安装器，23,024,875 B | 存在，安装未复测 |
| `release/LiuKanshan-Extension-0.40.0.zip` | 0.40.0 扩展包，2,322,644 B | 存在 |
| `release/SHA256.txt` / `release/SHA256SUMS.txt` | 发布校验文件 | 存在 |

## 2. 阶段四十文档

实际存在 7 份：

| 文件 | 内容摘要 | 备注 |
| --- | --- | --- |
| `docs/STAGE40_AUDIT_REPORT.md` | 基线、PASS/PARTIAL、缺口、风险 | 文件头仍写“项目版本 0.39.0”，与当前 0.40.0 不一致 |
| `docs/STAGE40_IMPLEMENTATION_PLAN.md` | exploration 模块、3 轮/3 查询/6 总搜索、测试计划 | 存在 |
| `docs/STAGE40_ARCHITECTURE.md` | 探索引擎架构、数据流、模块边界 | 存在，版本 0.40.0 |
| `docs/STAGE40_ALGORITHM.md` | 观点、关系、gap、证据链、自适应算法 | 存在 |
| `docs/STAGE40_DEMO.md` | 乒乓球拍真实 Demo 任务与限制 | 存在 |
| `docs/STAGE40_TEST_REPORT.md` | 后端/浏览器/真实 Demo 结果；518/518；stage18 6/6；安装器 NOT TESTED | 存在 |
| `docs/STAGE40_IMPLEMENTATION_REPORT.md` | 0.40.0 实现、PASS/PARTIAL/BLOCKED 说明 | 存在 |

缺失或未独立成文：

- 没有独立的“阶段四十最终交付报告”文件；`STAGE40_IMPLEMENTATION_REPORT.md` 与测试报告承担该职责。
- 没有独立 `AGENT_RUNTIME.md`、`TOOL_REGISTRY.md`、`MODEL_ROUTER.md`、`CONTEXT_MANAGER.md`；相关内容分散在 `docs/AI_ARCHITECTURE.md`、`STAGE38_*`、`docs/AGENT_PERFORMANCE_*`。
- 多观点、自适应、证据链没有各自的独立设计文档，主要写在 `STAGE40_ARCHITECTURE.md` / `STAGE40_ALGORITHM.md`。
- 没有根目录 `CHANGELOG.md`；版本历史由 `README.md` 的“版本历史”承担。

## 3. 支撑文档

| 文件 | 内容 | 与本轮关系 |
| --- | --- | --- |
| `README.md` | 0.40.0、阶段四十概览、版本历史 | 主入口 |
| `docs/AI_ARCHITECTURE.md` | 模型/前端/后端/Agent/DAG/工作台/阶段四十 | 架构依据 |
| `docs/ARCHITECTURE.md` | 系统目录与运行方式 | 架构依据 |
| `docs/FEATURES.md` | 功能列表 | 功能核对 |
| `docs/INSTALL.md` | Windows 安装与升级/迁移 | 发布依据 |
| `docs/PRIVACY.md` | 本地数据与凭证边界 | 安全依据 |
| `docs/STAGE38_AGENT_AUDIT_REPORT.md` | 自主 Agent 审计 | Runtime 依据 |
| `docs/STAGE38_AGENT_IMPLEMENTATION_PLAN.md` | Agent/Web 计划 | Runtime 依据 |
| `docs/STAGE38_AGENT_TEST_REPORT.md` | Agent 测试 | 测试依据 |
| `docs/STAGE38_DAG_AUDIT.md` | DAG 缺口审计 | DAG 依据 |
| `docs/STAGE38_DAG_IMPLEMENTATION_PLAN.md` | DAG 设计 | DAG 依据 |
| `docs/STAGE38_DAG_TEST_REPORT.md` | DAG 27/27 等 | DAG 证据 |
| `docs/AGENT_PERFORMANCE_AUDIT.md` | 卡 understanding/取消/刷新问题 | 生命周期证据 |
| `docs/AGENT_LIFECYCLE_FIX_REPORT.md` | 终态守卫、取消、轮询修复 | 生命周期证据 |
| `docs/AGENT_PERFORMANCE_TEST_REPORT.md` | 刷新/重启/取消/性能 | 生命周期证据 |
| `docs/STAGE39_*`、`VERSIONING.md`、`DATA_MIGRATION.md`、`UPGRADE_GUIDE.md`、`ROLLBACK_GUIDE.md` | 安装、版本、迁移、回滚 | 发布边界 |

`docs/` 目录当前共有 196 个文件；本轮只读取与阶段四十直接相关的文档，未逐字审阅全部历史文档。

## 4. 核心代码清单

### 4.1 Agent Runtime / 调度

| 文件 | 行数 | 关键内容 |
| --- | ---: | --- |
| `agent-core/agent/runtime.js` | 869 | 任务状态、并发闸门、DAG 循环、工具执行、验证、报告/最终模型 |
| `agent-core/agent/dag.js` | 193 | `validateDag`、`computeDagStates`、`readySteps`、`cancelRemainingSteps` |
| `agent-core/agent/task-store.js` | 295 | 持久化 `.data/agent/tasks.json`、queued/interrupted、pause/resume、list |
| `agent-core/agent/intent.js` | — | 同义归一、歧义、多目标 |
| `agent-core/agent/verifier.js` | — | 学习写操作读回验证 |
| `agent-core/agent/tools.js` | — | 31 工具定义、参数校验、执行、权限 |
| `agent-core/agent/config.js` | — | 工具白名单与预算 |

### 4.2 Research / 探索

| 文件 | 行数 | 关键内容 |
| --- | ---: | --- |
| `agent-core/research/executor.js` | 907 | 搜索、逐篇分析、报告、自适应探索、引用校验、质量 |
| `agent-core/exploration/schema.js` | 160 | 观点/证据/关系/gap/研究类型结构 |
| `agent-core/exploration/viewpoints.js` | 58 | 从 `sourceAnalyses` 提取/合并观点 |
| `agent-core/exploration/relations.js` | 113 | 规则关系分类 |
| `agent-core/exploration/gaps.js` | 75 | gap 检测 |
| `agent-core/exploration/evidence.js` | 106 | 证据链/来源组/状态 |
| `agent-core/exploration/research-types.js` | 75 | 通用研究类型/维度 |
| `agent-core/exploration/adaptive.js` | 77 | 轮次预算与下一轮计划 |
| `agent-core/research/schema.js` | — | 任务/来源/报告/质量字段 |
| `agent-core/research/content-store.js` | — | 研究正文缓存 |
| `agent-core/knowledge/research-report.js` | — | 13 节报告 Schema/Prompt/Markdown |
| `agent-core/knowledge/engine.js` | — | 正式报告生成 |

### 4.3 知识库 / 前端

| 文件 | 行数 | 关键内容 |
| --- | ---: | --- |
| `agent-core/kb/service.js` | 610 | 资产/专题/标签/关系/图谱/沉淀/导入导出 |
| `agent-core/kb/schema.js` | — | 12 类资产、12 类关系、限制 |
| `js/knowledge-workspace.js` | 1551 | 工作台六区、发现、报告、多观点、证据链、Agent、向导、设置 |
| `js/content.js` | — | 桌宠四入口、聊天/Agent 状态、任务/KB 关联 |

### 4.4 模型 / 上下文 / 工具

| 文件 | 关键内容 |
| --- | --- |
| `agent-core/models/*` | ModelManager/Registry/适配器/路由 |
| `agent-core/context/*` | conversation_id、滚动摘要、动态预算 |
| `agent-core/web/search.js` | Bing 主/DDG 备 |
| `agent-core/web/fetch.js` | SSRF/DNS/重定向/大小/超时防护 |
| `agent-core/learning/*` | 学习计划/任务/专注/复习/记录 |
| `agent-core/zhihu/*` | 知乎 CLI 封装、内容缓存、工具 |

## 5. 测试与证据文件

| 文件/命令 | 结果 | 备注 |
| --- | --- | --- |
| `npm test` / `tests/audit-stage40-backend.log` | 518/518 PASS | 本轮重新执行 |
| `test-exploration.js` | 8/8 | 本轮相关 |
| `test-research-executor.js` | 12/12 | 含自适应 |
| `test-knowledge-engine.js` | 7/7 | 报告/引用 |
| `test-agent-tools.js` | 8/8 | 31 工具 |
| `test-kb-service.js` | 7/7 | 资产/专题/关系/沉淀 |
| `test-agent-dag.js` | 9/9 | DAG |
| `test-agent-runtime.js` | 14/14 | DAG/生命周期 |
| `test-agent-lifecycle.js` | 4/4 | 终态/取消/重启 |
| `tests/browser/stage37.js` | 8/8（历史记录） | 工作台 UI |
| `tests/browser/stage37-real.js` | 1/1（历史记录） | 真实报告 UI |
| `tests/browser/stage38.js` | 3/3（历史记录） | Agent tab/取消 |
| `tests/browser/stage34.js` | 3/3（历史记录） | 研究/报告/KB |
| `tests/browser/stage18.js` | 6/6（0.40 包记录） | 发布冒烟 |

**证据工件问题**：`tests/stage40-pingpong.json` 的 `output` 仍显示 0 viewpoints / 0 rounds，和 live task `research_a9ffc02e11734f4781e185c4` 的 4 观点/2 轮不一致。该 JSON 不是最新证据，不能单独作为完成依据；测试报告应以 live task 或重新运行的脚本为准。

**已核对的 live task**：`agent-core/.data/research-tasks/research_a9ffc02e11734f4781e185c4.json` 有 6 来源、6 分析、4 观点、6 关系、4 证据链、2 轮；`report.citationChecks` 为 6 verified，但 6 条 reference 的 `excerpt` 全部为空。这是 P0 证据缺陷，详见 `STAGE40_IMPLEMENTATION_AUDIT.md`。

## 6. 未验证事项

- 本轮没有调用真实模型，也没有重新跑完整浏览器回归；测试结果来自已有记录与本轮后端重跑。
- 没有实测知乎开放平台条款/配额/许可证；只核对了项目内 CLI 配额和公开页面。
- 没有实测 0.40.0 Windows 安装器的静默安装/启动（0.39.0 有历史实测，0.40.0 仅构建/静态检查）。
- 没有对 GraphRAG/Personal KB 做本地集成实验；仅做文档和架构对标。
- 没有对 8 类用户痛点做真实用户访谈/问卷；痛点是基于产品场景和现有实现推导。

## 7. 结论

阶段四十的成果是“可运行的知识探索流水线”，不是“已被外部评测验证的通用研究系统”：

- 有真实执行、真实来源、真实报告、真实 UI 和真实测试；
- 但证据链的真实性、质量分的语义、自适应的跨源能力、观点关系的严谨性仍不足；
- 阶段四十文档自身也有版本/工件不一致，需要在升级前先修正。

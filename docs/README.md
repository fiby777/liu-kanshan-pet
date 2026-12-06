# 文档索引

> 只索引真实存在的文档。完整历史共 373 份阶段报告位于 `docs/`，本页给出评委与技术读者最需要的入口。

## 一、先读这些

| 文档 | 内容 |
| --- | --- |
| [`../README.md`](../README.md) | 项目总览：定位、功能、安装、运行、限制 |
| [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md) | 目录树、模块职责、前后端调用链、关键入口 |
| [`AI_ARCHITECTURE.md`](AI_ARCHITECTURE.md) | 模型链、上下文、Agent、研究、知识库的整体架构 |
| [`../submission/documents/PRODUCT_PLAN.md`](../submission/documents/PRODUCT_PLAN.md) | 参赛产品说明计划书（赛道一） |
| [`../submission/demo/RUNNING_GUIDE.md`](../submission/demo/RUNNING_GUIDE.md) | 评委运行指南（安装、扩展、Key、常见问题） |

## 二、安装与运维

| 文档 | 内容 |
| --- | --- |
| [`INSTALL.md`](INSTALL.md) | 安装、启动、扩展加载、升级 |
| [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md) | 常见故障排查 |
| [`VERSIONING.md`](VERSIONING.md) | 版本号规则与发布流程 |
| [`UPGRADE_GUIDE.md`](UPGRADE_GUIDE.md) | 升级路径与回滚 |
| [`DATA_MIGRATION.md`](DATA_MIGRATION.md) | 数据结构迁移 |
| [`ROLLBACK_GUIDE.md`](ROLLBACK_GUIDE.md) | 回滚步骤 |
| [`PRIVACY.md`](PRIVACY.md) | 数据落盘位置与隐私边界 |

## 三、核心能力

| 主题 | 文档 |
| --- | --- |
| Agent 工具与 Runtime | `STAGE38_AGENT_AUDIT_REPORT.md`、`STAGE38_AGENT_IMPLEMENTATION_PLAN.md`、`STAGE38_AGENT_TEST_REPORT.md` |
| 研究系统与 DAG | `STAGE40_ARCHITECTURE.md`、`STAGE40_ALGORITHM.md`、`STAGE45_P1_DAG_RELIABILITY_REPORT.md` |
| 证据与引用 | `STAGE40_FINAL_EVIDENCE_AUDIT.md`、`STAGE40_FINAL_EVIDENCE_IMPLEMENTATION.md`、`STAGE45_P1_RESEARCH_QUALITY_REPORT.md` |
| 长文本总结 | `STAGE10_AUDIT_REPORT.md`、`STAGE10_TEST_REPORT.md`（总结链路见 `AI_ARCHITECTURE.md`） |
| 记忆系统 | `MEMORY_ARCHITECTURE.md` |
| 情绪与动画 | `EMOTION_ARCHITECTURE.md`、`ANIMATION_STATE_MACHINE.md` |
| 知识库与知识空间 | `STAGE35_ARCHITECTURE.md`、`LEARNING_ARCHITECTURE.md`、`STAGE27_LEARNING_DATA.md` |

## 四、阶段四十七（当前版本的重点）

| 文档 | 内容 |
| --- | --- |
| `STAGE47_PERFORMANCE_OPTIMIZATION_REPORT.md` | 性能优化（鉴权 ACL、列表扫盘、缓存）与前后对比 |
| `STAGE47_PERFORMANCE_BASELINE.md` | 优化前基线数据 |
| `STAGE47_PAUSE_RESUME_REPORT.md` | 研究任务暂停/继续/取消与检查点 |
| `STAGE47_REALTIME_SYNC_REPORT.md` | 研究实时事件流与前端增量同步 |
| `STAGE47_IMPLEMENTATION_PLAN.md` | 本阶段实现清单 |
| `STAGE47_TEST_REPORT.md` | 本阶段测试结果 |
| `STAGE47_FINAL_ACCEPTANCE_REPORT.md` | 阶段验收结论 |
| `STAGE47_PACKAGING_REPORT.md` | 打包与产物校验 |
| `STAGE47_DATA_INTEGRITY_REPORT.md` | 数据完整性核对 |

## 五、阶段四十六（竞赛交付）

| 文档 | 内容 |
| --- | --- |
| `STAGE46_PRODUCT_PROPOSAL.md` | 早期产品计划书（0.41.0 版本，已被 `submission/documents/PRODUCT_PLAN.md` 升级） |
| `STAGE46_INSTALLATION_TEST_REPORT.md` | 安装、升级、卸载真实验证 |
| `STAGE46_SECURITY_FINAL_REPORT.md` | 安全与隐私终检 |
| `STAGE46_FINAL_TEST_REPORT.md` | 交付测试汇总 |
| `STAGE46_VIDEO_RECORDING_GUIDE.md` | 录屏指南（脚本见 `DEMO_SCRIPT.md`） |
| [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) | 演示提词器 |

## 六、测试与审计

| 文档 | 内容 |
| --- | --- |
| [`FINAL_TEST_REPORT.md`](FINAL_TEST_REPORT.md) | 历史总验收（阶段十八） |
| [`../submission/reports/SUBMISSION_TEST_REPORT.md`](../submission/reports/SUBMISSION_TEST_REPORT.md) | 本次参赛交付测试报告（0.42.0） |
| [`../submission/reports/SUBMISSION_AUDIT_REPORT.md`](../submission/reports/SUBMISSION_AUDIT_REPORT.md) | 本次交付前审计报告 |

## 七、阅读顺序建议

1. 评委：`README.md` → `submission/demo/RUNNING_GUIDE.md` → 动手体验 → `submission/documents/PRODUCT_PLAN.md`
2. 技术评审：`PROJECT_STRUCTURE.md` → `AI_ARCHITECTURE.md` → `STAGE47_*` → `submission/reports/SUBMISSION_TEST_REPORT.md`
3. 想复现测试：`agent-core/package.json`（`npm test`）→ `tests/browser/` → `STAGE47_TEST_REPORT.md`
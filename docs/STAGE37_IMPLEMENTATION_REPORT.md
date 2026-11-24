# 阶段三十七实施报告（知识探索工作台与完整用户体验）

日期：2026-11-21
版本：0.37.0
发布：ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准；stage18 6/6；后端 492/492。

## 1. 完成范围

| 子阶段 | 状态 | 说明 |
|---|---|---|
| 37.1 工作台主界面 | PASS（基础） | 探索页入口、全屏五区导航、研究输入、最近任务、真实时间线 |
| 37.2 知识发现 | PASS（基础） | 知乎搜索/热榜、类型筛选、卡片/详情、收藏 KB、发起研究；详情正文受真实接口能力限制 |
| 37.3 多观点分析 | PASS（基础） | 工作台内多观点卡、全部/观点/事实/论证筛选、来源链接、分歧证据；深度受逐篇分析结果限制 |
| 37.4 研究报告 | PASS（基础） | 列表/详情、章节、来源、导出 Markdown、KB、继续、删除、收藏、重命名、归入专题 |
| 37.5 知识空间 | PASS（复用） | 统计/最近资产 + 打开既有知识空间；不复制知识数据 |
| 37.6 Agent 可视化 | PASS（基础） | 真实 steps 时间线、暂停/取消、桌宠运行中 chip（进度%）与完成/失败提示 |
| 37.7 首次向导 | PASS | 欢迎/模型已配置/知乎能力/完成；真实扩展流程通过；有效 Key 的 UI 输入路径未单独测试 |
| 37.8 Key 管理 | PASS | GLM Key 验证后保存、失败不覆盖、删除；真实环境保存/删除 API 已验证，未记录密钥 |
| 37.9 视觉交互统一 | PASS（基础） | 复用设计 token；工作台/窄屏/加载/空/错误/确认；未做深色主题 |
| 37.10 数据整合 | PASS（基础） | 复用 research/kb/zhihu/models/security；新增 workspace status/delete/GLM key，不迁移旧数据 |
| 37.11 端到端流程 | PASS | 真实 UI 创建研究→6/6 分析→报告生成→列表展示通过；报告因来源均为部分正文标 partial |

## 2. 新增/修改文件

新增：

- `js/knowledge-workspace.js`
- `css/knowledge-workspace.css`
- `tests/browser/stage37.js`
- `tests/browser/stage37-real.js`
- `STAGE37_AUDIT_REPORT.md`
- `STAGE37_IMPLEMENTATION_PLAN.md`
- `STAGE37_ARCHITECTURE.md`
- `STAGE37_TEST_REPORT.md`
- `STAGE37_IMPLEMENTATION_REPORT.md`

修改：

- `manifest.json`（加载工作台 JS/CSS）
- `js/content.js`（工作台入口、关闭、完成事件）
- `js/agent-api.js`（workspace/GLM key/research delete）
- `background.js`（对应消息）
- `agent-core/server.js`（`/workspace/status`、`/models/glm-key`、research DELETE）
- `agent-core/model-center.js`（GLM Key 加载/验证/替换）
- `agent-core/credential-store.js`（按 modelId 查找）
- `agent-core/research/service.js`（remove/updateReportMeta）
- `agent-core/research/schema.js`（reportMeta）
- `tests/browser/mock-agent-core.js`（工作台/Mock 报告）
- `scripts/build-release.js`（STAGE37 文档）
- `README.md`、`AI_ARCHITECTURE.md`、`docs/ARCHITECTURE.md`、`docs/FEATURES.md`、`docs/INSTALL.md`、`docs/PRIVACY.md`
- 版本文件：`manifest.json`、`agent-core/package.json`、`agent-core/package-lock.json`

## 3. 关键设计

- 工作台是**聚合层**，不重建业务后端；研究/知乎/知识/KB/学习仍调用已有路由。
- 任务进度只展示真实 `research task steps/status`，没有定时伪造。
- 首次向导的 GLM Key 由本地后端用 DPAPI 保存；验证调用成功后才替换，失败保留旧 Key。
- 删除研究报告只删 research task，不级联删除 KB 资产。
- 知识发现只展示接口真实返回的 title/summary/url/sourceMethod；不把摘要当全文。

## 4. 限制

- 真实有效 GLM Key 的保存/替换：NOT TESTED。
- 工作台 UI 内新建完整研究并等到报告：PARTIAL（真实报告列表/详情已通过）。
- 真实知乎详情正文/受限页面：NOT TESTED/BLOCKED。
- 工作台在 <340px 极窄视口未验证。
- 报告未做独立报告库归档/批量操作；知识卡生成未做独立物化。
- 未引入图表库/框架；图谱仍使用轻量 SVG。

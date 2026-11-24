# 阶段三十四实现报告

## 新增文件
- `agent-core/research/config.js`
- `agent-core/research/errors.js`
- `agent-core/research/goal-parser.js`
- `agent-core/research/schema.js`
- `agent-core/research/task-store.js`
- `agent-core/research/decomposer.js`
- `agent-core/research/planner.js`
- `agent-core/research/executor.js`
- `agent-core/research/service.js`
- `agent-core/test/test-research-task.js`
- `agent-core/test/test-research-decompose.js`
- `agent-core/test/test-research-plan.js`
- `agent-core/test/test-research-executor.js`
- `agent-core/test/test-research-server.js`
- `js/research.js`
- `css/research.css`
- `tests/browser/stage34.js`
- `tests/browser/shots/34-research.png`

## 修改文件
`agent-core/server.js`（研究服务/路由/共享 Tool Registry）、`agent-core/agent/config.js`（研究工具无需新增，复用 13 工具）、`agent-core/package.json`（测试）、`manifest.json`（研究脚本/样式/版本）、`js/agent-api.js`、`background.js`、`js/content.js`（研究入口）、`tests/browser/mock-agent-core.js`、README/AI_ARCHITECTURE/docs/ARCHITECTURE/docs/INSTALL、`scripts/build-release.js`、`tests/browser/stage18.js`。

## 接口
- `POST /research/tasks` 创建
- `GET /research/tasks` 列表
- `GET /research/tasks/:id` 详情
- `POST /research/tasks/:id/decompose`
- `POST /research/tasks/:id/plan`
- `POST /research/tasks/:id/start|pause|resume|cancel`

## 使用
打开“研究”→ 输入目标 → 创建 → 拆解 → 生成计划 → 开始。运行中可暂停/恢复/取消；完成后查看来源、质量分、缺口和报告。

## 实际验证
- 后端 459/459；34.4–34.8 专测 executor 4/4、server 2/2、browser 2/2。
- 真实创建→拆解→计划通过（34.3）。
- 研究执行/暂停/取消/报告通过 Mock 与单元测试。
- 真实完整研究未执行；不得声称已完成真实端到端研究。
- 官方知乎接口只返回摘要，全文需页面缓存；报告会明确来源方法。

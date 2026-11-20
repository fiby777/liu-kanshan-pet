# 阶段三十六实施计划

版本：0.36.0
目标：在现有四入口桌宠中完成学习架构、计划、任务、专注、复习、记录、Agent 工具和学习中心，不重建旧系统。

## 1. 实施顺序

1. 后端统一学习模型（36.1）。
2. 学习计划草稿/确认（36.2）。
3. 今日任务双源合并（36.3）。
4. 番茄钟会话（36.4）。
5. 学习纸条与提醒复用（36.5）。
6. 学习记录与成果沉淀（36.6）。
7. 复习基础能力（36.7）。
8. 桌宠主动学习状态（36.8）。
9. 学习中心 UI（36.9）。

## 2. 新增文件

| 文件 | 职责 |
| --- | --- |
| `agent-core/learning/schema.js` | 学习数据 Schema、ID、状态、限额、归一化 |
| `agent-core/learning/errors.js` | `LearningError` 稳定错误码 |
| `agent-core/learning/store.js` | `.data/learning/state.json` 原子持久化 |
| `agent-core/learning/service.js` | 计划/任务/会话/记录/复习/专注命令服务 |
| `agent-core/test/test-learning-service.js` | 学习服务单元测试 |
| `agent-core/test/test-learning-server.js` | 学习 HTTP 测试 |
| `js/learning-center.js` | 学习中心快照、计划、复习、记录、专注选择 |
| `css/learning-center.css` | 学习中心样式 |
| `tests/browser/stage36-learning.js` | 计划/复习/专注浏览器测试 |

## 3. 修改文件

- `agent-core/server.js`：创建 learning service、`/learning/*` 路由、错误处理。
- `agent-core/agent/tools.js`：6 个学习工具、参数校验、执行分支、写权限。
- `agent-core/agent/config.js`：学习工具白名单。
- `agent-core/agent/runtime.js`：学习意图、规划规则、真实写入兜底、失败不伪装成功。
- `background.js` / `js/agent-api.js`：`learning-request` 与 learning API。
- `js/content.js`：学习中心挂载、任务合并/回写、番茄钟关联、学习概览。
- `js/pet-storage.js`：任务保存 `learningId/learningStatus`。
- `manifest.json`：加载学习中心 JS/CSS。
- `tests/browser/mock-agent-core.js`：学习快照/任务/专注 mock、seed。
- `tests/browser/stage12.js`：只统计模型请求，排除本地学习快照。
- UI/回归测试：stage16/20/36 的入口和布局断言。

## 4. 数据模型

- 计划：`plan_*`，状态 `draft/active/paused/completed/cancelled`；`draftTasks` 用户确认后才生成任务。
- 任务：`task_*`，状态 `pending/in_progress/done/paused/cancelled`；可关联 `planId/topicId/kbAssetIds`。
- 会话：`session_*`，记录真实专注分钟和任务。
- 记录：`record_*`，任务完成或专注结束后生成，区分用户总结和 AI 总结。
- 复习：`review_*`，1/7/14 天，`pending/done/skipped`。
- 命令：`cmd_*`，Agent 专注命令 `start/pause/resume/stop`，前端 ack。

## 5. 接口与工具

- `GET /learning/snapshot|stats|tasks|plans|records|reviews|focus`
- `POST/PATCH/DELETE /learning/tasks...`
- `POST /learning/plans.../confirm`
- `POST /learning/records|reviews|focus/...`
- `POST /learning/commands/:id/ack`
- Agent：`learning_tasks`、`learning_plans`、`learning_focus`、`learning_records`、`learning_reviews`、`learning_note`。

## 6. 测试方案

1. 单元：任务幂等、计划确认、会话、复习、持久化、KB 关联。
2. HTTP：状态码、错误结构、命令、快照。
3. Agent：工具白名单、真实调用、写失败不伪装成功、计划草稿。
4. 浏览器：计划 UI、复习到期/未来、专注记录、任务合并、四入口/小屏。
5. 回归：旧任务/提醒/知识库/研究/聊天/阅读。
6. 持久化：刷新、服务重启、备份恢复。

## 7. 风险控制

- 不迁移旧本地任务，不覆盖 KB，不新建第二知识库。
- 计划确认幂等；任务创建 `clientRequestId` 幂等。
- Agent 写失败终止，不返回成功文案。
- 学习中心快照是本地 HTTP，不应触发模型；测试按模型端点计数。

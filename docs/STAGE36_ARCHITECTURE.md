# 阶段三十六架构：学习闭环

## 1. 总览

```text
用户 / Agent
  ↓ 目标、计划、任务、复习、专注
Agent Core（Tool Registry）
  ├─ learning_* 工具
  ├─ 今日任务本地快照（上下文）
  └─ 学习服务 ── .data/learning/state.json
        ├─ 计划 / 任务 / 会话 / 记录 / 复习
        └─ 知识资产 id 关联（不复制正文）

桌宠前端
  ├─ 今日任务（chrome.storage.local）
  ├─ 学习中心（/learning 快照）
  ├─ 番茄钟（真实计时）
  └─ 学习助手（原有本地模式）
```

## 2. 数据职责

### 本地今日任务

- `chrome.storage.local.tasks` 仍是用户手动任务的离线事实源。
- 保存字段：`text/done/subject/topic/estimated_minutes/priority/linked_note_id/learningId/learningStatus`。
- 前端把后端学习任务按 `learningId` 合并到本地列表；标题匹配用于兼容旧绑定。
- 完成、取消完成、删除、标题修改会回写后端；失败回滚 UI。

### 后端学习服务

- `agent-core/learning` 管理计划、任务、专注会话、学习记录、复习与专注命令。
- `store.js` 使用 `.data/learning/state.json`，串行原子写、损坏隔离。
- 不写入长期记忆；删除计划/任务/记录不删除知识资产。
- 知识关联通过 `kbAssetIds/kbTopicId` 保存。

### 计划

- Agent 或前端创建 `draft` 计划，可带 `draftTasks`（每项可有 `dueDate/estimatedMinutes/kbAssetIds`）。
- 用户在计划卡移除任务并点击确认后，`confirmPlan` 才生成正式任务。
- 确认幂等；计划完成后自动 `completed`。

### 专注

- 前端番茄钟负责真实计时；可选择本地任务或后端任务。
- 本地任务开始时创建后端任务并绑定。
- 阶段结束调用 `POST /learning/focus/complete`，保存 `session` 与 `record`，分钟数来自真实计时。
- Agent 通过 `learning_focus` 创建命令；前端轮询快照执行并 `ack`；不能强制反复启动。

### 复习

- `learning_reviews` 按 1/7/14 天生成下一次 pending。
- 待复习只统计 `dueAt <= now`；未来项显示“下次复习”，不重复建同资产 pending。
- 学习中心显示到期项，完成时提交反馈。

## 3. Agent 工具

| 工具 | 读/写 | 说明 |
| --- | --- | --- |
| `learning_tasks` | list 读 / create/update/complete/delete 写 | 学习任务 |
| `learning_plans` | list 读 / create/update/confirm 写 | 计划草稿与确认 |
| `learning_focus` | status 读 / start/pause/resume/stop 写 | 专注命令 |
| `learning_records` | list 读 / create 写 | 学习记录 |
| `learning_reviews` | list 读 / create/complete 写 | 复习 |
| `learning_note` | 读 | 从资产/任务生成知识纸条素材 |

写入仅在用户明确要求时执行；计划确认前不建正式任务；工具失败时 Agent 任务 `failed`，不使用最终模型伪装成功。

## 4. 前端界面

四入口：对话、探索、学习、更多。

学习中心包含：
- 今日学习概况（真实任务、待复习、今日专注）。
- 本次专注（任务选择、总结）。
- 学习计划（草稿移除/确认、暂停/恢复）。
- 待复习（到期/下一次）。
- 专注与学习记录。
- 学习助手原有 8 模式。

## 5. 状态同步

- 学习中心在面板打开时每 8 秒刷新；任务/学习视图切换时刷新。
- 后端任务合并到本地后触发任务列表和学习概览渲染。
- `/learning/snapshot` 是本地同步请求，不属于模型调用；测试计数必须排除它。

## 6. 安全与边界

- 不绕过权限、不读取隐藏内容。
- 学习记录与长期记忆分离。
- 不自动批量建计划任务；用户确认是必要步骤。
- 不删除知识资产、不覆盖 KB。
- API Key 不进入学习数据；日志不输出完整内容。

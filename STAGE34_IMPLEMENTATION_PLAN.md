# 阶段三十四实施计划：自主知识探索 Agent

## 1. 总体架构

采用模块化单体：在现有 Agent Core 内新增 `agent-core/research/`，复用：

```text
用户研究目标
  ↓
Research Goal Parser（34.1）
  ↓
Research Task Store（持久化）
  ↓
Research Decomposer（34.2）
  ↓
Research Planner（34.3）
  ↓
Research Executor（34.4/34.6）
  ├─ 现有 Agent tools（知乎/知识/页面）
  ├─ Knowledge Engine（34.7）
  └─ Quality/Gap Evaluator（34.5）
  ↓
Research Report（34.7）
  ↓
Research UI（34.8）
```

不新增独立服务、不引入数据库、不重建知乎/知识/模型层。

## 2. 数据模型

研究任务至少包含：

- `taskId`、`title`、`originalQuery`、`normalizedGoal`
- `scope`：domains/timeRange/geography/exclusions
- `focusAreas`
- `subQuestions[]`：id/question/priority/importance/searchStatus/analysisStatus/informationGap
- `status`、`currentStage`
- `explorationPlan[]`
- `constraints`、`expectedOutput`、`depth`
- `createdAt`、`updatedAt`

后续批次增加 `sources[]`、`evaluations[]`、`report`、`usage`、`stopReason`。

## 3. 分批边界

- **34.1**：目标解析、任务创建、持久化、HTTP/API、测试。不启动搜索/模型循环。
- **34.2**：子问题拆解。
- **34.3**：结构化探索计划；自动/确认模式。
- **34.4**：多轮搜索与工具调度。
- **34.5**：质量评估与信息缺口。
- **34.6**：状态机、暂停/恢复/取消、预算。
- **34.7**：报告综合与持久化。
- **34.8**：前端研究面板与实时状态。

每批完成后运行专项测试并暂停等待确认；不提前实现后续批次。

## 4. 34.1 详细设计

### 4.1 目标解析

输入原始查询（4–2000 字符），输出：

- 规范化主题；
- 研究范围；
- 重点方向；
- 初步子问题；
- 深度（quick/standard/deep）；
- 输出形式（report/comparison/brief）；
- 时间范围和约束；
- 是否需要澄清。

规则优先，保证 Mock/单元测试稳定；后续 34.2 可由模型深化，不把语义判断硬编码进 Provider。

### 4.2 持久化

`.data/research-tasks/<taskId>.json`：

- 原子临时文件 + rename；
- 损坏文件改名 `.corrupt-<timestamp>`，不阻塞列表；
- taskId 白名单和路径校验；
- 最多 100 个任务；
- 只存任务元数据，不复制外部全文。

### 4.3 HTTP

- `POST /research/tasks`：创建任务；歧义返回 422 + 澄清问题。
- `GET /research/tasks`：任务摘要列表。
- `GET /research/tasks/:id`：任务详情。
- 统一 `{success,data}`/`{success:false,error}`，沿用本地认证。

### 4.4 测试

- 普通主题解析。
- 复杂多维主题解析。
- 比较型输出与时间范围。
- 歧义查询要求澄清。
- 任务跨实例持久化、列表排序。
- 损坏 JSON 隔离。
- HTTP 创建/读取/404/422。

## 5. 安全与兼容

- 不读 Cookie/Authorization，不记录 Key。
- 外部文本仅作为数据，不能控制任务状态。
- 不改变 `/chat`、`/agent/run`、`/knowledge/*`。
- 新增路由走现有认证与限流。
- 研究任务不自动写用户长期记忆。
- 34.1 不调用真实模型，避免提前消耗预算。

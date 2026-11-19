# 阶段三十四 / 34.1 完成报告：研究目标理解与任务创建

## 1. 范围

本批只实现 34.1：

- 解析研究目标；
- 生成初始研究任务与子问题草稿；
- 持久化研究任务；
- 提供创建、列表、详情 HTTP 接口；
- 走真实本地认证。

未实现 34.2–34.8 的拆解深化、计划、搜索循环、质量评估、报告和 UI。

## 2. 新增文件

- `agent-core/research/config.js`：状态、预算、上限。
- `agent-core/research/goal-parser.js`：规则化目标解析。
- `agent-core/research/schema.js`：任务/子问题规范化与初始任务。
- `agent-core/research/task-store.js`：`.data/research-tasks` 原子持久化。
- `agent-core/research/service.js`：创建/读取/列表。
- `agent-core/research/errors.js`：`ResearchError`。
- `agent-core/test/test-research-task.js`：解析、持久化、HTTP。
- `STAGE34_AUDIT_REPORT.md`、`STAGE34_IMPLEMENTATION_PLAN.md`。

## 3. 修改文件

- `agent-core/server.js`：创建 ResearchService；`POST/GET /research/tasks`；`GET /research/tasks/:id`；统一错误。
- `agent-core/package.json`：测试脚本加入 `test/test-research-task.js`。

## 4. 行为

- 研究目标 4–2000 字符；明显歧义返回 422 + 澄清问题。
- 识别主题、领域、重点方向、时间范围、深度、输出形式，生成最多 6 个初始子问题。
- 任务状态初始为 `created`；任务 ID `research_<24 hex>`。
- 存储目录 `.data/research-tasks`；损坏 JSON 隔离为 `.corrupt-*`；最多 100 条。
- 不调用模型、不搜索、不读取 Cookie/Key，不保存外部全文。

## 5. 测试

- `node --test test/test-research-task.js`：**4/4 PASS**。
  - 复杂主题解析（主题/领域/深度/重点/子问题）。
  - 比较型与歧义目标。
  - 持久化、跨实例读取、损坏隔离。
  - HTTP 创建/列表/详情/422/404。
- `cd agent-core && npm test`：**445/445 PASS**（总 34 个测试文件）。
- 真实本地 Agent Core：
  - `POST /research/tasks`（带 X-LKS-Token）→ 201，任务 `research_1162...`，5 个初始子问题。
  - `GET /research/tasks` → 1 条。
  - `GET /research/tasks/:id` → `status=created`。
  - 歧义“研究” → 422。

## 6. 已知限制

- 目标解析是规则优先，复杂语义、隐含对象和跨文化表达可能识别不足；34.2 再引入模型深化，但不得覆盖原始输入。
- 初始子问题只是草稿，34.2 才做完整拆解。
- 尚无前端研究面板、计划确认、搜索、报告。
- 任务目录是本地 `.data`，未做跨机同步。
- 自动生成标题可能偏长或不够自然，后续可优化。

## 7. 结论

34.1 **PASS**。已按批次要求完成并暂停，不进入 34.2，等待确认。

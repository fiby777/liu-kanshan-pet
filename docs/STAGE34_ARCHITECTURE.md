# 阶段三十四：自主知识探索 Agent 架构

## 目标与边界
用户输入研究目标后，系统完成目标理解、子问题拆解、可执行计划、受控多轮工具调用、知识分析、质量评估与缺口补充、报告生成、任务持久化和前端实时展示。研究过程只使用已注册的只读工具；不伪造全文、来源或完成状态。

## 模块
```text
研究任务 API / Agent 工具
        │
   research/service.js ── TaskStore(.data/research-tasks)
        │                        │
   decomposer.js / planner.js    │
        │                        │
   research/executor.js ─────────┘
        ├── zhihu_search（官方摘要）
        ├── knowledge_analyze_content
        ├── knowledge_compare_answers
        └── knowledge_generate_report
```

- `goal-parser.js`：目标归一化、深度/输出/时间/领域识别、焦点与初始子问题、歧义澄清。
- `decomposer.js`：按方向模板生成子问题，最多 8 方向、24 子问题；规则本地完成，不调用模型。
- `planner.js`：为每个子问题生成检索步，为每个方向生成分析步，最后生成报告步；工具必须来自注册表。
- `executor.js`：顺序执行计划；搜索→分析→报告；支持预算、补充轮、质量评分、暂停/取消、失败不伪装。
- `schema.js`：任务、子问题、方向、计划步、来源、分析、质量、报告、进度的统一结构。
- `service.js`：任务 CRUD、拆解、计划、开始/暂停/恢复/取消；状态机校验。
- `server.js`：`/research/tasks` 系列 HTTP 入口，沿用本地认证；Agent 与 research 共用 Tool Registry。

## 状态机
`created → understanding → planning → waiting_confirmation → searching → analyzing → generating_report → completed`；异常进入 `paused` / `cancelled` / `failed`。只有 `waiting_confirmation` 能开始，`paused` 能恢复，终态不能取消。

## 数据与安全
- 任务存 `.data/research-tasks/<taskId>.json`，最多 100，原子写、损坏隔离。
- 不存搜索全文；来源只保留标题、URL、摘要、类型、来源方法与子问题映射。
- 外部内容只作为数据处理；Prompt 明确不可信边界。
- 工具调用有单任务预算（默认 24 次）、来源上限 50、搜索每步最多 3 条。
- 报告允许 `partial=true` 并显示缺口；不会把未检索到来源写成已确认结论。

## 批次映射
- 34.1 目标理解与任务创建
- 34.2 子问题拆解
- 34.3 研究计划
- 34.4 多轮工具执行
- 34.5 质量评估与缺口补充
- 34.6 状态机、暂停/恢复/取消、持久化
- 34.7 结构化报告
- 34.8 前端实时进度与研究面板

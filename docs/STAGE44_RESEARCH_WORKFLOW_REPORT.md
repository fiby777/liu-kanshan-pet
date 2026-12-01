# 阶段四十四 · 研究工作流报告

## 1. 流程总览

```
创建任务 → 理解/分解 → 计划（DAG） → 执行（搜索 + 抓取 + 分析）
        → 报告生成（章节 + 引用 + 质量） → 保存到知识库
```

后端入口：`POST /research/tasks`、`/decompose`、`/plan`、`/start`、`/pause`、`/resume`、`/cancel`、
`DELETE /research/tasks/:id`；前端通过 `agent-api.js` 的 research 方法调用（统一走 Agent Core）。

## 2. 状态与进度

| 状态 | 展示 | 说明 |
| --- | --- | --- |
| created | 已创建 | 等待分解 |
| understanding | 正在理解任务 | 分解模型调用中 |
| planning | 正在制定计划 | DAG 生成 |
| analyzing | 正在分析 | 抓取/分析来源 |
| verifying | 正在校验 | 引用与证据闸门 |
| generating | 正在生成报告 | 长文生成 |
| completed / partial | 已完成 / 部分完成 | partial 有明确原因 |
| failed / cancelled / interrupted / paused | 对应文案 | 可重试或恢复 |

- 桌宠 `#lks-research-chip` 与工作台状态卡共享同一任务 ID 与状态；
- Agent 标签轮询：运行中 2.5s，终态 8s，页面隐藏时暂停；
- 真实任务的时间线、步骤、工具调用来自后端持久化（`.data/agent/tasks.json`）。

## 3. 报告质量

- 章节：核心 8 章 + 可选章节，按内容非空判定，缺失进 `partialReasons`；
- 引用：`buildDeterministicReferences` 生成，来源必须真实存在、URL 合法，摘录必须是逐字原文；
- 证据：`unifyReportEvidence` 统一验证，`verified / unverified / missing_source` 三态；
- 质量分：v3 四维（完整性、证据、观点、交付），缺失指标记 `unavailable`；
- 多观点：conflicts / different_scope / different_premises / supplements，冲突常显、其他折叠。

## 4. 阶段四十四相关工作

1. 对话工具栏「深度研究」直接进入 Agent 标签；
2. 工作台头部状态分层（冷却/未配置/未测/就绪），研究失败时可区分“模型问题”与“来源问题”；
3. 首次引导只影响模型配置，不改研究工作流本身。

## 5. 真实与 Mock 的边界

| 项 | 类型 | 结果 |
| --- | --- | --- |
| 工作台研究创建/时间线/报告 | MOCK PASS（stage37） | 8/8 |
| Agent 多任务/暂停/继续/重试 | MOCK PASS（stage38） | 3/3 |
| 真实刷新后任务不取消 | REAL PASS（stage38-lifecycle） | 1/1 |
| 真实研究报告生成 | 阶段四十/四十一已验 | 引用/证据/质量有真实样本 |
| 真实 429/欠费恢复 | NOT TESTED | 不在本阶段范围 |
| 真实第二台电脑 | NOT TESTED | 无第二台设备 |

## 6. 已知限制

- 研究任务并发上限为 1，长任务期间新任务排队；
- 报告生成本地兜底时明确标记，不会伪装成模型结果；
- 来源配额 6 条，Web 槽位最多 4 条，首页可能占用槽位（阶段四十一记录）；
- 报告列表点击定位在阶段四十三修复，本轮未回退。

## 7. 结论

研究工作流 **PASS（入口与状态）**：从对话到研究再到知识库的路径完整，
状态与产物均可追溯；报告质量仍以阶段四十/四十一的真实样本为准，本轮未改动评分与验证规则。
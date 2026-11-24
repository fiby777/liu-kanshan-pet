# 阶段三十五实施方案：个人知识库与知识图谱

> 方案基于 0.34.0 实际代码；不重建知乎获取、知识理解、研究执行器、模型链或长期记忆。

## 1. 架构

```
前端（桌宠 / 知识空间覆盖层）
  → background.js（KB 白名单请求）
  → /kb/* 与 /research/tasks/:id/deposit
  → KnowledgeBaseService（唯一权威写入口）
  → .data/knowledge-base/state.json

Agent Runtime
  → Tool Registry（9 个 KB 工具，只读优先）
  → KnowledgeBaseService
```

## 2. 子阶段映射

| 子阶段 | 实现 |
| --- | --- |
| 35.1 统一资产模型 | `agent-core/kb/schema.js`：12 类型、统一字段、来源/版本/软删除 |
| 35.2 收藏与卡片 | `service.createAsset/updateAsset`；card 类型；前端快速保存/编辑 |
| 35.3 专题 | `topics` + 父子防循环；资产 `topicIds`；前端专题视图 |
| 35.4 标签 | `tags` + 合并/计数；资产 `tags`；前端标签视图 |
| 35.5 关系与图谱 | 12 类关系；`getGraph`；SVG 节点/边；建议关系 |
| 35.6 全局检索 | `searchAssets`：标题/摘要/正文/标签/专题/来源，分页/排序 |
| 35.7 研究沉淀 | `depositResearch(task)`：报告 + 核心结论卡片 + 观点 + derived_from |
| 35.8 Agent 复用 | 9 个 KB 工具；planner 提示与 `kb_search` 建议 |
| 35.9 知识空间 | `js/knowledge-space.js` + `css/knowledge-space.css` |

## 3. 数据与接口

- 状态：`version`、`seq`、`assets`、`topics`、`tags`、`relations`、`updatedAt`。
- 资产：`id/type/title/summary/content/source/tags/topicIds/relatedIds/note/favoriteAt/createdAt/updatedAt/deletedAt/confidence/evidenceStatus/status/metadata`。
- 关系：`id/from/to/type/description/source/confidence/aiGenerated/confirmed/createdAt`。
- HTTP：`/kb/stats|assets|topics|tags|relations|search|graph|export|import`，研究沉淀路由。
- Agent 工具：`kb_search`、`kb_get_asset`、`kb_list_topics`、`kb_list_tags`、`kb_get_relations`、`kb_get_reports`、`kb_get_cards`、`kb_suggest_relations`、`kb_save_asset`。

## 4. 前端

- 入口：知识分析覆盖层头部“知识库”。
- 视图：概览、知识、专题、标签、图谱。
- 详情：编辑、删除、专题/标签加入、关系建立、来源链接、相关知识。
- 研究完成卡：显式“存入知识库”按钮；失败显示错误，不静默。
- 状态：加载/空/错误/无结果；操作成功/失败反馈。

## 5. 安全与迁移

1. 不读取/上传 Cookie、Key；KB 不写长期记忆。
2. KB 内容作为不可信数据注入 Agent 上下文。
3. 软删除；关系/专题/标签引用清理；导出/导入合并不覆盖。
4. 状态文件损坏时隔离为 `.corrupt-*` 并回退空状态。
5. 既有数据不迁移；KB 是新增存储，无需改写旧记录。
6. 研究沉淀按 `taskId` 幂等；重复研究保留历史。

## 6. 测试计划

- 单元：schema/store/service（去重、软删除、专题/标签、关系/图谱、检索、沉淀、导入导出）。
- HTTP：认证、CRUD、错误结构、搜索/图谱。
- Agent：白名单、参数、只读/写权限、KB 检索/保存。
- 浏览器：入口、保存/详情、检索、专题/标签/图谱、编辑/归档、研究沉淀。
- 回归：现有后端 453、知识 6、服务 4、KB 8；全部浏览器与知乎 A/B。
- 真实：真实 Agent Core HTTP、真实 GLM Agent 复用（如条件允许）；无法验证标 NOT TESTED。

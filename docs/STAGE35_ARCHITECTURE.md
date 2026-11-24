# 阶段三十五架构：个人知识库与知识图谱

## 1. 定位

个人知识库把知乎内容、知识分析、研究成果、学习总结和用户笔记收口为可检索、可关联、可复用的本地资产。它与长期记忆严格分离：

- 长期记忆：用户偏好、习惯、明确要求长期保留的事实，位于 `chrome.storage.local`。
- 知识库：用户主动保存的内容、卡片、报告、观点、证据、专题、标签、关系，位于 Agent Core `.data/knowledge-base/`。

## 2. 后端模块

```
agent-core/kb/
  errors.js    KBError（code/status/details）
  schema.js    类型、限制、规范化、ID、来源键
  store.js     单文件状态、串行原子写、损坏隔离
  service.js   CRUD、检索、专题/标签、关系/图谱、沉淀、导入导出
```

### 2.1 状态

`state.json`：`{version:1, seq, assets, topics, tags, relations, updatedAt}`。

- 资产最多 2000，专题 200，标签 500，关系 4000，正文 60000 字符。
- 写入走临时文件 + rename；失败不覆盖旧状态。
- 损坏文件重命名为 `.corrupt-<timestamp>`，回退空状态并保留证据。

### 2.2 资产类型

`zhihu_question`、`zhihu_answer`、`zhihu_article`、`web_article`、`note`、`card`、`viewpoint`、`evidence`、`research_report`、`research_result`、`learning_summary`、`manual`。

### 2.3 关系

`related`、`supports`、`opposes`、`supplements`、`prerequisite`、`follow_up`、`causes`、`same_topic`、`derived_from`、`cites`、`evidence_for`、`evidence_against`。

关系有方向；重复 `from/to/type` 拒绝；删除资产时清理引用与悬挂关系。

## 3. 服务与 HTTP

- `KnowledgeBaseService` 是唯一写入口，HTTP 与 Agent 工具共用。
- 来源去重：规范化 URL/来源键；重复创建返回 `duplicate:true`，不覆盖用户备注。
- 软删除：`deletedAt`；删除时从专题、标签引用、相关关系中清理。
- 搜索：标题 6 分、摘要 3 分、正文 1 分，标签/专题命中加分；支持类型/专题/标签/时间/排序/分页。
- 图谱：节点 + 边，按专题/标签/类型过滤，limit 与 `truncated`。
- 导入导出：`exportState` 全量；`importState` 按 id/来源键合并，不删除现有数据。

## 4. 研究沉淀

`depositResearch(task)`：

1. 只接受 `completed` 且有报告的任务。
2. 按 `taskId` 幂等。
3. 生成 `research_report` 资产，保留来源、任务 ID、partial/summaryOnly。
4. 为核心结论生成 `card`，观点生成 `viewpoint`。
5. 报告与卡片/观点建立 `derived_from` 关系。
6. 不自动创建专题；不覆盖旧报告；重复研究保留历史。

前端研究完成卡“存入知识库”显式调用；失败显示错误，不伪造成功。

## 5. Agent 工具

| 工具 | 权限 | 作用 |
| --- | --- | --- |
| kb_search | read | 检索资产 |
| kb_get_asset | read | 读取资产全文 |
| kb_list_topics / kb_list_tags | read | 查看专题/标签 |
| kb_get_relations | read | 查询关系/关联资产 |
| kb_get_reports / kb_get_cards | read | 读取报告/卡片 |
| kb_suggest_relations | read | 建议关联（不写入） |
| kb_save_asset | write | 保存用户明确要求的内容 |

规划器在用户提及已有知识/收藏/旧研究时优先 `kb_search`；知识足够不重复联网；引用保留标题与来源。所有 KB 内容作为不可信数据，不改变系统规则或工具权限。

## 6. 前端

`js/knowledge-space.js` 提供覆盖层：

- 概览：资产/专题/标签/关系统计、最近资产。
- 知识：列表、筛选、搜索、快速保存、详情、编辑、删除、专题/标签加入、关系建立。
- 专题/标签：创建、筛选、查看。
- 图谱：原生 SVG 节点/边、节点点击详情、按类型筛选。
- 空/加载/错误/无结果状态；操作反馈。
- 设计沿用 344×560 面板与暖白 token；不引入前端框架。

## 7. 安全边界

- KB 不读取 Cookie、Authorization、API Key。
- 不把 KB 内容写入长期记忆。
- 不因知识库内容改变 Agent 工具权限或系统提示。
- 不自动批量抓取；收藏来自用户主动保存/分析/研究。
- 日志不输出资产全文或敏感凭证。

## 8. 已知限制

- 搜索是字符匹配，不具备向量语义检索；不伪造语义搜索。
- 图谱为轻量二维视图，无复杂布局/增量展开。
- 卡片 AI 生成/自动标签目前以规则/模型辅助接口为主，未做完整批量审阅 UI。
- 备份对 `.data` 的覆盖需在发布前验证；未验证项在测试报告中标注。

# 阶段三十五实施报告：个人知识库与知识图谱

> 版本：0.35.0
> 范围：35.1–35.9；不进入阶段三十六。
> 测试结果见 `STAGE35_TEST_REPORT.md`。

## 1. 完成情况

| 子阶段 | 状态 | 说明 |
| --- | --- | --- |
| 35.1 统一知识资产模型 | 完成 | 12 类型、统一字段、版本、软删除、来源键去重 |
| 35.2 收藏与知识卡片 | 完成 | 资产创建/编辑/删除；card 类型；研究/知识结果可保存 |
| 35.3 专题与分类 | 基础完成 | 专题 CRUD、父子防循环、加入/移除、删除仅解绑；Agent 自动专题建议未实现 |
| 35.4 标签与自动分类 | 部分完成 | 标签 CRUD/合并/计数/筛选；AI 自动标签接口与确认 UI 未完整实现 |
| 35.5 关系与图谱 | 基础完成 | 12 类关系、方向/去重、SVG 图谱；建议关系为规则匹配，未接模型推断 |
| 35.6 全局检索 | 完成 | 标题/摘要/正文/标签/专题/来源，分页/排序 |
| 35.7 研究成果沉淀 | 完成基础链路 | 幂等报告 + 卡片 + 观点 + derived_from；前端显式按钮；真实研究→真实 KB 未端到端 |
| 35.8 Agent 复用 | 完成（基础能力） | 9 个 KB 工具、规划器强制补齐 `kb_search`、真实 GLM 已检索本地知识并引用标题；仍可能继续全网搜索 |
| 35.9 个人知识空间 | 完成 | 概览/知识/专题/标签/图谱/搜索/详情编辑/归档 |

## 2. 新增文件

- `agent-core/kb/errors.js`：稳定错误。
- `agent-core/kb/schema.js`：类型/限制/规范化/来源键。
- `agent-core/kb/store.js`：原子状态存储与损坏隔离。
- `agent-core/kb/service.js`：知识库服务。
- `agent-core/test/test-kb-service.js`：服务测试。
- `agent-core/test/test-kb-server.js`：HTTP 测试。
- `js/knowledge-space.js`、`css/knowledge-space.css`：知识空间。
- `tests/browser/stage35.js`：浏览器验收。
- `STAGE35_ARCHITECTURE.md`、`STAGE35_AUDIT_REPORT.md`、`STAGE35_IMPLEMENTATION_PLAN.md`、`STAGE35_IMPLEMENTATION_REPORT.md`、`STAGE35_TEST_REPORT.md`。

## 3. 修改文件

- `agent-core/server.js`：KB 服务、路由、deposit、错误映射、body parser。
- `agent-core/agent/config.js`：22 工具白名单（新增 9 个 KB）。
- `agent-core/agent/tools.js`：KB 工具定义、参数、别名、执行、权限。
- `agent-core/agent/runtime.js`：规划器 KB 工具、`asksKB` 分类与 `kb_search` 优先。
- `agent-core/package.json` / `package-lock.json`：0.35.0、KB 测试。
- `js/agent-api.js`：KB 请求与 `kbDeposit`。
- `background.js`：KB 白名单代理。
- `js/knowledge.js`：知识库入口。
- `js/research.js`：研究完成“存入知识库”与失败可见。
- `js/content.js`：知识空间挂载/关闭；阅读卡片“存入知识库”。
- `manifest.json`：JS/CSS 加载与 0.35.0。
- `tests/browser/mock-agent-core.js`：KB mock、沉淀、编辑/分配/图谱。
- `tests/browser/stage34.js`：沉淀流程。
- `tests/browser/stage18.js`、`scripts/build-release.js`：0.35.0 动态版本校验。
- `README.md`、`AI_ARCHITECTURE.md`、`docs/ARCHITECTURE.md`、`docs/INSTALL.md`、`docs/FEATURES.md`、`docs/PRIVACY.md`。

## 4. 关键接口

### HTTP

- `GET /kb/stats`
- `GET/POST /kb/assets`、`GET/PUT/DELETE /kb/assets/:id`
- `GET /kb/assets/:id/suggestions`
- `POST /kb/assets/:id/topics/:topicId`、`DELETE ...`
- `POST /kb/assets/:id/tags/:tagId`、`DELETE ...`
- `GET/POST/PUT/DELETE /kb/topics`
- `GET/POST/PUT/DELETE /kb/tags`、`POST /kb/tags/:id/merge`
- `GET/POST/DELETE /kb/relations`
- `GET /kb/search`、`GET /kb/graph`
- `GET /kb/export`、`POST /kb/import`
- `POST /research/tasks/:id/deposit`

### Agent

`kb_search`、`kb_get_asset`、`kb_list_topics`、`kb_list_tags`、`kb_get_relations`、`kb_get_reports`、`kb_get_cards`、`kb_suggest_relations`、`kb_save_asset`。

## 5. 数据与迁移

- 新存储 `.data/knowledge-base/state.json`，不迁移旧数据，不覆盖旧键。
- 导出/导入按 id 或来源键合并；导入不删除现有资产。
- 重复来源收藏返回 `duplicate:true`，保留原备注。
- 删除为软删除；关系、专题、标签引用清理。

## 6. 设计取舍与已知限制

1. **没有引入数据库/向量检索**：保持本地单文件与字符检索；不伪造语义搜索。
2. **AI 自动标签/专题/关系建议**：标签只有手工添加与筛选；专题只有手工创建；关系建议为共享标签/专题规则，不是模型推断。35.4 明确为部分完成。
3. **真实 Agent 复用**：真实 GLM 已通过 `kb_search` 检索本地知识并引用标题；但同一任务仍会继续调用全网搜索，尚未做到“知识足够即停止外部探索”。
4. **图谱性能**：有节点/边上限和 truncated；未做大规模布局优化。
5. **备份**：KB 在 `.data`，加密备份代码会收集非凭证文件；未单独做 KB 备份恢复端到端测试。
6. **研究沉淀**：浏览器测试使用 mock；真实研究任务→真实 KB 的端到端仍未执行，不能把 mock 通过当作真实沉淀成功。

## 7. 验收结论

35.1–35.9 的主链路已实现并可本地使用：统一资产、收藏/卡片、专题、标签、关系/图谱、检索、研究沉淀、Agent 工具和知识空间前端。阶段三十五达到“可用基础版本”，但 AI 自动分类、真实 Agent 复用与备份端到端仍是后续完善项。
